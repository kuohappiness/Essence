// 把整理好的一筆一筆寫成格式 2 的文字（syntax.md §12）：單字表做成筆記時用（ai/words.ts）。AI 自己寫的那一篇不重寫，只改要改的那幾行（ai/notes-draft.ts）。

/** 一行與縮在它底下的：text 是開頭詞連同內容，換行接著寫的照著縮排。 */
export interface Note { text: string; children?: readonly Note[] }
/** 一個 `##` 標題與底下的每一筆；沒有標題的（只能是第一段）是 null。 */
export interface NoteSection { heading: string | null; notes: readonly Note[] }

const INDENT = '    ';
function linesFor({ text, children = [] }: Note, indent: string): string[] {
  const [first, ...rest] = text.split('\n');
  return [`${indent}- ${first}`, ...rest.map(line => `${indent}  ${line}`), ...children.flatMap(child => linesFor(child, indent + INDENT))];
}

/** 一筆一段，段落之間空一行；結尾有換行。 */
export function writeNotes(sections: readonly NoteSection[]): string {
  const blocks = sections.flatMap(({ heading, notes }) => [...heading === null ? [] : [`## ${heading}`], ...notes.map(note => linesFor(note, '').join('\n'))]);
  return blocks.join('\n\n') + '\n';
}
