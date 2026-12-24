import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck, relate } from '../src/core/deck/index.ts';
import { encodeEntry, findDuplicateIds, mergeHistory, pointOf, stoppedBy } from '../src/core/study/index.ts';
import type { History } from '../src/core/study/index.ts';
import { createState } from '../src/state/index.ts';
import { fillText } from './helpers/editor.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';

// 只改一個地方，全部試過（tasks/format-2-reader.md §6）：以前每一份都答過一次，改完之後每一題記到的地方要嘛是原來那一份、要嘛是從來沒有紀錄的新的一份，
// 其他都要停出。記錯地方是改不回來的，所以不挑著試。

const HEAD = (subject: string): string => `---\n科目: ${subject}\n格式: 2\n---\n`;
const P = 'Essence Cards/P.md', LOG = 'Essence Cards/紀錄/2026-10 iPhone-7f3a.jsonl';

/** 每一個樣本：自己這一筆，和放在前面、同種類的另一筆。 */
const SAMPLES: Record<string, { subject: string; before: string; own: string }> = {
  比較組: { subject: '國語',
    before: '- 晴、睛、清 ^bbbbbb\n    - 怎麼分辨：看部首\n    - 比較：晴;;睛;;側\n    - 今天是==晴==天。\n    - 他的眼==睛==很大。\n    - 右==側==的門。\n',
    own: '- 測、側、廁 ^aaaaaa\n    - 怎麼分辨：測是水旁\n    - 比較：測;;側;;廁\n    - 用尺==測==量。\n    - 請從右==側==出去。\n    - 去上＿＿所。 :: 廁\n' },
  只有拼字的字: { subject: '英文', before: '- 計程車怎麼拼 ^bbbbbb\n    - 拼字：Take a ==taxi==.（計程車）\n', own: '- 捷運怎麼拼 ^aaaaaa\n    - 例句：I took the metro.\n    - 拼字：Take the ==metro==.（捷運）\n' },
  三份進度的單字: { subject: '英文',
    before: '- fly｜v. 飛 ^bbbbbb\n    - 拼字：Birds can ==fly==.\n    - 過去式：The bird ==flew== away.\n',
    own: '- break｜v. 打破 ^aaaaaa\n    - 動詞變化：break - broke - broken\n    - 拼字：You may ==break== it.\n    - 過去式：The glass ==broke==.\n' },
  一聯詩: { subject: '國語',
    before: '- 第一聯 ^bbbbbb\n    - 接句：==白日依山盡==，黃河入海流。\n    - 接句：白日依山盡，==黃河入海流==。\n',
    own: '- 第二聯 ^aaaaaa\n    - 接句：==欲窮千里目==，更上一層樓。\n    - 接句：欲窮千里目，==更上一層樓==。\n' },
  只挖一句的一聯詩: { subject: '國語', before: '- 第一聯 ^bbbbbb\n    - 接句：白日依山盡，==黃河入海流==。\n', own: '- 第二聯 ^aaaaaa\n    - 接句：欲窮千里目，==更上一層樓==。\n    - 為什麼：站得高看得遠\n' },
  多音字: { subject: '國語',
    before: '- 行｜ㄒㄧㄥˊ、ㄏㄤˊ ^bbbbbb\n    - 讀音：銀行（＿＿） :: ㄏㄤˊ\n        - 選項：ㄒㄧㄥˊ;;ㄏㄤˊ\n',
    own: '- 長｜ㄓㄤˇ、ㄔㄤˊ ^aaaaaa\n    - 讀音：長（＿＿）大。 :: ㄓㄤˇ\n        - 選項：ㄓㄤˇ;;ㄔㄤˊ\n    - 字義：「長輩」的長是什麼意思？ :: 年紀大\n' },
  帶連結題的一般一筆: { subject: '自然',
    before: '- 密度 ^bbbbbb\n    - 木頭為什麼會浮？ :: 密度比水小\n',
    own: '- 熱的往上 ^aaaaaa\n    - 為什麼：受熱會變大\n    - 同一個道理：[[甲#^zzzzzz|受熱變大]]\n        - 天燈為什麼會飛？ :: 受熱變大\n    - 冷氣為什麼裝高的地方？ :: 冷空氣重\n' },
  混好幾種題型的一筆: { subject: '英文',
    before: '- 前一筆 ^bbbbbb\n    - 打字：He ==goes== home.\n    - 為什麼加 es？ :: 第三人稱\n',
    own: '- 介系詞 ^aaaaaa\n    - 選項：on;;in\n    - get ==in== the taxi\n    - 打字：get ==on== the bus\n    - 排序：==we go== ==home== ==now==.\n    - get ==off== it\n        - 選項：off;;at\n' },
};

/** 改過的一篇：origins 是新的每一行原本是哪幾行。 */
interface Change { label: string; text: string; origins: number[][] }

/** 在 at 換掉 removed 個字。 */
function splice(text: string, lineAt: readonly number[], label: string, at: number, removed: number, inserted: string): Change {
  const next = text.slice(0, at) + inserted + text.slice(at + removed);
  const delta = removed - inserted.length, origins: number[][] = [];
  let start = 0;
  for (const line of next.split('\n')) {
    const end = start + line.length, back = (offset: number): number => offset <= at ? offset : offset < at + inserted.length ? at : offset + delta;
    const from = lineAt[back(start)], to = lineAt[back(end)];
    origins.push(Array.from({ length: to - from + 1 }, (_, i) => from + i));
    start = end + 1;
  }
  return { label, text: next, origins };
}

const PIECES = [';;', ';', '；', '：', ':', ' ', '=', '\n', '｜', '.'];
const TYPOS: Record<string, string[]> = { 拼字: ['拼寫', '拚字', '打字'], 過去式: ['過去時', '過去'], 接句: ['接名', '句'], 讀音: ['讀因', '音'], 字義: ['字意', '意思'], 比較: ['比交', '選項', '比'], 選項: ['選相', '比較', '選'], 打字: ['打子', '拼字'], 排序: ['排列', '順序'], 為什麼: ['為甚麼', '原因'], 同一個道理: ['同個道理', '一樣'], 怎麼分辨: ['怎樣分辨'], 動詞變化: ['動詞'], 例句: ['例'] };

function* changes(text: string, from: number): Generator<Change> {
  const lineAt: number[] = [];
  let line = 0;
  for (const char of text + '\0') { for (let i = 0; i < char.length; i++) lineAt.push(line); if (char === '\n') line++; }
  const place = (at: number): string => `第 ${String(lineAt[at])} 行第 ${String(at - text.lastIndexOf('\n', at - 1))} 個字`;
  for (let at = from; at < text.length; at++) {
    yield splice(text, lineAt, `刪掉${place(at)}`, at, 1, '');
    if (at + 1 < text.length && text[at] !== text[at + 1]) yield splice(text, lineAt, `對調${place(at)}和下一個`, at, 2, text[at + 1] + text[at]);
    for (const piece of PIECES) {
      yield splice(text, lineAt, `在${place(at)}前面加 ${JSON.stringify(piece)}`, at, 0, piece);
      if (text[at] !== piece) yield splice(text, lineAt, `${place(at)}換成 ${JSON.stringify(piece)}`, at, 1, piece);
    }
  }
  const rows = text.trimEnd().split('\n'), first = lineAt[from];
  const build = (label: string, order: readonly (readonly [text: string, origin: number])[]): Change => ({ label, text: order.map(([row]) => row).join('\n') + '\n', origins: [...order.map(([, origin]) => [origin]), []] });
  const all = rows.map((row, i) => [row, i] as const);
  for (let i = first; i < rows.length; i++) {
    const put = (label: string, ...now: string[]): Change => build(`第 ${String(i)} 行${label}`, all.flatMap(each => each[1] === i ? now.map(row => [row, i] as const) : [each]));
    yield put('刪掉');
    yield put('往內縮一層', '    ' + rows[i]);
    if (rows[i].startsWith('    ')) yield put('往外退一層', rows[i].slice(4));
    yield put('重複一次', rows[i], rows[i]);
    if (i > first || first > 4) yield build(`第 ${String(i)} 行和上一行對調`, [...all.slice(0, i - 1), all[i], all[i - 1], ...all.slice(i + 1)]);
    const opening = /^\s*- ([^：:\s]+)：/.exec(rows[i])?.[1] ?? '';
    for (const typo of TYPOS[opening] ?? []) yield put(`「${opening}」寫成「${typo}」`, rows[i].replace(opening, typo));
    if (opening in TYPOS) yield put(`「${opening}」後面漏了冒號`, rows[i].replace(opening + '：', opening + ' '));
  }
}

/** 這一題是哪幾行：清單符號壞掉的下一行會接到它後面。 */
function linesOf(rows: readonly string[], line: number): number[] {
  const lines = [line];
  for (let i = line + 1; i < rows.length && !/^\s*[-*+] /.test(rows[i]); i++) lines.push(i);
  return lines;
}
/** 這一行往上數，最近的一個最上層項目寫的 ID（「沿用」的是連到的那一個）：另外寫的簡單算法，不用被測的程式。 */
function idsAbove(rows: readonly string[], line: number): string[] {
  for (let i = line; i >= 0; i--) if (/^ ?[-*+] /.test(rows[i])) return [...linesOf(rows, i).map(row => rows[row]).join('\n').matchAll(/[ #\n]\^([A-Za-z0-9-]+)/g)].map(match => match[1]);
  return [];
}

/** 讀改過的那一篇：會出的每一題在第幾行、記到哪裡；keys 是整個 vault 會出的每一份。 */
interface Reading { asked: { id: string; line: number }[]; keys: string[]; problems: unknown[] }
function readAlone(text: string): Reading {
  const deck = parseDeck(text), doubled = new Set(findDuplicateIds([{ path: P, deck }]).map(each => each.id));
  const targets = deck.targets.filter((face): face is typeof face & { id: string } => face.id !== null && face.ok && !doubled.has(pointOf(face.id)));
  return { asked: targets.flatMap(({ id, prompts }) => prompts.map(({ line }) => ({ id, line }))), keys: targets.map(({ id }) => id), problems: deck.problems };
}
/** 「沿用」的那一篇：原來那幾筆在另一篇、不改。 */
function readCarrying(origin: string): (text: string) => Reading {
  const fixed = { path: 'O.md', deck: parseDeck(origin) };
  return text => {
    const deck = parseDeck(text), { decks, problems } = relate([fixed, { path: P, deck }], () => 0);
    const faces = decks.flatMap(entry => entry.deck.targets.flatMap(({ id, ok, prompts }) => id !== null && ok ? [{ path: entry.path, id, prompts }] : []));
    return { asked: faces.flatMap(({ path, id, prompts }) => prompts.filter(({ from }) => (from?.path ?? path) === P).map(({ line }) => ({ id, line }))), keys: faces.map(({ id }) => id), problems: [...deck.problems, ...problems.values()] };
  };
}

/** 每一種改法之後，會出的題目記到哪裡；回傳記錯的是哪些改法，後面接原本的鍵與現在的鍵。 */
function mistakes(text: string, from: number, read: (text: string) => Reading = readAlone, adjust: (history: History) => History = history => history): { tried: number; wrong: Map<string, string[]> } {
  const original = read(text);
  assert.deepEqual(original.problems, [], text);
  const recorded = new Set(original.keys);
  /** 原本每一行的題目記在哪裡。 */
  const keyAt = new Map(original.asked.map(({ id, line }) => [line, id] as const));
  const history = adjust(mergeHistory([{ path: LOG, text: [...recorded].map((lt, i) =>
    encodeEntry(`2026-10-20T19:00:0${String(i)}.000+08:00`, { lt, r: 'good', v: '12345678' })).join('\n') }]));
  const wrong = new Map<string, string[]>();
  const report = (label: string, what: string): void => { wrong.set(label, [...wrong.get(label) ?? [], what]); };
  const splitBefore = new Set([...recorded].filter(key => pointOf(key) !== key).map(pointOf));
  const stopped = stoppedBy(history);
  let tried = 0;
  for (const change of changes(text, from)) {
    tried++;
    const rows = change.text.split('\n');
    for (const { id, line } of read(change.text).asked) {
      if (stopped(id)) continue;
      const own = linesOf(rows, line).flatMap(row => change.origins[row]).flatMap(at => keyAt.get(at) ?? []);
      if (!idsAbove(rows, line).includes(pointOf(id))) report(change.label, `${id} 不是上面那一筆的`);
      else if (recorded.has(id) ? own.length && !own.includes(id) : splitBefore.has(id)) report(change.label, `${own.join('、')} → ${id}`);
    }
  }
  return { tried, wrong };
}

const PLACES = Object.entries(SAMPLES).flatMap(([name, { subject, before, own }]) => [
  { name, where: '單獨一篇', text: HEAD(subject) + own, from: HEAD(subject).length }, { name, where: '前面有同種類的一筆', text: HEAD(subject) + before + own, from: (HEAD(subject) + before).length },
]);

/**
 * 已知的例外（tasks/format-2-reader.md〈7〉第 4 條，記成限制）：名稱那一行不見了，底下的題目就併到上一筆、記在上一筆，
 * 和家長故意搬過去的樣子完全相同，程式分不出來。只有這幾種改法：那一行刪掉、縮進去，或最前面的 `- ` 壞掉。row 是名稱那一行。
 */
function nameLost(row: number): string[] {
  const at = (char: number): string => `第 ${String(row)} 行第 ${String(char)} 個字`;
  const pieces = PIECES.filter(piece => piece !== ' ' && piece !== '\n').map(piece => JSON.stringify(piece));
  return [`第 ${String(row)} 行刪掉`, `第 ${String(row)} 行往內縮一層`, `${at(1)}換成 " "`,
    ...[1, 2].flatMap(char => [`刪掉${at(char)}`, `對調${at(char)}和下一個`, ...pieces.flatMap(piece => [`在${at(char)}前面加 ${piece}`, `${at(char)}換成 ${piece}`])])];
}
/** 名稱那一行和上一行、下一行對調：剛好有一題換到別筆底下，也是分不出來的搬動。 */
const swapped = (row: number): string => `第 ${String(row)} 行和上一行對調`;
const KNOWN: Record<string, (row: number) => string[]> = {
  比較組: row => [swapped(row)], 只有拼字的字: row => [...nameLost(row), swapped(row)], 三份進度的單字: row => [...nameLost(row), swapped(row)],
  一聯詩: () => [], 只挖一句的一聯詩: () => [], 多音字: row => [...nameLost(row), swapped(row + 1)], 帶連結題的一般一筆: row => [...nameLost(row), swapped(row)], 混好幾種題型的一筆: nameLost,
};

for (const { name, where, text, from } of PLACES) void test(`只改一個地方：${name}，${where}`, () => {
  const { tried, wrong } = mistakes(text, from);
  assert.ok(tried > 900, String(tried));
  const known = where === '單獨一篇' ? [] : KNOWN[name](text.slice(0, from).split('\n').length - 1);
  assert.deepEqual([...wrong].filter(([label]) => !known.includes(label)), [], '記到別的地方');
  assert.deepEqual(known.filter(label => !wrong.has(label)), [], '已經不會記錯的例外要拿掉');
});

// ── 沿用（§12-8）：改的是寫「沿用」的那一篇 ──

/** 沿用每一個樣本：這一課另外加的幾題。 */
const CARRIED: Record<string, string> = {
  比較組: '    - 為什麼：看部首\n    - ==側==著睡。\n    - ==測==驗\n',
  只有拼字的字: '    - 出處：p.143\n    - 拼字：the ==metro== map（捷運）\n',
  三份進度的單字: '    - 過去式：He ==broke== it.\n    - 過去分詞：It is ==broken==.\n    - 拼字：Do not ==break== it.\n',
  多音字: '    - 讀音：校長（＿＿） :: ㄓㄤˇ\n        - 選項：ㄓㄤˇ;;ㄔㄤˊ\n    - 字義：「長度」的長是什麼意思？ :: 長短\n',
  帶連結題的一般一筆: '    - 熱氣球為什麼會飛？ :: 裡面的空氣熱\n    - 出處：p.9｜份量：完整\n    - 煙為什麼往上？ :: 比較熱\n',
  混好幾種題型的一筆: '    - get ==on== the train\n    - 打字：get ==off== the bus\n    - 排序：==he goes== ==to school== ==by bus==.\n',
};
const LINK = (id: string): string => `- 沿用：[[甲#^${id}|那一筆]]\n`;
const CARRYING = Object.entries(CARRIED).flatMap(([name, own]) => {
  const { subject, before, own: origin } = SAMPLES[name], h = HEAD(subject);
  // 前面那一筆也沿用時，用它原來的題目當這一課加的。
  const other = LINK('bbbbbb') + before.split('\n').slice(1).filter(row => !row.startsWith('    - 比較')).join('\n');
  return [['單獨一篇', ''], ['前面有同種類的一筆', before.replace('^bbbbbb', '^cccccc')], ['前面有另一處沿用', other]].map(([where, first]) => ({ name, where, origin: h + (where === '前面有同種類的一筆' ? '' : before) + origin, text: h + first + LINK('aaaaaa') + own, from: (h + first).length }));
});
/** 「沿用」那一行不見了、和上下一行對調，和名稱那一行的例外一樣；0 是和上一行，1 是和下一行。 */
const CARRIED_SWAPS: Record<string, readonly number[]> = { 比較組: [0], 只有拼字的字: [0], 三份進度的單字: [0, 1], 多音字: [1], 帶連結題的一般一筆: [0, 1], 混好幾種題型的一筆: [1] };
for (const { name, where, origin, text, from } of CARRYING) void test(`只改一個地方：沿用${name}，${where}`, () => {
  const { tried, wrong } = mistakes(text, from, readCarrying(origin));
  assert.ok(tried > 900, String(tried));
  const row = text.slice(0, from).split('\n').length - 1;
  const known = where === '單獨一篇' ? [] : [...nameLost(row), ...CARRIED_SWAPS[name].map(after => swapped(row + after))];
  assert.deepEqual([...wrong].filter(([label]) => !known.includes(label)), [], '記到別的地方');
  assert.deepEqual(known.filter(label => !wrong.has(label)), [], '已經不會記錯的例外要拿掉');
});

void test('上面的測試抓得到：拿掉「以前分開記的先停」，改一個地方就會讀成一份的樣本都有記錯的', () => {
  const caught = PLACES.filter(({ where, text, from }) => where === '單獨一篇' && mistakes(text, from, readAlone, history => ({ ...history, split: [] })).wrong.size).map(({ name }) => name);
  assert.deepEqual(caught, ['比較組', '只有拼字的字', '只挖一句的一聯詩'], '其他的要壞掉好幾個地方才會，或本來就是一份');
});

void test('題目往外退一層：存檔不補名稱與 ID，不會變成新的一筆', async () => {
  let tried = 0;
  for (const { name, text, from } of PLACES) {
    const before = parseDeck(text), rows = text.trimEnd().split('\n'), first = text.slice(0, from).split('\n').length - 1;
    const log = before.targets.flatMap(face => face.prompts.map(prompt => ({ lt: face.id!, r: 'good', v: prompt.fingerprint }) as const));
    const memory = createMemoryFiles({ [P]: text, [LOG]: log.map((entry, i) => encodeEntry(`2026-10-20T19:00:${String(i).padStart(2, '0')}.000+08:00`, entry) + '\n').join('') });
    const state = createState({ files: memory.files, device: 'PC-2c9e', build: '0.8.0+1a2b3c4', delay: 30, fillIds: true, random: () => 0, now: () => Date.parse('2026-10-24T19:00:00.000+08:00'), offset: () => 480 });
    await state.ready();
    for (const line of new Set(before.targets.flatMap(face => face.prompts.map(prompt => prompt.line)))) {
      if (line <= first || !/^ {4}-/.test(rows[line])) continue;
      const changed = rows.map((row, i) => i === line ? row.slice(4) : row).join('\n') + '\n';
      const saved = await fillText(state, memory, P, changed);
      assert.equal(saved?.replace(/^需要版本: .*\n/m, ''), changed, `${name} 第 ${String(line)} 行`);
      tried++;
    }
    await state.close();
  }
  assert.ok(tried > 20, String(tried));
});
