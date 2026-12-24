import { createFieldReader, defaultFields } from '../fields.ts';
import { stripId } from '../markdown.ts';
import type { Item, Line } from '../markdown.ts';
import { hasOutside } from '../sources.ts';
import type { Carry, DeckProps, Problem, TargetLayout } from '../types.ts';
import { COLON, noteLine, shownLead } from './lines.ts';
import { collectRows, FIELDS, linkedId } from './rows.ts';
import type { Report } from './rows.ts';

// `沿用` 的一項（syntax.md §12-8）：不是新的一筆，沒有自己的 ID（被舊版補了也不看）。這裡只收它寫了什麼；
// 題目算原來那一筆的哪一份、原來那一筆在不在，要看整個 vault，由 relate.ts 判斷。

const CARRY = new RegExp(`^\\s*(?:\\*\\*\\s*沿用\\s*(?:\\*\\*\\s*${COLON}|${COLON}\\s*\\*\\*)|沿用\\s*${COLON})\\s*`);
export const isCarry = (root: Item): boolean => CARRY.test(shownLead(root.text));
/** `沿用：` 後面的內容；不是沿用那一行的是 null。 */
export function carryBody(text: string): string | null {
  const shown = shownLead(text), match = CARRY.exec(shown);
  return match && shown.slice(match[0].length);
}

export function readCarry(lines: readonly Line[], root: Item, props: DeckProps, { problems, layouts }: { problems: Problem[]; layouts: Map<number, TargetLayout> | null }): Carry {
  let ok = true;
  const report: Report = (at, code, message, level = 'hint') => { problems.push({ line: at.line, targetLine: root.line, level, code, message }); };
  const stop = (at: { line: number }, message: string): void => { ok = false; report(at, 'entry-invalid', message, 'error'); };
  const fields = defaultFields(), reader = createFieldReader(fields, report, { rules: FIELDS });
  for (const child of root.children) reader.read(child);
  layouts?.set(root.line, reader.layout(props, root.end));
  const { rows, choices, links, notes } = collectRows(lines, root, false, { report, stop });

  if (fields.paused || fields.statusInvalid) report(root, 'row-note', '「沿用」底下的「狀態」不採用：要停就停原來那一筆，或這一篇');
  if (hasOutside(fields.sources, props)) stop(root, '「沿用」的出處不能寫「課外：」，底下的題目先不出；超出範圍的在「以後再做」底下另外寫一筆，用「要先會」連回來');
  for (const row of choices) report(row, 'row-ignored', `「沿用」底下不寫「${row.compare ? '比較' : '選項'}」，這一行不採用；要改就改原來那一筆`, 'error');
  for (const row of links) report(row, 'row-ignored', '「沿用」底下不寫連結，這一行和它底下的題目不採用；要改就改原來那一筆', 'error');
  const name = (carryBody(stripId(root.text).text) ?? '').split('\n')[0].trim();
  // 排序的題目把「另一種排法」那幾行當成對的順序；寫在這一層的不算（rows.ts 提示過），不接到排序那一題後面。
  const plain = notes.filter(note => !note.startsWith(noteLine('另一種排法', '')));
  return {
    line: root.line, id: linkedId(name), name: '沿用：' + (/\|([^\]|]+)\]\]/.exec(name)?.[1].trim() ?? name), sources: fields.sources, ok,
    // 說明只跟著這裡的題目，放在那一題自己的後面。讀音那一題可以帶自己的選項，其他的不行。
    rows: rows.filter(row => !row.linked).map(row => {
      if (row.own.length && row.word !== '讀音') for (const at of row.own) report(at, 'row-ignored', '「沿用」底下不寫「選項」（「讀音」那一題的除外），這一行不採用；要改就改原來那一筆', 'error');
      return { ...row, own: row.word === '讀音' ? row.own : [], extras: [...row.extras, ...row.word === '排序' ? plain : notes] };
    }),
  };
}
