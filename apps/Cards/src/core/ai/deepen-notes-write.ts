import { linesOf, listTree, nameIds, parseDeck, readProperties } from '../deck/index.ts';
import type { Deck, Item, Line, Point, Target } from '../deck/index.ts';

// 新格式的加深寫回筆記（tasks/deepen-format-2.md〈3〉）：只在每一筆的最後面插入一段，寫之前讀一次，沒動到的完全相同才寫。
// 寫錯改不回來，所以這裡不修 AI 的東西：有一項不對就整次不寫，說是哪幾筆。

/** 一筆要加的。lines 的縮排從這一筆底下第一層算起；name 是換名稱（只有單字「以後再做」的字），不換是 null。was 是送出時這一筆的原文（entryText）。 */
export interface Addition { id: string; name: string | null; lines: readonly string[]; was: string }
/** changed：那一筆在這段時間改過；missing：不見了，或同一個 ID 有兩筆；verify：寫進去會弄壞東西。 */
export type AddResult = { kind: 'ready'; text: string } | { kind: 'done' } | { kind: 'not'; why: 'changed' | 'missing' | 'verify'; ids: string[] };

interface Entry { root: Item; end: number }
/** 名稱那一行最後面是這個 ID 的那一筆；沒有，或不只一筆，是 null。end 是最後一行有字的後面。 */
function entryOf(lines: readonly Line[], roots: readonly Item[], id: string): Entry | null {
  const found = roots.filter(root => nameIds(lines[root.line].raw).trailing?.id === id);
  if (found.length !== 1) return null;
  let { end } = found[0];
  while (lines[end - 1].raw.trim() === '') end--;
  return { root: found[0], end };
}
const read = (text: string): { lines: Line[]; roots: Item[] } => { const lines = linesOf(text); return { lines, roots: listTree(lines, readProperties(lines).start) }; };
const rawOf = (lines: readonly Line[], { root, end }: Entry): string => lines.slice(root.line, end).map(({ raw }) => raw).join('\n');
/** 一筆的原文，換行一律 \n、後面的空行不算；找不到是 null。 */
export function entryText(text: string, id: string): string | null {
  const { lines, roots } = read(text), entry = entryOf(lines, roots, id);
  return entry && rawOf(lines, entry);
}

/** 要插入的那幾行，縮排跟著這一筆原來的第一個子項目；檔案用 Tab 縮排的照用。 */
function blockOf(lines: readonly Line[], { root }: Entry, added: readonly string[]): string[] {
  const indentOf = (line: number): string => /^[ \t]*/.exec(lines[line].raw)![0];
  const indent = root.children.length ? indentOf(root.children[0].line) : indentOf(root.line) + '    ';
  return added.map(line => indent + (indent.includes('\t') ? line.replace(/^(?: {4})+/, spaces => '\t'.repeat(spaces.length / 4)) : line));
}
function renamed(raw: string, name: string): string | null {
  const { trailing, middle } = nameIds(raw), bullet = /^\s*(?:[-*+]|\d{1,9}[.)])[ \t]+/.exec(raw)?.[0];
  return trailing && !middle.length && bullet !== undefined ? bullet + name + raw.slice(trailing.start) : null;
}

interface Placed { addition: Addition; entry: Entry; name: string | null; block: string[] }
function place({ lines, roots }: ReturnType<typeof read>, addition: Addition): Placed | null {
  const entry = entryOf(lines, roots, addition.id);
  return entry && { addition, entry, name: addition.name === null ? null : renamed(lines[entry.root.line].raw, addition.name), block: blockOf(lines, entry, addition.lines) };
}
function insert(lines: readonly Line[], placed: readonly Placed[]): string {
  const raws = lines.map(({ raw }) => raw), eol = lines.find(line => line.eol)?.eol ?? '\n';
  for (const { entry, name, block } of placed) {
    raws[entry.root.line] = name ?? raws[entry.root.line];
    raws[entry.end - 1] = [raws[entry.end - 1], ...block].join(eol);
  }
  return raws.map((raw, i) => raw + lines[i].eol).join('');
}
/** 還沒驗過的樣子：給檢查與畫面看，不能拿去寫。找不到的那一筆不放。 */
export function draftNotes(text: string, additions: readonly Addition[]): string {
  const now = read(text);
  return insert(now.lines, additions.flatMap(addition => place(now, addition) ?? []));
}
/** 加進去的那幾行在 text 的哪裡（從 0 算，不含 to）：root 是那一筆的名稱那一行，at 是最上層的第幾項。 */
export function addedLines(text: string, { id, lines: added }: Addition): { root: number; at: number; from: number; to: number } | null {
  const { lines, roots } = read(text), entry = entryOf(lines, roots, id);
  return entry && { root: entry.root.line, at: roots.indexOf(entry.root), from: entry.end - added.length, to: entry.end };
}

/** 把 additions 寫進 text。同一批再寫一次是 done。 */
export function addToNotes(text: string, additions: readonly Addition[]): AddResult {
  const now = read(text), missing: string[] = [], changed: string[] = [], waiting: Placed[] = [];
  for (const addition of additions) {
    const placed = place(now, addition);
    if (!placed) { missing.push(addition.id); continue; }
    const { entry, name, block } = placed, raw = rawOf(now.lines, entry);
    if (`${raw}\n`.includes(`\n${block.join('\n')}\n`) && (addition.name === null || name === now.lines[entry.root.line].raw)) continue;
    if (raw !== addition.was) changed.push(addition.id); else waiting.push(placed);
  }
  if (missing.length) return { kind: 'not', why: 'missing', ids: missing };
  if (changed.length) return { kind: 'not', why: 'changed', ids: changed };
  if (!waiting.length) return { kind: 'done' };
  const good = (some: readonly Placed[]): boolean => some.every(({ addition, name }) => (addition.name === null) === (name === null)) && verified(text, insert(now.lines, some), some.map(({ addition }) => addition));
  if (good(waiting)) return { kind: 'ready', text: insert(now.lines, waiting) };
  const bad = waiting.filter(each => !good([each]));
  return { kind: 'not', why: 'verify', ids: (bad.length ? bad : waiting).map(({ addition }) => addition.id) };
}

/** 行號不算：插入之後，後面的每一行都會往下移。比較組的 key 最後也有一個（format2/faces.ts：`選項@行號`）。 */
const same = (a: unknown, b: unknown): boolean => { const plain = (value: unknown): string => JSON.stringify(value, (name, each: unknown) => name === 'line' || name === 'targetLine' ? undefined : name === 'key' && typeof each === 'string' ? each.replace(/@\d+$/, '') : each); return plain(a) === plain(b); };
/** 哪一組選項：題型換了、選項換了，原來的題目就變成另一種。 */
const kindOf = ({ kind, variants }: Target): unknown => ({ id: kind?.id, key: kind?.id === 'group' ? kind.group.key : kind?.id === 'single' ? kind.single.key : kind?.id === 'polyphone' ? kind.polyphone.optionKeys : null, variants: variants?.length });

/** 沒動到的每一筆原文與讀出來的都相同；動到的那幾筆，原來的每一份進度都還在、題目在前面照舊，而且真的多了題目、沒有新的錯誤。 */
function verified(before: string, after: string, additions: readonly Addition[]): boolean {
  const old = read(before), now = read(after), was = parseDeck(before), is = parseDeck(after);
  // 每一行都是清單的一項：空行、標題、程式碼區塊、接著寫的行都不收，才不會影響到後面。
  if (additions.some(({ lines }) => !lines.length || !lines.every(line => /^ *- \S[^\r\n]*$/.test(line)))) return false;
  if (!same(was.props, is.props) || !same(was.carries, is.carries) || old.roots.length !== now.roots.length || was.points.length !== is.points.length) return false;
  const touched = new Set(additions.map(({ id }) => id));
  const idAt = ({ lines }: typeof old, root: Item): string => nameIds(lines[root.line].raw).trailing?.id ?? '';
  const placed = ({ section, sectionIndex, later }: Item): unknown => [section, sectionIndex, later];
  const whole = ({ lines }: typeof old, root: Item): string => lines.slice(root.line, root.end).map(({ raw }) => raw).join('\n').trimEnd();
  if (!old.roots.every((root, i) => same(placed(root), placed(now.roots[i])) && idAt(old, root) === idAt(now, now.roots[i]) && (touched.has(idAt(old, root)) || whole(old, root) === whole(now, now.roots[i])))) return false;
  const errors = (deck: Deck, line: number): number => deck.problems.filter(problem => problem.targetLine === line && problem.level === 'error').length;
  return was.points.every((point, i) => {
    const next = is.points[i], addition = additions.find(({ id }) => id === point.id);
    return addition ? grown(point, next, addition.name) && errors(is, next.line) <= errors(was, point.line) : same(point, next);
  });
}
function grown(old: Point, now: Point, name: string | null): boolean {
  const had = old.prints.length > 0;
  if (now.id !== old.id || now.name !== (name ?? old.name) || (name !== null && had) || !now.ok) return false;
  if (now.prints.length <= old.prints.length || !old.prints.every((print, i) => print === now.prints[i]) || (had && !same(old.fields, now.fields))) return false;
  return old.faces.every(face => {
    const next = now.faces.find(each => each.id === face.id);
    return next !== undefined && same(kindOf(face), kindOf(next)) && face.prompts.every((prompt, i) => prompt.fingerprint === next.prompts[i]?.fingerprint);
  });
}
