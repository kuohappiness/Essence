import { maskInline, questionSyntax } from '../markdown.ts';
import { withoutUnseen } from '../visible.ts';

// 格式 2 的一行是什麼（syntax.md §12-4）：看開頭詞，也就是第一個冒號前面的詞。這張表是全部，每一科都一樣。

/** 字詞的一份進度：開頭詞與鍵後面的短碼（§12-3，**凍結**：只能增加，不改名、不改意思、不重複使用）。 */
export const PARTS = { 拼字: 'spell', 過去式: 'past', 過去分詞: 'pp', 複數: 'plural', 比較級: 'comp', 最高級: 'super', 字形: 'form', 讀音: 'sound', 字義: 'mean' } as const;
export type PartWord = keyof typeof PARTS;
const PART_NAMES = new Map<string, string>([...Object.entries(PARTS).map(([word, code]) => ['.' + code, word] as const), ['.read', '認字'], ['.1', '上句'], ['.2', '下句']]);
/** 鍵是一筆裡的哪一份（畫面上分得出同一筆的好幾列）：`.spell` 是「拼字」，比較組是那個選項；整筆只有一份的是 null。 */
export function partName(key: string): string | null {
  const at = key.search(/[.:]/);
  return at < 0 ? null : key[at] === ':' ? key.slice(at + 1) : PART_NAMES.get(key.slice(at)) ?? null;
}

const NOTES = ['為什麼', '什麼時候不適用', '怎麼分辨', '怎麼記', '例句', '動詞變化', '記憶錨點'] as const;
const QUESTIONS = [...Object.keys(PARTS) as PartWord[], '打字', '排序', '全詩', '接句'] as const;
const LINKS = ['同一個道理', '要先會', '容易搞混'] as const;
/** 資料欄位；`類型`、`重要性` 不再用，照樣認得，才能不顯示、提示刪掉。 */
export const DATA = ['出處', '份量', '狀態', '備註', '錯題補強', '類型', '重要性'] as const;
/** 只跟著那一題的；`選項` 也可以和題目同一層。 */
const BELOW = ['詳解', '另一種排法'] as const;

export type QuestionWord = typeof QUESTIONS[number];
export type LinkWord = typeof LINKS[number];
type Word = typeof NOTES[number] | QuestionWord | LinkWord | typeof DATA[number] | typeof BELOW[number] | '選項' | '比較';
export type Opening =
  | { kind: 'note'; word: typeof NOTES[number]; body: string }
  | { kind: 'question'; word: QuestionWord; body: string }
  | { kind: 'link'; word: LinkWord; body: string }
  | { kind: 'data'; word: typeof DATA[number]; body: string }
  | { kind: 'below'; word: typeof BELOW[number]; body: string }
  | { kind: 'options'; word: '選項'; body: string }
  | { kind: 'compare'; word: '比較'; body: string }
  | { kind: null; word: null; body: string };

const KINDS = new Map<string, NonNullable<Opening['kind']>>([
  ...NOTES.map(word => [word, 'note'] as const), ...QUESTIONS.map(word => [word, 'question'] as const), ...LINKS.map(word => [word, 'link'] as const),
  ...DATA.map(word => [word, 'data'] as const), ...BELOW.map(word => [word, 'below'] as const), ['選項', 'options'], ['比較', 'compare'],
]);

/** 有沒有中文字：分英文單字那一行的兩邊、例句的英文與中文。 */
export const hasHan = (text: string): boolean => /\p{Script=Han}/u.test(text);

/** 詞性縮寫，連著好幾個的一起算（`n. / v.`）；前面是開頭、空白或標點才是。 */
const POS = /(^|[\s（(；;，,、/&])(?:(?:v|vt|vi|n|adj|adv|prep|conj|pron|aux|art|det|num|int|interj|phr|pl|abbr)\.\s*(?:[/&,、]\s*)?)+/gi;
/** 英文單字那一行右邊的意思，去掉詞性（§12-4）：接在沒有中文的句子後面，看得出要寫哪個字。 */
export const meaningOf = (right: string): string => right.replace(POS, '$1').trim();

/** 冒號：全形，或後面不是冒號的半形（`複數 :: plural` 是問答，不是開頭詞）。 */
export const COLON = '(?:：|:(?!:))';
const WORD = [...KINDS.keys()].join('|');
/** 沒有加粗的；加粗的兩種（`**拼字**：`、`**拼字：**`）。內容自己開頭的粗體（`比較：**測**;;側`）留在內容裡。 */
const PLAIN = new RegExp(`^\\s*(${WORD})\\s*${COLON}\\s*`);
const BOLD = new RegExp(`^\\s*\\*\\*\\s*(${WORD})\\s*(?:\\*\\*\\s*${COLON}|${COLON}\\s*\\*\\*)\\s*`);

/** 認開頭詞時看的字：第一個冒號以前看不見的字元不算（`比<零寬空白>較：`），不然比較組會默默讀成一般的一筆。冒號後面照原文。 */
export function shownLead(text: string): string {
  const colon = text.search(/[：:]/), end = colon < 0 ? text.length : colon;
  return withoutUnseen(text.slice(0, end)) + text.slice(end);
}

/** 一行的開頭詞與後面的內容；表上沒有的詞是 null，內容是原文。 */
export function openingOf(text: string): Opening {
  const shown = shownLead(text);
  const match = PLAIN.exec(shown) ?? BOLD.exec(shown);
  if (!match) return { kind: null, word: null, body: text };
  return { kind: KINDS.get(match[1])!, word: match[1] as Word, body: shown.slice(match[0].length) } as Opening;
}

/** 說明那一行顯示的樣子：開頭詞統一成 `詞：內容`；`記憶錨點` 是舊的寫法，當成 `怎麼記`。 */
export const noteLine = (word: string, body: string): string => `${word === '記憶錨點' ? '怎麼記' : word}：${body}`;

const SEPARATOR = /[;；]{2,}/;
/** 行內程式碼、公式、`%%` 註解換成等長的空字元：裡面的分號與冒號都不算。 */
const hidden = (text: string): string => maskInline(text).replace(/%%[^]*?%%/g, part => '\0'.repeat(part.length));

/** 照連著兩個以上的分號切開（D-250）；空的留著，由呼叫的一方判斷。註解不算選項的字。 */
export const splitChoices = (text: string): string[] => text.replace(/%%[^]*?%%/g, '').split(SEPARATOR).map(item => item.trim());
export const hasSeparator = (text: string): boolean => SEPARATOR.test(hidden(text));

/** 這一行有沒有答案：`::`，或 `==` 挖空。 */
export function hasAnswer(text: string): boolean {
  const { colon, blanks } = questionSyntax(text);
  return colon >= 0 || blanks.length > 0;
}

/**
 * 寫壞的選項行（§12-4）：沒有答案，開頭是表上沒有的詞加冒號（不超過 4 個字、沒有空白和標點），或 `選項`、`比較` 漏了冒號，
 * 後面有連著的分號。分不出原本是哪一種，整筆不出。
 */
export function isBrokenChoices(text: string): boolean {
  if (openingOf(text).kind !== null || hasAnswer(text)) return false;
  const shown = hidden(shownLead(text));
  const match = /^\s*(?:\*\*)?\s*([\p{L}\p{N}]{1,4})\s*(?:\*\*)?\s*[：:]([^]*)$/u.exec(shown) ?? /^\s*(?:\*\*)?\s*(選項|比較)([^]*)$/.exec(shown);
  return match !== null && SEPARATOR.test(match[2]);
}

/** 開頭詞可能打錯（`接名：`、`拼寫：`）：表上沒有的詞，和題目的詞一樣長、只差一個字。回傳可能要寫的那個詞。 */
export function likelyWord(text: string): QuestionWord | null {
  if (openingOf(text).kind !== null) return null;
  const written = /^\s*(?:\*\*)?\s*(\p{L}+)\s*(?:\*\*)?\s*(?:：|:(?!:))/u.exec(shownLead(text))?.[1];
  if (written === undefined) return null;
  const chars = Array.from(written);
  return QUESTIONS.find(word => word.length === chars.length && Array.from(word).filter((char, i) => char !== chars[i]).length === 1) ?? null;
}
