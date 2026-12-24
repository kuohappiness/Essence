import type { FieldRules } from '../fields.ts';
import { fingerprint } from '../fingerprint.ts';
import { markdownOf, questionSyntax, rawItem, stripId } from '../markdown.ts';
import type { Item, Line } from '../markdown.ts';
import type { ProblemCode } from '../types.ts';
import { DATA, hasAnswer, isBrokenChoices, noteLine, openingOf } from './lines.ts';
import type { LinkWord, QuestionWord } from './lines.ts';

// 收一筆底下的每一行（syntax.md §12-4）：哪些是題目、選項、說明，各帶什麼。算哪一份、對不對由 judge.ts 判斷，因為 `沿用` 底下的題目要看原來那一筆。

/** 標問題：at 是寫錯的那一行。 */
export type Report = (at: { line: number }, code: ProblemCode, message: string, level?: 'error' | 'hint') => void;
const isData = (text: string): boolean => openingOf(text).kind === 'data';
/** 資料欄位在格式 2 的讀法：多了份量，同一行用 `｜`（或後面是欄位名稱的半形 `|`）接，名稱可以加粗。 */
export const FIELDS: FieldRules = { names: DATA, starts: isData, separator: /｜|\|(?=\s*(?:\*\*)?\s*(?:出處|份量|狀態|備註|錯題補強|類型|重要性)\s*(?:\*\*)?\s*[：:])/, bold: true };

/** 一行 `選項`、`比較`：nested 是換行接著寫、或底下還有子項目（選項要寫在同一行）。 */
export interface ChoiceLine { line: number; body: string; nested: boolean }
/** 收好的一題，還沒判斷算哪一份。colon 小於 0 是沒有 `::`；own 是寫在這一題底下的選項行；text 是那一行的原文（沒有開頭詞時看是不是打錯）。 */
export interface Row {
  line: number;
  text: string;
  word: QuestionWord | null;
  body: string;
  colon: number;
  blanks: { start: number; end: number }[];
  question: string;
  answer: string;
  /** 答案寫在下一層。 */
  stacked: boolean;
  extras: string[];
  own: readonly ChoiceLine[];
  linked: boolean;
  print: string;
}
interface ChoiceRow extends ChoiceLine { compare: boolean }
/** notes 是整筆的說明：`為什麼` 放最上面，其他照筆記的順序（§12-4）；links 是連結那幾行。 */
export interface Rows { rows: Row[]; choices: ChoiceRow[]; links: { line: number }[]; notes: string[] }

/** 連結那一行連到的 ID（§12-7）：只認 `#^ID`，沒有是空字串；不看另一端存不存在。 */
export const linkedId = (body: string): string => /\[\[[^\]|]*#\^([A-Za-z0-9-]+)/.exec(body)?.[1] ?? '';

/** root 是最上層的一項；implicit 是沒寫名稱、直接寫題目，它自己就是一題。stop 是整筆不出。 */
export function collectRows(lines: readonly Line[], root: Item, implicit: boolean, { report, stop }: { report: Report; stop: (at: { line: number }, message: string) => void }): Rows {
  const rows: Row[] = [], choices: ChoiceRow[] = [], links: { line: number }[] = [], notes: string[] = [];
  const text = (node: Item): string => markdownOf(lines, node, isData);
  const choiceLine = (node: Item, body: string): ChoiceLine => ({ line: node.line, body, nested: node.text.includes('\n') || node.children.some(child => !isData(child.text)) });

  /** 縮太多的題目：題目、說明底下又有一行有答案，照文字顯示、不出題（§12-4）。只跟著一題的那幾種不算。 */
  const tooDeep = (nodes: readonly Item[]): void => {
    for (const node of nodes) {
      const body = stripId(node.text).text, opening = openingOf(body);
      if (opening.kind !== 'below' && opening.kind !== 'options' && opening.kind !== 'compare' && opening.kind !== 'data' && hasAnswer(opening.body)) report(node, 'row-note', '這一行縮太多，不會出題；是題目的話，往外移到和其他題目同一層');
      tooDeep(node.children);
    }
  };
  /** 選項行放錯地方（§12-5）：只有題目底下直接的那一層、和題目同一層的才算。 */
  const strayOptions = (nodes: readonly Item[]): void => {
    for (const node of nodes) {
      if (openingOf(stripId(node.text).text).kind === 'options') report(node, 'row-ignored', '「選項」寫在這裡不算：要和題目同一層，或直接寫在那一題底下', 'error');
      strayOptions(node.children);
    }
  };
  function addNote(node: Item, note: string): void {
    notes.push(note);
    tooDeep(node.children);
    strayOptions(node.children);
  }
  function addQuestion(node: Item, link: { word: LinkWord; id: string } | null): void {
    const { word, body } = openingOf(stripId(node.text).text) as { word: QuestionWord | null; body: string };
    const { colon, blanks } = questionSyntax(body);
    const extras: string[] = [], own: ChoiceLine[] = [], below: Item[] = [];
    let answer = colon >= 0 ? body.slice(colon + 2).trim() : '';
    const stacked = colon >= 0 && !answer;
    for (const child of node.children) {
      const childText = stripId(child.text).text, opening = openingOf(childText);
      if (opening.kind === 'data') continue;
      if (opening.kind === 'options') { own.push(choiceLine(child, opening.body)); strayOptions(child.children); continue; }
      strayOptions(child.children);
      if (opening.kind === 'below') {
        if (opening.word === '另一種排法' && word === '排序') extras.push(noteLine('另一種排法', openingOf(rawItem(lines, child)).body));
        else if (opening.word === '另一種排法') { report(child, 'order-alt-invalid', '另一種排法只有「排序」的題目底下認得，這裡照文字顯示'); extras.push(text(child)); }
        else extras.push(noteLine(opening.word, openingOf(text(child)).body));
        tooDeep(child.children);
      } else if (stacked) below.push(child);
      else { extras.push(text(child)); tooDeep([child]); }
    }
    if (stacked) answer = below.map(text).filter(Boolean).join('\n');
    const question = colon >= 0 ? body.slice(0, colon).trim() : '';
    const print = colon >= 0 ? fingerprint(question, answer, link ?? undefined) : fingerprint(body, '', link ?? undefined);
    rows.push({ line: node.line, text: node.text, word, body, colon, blanks, question, answer, stacked, extras, own, linked: link !== null, print });
  }
  function addRow(node: Item): void {
    const opening = openingOf(stripId(node.text).text);
    switch (opening.kind) {
      case 'data': return;
      case 'options': case 'compare': choices.push({ ...choiceLine(node, opening.body), compare: opening.kind === 'compare' }); strayOptions(node.children); return;
      case 'link': {
        const link = { word: opening.word, id: linkedId(opening.body) };
        links.push({ line: node.line });
        for (const child of node.children) {
          const each = openingOf(stripId(child.text).text);
          if (each.kind === 'question' || (each.kind === null && hasAnswer(each.body))) addQuestion(child, link);
          else { tooDeep(child.children); strayOptions([child]); }
        }
        return;
      }
      case 'note':
        if (questionSyntax(opening.body).colon >= 0) report(node, 'row-note', `「${opening.word}」是說明，這一行有 :: 也不會出題；要出題就拿掉開頭的「${opening.word}：」`);
        addNote(node, noteLine(opening.word, openingOf(text(node)).body));
        return;
      case 'below':
        if (opening.word === '另一種排法') report(node, 'order-alt-invalid', '另一種排法要縮到那一題底下，當那一題的子項目；寫在這裡不算對的順序');
        addNote(node, noteLine(opening.word, openingOf(text(node)).body));
        return;
      case 'question': addQuestion(node, null); return;
      case null:
        if (hasAnswer(opening.body)) addQuestion(node, null);
        else addNote(node, text(node));
    }
  }
  /** 分不出是哪一種選項行的、`比較` 沒有和題目同一層的：寫在哪一層都一樣，整筆不出（§12-4、§12-5）。 */
  const findBroken = (nodes: readonly Item[], depth: number): void => {
    for (const node of nodes) {
      const body = stripId(node.text).text;
      if (isBrokenChoices(body)) stop(node, '這一行像是「選項」或「比較」打錯了，分不出是哪一種，整筆先不出；改成「選項：」或「比較：」');
      else if (depth > 1 && openingOf(body).kind === 'compare') stop(node, '「比較」要和題目同一層，寫在這裡整筆先不出');
      findBroken(node.children, depth + 1);
    }
  };

  findBroken(root.children, 1);
  if (implicit) addQuestion(root, null);
  else for (const child of root.children) addRow(child);
  const why = (note: string): boolean => note.startsWith('為什麼：');
  return { rows, choices, links, notes: [...notes.filter(why), ...notes.filter(note => !why(note))] };
}
