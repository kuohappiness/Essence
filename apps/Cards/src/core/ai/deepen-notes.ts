import { compareValue, linesOf, listTree, readProperties, refsOf, TRAILING_ID } from '../deck/index.ts';
import type { Deck, Item, Note, Point } from '../deck/index.ts';
import type { Mastery } from '../study/index.ts';
import { counterItems, counterPrompt, readCounter } from './counter.ts';
import type { CounterFinding, CounterItem } from './counter.ts';
import { addedLines, addToNotes, draftNotes, entryText } from './deepen-notes-write.ts';
import type { Addition } from './deepen-notes-write.ts';
import { againPrompt, baseWord, content, DELETE, listed, replaced, segments, taskLines } from './lesson.ts';
import type { LessonAsk, LessonInput, LessonReplies, LessonRules, LessonStep, LessonUnread } from './lesson.ts';
import { checkNotes } from './notes-check.ts';
import { bodyLines, resolve } from './notes-draft.ts';
import { linkOf } from './draft.ts';
import { checkWords } from './words-check.ts';
import { nameOf, noteOf, readWords } from './words.ts';
import { verbForms } from './verb-forms.ts';

// 新格式的加深（tasks/deepen-format-2.md〈2〉）：和製卡同一種用法，吃到目前為止的回覆，吐下一則要問的，或檢查過、可以寫進筆記的那幾筆。
// 想通的那一種送 why＋科目＋deepen，單字那一篇送 words 加下面幾句。寫進筆記是呼叫端的事（家長按了才寫）。

/** later：還在「以後再做」、沒有題目的；carried：同樣沒有題目，但別篇已經用 `沿用` 在出題，加了會換掉它的進度，不做。其他照複習紀錄。 */
type Status = 'later' | 'carried' | Mastery;
const STATUS: Record<Status, string> = { later: '以後再做', carried: '別篇已經在出題', weak: '常錯', stable: '記穩了', unstable: '還沒記穩', unknown: '還沒記穩' };
interface Entry { id: string; name: string; status: Status; prints: number }

export interface DeepenNotesInput extends Omit<LessonInput, 'rules'> {
  rules: LessonRules & { deepen: string };
  /** 送出那一刻的這一篇；寫的時候那一筆要還是這個樣子。 */
  path: string;
  text: string;
  /** 每一份進度（鍵）記穩了沒有；沒有的當成還沒記穩。 */
  mastery: Readonly<Record<string, Mastery>>;
  /** 別篇用 `沿用` 出題的每一筆的 ID（carriedIds）。 */
  carried: readonly string[];
}
/** notices 是要家長知道的（哪一筆沒有加、哪一項沒有檢查）；remarks 是 AI 寫的備註。 */
export interface DeepenNotesDone { kind: 'done'; additions: (Addition & { label: string; status: string })[]; notices: string[]; remarks: string[] }

/** 哪幾筆已經有別篇的 `沿用` 在出題：草稿、暫停的也算，之後啟用就會出。 */
export const carriedIds = (decks: readonly { path: string; deck: Deck }[], path: string): string[] =>
  [...new Set(decks.filter(each => each.path !== path).flatMap(({ deck }) => (deck.carries ?? []).flatMap(({ id, rows }) => id && rows.length ? [id] : [])))];

/** 一筆的進度是底下每一份合起來的：全部記穩了才算，有一份常錯就算常錯。 */
function statusOf(point: Point, later: boolean, mastery: DeepenNotesInput['mastery'], carried: boolean): Status {
  if (!point.prints.length && carried) return 'carried';
  if (!point.prints.length && later) return 'later';
  const all = point.faces.map(face => face.id === null ? 'unstable' : mastery[face.id] ?? 'unstable');
  return all.includes('weak') ? 'weak' : all.length > 0 && all.every(each => each === 'stable') ? 'stable' : 'unstable';
}
/** 這一篇認得出來的每一筆：有 ID、不重複、寫法沒有問題。 */
function entriesOf({ path, text, mastery, carried, preview }: Pick<DeepenNotesInput, 'path' | 'text' | 'mastery' | 'carried' | 'preview'>): Entry[] {
  const lines = linesOf(text), later = new Set(listTree(lines, readProperties(lines).start).filter(root => root.later).map(({ line }) => line));
  return preview(path, text).points.flatMap((point): Entry[] => point.id === null || !point.ok || entryText(text, point.id) === null ? [] : [{ id: point.id, name: point.name, status: statusOf(point, later.has(point.line), mastery, carried.includes(point.id)), prints: point.prints.length }]);
}
/** 按下去會有事做嗎：沒有的話不用送出。 */
export const canDeepen = (input: Parameters<typeof entriesOf>[0], direction: string): boolean => entriesOf(input).some(({ status }) => status === 'later' || status === 'weak' || (direction.trim() !== '' && status !== 'carried'));

const WORDS = `### 這一次：加深，不是重做

孩子已經在背這一篇了。只做下面〈要做的字〉，別的字不寫，也不用交「以後再做」那一段。其他照舊，只有這幾件不同：

1. 每一個字都標 \`沿用\` 加它的代號，詞性和意思照抄。
2. **以後再做**的：寫成完整的一筆，例句、拼字都要有。
3. **常錯**的：再寫一句例句、一句拼字；原來有變化的（過去式、複數…），那一種也再寫一句。句子不能和原來的重複。先看原來的句子哪裡讓他想錯了，再換一個看得更清楚的情境。
4. 家長調整有指定的，照家長說的做；不該做的字不用交。
5. 沒有附教材時，句子都自己造，只用這個年級學過的字和文法。`;

/** AI 交回來的一筆。at 之後改用 entry 認；lines 的縮排從這一筆底下第一層算起。wrong 是讀的時候就看得出來的問題。 */
interface Made { entry: Entry | null; label: string; lines: string[]; name: string | null; wrong: string[] }

/** 一項與底下的，一行一項：接著寫的行併成一行，AI 自己寫的 ID 拿掉。 */
const flat = ({ text, children = [] }: Note, depth = 0): string[] => [`${'    '.repeat(depth)}- ${text.replace(/\s*\n\s*/g, ' ').replace(TRAILING_ID, '')}`, ...children.flatMap(child => flat(child, depth + 1))];

/** 有一邊讀不成比對值的（名稱裡有沒關的符號），要一字不差才算。 */
const same = (a: string, b: string): boolean => a === b || (compareValue(a) !== null && compareValue(a) === compareValue(b));
/** 讀不到、不屬於哪一筆的行：當成一筆錯的，退回一次，還在就告訴家長。 */
const unreadable = (lines: readonly string[]): Made[] => lines.length ? [{ entry: null, label: lines[0], lines: [], name: null, wrong: [`有 ${String(lines.length)} 行不在任何一筆底下，沒有用到；每一筆的第一行照例子寫`] }] : [];
/** 整段又包了一層程式碼區塊的拿掉。 */
const unfenced = (segment: string): string => /^(`{3,}|~{3,})[^\n]*\n([^]*)\n\1$/.exec(segment.trim())?.[2] ?? segment;

/** 第一行 `代號 名稱` 是哪一筆；連任務資料的狀況一起抄的拿掉。代號和名稱對不上的，可能是抄錯代號：不猜。 */
const COPIED = new RegExp(`　(${[...new Set(Object.values(STATUS))].join('|')})$`);
function entryFor(first: string, entries: readonly Entry[]): { entry: Entry | null; wrong: string[] } {
  const plain = first.replace(TRAILING_ID, '').replace(COPIED, ''), id = TRAILING_ID.exec(first)?.[1], [head, ...rest] = plain.split(/\s+/), byId = entries.find(each => each.id === head.replace(/^\^/, ''));
  const byName = entries.find(each => each.id === id && same(each.name, plain)) ?? entries.find(({ name }) => same(name, plain));
  const entry = byId && (!rest.length || same(byId.name, rest.join(' '))) ? byId : byName ?? byId ?? null;
  if (!entry) return { entry, wrong: ['任務資料沒有這一筆；第一行照抄那一筆的代號和名稱'] };
  return { entry, wrong: entry === byId && rest.length && !same(entry.name, rest.join(' ')) ? [`代號 ${entry.id} 是「${entry.name}」，這裡寫的是「${rest.join(' ')}」；看是哪一筆，代號和名稱都照抄`] : [] };
}

function readNotes(segment: string, entries: readonly Entry[], known: DeepenNotesInput['known']): Made[] {
  const lines = linesOf(bodyLines(segment).join('\n')), roots = listTree(lines, 0);
  const stray = lines.flatMap(({ raw }, at) => raw.trim() && !/^#{1,6}\s/.test(raw) && !roots.some(root => root.line <= at && at < root.end) ? [raw.trim()] : []);
  return [...roots.map((root: Item): Made => {
    const first = root.text.split('\n')[0].trim(), { entry, wrong } = entryFor(first, entries);
    const made: Made = { entry, label: entry?.name ?? first, lines: root.children.flatMap(child => flat(child)), name: null, wrong };
    if (!entry) return made;
    // 連結的名稱或代號換成連得過去的寫法；換不到的退回去改。
    const text = [`- ${entry.name}`, ...made.lines.map(line => `    ${line}`)].join('\n').split('\n');
    for (const ref of refsOf(text.join('\n'))) {
      const { found, note } = resolve(ref, entry.id, [], known);
      if (note !== null) made.wrong.push(note);
      if (found) made.lines[ref.line - 1] = (text[ref.line].slice(0, ref.from) + linkOf(found.id, found) + text[ref.line].slice(ref.to)).slice(4);
    }
    return made;
  }), ...unreadable(stray)];
}
function readWordNotes(segment: string, entries: readonly Entry[], known: DeepenNotesInput['known']): Made[] {
  const { words, issues } = readWords(segment), problems = [...issues, ...checkWords(words)];
  const wordIn = (name: string): string => baseWord(name.split('｜')[0]);
  const meaningIn = (name: string): string => name.split('｜')[1] ?? /（([^（）]*)）\s*$/.exec(name)?.[1] ?? '';
  return [...words.map((word, i): Made => {
    const own = entries.filter(({ name }) => wordIn(name) === baseWord(word.word)), byId = entries.find(({ id }) => id === word.carry), entry = byId ?? own.find(({ status }) => status !== 'stable') ?? null;
    const later = entry?.status === 'later', forms = later ? verbForms(word.word, word.pos) : null, meaning = `${word.pos} ${word.meaning}`;
    const again = own.some(each => each !== entry) || known.some(each => each.word !== null && each.id !== entry?.id && baseWord(each.word) === baseWord(word.word));
    // 代號抄錯的話，會改到別的字：字要一樣；這一篇有好幾筆同一個字時，意思也要一樣。
    const copied = !entry || (own.includes(entry) && (own.length < 2 || !meaningIn(entry.name) || [meaning, word.meaning].some(each => same(meaningIn(entry.name), each))));
    return {
      entry, label: entry?.name ?? word.word, name: later ? nameOf(word, again) : null, lines: [...forms === null ? [] : [`- 動詞變化：${forms}`], ...word.rows.flatMap(row => flat(noteOf(row)))],
      wrong: [
        ...entry ? [] : ['〈要做的字〉沒有這個字；標 `沿用` 加它的代號'], ...copied ? [] : [`代號 ${entry.id} 是「${entry.name}」，這裡寫的是「${word.word}｜${word.pos}｜${word.meaning}」；看是哪一筆，代號、字、詞性和意思都照抄`],
        ...problems.filter(({ line }) => line >= word.line && line < (words[i + 1]?.line ?? Infinity)).map(({ message }) => message),
      ],
    };
  }), ...unreadable(issues.filter(({ line }) => line < (words[0]?.line ?? Infinity)).map(({ line }) => segment.split('\n')[line].trim()))];
}

/** 問題。stop 是沒改好就不能加的；at 是第幾筆（從 0 算）。 */
interface Issue { at: number; stop: boolean; message: string }

/** 下一步要做什麼。input 每次都要一樣（known、mastery、text 照開始那一刻的），回覆才對得上。 */
export function nextDeepenNotes(input: DeepenNotesInput, replies: LessonReplies): LessonAsk | DeepenNotesDone | LessonUnread {
  const { text, path, rules, form, known } = input, base = input.preview(path, text), entries = entriesOf(input), words = base.props.selfPaced === true;
  const material = form.material.trim() !== '', source = material ? '教材' : '這一篇筆記';
  const steps: { make: LessonStep; again: LessonStep; segment: string } = words ? { make: 'words', again: 'words-again', segment: '單字' } : { make: 'why', again: 'why-again', segment: '加深' };
  const ask = (step: LessonStep, worker: LessonAsk['worker'], messages: LessonAsk['messages'], optional: boolean): LessonAsk => ({ kind: 'ask', step, worker, messages, material: worker !== 'counter' && worker !== 'questions' && material, optional });
  // 單字和製卡一樣用省一點的：寫單字的、只有題目的反例。
  const maker = words ? 'words' : 'make', finder = words ? 'questions' : 'counter';

  // 1. 做
  const wanted = ({ status }: Entry): boolean => status === 'later' || status === 'weak' || (form.adjust.trim() !== '' && status !== 'carried');
  const lines = linesOf(text), body = lines.slice(readProperties(lines).start).map(({ raw }) => raw).join('\n').trim(), here = new Set(entries.map(({ id }) => id));
  const row = ({ id, name, status }: Entry): string => `- ${id} ${name}　${STATUS[status]}`;
  const task = taskLines(input, material ? undefined : '沒有，看下面的筆記').join('\n');
  const prompt = [
    ...words ? [rules.words.trim(), task, WORDS] : [rules.why.trim(), rules.english.trim(), rules.deepen.trim(), [task, ...form.pick === false ? ['- 不寫 `選項`、`比較`、`排序`，改成一般的題目。'] : []].join('\n')],
    [
      ...words ? listed('要做的字', entries.filter(wanted).map(row)) : [...listed('每一筆現在的狀況', entries.map(row)), ...listed('學過的知識點', known.filter(each => each.word === null && !here.has(each.id)).map(({ id, name }) => `- ${id} ${name}`))],
      '', '### 現在的筆記', '', '````markdown', body, '````',
    ].join('\n').trim(),
  ].join('\n\n') + '\n';
  const first = replies[steps.make];
  if (first === undefined || first === null) return ask(steps.make, maker, [{ role: 'user', text: prompt }], false);
  const parts = segments(first);
  if (!parts.has(steps.segment)) return { kind: 'unread', step: steps.make, message: `回覆少了「${steps.segment}」那一段` };
  const read = (segment: string): Made[] => { const own = content(unfenced(segment)); return /^無?[。.]?$/.test(own) ? [] : words ? readWordNotes(own, entries, known) : readNotes(own, entries, known); };
  if (first.split('\n').filter(line => line.trim() === `<<<${steps.segment}>>>`).length > 1) return { kind: 'unread', step: steps.make, message: `回覆有兩段「${steps.segment}」` };
  let made = read(parts.get(steps.segment)!);

  // 2. 檢查：暫時加進去，看讀起來有什麼問題。
  const was = new Map(base.points.map(point => [point.id, point])), before = new Set(checkNotes(text, base).map(({ entry, message }) => `${entry ?? ''}｜${message}`));
  const check = (): { issues: Issue[]; additions: Map<number, Addition>; draft: string; deck: Deck; places: Map<number, NonNullable<ReturnType<typeof addedLines>>> } => {
    const issues = made.flatMap(({ wrong }, at) => wrong.map((message): Issue => ({ at, stop: true, message }))), additions = new Map<number, Addition>();
    for (const [at, { entry, lines: added, name }] of made.entries()) {
      if (!entry) continue;
      if (made.findIndex(each => each.entry === entry) < at) issues.push({ at, stop: true, message: '同一筆交了兩次，合成一次' });
      else if (!wanted(entry)) issues.push({ at, stop: true, message: `這一筆${STATUS[entry.status]}，這次不用加；底下寫「刪掉」` });
      else if (!added.length) issues.push({ at, stop: true, message: '底下沒有要加的' });
      else additions.set(at, { id: entry.id, name, lines: added, was: entryText(text, entry.id)! });
    }
    const draft = draftNotes(text, [...additions.values()]), deck = input.preview(path, draft), places = new Map([...additions].map(([at, addition]) => [at, addedLines(draft, addition)!]));
    const shown = draft.split(/\r\n|\n|\r/), found = checkNotes(draft, deck);
    for (const [at, addition] of additions) {
      const { root, from, to } = places.get(at)!, point = deck.points.find(({ id }) => id === addition.id), old = was.get(addition.id);
      for (const { line, entry, wrong, message } of found) {
        if (line >= from && line < to) issues.push({ at, stop: wrong, message: `「${shown[line].trim()}」${message}` });
        else if (line >= root && line < to && !before.has(`${entry ?? ''}｜${message}`)) issues.push({ at, stop: wrong, message });
      }
      if (old && point?.prints.slice(old.prints.length).some(print => old.prints.includes(print))) issues.push({ at, stop: true, message: '有一題和原來的題目一樣，換一句' });
      // 單字的例句照樣可以加；想通的那一種，已經有題目的只能加題目。
      const asked = new Set(point?.faces.flatMap(({ prompts }) => prompts.map(({ line }) => line)));
      if (!words && old && old.prints.length > 0 && addition.lines.some((line, i) => line.startsWith('- ') && !asked.has(from + i))) issues.push({ at, stop: true, message: '這一筆已經有題目，只能加題目；拿掉說明、出處、連結與「選項」那一行，要孩子回答的地方寫成 ==答案==' });
    }
    const result = addToNotes(text, [...additions.values()]);
    if (result.kind === 'not') for (const [at, { id }] of additions) if (result.ids.includes(id) && !issues.some(issue => issue.at === at && issue.stop)) issues.push({ at, stop: true, message: '照這樣加，原來的題目會變；照這一筆原來的寫法，只加新的題目' });
    return { issues, additions, draft, deck, places };
  };
  let now = check();
  const itemsOf = (only?: (id: string) => boolean): CounterItem[] => {
    const { draft, deck, additions, places } = now, ids = new Map([...additions].map(([at, { id }]) => [places.get(at)!.at, id]));
    return counterItems([{ text: draft, deck }], only && ((_, at) => { const id = ids.get(at); return id !== undefined && only(id); }), line => [...places.values()].some(({ from, to }) => line >= from && line < to));
  };
  const idOf = ({ at }: CounterItem, places: ReturnType<typeof check>['places'], additions: ReturnType<typeof check>['additions']): string => additions.get([...places].find(([, place]) => place.at === at)![0])!.id;
  const items = itemsOf();
  if (items.length && replies.counter === undefined) return ask('counter', finder, [{ role: 'user', text: counterPrompt(rules.counter, items) }], true);
  const counter = readCounter(replies.counter ?? '', items), pointed = counter.findings.map(finding => ({ ...finding, id: idOf(finding.item, now.places, now.additions) }));

  // 3. 退回一次
  const fixes = [...now.issues, ...pointed.map(({ id, message }) => ({ at: made.findIndex(({ entry }) => entry?.id === id), message }))];
  if (fixes.length && replies[steps.again] === undefined) {
    return ask(steps.again, maker, [{ role: 'user', text: prompt }, { role: 'assistant', text: first }, { role: 'user', text: againPrompt(fixes, at => made[at].label, false, source) }], true);
  }
  const rewritten = new Set<string>();
  const again = replies[steps.again];
  if (again) {
    const found = segments(again), swaps = replaced(found);
    const take = (segment: string): Made[] => { const next = read(segment); for (const { entry } of next) if (entry) rewritten.add(entry.id); return next; };
    made = [...made.flatMap((each, at) => { const swap = swaps.get(at); return swap === undefined ? [each] : DELETE.test(swap) ? [] : take(swap); }), ...take(found.get('新增') ?? '無')];
    now = check();
  }
  // 說明被推翻、重寫過的，再請它看一次。
  const overturned = pointed.filter(each => each.overturned), redo = new Set(overturned.map(({ id }) => id).filter(id => rewritten.has(id)));
  const second = redo.size ? itemsOf(id => redo.has(id)) : [];
  if (second.length && replies['counter-again'] === undefined) return ask('counter-again', 'counter', [{ role: 'user', text: counterPrompt(rules.counter, second) }], true);
  const last = readCounter(replies['counter-again'] ?? '', second);

  // 4. 還有錯的那一筆不加
  const drop = new Map<string, string>(), notices = entries.filter(({ status }) => status === 'carried').map(({ name }) => `「${name}」別篇已經用「沿用」在出題，這次不做，免得孩子的進度接不上`), labelOf = (id: string): string => entries.find(each => each.id === id)!.name;
  const judge = (id: string, { unsure, message }: CounterFinding): void => { if (unsure) notices.push(`「${labelOf(id)}」的說明可能有錯。${message}`); else drop.set(id, message); };
  const still = (id: string): boolean => [...now.additions.values()].some(addition => addition.id === id);
  for (const each of overturned) if (!rewritten.has(each.id) && still(each.id)) judge(each.id, each);
  for (const each of last.findings) if (each.overturned) judge(idOf(each.item, now.places, now.additions), each);
  for (const [at, { entry, label }] of made.entries()) {
    const mine = now.issues.filter(issue => issue.at === at), stop = mine.find(issue => issue.stop);
    if (stop && entry && now.additions.has(at)) drop.set(entry.id, stop.message);
    else if (stop) notices.push(`「${label}」沒有加：${stop.message}`);
    else for (const { message } of mine) notices.push(`「${label}」：${message}`);
  }
  for (const [id, message] of drop) notices.push(`「${labelOf(id)}」沒有加：${message}`);
  if (items.length && !replies.counter) notices.push('反例，這一項沒有檢查');
  const missed = (replies.counter ? counter.missed.length : 0) + last.missed.length;
  if (missed) notices.push(`有 ${String(missed)} 個說明或題目沒有檢查到反例`);
  const additions = [...now.additions.values()].filter(({ id }) => !drop.has(id)).map(addition => { const { name, status } = entries.find(({ id }) => id === addition.id)!; return { ...addition, label: name, status: STATUS[status] }; });
  return { kind: 'done', additions, notices, remarks: content(parts.get('備註')).split('\n').map(line => line.trim().replace(/^[-*+]\s+/, '')).filter(Boolean) };
}
