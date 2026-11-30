import { compareKey, stripEmphasis, visibleText } from '../visible.ts';

// 各卡型共用的小函式（題型模組任務說明 §1-3）；去格式在 ../visible.ts（§3）。

/** 一段文字有幾個空格：畫面上（visibleText blanks）連續的 `＿` 算一格，半形 `__` 不算；字元參照當一個 `＿`（渲染後就是）。 */
export function countBlanks(text: string): number {
  return visibleText(text, 'blanks').replace(/&#(?:65343|[xX]0*[fF][fF]3[fF]);/g, '＿').match(/＿+/g)?.length ?? 0;
}

/** 名稱拆成字或詞、連續的括號與其後的文字；這一段有不成對、巢狀的括號，或沒有括號就是 null。 */
export function splitName(name: string): { word: string; brackets: string[]; rest: string } | null {
  const head = /^[^（(）)]+/.exec(name);
  if (!head) return null;
  const word = stripEmphasis(head[0].trim(), 'wrapped').trim();
  let rest = name.slice(head[0].length);
  const brackets: string[] = [];
  for (let match = /^\s*[（(]([^（）()]*)[）)]/.exec(rest); match; match = /^\s*[（(]([^（）()]*)[）)]/.exec(rest)) {
    brackets.push(match[1]);
    rest = rest.slice(match[0].length);
  }
  if (/^\s*[（(）)]/.test(rest) || !word || !brackets.length) return null;
  return { word, brackets, rest: rest.trim() };
}

/** 切項目：有頓號或逗號時只照它們切，空白留在項目裡；完全沒有時空白都切。空的項目丟掉，重複的只留第一個。 */
export function membersOf(inner: string): string[] {
  const items = (/[、,，]/.test(inner) ? inner.split(/[、,，]/) : inner.split(/\s+/)).map(item => item.trim()).filter(Boolean);
  const first = new Map<string, string>();
  for (const item of items) if (!first.has(compareKey(item))) first.set(compareKey(item), item);
  return [...first.values()];
}

export const LIST_SHAPE = /[、,，\s]/;

/** 沒有組時的結尾：名稱最後一段，前面要有空白或右括號。 */
export const endingOf = (name: string): string | null => /[\s）)]([^\s）)]+)$/.exec(name)?.[1] ?? null;

/** 文法與變化的題目：題幹有幾個空格（AI 草稿的檢查用，§5）。 */
export const blanksIn = (question: string): number => countBlanks(question);
