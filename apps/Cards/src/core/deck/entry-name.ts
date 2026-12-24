import { nameIds, questionSyntax, removeMiddle, stripId } from './markdown.ts';
import type { Item } from './markdown.ts';

/** 清單最上層的一項，第一行讀成什麼：名稱與 ID，或沒寫名稱、直接寫題目（implicit）。 */
export interface EntryName {
  name: string;
  implicit: boolean;
  id: string | null;
  /** 行中只有一個程式格式的 ID 時照樣認得；兩個以上或和行尾的不同是身分衝突（D-134），candidates 是那幾個。 */
  problem: 'misplaced-id' | 'ambiguous-id' | null;
  candidates?: string[];
}

export function readEntryName(root: Item): EntryName {
  const head = stripId(root.text);
  const syntax = questionSyntax(head.text);
  if (syntax.colon >= 0 || syntax.blanks.length > 0) {
    let name = syntax.colon >= 0 ? head.text.slice(0, syntax.colon) : head.text;
    // 只移除程式碼與公式外、成對的記號；由後往前改，保留原本的位置。
    for (const { start, end } of questionSyntax(name).blanks.reverse()) {
      name = name.slice(0, start) + name.slice(start + 2, end - 2) + name.slice(end);
    }
    return { name: name.trim().replaceAll('\n', ' '), implicit: true, id: null, problem: null };
  }
  const firstLine = root.text.split('\n')[0];
  const found = nameIds(firstLine);
  if (!found.middle.length) return { name: head.text.split('\n')[0], implicit: false, id: head.id, problem: null };
  const distinct = [...new Set([...found.middle.map(m => m.id), ...(found.trailing ? [found.trailing.id] : [])])];
  const name = removeMiddle(found.trailing ? firstLine.slice(0, found.trailing.start) : firstLine, found.middle).trim();
  return distinct.length === 1 ? { name, implicit: false, id: distinct[0], problem: 'misplaced-id' } : { name, implicit: false, id: null, problem: 'ambiguous-id', candidates: distinct };
}
