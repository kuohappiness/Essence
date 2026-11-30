// 比較測試工具：例子比對（任務說明 tasks/rule-test-validation-set.md §3，D-257 第 5 點）。
// 規則與評分說明的例子，不取自沒用過的課、預留課（之後會當新課測）；凍結與評分表存進課庫時拿兩邊的字比，撞到就停下給人看。
// 英文比送出的全文（說明文字是中文，英文幾乎都是例子）；中文只比例子的段落。比的是 n-gram：兩邊都有、而且不在背景
// （用過的課、之前的課學過的字；短的漢字詞另加規則自己的說明文字）裡的才算撞到。全是功能字的英文不比。
// 數字都在 EXAMPLE_LIMITS，探針（§7）之後可以調。
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { RULE_MARKER } from '../../src/core/ai/index.ts';
import { cliPath } from '../cli-path.ts';
import type { Config } from './config.ts';
import { openFolder } from './folder.ts';
import { listLessons, openLibrary, PROTECT_FILE, type Lesson } from './lessons.ts';
import { subjectOf } from './prompts.ts';
import type { Snapshot } from './snapshot.ts';

/** 第一版的門檻（§3-2）。 */
const EXAMPLE_LIMITS = {
  /** 英文連續幾個字相同算撞到。 */
  englishRun: 3,
  /** 評分表與保護字裡單獨的英文單字（前後不接別的英文字），幾個字母以上才比。 */
  englishWordLetters: 4,
  /** 漢字連續幾個相同算撞到。 */
  hanLong: 4,
  /** 比較短的漢字詞：在那一課受保護的字裡出現幾次以上才比。 */
  hanShortMinCount: 3,
} as const;

/**
 * 英文的功能字（代名詞、冠詞、be 動詞與助動詞、介系詞、連接詞等，加上 `v-ing`、`sth` 這種文法記號）：全由這些字組成的單字、片語與 3 個字不比（§7 P4 第二次：
 * `have`、`would`、`one of the` 這種到處都有的字撞到一大片，不是那一課的內容）。
 */
const FUNCTION_WORDS = new Set(`a an the this that these those i me my mine you your yours he him his she her hers it its we us our ours they them their theirs
myself yourself himself herself itself ourselves themselves one ones
am is are was were be been being do does did done doing have has had having will would shall should can could may might must
to of in on at by for with from about into onto over under up down out off through after before since until than as like
and or but so if then because while when where what which who whom whose why how there here
not no yes all any some each every both either neither none much many more most very too also just only even still
one's someone somebody something anyone anything everyone everything sb sth v-ing v-ed to-v ving
isn't aren't wasn't weren't don't doesn't didn't haven't hasn't hadn't won't wouldn't can't couldn't shouldn't i'm you're he's she's it's we're they're`.split(/\s+/));
const allFunction = (words: readonly string[]): boolean => words.every(word => FUNCTION_WORDS.has(word));

/** 例子那一方的一份檔：每一行和它在原檔的行號。 */
export interface ExampleSource { name: string; lines: { no: number; text: string }[] }
/** 受保護的一段字與它的出處（評分表的列、保護字的行）。 */
interface Item { where: string; text: string; words: boolean }
export interface Guard { lesson: string; items: Item[] }
export interface Hit { lesson: string; where: string; source: string; line: number; span: string }

const ONLY_WHEN = /^<!-- 以下只在.*送 -->$/;
const DEEPEN_ONLY = '<!-- 以下只在加深時送 -->';

/**
 * 一份檔的例子那一方，行號照原檔：有 `<!-- 以下送給 AI -->` 的只取它後面（檔頭的版本說明不送，§3-1）。
 * `sections` 照實際送出的段裁（和 prompts.ts 的 sectionText、deepenSectionText 同一套）：
 * `sent` 到第一個 `<!-- 以下只在…送 -->` 為止（檔案來源）；`deepen` 再加上 `<!-- 以下只在加深時送 -->` 那一段（加深規則）；
 * 沒給是全部（外掛來源照外掛的 ruleText 整段送；`examples` 不知道會用在哪個任務，也比全部）。
 */
export function exampleSource(name: string, raw: string, sections?: 'sent' | 'deepen'): ExampleSource {
  const lines = raw.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n').map((text, i) => ({ no: i + 1, text }));
  const at = lines.findIndex(line => line.text.trim() === RULE_MARKER);
  const body = at < 0 ? lines : lines.slice(at + 1);
  if (!sections) return { name, lines: body };
  const upTo = (from: number): typeof body => {
    const end = body.findIndex((line, i) => i >= from && ONLY_WHEN.test(line.text.trim()));
    return body.slice(from, end < 0 ? body.length : end);
  };
  const sent = upTo(0);
  const deepen = body.findIndex(line => line.text.trim() === DEEPEN_ONLY);
  return { name, lines: sections === 'deepen' && deepen >= 0 ? [...sent, ...upTo(deepen + 1)] : sent };
}

/**
 * 這一輪的例子那一方（§3-1）：每組每一步的規則來源、加深規則與範本，同一份檔只算一次。
 * read 讀 repo 裡的檔：commit 是 null 時是外掛來源（凍結時讀工作樹，評分表存進課庫時讀凍結的 commit）。
 */
export function configSources(config: Config, testFolder: string, read: (path: string, commit: string | null) => string, templates: readonly { name: string; raw: string }[]): ExampleSource[] {
  // 同一份檔只算一次；檔案來源同一份又當加深規則時，取加深那一份（它包含一般送的那一段）。
  const out = new Map<string, { raw: () => string; sections?: 'sent' | 'deepen' }>();
  const add = (name: string, raw: () => string, sections?: 'sent' | 'deepen'): void => {
    const before = out.get(name);
    if (!before) out.set(name, { raw, sections });
    else if (sections === 'deepen') before.sections = 'deepen';
  };
  for (const group of config.groups) {
    for (const { rules } of group.steps) {
      if (rules.kind === 'plugin') for (const file of subjectOf(rules.subject).files) add(file.path, () => read(file.path, null));
      else if (rules.kind === 'files') for (const path of rules.files) add(`${path}（${rules.commit.slice(0, 8)}）`, () => read(path, rules.commit), 'sent');
      else for (const file of new Set(Object.values(rules.files))) add(`提示/${file}`, () => readFileSync(join(testFolder, '提示', file), 'utf8'));
    }
    const deepen = group.deepenRules;
    if (config.deepen && deepen) for (const path of deepen.files) add(`${path}（${deepen.commit.slice(0, 8)}）`, () => read(path, deepen.commit), 'deepen');
  }
  for (const template of templates) add(`範本/${template.name}`, () => template.raw);
  return [...out].map(([name, { raw, sections }]) => exampleSource(name, raw(), sections));
}

const RUBRIC_HEADER = ['列', '類別', '要考的知識或判準', '頁碼', '可以接受的等價做法', '跨單元'];
const cellsOf = (line: string): string[] => line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map(cell => cell.trim());

/** 評分表的受保護的字（§2-4）：每一列的「要考的知識或判準」與「可以接受的等價做法」；表頭認不得的舊表取列號、類別以外的每一欄。 */
export function rubricItems(file: string, text: string): Item[] {
  const items: Item[] = [];
  let known: boolean | null = null;
  for (const line of text.replace(/\r\n?/g, '\n').split('\n')) {
    if (!line.trim().startsWith('|')) { known = null; continue; }
    const cells = cellsOf(line);
    if (cells.every(cell => /^:?-{2,}:?$/.test(cell))) continue;
    if (cells[0] === '列') { known = RUBRIC_HEADER.every((name, i) => cells[i] === name); continue; }
    const take = known ? [cells[2] ?? '', cells[4] ?? ''] : cells.slice(known === null ? 1 : 2);
    items.push({ where: `${file} 列 ${cells[0] ?? '?'}`, text: take.join('\n'), words: true });
  }
  return items;
}

/** 一課的受保護的字（或背景）：每一版評分表與保護字。 */
function lessonItems(lesson: Lesson): Item[] {
  const items = lesson.rubrics.flatMap(file => rubricItems(file, readFileSync(join(lesson.dir, file), 'utf8')));
  if (lesson.words) {
    readFileSync(join(lesson.dir, PROTECT_FILE), 'utf8').replace(/\r\n?/g, '\n').split('\n').forEach((text, i) => {
      if (text.trim()) items.push({ where: `${PROTECT_FILE} 第 ${String(i + 1)} 行`, text, words: true });
    });
  }
  return items;
}

/** 已有目標快照的全部字（之前的課學過的）：當背景。 */
export const snapshotText = (snapshot: Snapshot): string[] => [...snapshot.pool.flatMap(target => [target.name, ...target.questions]), ...(snapshot.words ?? [])];

export interface Guards {
  guards: Guard[];
  background: string[];
  /** 該保護、但沒有評分表也沒有保護字的課。 */
  unreachable: string[];
}

/**
 * 課庫裡要保護的課與背景（§2-4）。沒給 only：沒用過與預留的課；給了 only：只比那幾課，不管狀態（`examples --lesson`）。
 * 背景：用過、而且沒有還封存著的人評批的課（G1：不能拿同一課的評分表豁免它還封存著的卡），加上呼叫的一方給的字（已有目標快照）。
 */
export function guardsOf(library: string, extraBackground: readonly string[] = [], only: readonly string[] | null = null): Guards {
  const lessons = listLessons(library);
  if (only) {
    const missing = only.filter(code => !lessons.some(lesson => lesson.code === code));
    if (missing.length) throw Error(`課庫裡沒有課：${missing.join('、')}`);
  }
  const guarded = lessons.filter(lesson => only ? only.includes(lesson.code) : lesson.state !== '用過');
  const guards = guarded.map(lesson => ({ lesson: lesson.code, items: lessonItems(lesson) })).filter(guard => guard.items.length);
  const background = lessons
    .filter(lesson => lesson.state === '用過' && !lesson.batches.some(batch => batch.sealed) && !guarded.includes(lesson))
    .flatMap(lesson => lessonItems(lesson).map(item => item.text));
  return { guards, background: [...background, ...extraBackground], unreachable: guarded.filter(lesson => !lessonItems(lesson).length).map(lesson => lesson.code) };
}

/** 兩邊一樣的正規化（§3-2 第 1 點）。 */
function normalize(text: string): string {
  return text.normalize('NFKC').toLowerCase().replace(/[‘’]/g, "'").replace(/\^[a-z0-9-]+/g, ' ').replace(/\*\*|==/g, '');
}

/** 英文：不跨標點、不跨非拉丁字的一段裡的字（§3-2 第 2 點）。 */
function englishRuns(text: string): string[][] {
  return normalize(text).split(/[^a-z0-9'\- \t]+/).map(segment => segment.match(/[a-z0-9]+(?:['-][a-z0-9]+)*/g) ?? []).filter(words => words.length);
}
const hanRuns = (text: string): string[][] => (normalize(text).match(/\p{Script=Han}+/gu) ?? []).map(run => Array.from(run));
const letters = (word: string): number => (word.match(/[a-z]/g) ?? []).length;
const grams = (units: readonly string[], n: number, join: string): string[] => units.length < n ? [] : Array.from({ length: units.length - n + 1 }, (_, i) => units.slice(i, i + n).join(join));

interface Sets { e3: Map<string, string>; e2: Map<string, string>; e1: Map<string, string>; h: Map<number, Map<string, string>> }
const HAN_SIZES = [EXAMPLE_LIMITS.hanLong, 3, 2];

/**
 * 一課的 n-gram 集合，每一個記第一次出現的出處（§3-2 第 3 點）。英文：每一段的 3-gram；評分表與保護字裡單獨一個字（4 個字母以上）
 * 或剛好兩個字的一段（`look after`）整段比。夾在長句裡的單字不單獨比：`from`、`have` 這種字會到處撞。
 */
function setsOf(items: readonly Item[]): Sets {
  const sets: Sets = { e3: new Map(), e2: new Map(), e1: new Map(), h: new Map(HAN_SIZES.map(n => [n, new Map<string, string>()])) };
  const counts = new Map<string, number>();
  const put = (map: Map<string, string>, key: string, where: string): void => { if (!map.has(key)) map.set(key, where); };
  for (const item of items) {
    for (const words of englishRuns(item.text)) {
      for (let i = 0; i + EXAMPLE_LIMITS.englishRun <= words.length; i++) {
        const gram = words.slice(i, i + EXAMPLE_LIMITS.englishRun);
        if (!allFunction(gram)) put(sets.e3, gram.join(' '), item.where);
      }
      if (allFunction(words)) continue;
      if (item.words && words.length === 1 && letters(words[0]) >= EXAMPLE_LIMITS.englishWordLetters) put(sets.e1, words[0], item.where);
      if (item.words && words.length === 2) put(sets.e2, words.join(' '), item.where);
    }
    for (const run of hanRuns(item.text)) {
      for (const n of HAN_SIZES) {
        for (const gram of grams(run, n, '')) {
          put(sets.h.get(n)!, gram, item.where);
          if (n < EXAMPLE_LIMITS.hanLong) counts.set(gram, (counts.get(gram) ?? 0) + 1);
        }
      }
    }
  }
  for (const n of HAN_SIZES.filter(size => size < EXAMPLE_LIMITS.hanLong)) {
    for (const gram of [...sets.h.get(n)!.keys()]) if ((counts.get(gram) ?? 0) < EXAMPLE_LIMITS.hanShortMinCount) sets.h.get(n)!.delete(gram);
  }
  return sets;
}

/** 背景：同幾種集合，英文每個字、每兩個相鄰的字都算，漢字不限次數。 */
function backgroundOf(texts: readonly string[]): { e3: Set<string>; e2: Set<string>; e1: Set<string>; h: Set<string> } {
  const bg = { e3: new Set<string>(), e2: new Set<string>(), e1: new Set<string>(), h: new Set<string>() };
  for (const text of texts) {
    for (const words of englishRuns(text)) {
      for (const gram of grams(words, EXAMPLE_LIMITS.englishRun, ' ')) bg.e3.add(gram);
      for (const gram of grams(words, 2, ' ')) bg.e2.add(gram);
      for (const word of words) bg.e1.add(word);
    }
    for (const run of hanRuns(text)) for (const n of HAN_SIZES) for (const gram of grams(run, n, '')) bg.h.add(gram);
  }
  return bg;
}

/** 引出例子的字本身不是例子（§7 P4 第一次：括號、清單裡的「例如」和評分表常用的「例如」撞到）。 */
const TRIGGERS = /例如|比如|像是|例：/g;

/**
 * 中文的例子段落（§3-1）：每一行取出的片段，與拿掉片段之後剩下的說明文字。圍起來的程式碼區塊與行尾是「例子：」「範例：」
 * 「例如：」底下的清單整行算；其他行取行內程式碼、「」『』與全形括號裡的字，與「例如」「比如」「像是」「例：」之後到句號、
 * 分號或換行的字。片段裡的這幾個觸發詞換成空白，不拿來比。
 */
function exampleFragments(lines: readonly { text: string }[]): { fragments: string[][]; prose: string[] } {
  let fence = false, list = false;
  const raw = lines.map(({ text }) => {
    const trimmed = text.trim();
    if (/^(```|~~~)/.test(trimmed)) { fence = !fence; return []; }
    if (fence) return [text];
    if (list) {
      if (!trimmed || trimmed.startsWith('#')) list = false;
      else return [text];
    }
    const fragments = [
      ...[...text.matchAll(/`([^`]+)`/g)].map(match => match[1]),
      ...[...text.matchAll(/「([^」]*)」|『([^』]*)』|（([^）]*)）/g)].map(match => match[1] ?? match[2] ?? match[3]),
      ...[...text.matchAll(/(?:例如|比如|像是|例：)([^。；]*)/g)].map(match => match[1]),
    ];
    if (/(例子|範例|例如)：$/.test(trimmed)) list = true;
    return fragments;
  });
  return {
    fragments: raw.map(fragments => fragments.map(fragment => fragment.replace(TRIGGERS, ' '))),
    prose: lines.map(({ text }, i) => raw[i].reduce((rest, fragment) => fragment ? rest.split(fragment).join(' ') : rest, text)),
  };
}

/**
 * 規則自己的說明文字（例子段落以外）裡的漢字詞，當背景（§7 P4 第二、三次）：文法用語、評分表用語這種規則自己會用的詞，不算那一課的內容。
 * 2～3 個字的：任何一份來源的說明寫到就算。4 個字以上的：兩份以上的來源的說明都用（「學習目標」「已有目標」這種共通用語）才算，
 * 只有一份檔的說明順帶寫到的那一課的詞照樣比。
 */
function proseBackground(sources: readonly ExampleSource[]): { short: Set<string>; long: Set<string> } {
  const short = new Set<string>();
  const files = new Map<string, Set<string>>();
  for (const source of sources) {
    for (const text of exampleFragments(source.lines).prose) {
      for (const run of hanRuns(text)) {
        for (const n of HAN_SIZES) {
          for (const gram of grams(run, n, '')) {
            if (n < EXAMPLE_LIMITS.hanLong) short.add(gram);
            else files.set(gram, (files.get(gram) ?? new Set()).add(source.name));
          }
        }
      }
    }
  }
  return { short, long: new Set([...files].filter(([, names]) => names.size >= 2).map(([gram]) => gram)) };
}

/** 標出撞到的位置，相鄰或重疊的併成一段（§3-2 第 4 點）；回傳每一段的字與第一個撞到的出處。 */
function spans(units: readonly string[], hits: readonly { at: number; size: number; where: string }[], join: string): { span: string; where: string }[] {
  const mark: (string | null)[] = units.map(() => null);
  for (const hit of hits) for (let i = hit.at; i < hit.at + hit.size; i++) mark[i] ??= hit.where;
  const out: { span: string; where: string }[] = [];
  for (let i = 0; i < units.length; i++) {
    if (mark[i] === null) continue;
    let end = i;
    while (end + 1 < units.length && mark[end + 1] !== null) end++;
    out.push({ span: units.slice(i, end + 1).join(join), where: mark[i]! });
    i = end;
  }
  return out;
}

/**
 * 拿例子那一方比每一課受保護的字（§3-2）。照課、檔、行排；同一行同一段只列一次。
 * `wholeHan` 讓中文也比全文，只給 `examples` 印筆數、調門檻用（§7 P4），停下與接受都不用它。
 */
export function compareExamples(sources: readonly ExampleSource[], guards: readonly Guard[], background: readonly string[], wholeHan = false): Hit[] {
  const bg = backgroundOf(background);
  const prose = proseBackground(sources);
  const hits: Hit[] = [];
  for (const guard of guards) {
    const sets = setsOf(guard.items);
    for (const source of sources) {
      const fragments = wholeHan ? source.lines.map(line => [line.text]) : exampleFragments(source.lines).fragments;
      source.lines.forEach((line, index) => {
        const found: { span: string; where: string }[] = [];
        for (const words of englishRuns(line.text)) {
          const marks: { at: number; size: number; where: string }[] = [];
          grams(words, EXAMPLE_LIMITS.englishRun, ' ').forEach((gram, at) => {
            const where = sets.e3.get(gram);
            if (where !== undefined && !bg.e3.has(gram)) marks.push({ at, size: EXAMPLE_LIMITS.englishRun, where });
          });
          grams(words, 2, ' ').forEach((gram, at) => {
            const where = sets.e2.get(gram);
            if (where !== undefined && !bg.e2.has(gram)) marks.push({ at, size: 2, where });
          });
          words.forEach((word, at) => {
            const where = sets.e1.get(word);
            if (where !== undefined && !bg.e1.has(word)) marks.push({ at, size: 1, where });
          });
          found.push(...spans(words, marks, ' '));
        }
        for (const run of fragments[index].flatMap(hanRuns)) {
          const marks: { at: number; size: number; where: string }[] = [];
          for (const n of HAN_SIZES) {
            grams(run, n, '').forEach((gram, at) => {
              const where = sets.h.get(n)!.get(gram);
              if (where !== undefined && !bg.h.has(gram) && !(n < EXAMPLE_LIMITS.hanLong ? prose.short : prose.long).has(gram)) marks.push({ at, size: n, where });
            });
          }
          found.push(...spans(run, marks, ''));
        }
        const seen = new Set<string>();
        for (const each of found) {
          if (seen.has(each.span)) continue;
          seen.add(each.span);
          hits.push({ lesson: guard.lesson, where: each.where, source: source.name, line: line.no, span: each.span });
        }
      });
    }
  }
  return hits;
}

/** 一筆一行（§3-3）：課、受保護的出處、例子的檔與行、撞到的那一段；不印受保護那一方的其他字。 */
export const hitLine = (hit: Hit): string => `- ${hit.lesson}｜${hit.where}｜${hit.source}:${String(hit.line)}｜「${hit.span}」`;

/** 接受的撞到寫成的檔（`凍結/例子比對.md`、`課庫/<課>/例子比對 <評分表>.md`）。 */
export function acceptedFile(hits: readonly Hit[], when: string): string {
  return [
    '# 例子比對：接受的撞到',
    '',
    `${when}，${String(hits.length)} 筆。操作的 Claude 逐筆看過、判斷是誤報才接受（tasks/rule-test-validation-set.md §3-3）。`,
    '',
    ...hits.map(hitLine),
    '',
  ].join('\n');
}

/** 撞到就停下（沒加 --accept-examples 時）。 */
export function stopOnHits(hits: readonly Hit[], flag = '--accept-examples'): never {
  throw Error([
    `例子比對撞到 ${String(hits.length)} 筆：規則或評分說明的例子可能取自沒用過或預留的課（D-257 第 5 點）。`,
    '逐筆看：真的是那一課的內容就改例子（新的 commit、開新的測試資料夾）或這一輪不用那一課；確定是誤報才加 ' + flag + ' 重跑。',
    ...hits.map(hitLine),
  ].join('\n'));
}

/** `npm run rule-test -- examples <課庫> <規則檔> … [--from <測試資料夾>] [--lesson <課> …]`：只印、不停下、不寫檔（§3-4）。 */
export function examples(args = process.argv.slice(3), log: (line: string) => void = console.log): void {
  const usage = 'npm run rule-test -- examples <課庫> <規則檔> … [--from <測試資料夾>] [--lesson <課> …]';
  const files: string[] = [], only: string[] = [];
  let from: string | null = null;
  for (let i = 0; i < args.length; i++) {
    if (args[i] === '--from') from = args[++i] ?? null;
    else if (args[i] === '--lesson') { const code = args[++i]; if (code) only.push(code); }
    else files.push(args[i]);
  }
  const [path, ...rules] = files;
  if (!rules.length) throw Error(`用法：${usage}`);
  const library = openLibrary(path, usage);
  const extra: string[] = [];
  if (from) {
    const folder = openFolder(cliPath(from, 'rule-test'));
    for (const lesson of folder.config.lessons) {
      const file = join(folder.root, '凍結', '已有目標', `${lesson.code}.json`);
      if (existsSync(file)) extra.push(...snapshotText(JSON.parse(readFileSync(file, 'utf8')) as Snapshot));
    }
  }
  const sources = rules.map(rule => exampleSource(rule, readFileSync(cliPath(rule, 'rule-test'), 'utf8')));
  const { guards, background, unreachable } = guardsOf(library, extra, only.length ? only : null);
  const hits = compareExamples(sources, guards, background);
  for (const hit of hits) log(hitLine(hit));
  log(`比了 ${String(guards.length)} 課（${guards.map(guard => guard.lesson).join('、') || '沒有'}），撞到 ${String(hits.length)} 筆。`);
  const whole = compareExamples(sources, guards, background, true).length;
  if (whole !== hits.length) log(`中文比全文時撞到 ${String(whole)} 筆（只供調門檻，§7 P4；停下照上面的筆數）。`);
  if (unreachable.length) log(`比不到（沒有評分表或${PROTECT_FILE}）：${unreachable.join('、')}`);
}
