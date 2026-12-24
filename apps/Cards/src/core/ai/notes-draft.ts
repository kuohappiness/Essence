import { compareValue, frontmatterLines, linesOf, listTree, nameIds, parseDeck, refsOf, removeMiddle, splitUnit } from '../deck/index.ts';
import type { Deck, Point, Ref } from '../deck/index.ts';
import { FORMAT2_NEEDS } from '../version/index.ts';
import { deckFolder, freeName, linkOf, properties, propsMatch, snapshotAt, withCode } from './draft.ts';
import type { PlannedDraft } from './draft.ts';
import { sha256Hex } from './prompt.ts';
import type { CardForm, PromptSubject } from './prompt.ts';
import { safeFileName } from './reply.ts';

// 格式 2 的草稿（syntax.md §12-11、tasks/english-cards-v2.md PR 3）：AI 交回的筆記加上屬性與 ID，連結與 `沿用` 的名稱換成 ID。
// 只改要改的那幾行，其他的字照 AI 寫的。都在記憶體裡做；寫檔照舊由 publish 做，兩種格式同一條路。

/** 一篇：title 是篇名的最後一段（`單字`、`文法`），body 是整理後的筆記。 */
export interface NotesPiece { title: string; body: string; selfPaced: boolean }
/** 指得到的一筆：word 是英文單字 `｜` 左邊的字（含括號），不是單字是 null。 */
export interface KnownPoint { id: string; name: string; word: string | null; path: string }
/** 名稱沒換成 ID 的一行（待確認）：照原文留著，題目照出。path 是草稿的哪一篇，line 從 0 算。 */
interface WaitingRef { path: string; line: number; message: string }
export interface NotesDraft extends PlannedDraft { waiting: WaitingRef[] }

const wordOf = (point: Point): string | null => point.faces.find(face => face.direction === 'en-zh')?.pairKey ?? null;
const knownOf = (path: string, points: readonly Point[]): KnownPoint[] => points.flatMap(point => point.id === null ? [] : [{ id: point.id, name: point.name, word: wordOf(point), path }]);
/** 格式 2 的卡組裡連得到的每一筆（舊格式的還不能沿用、不能連，§12-7、§12-8）。decks 是讀得懂的卡組；skip 是不能用的 ID（重複的）。 */
export function knownPoints(decks: readonly { path: string; deck: Deck }[], skip: ReadonlySet<string> = new Set()): KnownPoint[] {
  return decks.filter(({ deck }) => deck.props.format === 2).flatMap(({ path, deck }) => knownOf(path, deck.points)).filter(({ id }) => !skip.has(id));
}

const same = (a: string, b: string): boolean => { const value = compareValue(a); return value !== null && value === compareValue(b); };
const withoutMeaning = (word: string): string => word.replace(/\s*[（(][^（）()]*[）)]\s*$/, '');

/** 這一行指的是哪一筆；note 是要家長確認的事。先比整個名稱，比不到才看第一個詞是不是已有的 ID。 */
export function resolve(ref: Ref, self: string | null, drafted: readonly KnownPoint[], known: readonly KnownPoint[]): { found: KnownPoint | null; note: string | null } {
  const byId = (id: string): KnownPoint | undefined => known.find(each => each.id === id);
  const written = ref.id || null;
  // `沿用` 是以前那一筆，不會是這次新寫的。
  const named = written === null ? [...ref.carry ? [] : drafted, ...known].filter(each => same(ref.body, each.name) || (each.word !== null && same(ref.body, each.word))) : [];
  if (named.length > 1) return { found: null, note: `「${ref.body}」有 ${String(named.length)} 筆同名的，不知道是哪一筆` };
  if (named.length === 1) return named[0].id === self ? { found: null, note: `「${ref.body}」連到自己` } : { found: named[0], note: null };
  // AI 自己寫成連結的，`|` 後面的名稱一樣要核對。
  const [, first, rest] = written === null ? /^\^?([a-z0-9]{6})(?:[ \t　]+(.*))?$/.exec(ref.body) ?? [] : [null, written, /\|([^\]]*)\]\]/.exec(ref.body)?.[1]];
  const found = first ? byId(first) : undefined;
  if (!found) return { found: null, note: `找不到「${ref.body}」這一筆` };
  const agrees = !rest || same(rest, found.name) || (found.word !== null && (same(rest, found.word) || same(rest, withoutMeaning(found.word))));
  return { found, note: agrees ? null : `代號 ${found.id} 是「${found.name}」，AI 寫的是「${rest}」` };
}

/** 拿掉 AI 寫的屬性區（`格式`、`需要版本` 都由程式寫）與頭尾的空行。整理過的再整理一次不變。 */
export function bodyLines(body: string): string[] {
  const lines = linesOf(body.replace(/^﻿/, '')), first = lines.findIndex(line => line.raw.trim() !== '');
  const kept = lines.slice(Math.max(first, 0)), bounds = frontmatterLines(kept);
  return kept.slice(bounds === null || bounds === 'unclosed' ? 0 : bounds.close + 1).map(line => line.raw).join('\n').replace(/^(?:[ \t]*\n)+|\s+$/g, '').split('\n');
}

/**
 * 做出每一篇卡組與快照的全文。next 給一個新的 ID、taken 是整個 vault 現在的檔名，都和 planDraft 相同；known 是 knownPoints，
 * checklist 是必學清單（只存進快照）。同樣的輸入、同樣的 ID，做出來一字不差。
 */
export function planNotes(pieces: readonly NotesPiece[], form: CardForm, subject: PromptSubject, known: readonly KnownPoint[],
  next: () => string, taken: Set<string>, date: string, code: string | null = null, checklist = ''): NotesDraft {
  const edits: string[] = [], waiting: WaitingRef[] = [];
  // 沒有課本的單元整串是編號（syntax.md §12-10），所以不用舊格式的 titlePrefix。
  const prefix = subject.subject === null ? form.unit.trim() : `${form.term.trim()}${subject.subject} ${splitUnit(form.unit, true).code}`;
  const drafts = pieces.map(({ title, body, selfPaced }) => {
    const base = withCode(safeFileName(`${prefix} ${title}`), code), path = `${deckFolder(form, subject)}/${freeName(base, taken)}.md`;
    const head = properties(form, subject, null, { 格式: 2, ...selfPaced ? { 新卡: '自己背' } : {}, 需要版本: FORMAT2_NEEDS }) + '\n';
    const start = head.split('\n').length - 1, lines = (head + bodyLines(body).join('\n') + '\n').split('\n');
    // AI 自己寫的 ID：每一筆第一行的拿掉。
    for (const { line } of listTree(linesOf(lines.join('\n')), start)) {
      const { trailing, middle } = nameIds(lines[line]);
      if (!trailing && !middle.length) continue;
      edits.push(`${title} 第 ${String(line - start + 1)} 行 拿掉 ${[...middle, ...trailing ? [trailing] : []].map(each => '^' + each.id).join('、')}`);
      lines[line] = removeMiddle(trailing ? lines[line].slice(0, trailing.start) : lines[line], middle);
    }
    // 沒寫名稱、直接寫題目的，由一般的存檔補名稱與 ID（和舊格式的草稿一樣）；少縮了一層的不補。
    const points = parseDeck(lines.join('\n')).points.filter(point => !point.implicit && !point.noId);
    const ids = points.map(({ line }) => { const id = next(); lines[line] = `${lines[line].trimEnd()} ^${id}`; return id; });
    return { title, base, path, selfPaced, start, lines, ids };
  });
  const parsed = drafts.map(({ path, lines }) => knownOf(path, parseDeck(lines.join('\n')).points)), drafted = parsed.flat();

  const decks = drafts.map(({ title, base, path, selfPaced, start, lines, ids }, at) => {
    const before = parseDeck(lines.join('\n'));
    for (const ref of refsOf(lines.join('\n'))) {
      const self = before.points.find(point => point.line === ref.root)?.id ?? null;
      const { found, note } = resolve(ref, self, drafted, known);
      if (note !== null) waiting.push({ path, line: ref.line, message: note });
      // 換好的連結看不出 AI 原本寫的是別的名稱，所以也記進會存下來的程式改動；沒換的重新讀就看得出來。
      if (found && note !== null) edits.push(`${title} 第 ${String(ref.line - start + 1)} 行 ${note}`);
      if (found) lines[ref.line] = lines[ref.line].slice(0, ref.from) + linkOf(found.id, found) + lines[ref.line].slice(ref.to);
    }
    const text = lines.join('\n'), { props, points } = parseDeck(text);
    // 寫之前先讀回來核對（和 planDraft 一樣）：屬性是要寫的，換了連結之後每一筆的名稱、ID 與題數都沒變。
    const shape = (each: readonly Point[]): string => JSON.stringify(each.map(point => [point.id, point.name, point.prints.length]));
    if (!propsMatch(props, form, subject) || props.format !== 2 || props.need !== FORMAT2_NEEDS || (props.selfPaced === true) !== selfPaced
      || shape(points) !== shape(before.points) || JSON.stringify(parsed[at].map(({ id }) => id)) !== JSON.stringify(ids)) throw Error(`做出來的卡組讀回來和要寫的不同：${title}`);
    return { path, base, text, sha256: sha256Hex(text), ids };
  });
  const bodies = decks.map(({ base, text }) => `# ${base}\n\n${text.slice(text.indexOf('\n---\n') + 5).trim()}`);
  return { decks, snapshotBody: [...checklist.trim() ? [`# 必學清單\n\n${checklist.trim()}`] : [], ...bodies].join('\n\n') + '\n', ...snapshotAt(form, subject, taken, date, code), edits, waiting };
}
