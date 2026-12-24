import { linesOf, listTree, stripId } from '../markdown.ts';
import type { Item } from '../markdown.ts';
import { readProperties } from '../parse.ts';
import { carryBody } from './carry.ts';
import { openingOf } from './lines.ts';
import { linkedId } from './rows.ts';

/** 指到別的一筆的一行：`沿用`（carry）或三種連結。[from, to) 是開頭詞後面那一段在那一行原文的位置；id 是已經寫成連結的，沒有是空字串；root 是它屬於哪一筆的行。 */
export interface Ref { line: number; root: number; carry: boolean; from: number; to: number; body: string; id: string }

/** 這一篇每一行 `沿用` 與連結（syntax.md §12-7、§12-8），照行號：存草稿時把名稱換成 ID。只看讀的時候算數的位置：最上層的 `沿用`、一筆底下直接一層的連結。 */
export function refsOf(text: string): Ref[] {
  const lines = linesOf(text), refs: Ref[] = [];
  const add = (root: Item, item: Item, read: (text: string) => string | null): void => {
    const first = stripId(item.text.split('\n')[0]).text, body = read(first);
    if (body === null) return;
    // 內容是那一行的最後一段；開頭詞裡看不見的字元不影響從後面算的位置。
    const to = item.starts[0].column + first.length;
    refs.push({ line: item.line, root: root.line, carry: root === item, from: to - body.length, to, body, id: linkedId(body) });
  };
  for (const root of listTree(lines, readProperties(lines).start)) {
    const carry = carryBody(root.text) !== null;
    if (carry) add(root, root, carryBody);
    else for (const child of root.children) add(root, child, each => { const opening = openingOf(each); return opening.kind === 'link' ? opening.body : null; });
  }
  return refs;
}
