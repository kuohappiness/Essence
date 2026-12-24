import { plainOr } from '../core/deck/index.ts';

// 背面補充的名稱（syntax.md：「名稱：」開頭的子項目是背面補充，例如「例句：」「記憶錨點：」「詳解：」）。

/** 名稱是一到六個字、不含空白與 Markdown 記號，後面緊接全形冒號；格式 2 的說明有一個七個字的（syntax.md §12-4）。 */
const LABEL = /^(什麼時候不適用|[^\s：:*_=`[\]<>|#!]{1,6})：(\s*)(\S[\s\S]*)$/u;

/**
 * 把「記憶錨點：go 的過去式…」拆成名稱與內容（D-145：名稱自己一行）；開頭不是名稱時 label 是 null、內容是原文。
 * 內容寫在名稱底下的子項目時（D-185），每一行拿掉第一個子項目的縮排，第二行起才不會變成第一行的下一層。
 */
export function extraLabel(text: string): { label: string | null; body: string } {
  const match = LABEL.exec(text);
  if (!match) return { label: null, body: text };
  const indent = match[2].includes('\n') ? match[2].slice(match[2].lastIndexOf('\n') + 1) : '';
  const body = indent ? match[3].split('\n').map(line => line.startsWith(indent) ? line.slice(indent.length) : line).join('\n') : match[3];
  return { label: match[1], body };
}

/** 全詩意境那一行的開頭（L2 R2）：不算進句子的解釋，一律放最後。 */
const WHOLE = /^全詩[：:]/;

/**
 * 全詩順序卡對答案後的解釋放哪裡（D-204 第 5、7 點）：notes 是卡組解析器分好的記憶錨點子項目（PoemOrder.notes，L2 R7），這裡不再切字串。
 * 開頭是「全詩：」的是全詩意境，放最後（rest）。其他的行數夠時每句底下緊接一行（under），多的放最後；
 * 不夠時有一句沒寫、對不起來，全部放在詩句之後。
 */
export function orderNotes(notes: readonly string[], count: number): { under: string[]; rest: string[] } {
  const lines = notes.filter(item => !WHOLE.test(item)), whole = notes.filter(item => WHOLE.test(item));
  return lines.length >= count ? { under: lines.slice(0, count), rest: [...lines.slice(count), ...whole] } : { under: [], rest: [...lines, ...whole] };
}

/**
 * 比較卡對照裡的記憶錨點（tasks/question-type-seam.md §7）：最後一個全形冒號前面是字形的說明，後面是常用詞；沒有冒號就沒有常用詞。
 * 「記憶錨點：」已經拿掉了（Card.group.rows）。
 */
export function anchorParts(anchor: string): { why: string; words: string | null } {
  const at = anchor.lastIndexOf('：');
  return at < 0 ? { why: anchor, words: null } : { why: anchor.slice(0, at), words: anchor.slice(at + 1).trim() };
}

/**
 * 背面補充開頭是英文句子、後面緊接中文翻譯時（D-174），分成兩行顯示：「She bought a book. 她買了一本書。」。
 * 只認整段從英文開始、中文之前以句尾標點結束的：「go 的過去式」「look after 照顧」這類不是句子加翻譯，照舊一行；
 * 句尾標點和中文之間的空格可有可無，中文開頭可以有自己的格式。不是這個樣子時 translation 是 null、line 是原文。
 * 兩邊都只能是純文字加完整的簡單格式（Codex L2 三輪的 F1）：切開後格式被拆成兩半的（`**She left. 她走了。**`）、
 * 切分點可能落在裡面的（`[a](b.中文)`）、看不出範圍的（`x_y`、`\*`）都照舊一行。不解析 Markdown，判斷不了就一行，一行不會壞。
 */
const TRANSLATED = /^([*_=~`"'“(]*[A-Za-z][^\p{Script=Han}]*[.?!。？！]["'’”)*_=~`]*)\s*([*_=~`]*[\p{Script=Han}「『（][\s\S]*)$/u;
/** 切分點可能落在裡面、或看不出範圍的結構：連結、HTML、網址、跳脫、數學式、註解。 */
const STRUCTURE = /[[\]<>\\]|:\/\/|www\.|\$[\s\S]*\$|%%/;
/** 這一段只有純文字加完整的簡單格式（plainOr extras：裡面沒有別的記號，頭尾不是空白），括號也對得上。 */
function closed(text: string): boolean {
  return plainOr(text, 'extras') !== null && text.split('(').length === text.split(')').length;
}
/**
 * 例句寫成 `例句：` 底下的子項目、一句一項時（英文模組〈題目一行的順序〉），每一項各自照 splitTranslation 分英文與中文。
 * 只認每一行都是同一層的 `- `、`* `、`+ ` 項目；有更深一層、空行或清單外的字，照 splitTranslation 處理整段（多半是一行）。
 */
export function translationRows(text: string): { line: string; translation: string | null }[] {
  const lines = text.split('\n');
  const items = lines.map(line => /^[-*+] (\S.*)$/.exec(line)?.[1]);
  return lines.length > 1 && items.every(item => item !== undefined) ? items.map(item => splitTranslation(item)) : [splitTranslation(text)];
}

/** 括號、引號的開頭與結尾：裡面的冒號不算分行的地方。 */
const OPENERS = '（(「『【〔[';
const CLOSERS = '）)」』】〕]';

/**
 * 記憶錨點在冒號後面換行（D-184 補充，使用者 2026-11-06）：「go 的過去式不規則：」一行、「go → went → gone」一行。
 * 只認括號與引號外面恰好一個冒號（全形，或不在兩個數字中間的半形），冒號兩邊都有字；好幾個冒號、好幾行、
 * 有連結這類結構、切開會把格式拆成兩半的，都是 null（照原文一行，一行不會壞）。
 */
export function anchorBreak(text: string): { head: string; rest: string } | null {
  if (text.includes('\n') || STRUCTURE.test(text)) return null;
  const colons: number[] = [];
  let depth = 0;
  for (let i = 0; i < text.length; i++) {
    const ch = text[i];
    if (OPENERS.includes(ch)) depth++;
    else if (CLOSERS.includes(ch)) depth = Math.max(0, depth - 1);
    else if (depth === 0 && (ch === '：' || (ch === ':' && !(/\d/.test(text[i - 1] ?? '') && /\d/.test(text[i + 1] ?? ''))))) colons.push(i);
  }
  if (colons.length !== 1) return null;
  const head = text.slice(0, colons[0] + 1).trim();
  const rest = text.slice(colons[0] + 1).trim();
  return head.length > 1 && rest && closed(head) && closed(rest) ? { head, rest } : null;
}

export function splitTranslation(text: string): { line: string; translation: string | null } {
  const match = STRUCTURE.test(text) ? null : TRANSLATED.exec(text);
  return match && closed(match[1]) && closed(match[2]) ? { line: match[1], translation: match[2] } : { line: text, translation: null };
}
