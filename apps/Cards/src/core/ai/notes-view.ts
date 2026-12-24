import { linesOf, partName, readProperties } from '../deck/index.ts';
import type { Deck } from '../deck/index.ts';
import { checkNotes } from './notes-check.ts';
import type { NoteIssue } from './notes-check.ts';

// 製卡完的檢視畫面要的資料（tasks/english-cards-v2.md PR 6）：讀卡組已經算出來的，不寫進筆記；畫面只畫，不自己算。

/** 一筆：questions 是會出幾題，parts 是分開記的那幾份（認字、拼字…），只有一份的是空的；scope 沒寫是必學；issues 是這一筆底下有幾個問題。 */
export interface NoteRow { line: number; name: string; questions: number; parts: string[]; scope: '必學' | '標準' | '完整'; carried: boolean; issues: number }
/** later：「以後再做」那一段，沒有題目是正常的。 */
interface NoteGroup { title: string | null; later: boolean; rows: NoteRow[] }
export interface NotesView {
  /** 有東西不出題的在前面，其他照行號。 */
  issues: NoteIssue[];
  groups: NoteGroup[];
  /** 「以後再做」底下還沒有題目的不算（加深之後就有題目）。 */
  total: { entries: number; questions: number };
}

/** text 是一篇格式 2 的卡組，deck 是照整個 vault 讀的這一篇（state 的 preview），known 是整個 vault 有的 ID。 */
export function notesView(text: string, deck: Deck, known: ReadonlySet<string>): NotesView {
  const lines = linesOf(text), issues = checkNotes(text, deck, known);
  // `沿用` 連得到時，preview 把原來那一筆放在這一行；連不到的只有 carries。
  const carries = new Map((deck.carries ?? []).map(carry => [carry.line, carry])), placed = new Set(deck.points.map(({ line }) => line));
  const rows: NoteRow[] = [
    ...deck.points.map(({ line, name, faces, fields }): NoteRow => ({
      line, name, questions: faces.reduce((sum, face) => sum + face.prompts.length, 0), parts: faces.length > 1 ? faces.flatMap(face => partName(face.id ?? '') ?? []) : [], scope: fields.scope ?? '必學', carried: carries.has(line), issues: 0,
    })),
    ...[...carries.values()].filter(({ line }) => !placed.has(line)).map(({ line, name }): NoteRow => ({ line, name: name.replace(/^沿用：/, ''), questions: 0, parts: [], scope: '必學', carried: true, issues: 0 })),
  ].sort((a, b) => a.line - b.line);
  for (const issue of issues) { const row = rows.filter(({ line }) => line <= issue.line).at(-1); if (row && issue.entry !== null) row.issues++; }

  const groups: NoteGroup[] = [];
  let next = 0;
  const open = (title: string | null): void => { groups.push({ title, later: title === '以後再做', rows: [] }); };
  open(null);
  for (let i = readProperties(lines).start; i < lines.length; i++) {
    const title = /^##[ \t]+(.+?)[ \t]*#*[ \t]*$/.exec(lines[i].raw)?.[1];
    if (title !== undefined) open(title);
    for (; rows[next]?.line === i; next++) groups.at(-1)!.rows.push(rows[next]);
  }
  const shown = groups.filter(group => group.rows.length > 0), counted = shown.flatMap(({ later, rows: all }) => later ? all.filter(({ questions }) => questions > 0) : all);
  return {
    issues: [...issues.filter(({ wrong }) => wrong), ...issues.filter(({ wrong }) => !wrong)], groups: shown,
    total: { entries: counted.length, questions: counted.reduce((sum, row) => sum + row.questions, 0) },
  };
}
