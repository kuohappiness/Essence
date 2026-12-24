import { maskInline } from './markdown.ts';

/*
 * 讀手寫文字時的去格式都在這裡（題型模組任務說明 §3）：畫面上看得到哪些字、比對時哪些記號不算、哪些寫法不收。
 * 每一種用法照合併前各處自己的寫法搬過來，結果逐字相同（§3-3 的差分）；用法之間不一樣是原本就不一樣，不統一（D-207）。
 * 要改一種用法，改這裡的那一格與規格表，tests/visible.test.ts 每一格有一個例子。
 * 一題的指紋（parse.ts 的 fingerprint）照原文，不經過這裡：複習紀錄與出題歷史照它對（P1）。
 *
 * 規格表一：拿掉記號。留字＝記號拿掉、裡面的字留著；照原文＝不處理；隔開＝換成 \0（渲染後是另一個文字節點）；拿掉＝連字一起拿掉；
 * 「成對」只拿成對的（`**a` 照原文），「每個」不成對也拿。
 *
 * | 寫法                  | visibleText blanks | starts       | speech       | stripEmphasis paired | marks    | bold     | typed    | block              | wrapped        |
 * |-----------------------|--------------------|--------------|--------------|----------------------|----------|----------|----------|--------------------|----------------|
 * | 粗體 `**`             | 照原文             | 每個         | 每個         | 成對                 | 每個     | 每個     | 每個     | 成對               | 只在整段外面   |
 * | 斜體 `*`              | 照原文             | 照原文       | 每個         | 照原文               | 照原文   | 照原文   | 每個     | 成對               | 照原文         |
 * | 斜體 `_`              | 照原文             | 照原文       | 照原文       | 照原文               | 照原文   | 照原文   | 每個     | 成對、前後不接字母 | 照原文         |
 * | 粗體 `__`             | 照原文             | 每個         | 每個         | 照原文               | 照原文   | 照原文   | 每個     | 成對               | 照原文         |
 * | 螢光筆 `==`           | 照原文             | 每個         | 每個         | 成對                 | 每個     | 照原文   | 每個     | 照原文             | 照原文         |
 * | 刪除線 `~~`           | 照原文             | 照原文       | 照原文       | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 行內程式碼            | 隔開               | 拿掉反引號   | 拿掉反引號   | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 公式 `$…$`            | 隔開               | 照原文       | 照原文       | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 連結 `[[頁|字]]`      | 顯示的字，前後隔開 | 顯示的字     | 顯示的字     | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 連結 `[[頁]]`         | 照原文             | 頁名         | 頁名         | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 連結 `[字](網址)`     | 顯示的字，前後隔開 | 顯示的字     | 照原文       | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 嵌入 `![[圖]]`        | 隔開               | 檔名         | 一個空白     | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 圖片 `![說明](圖)`    | 隔開               | 說明         | 照原文       | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | HTML 標籤             | 隔開               | 照原文       | 照原文       | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 註解 `%%…%%`          | 拿掉               | 照原文       | 照原文       | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 跳脫 `\*`             | 照原文             | 照原文       | 拿掉 `*`     | 照原文               | 照原文   | 照原文   | 拿掉 `*` | 照原文             | 照原文         |
 * | 字元參照 `&#65343;`   | 照原文             | 照原文       | 照原文       | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 看不見的格式字元      | 照原文             | 照原文       | 照原文       | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 * | 全形的 `＊＊`、`＝＝` | 照原文             | 照原文       | 照原文       | 照原文               | 照原文   | 照原文   | 照原文   | 照原文             | 照原文         |
 *
 * 規格表二：只收純文字（plainOr）。拿掉＝那種格式拿掉後再看；可以＝留著也收；不收＝回傳 null。
 *
 * | 寫法                      | block（詞塊）      | sentence（多音字句） | couplet（接句切句） | extras（補充分行）              |
 * |---------------------------|--------------------|----------------------|---------------------|---------------------------------|
 * | 成對的 `**`               | 拿掉               | 拿掉                 | 不收                | 可以（裡面沒有記號、頭尾不是空白） |
 * | 成對的 `*`、`_`、`__`     | 拿掉（`_` 看字界） | 不收                 | 不收                | `*` 同上，`_`、`__` 不收         |
 * | 成對的 `==`               | 可以（`=` 當字）   | 拿掉                 | 拿掉，不成對也拿    | 同 `**`                          |
 * | `~~`                      | 不收               | 不收                 | 不收                | 同 `**`                          |
 * | 行內程式碼                | 不收               | 不收                 | 不收                | 可以                             |
 * | 公式 `$`                  | 不收               | 不收                 | 不收                | 可以（`$` 是字）                 |
 * | 連結、嵌入、HTML 的 `[]<>` | 不收              | 不收                 | 不收                | 可以（這幾個字不看）             |
 * | `%` 註解                  | 可以（`%` 是字）   | 不收                 | 不收                | 可以                             |
 * | 跳脫 `\`                  | 不收               | 不收                 | 不收                | 可以                             |
 * | 字元參照                  | 不收（`&#?\w+;`）  | 不收（`&`）          | 不收（`&`）         | 可以                             |
 * | `|`                       | 不收               | 可以                 | 不收                | 可以                             |
 * | `#`、`^`                  | 可以               | 不收                 | `^` 不收、`#` 可以  | 可以                             |
 * | 看不見的格式字元          | 可以               | 不收                 | 可以                | 可以                             |
 * | 全形的 `＊`、`＝`         | 可以               | 可以                 | 可以                | 可以                             |
 *
 * compareKey：比對答案、組員、組的身分、AI 已學單字去重用的鍵；stripEmphasis paired（unpaired 時用 marks）、折全半形、連續空白當一個、
 * 頭尾空白拿掉、英文小寫；全形的 `＊＊` 先拿記號再折，所以留成 `**`。stem 是多音字的同一句：先拿掉註解、整串 NFKC，再照 compareKey，連續的半形底線當一個。
 */

/** 只折全半形（U+FF01～FF5E），不做整串 NFKC：`①` 和 `1` 不同。 */
export const foldWidth = (text: string): string => text.replace(/[！-～]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xFEE0));

/** 拿掉 `%%` 註解（渲染後看不見）。 */
export const withoutComments = (text: string): string => text.replace(/%%[^]*?%%/g, '');

/** 拿掉看不見的字元（零寬空白、方向記號、BOM…）：從網頁或聊天貼上時會帶進來，認開頭詞與欄位名稱時不算。紀錄的鍵有自己凍結的清單（format2/keys.ts）。 */
export const withoutUnseen = (text: string): string => text.replace(/[\u00ad\u034f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufe00-\ufe0f]|[\u{e0100}-\u{e01ef}]/gu, '');

/** 連結換成顯示的字（有 `|` 時是後面的字，沒有時是頁名）；前面的 `!`（嵌入）跟著拿掉。 */
const linkText = (_match: string, target: string, alias?: string): string => alias ?? target;

/**
 * 畫面上看得到的字，照用法（規格表一）：
 * - blanks：數空格（比較卡、多音字、文法）。建在 maskInline 上：程式碼、公式、嵌入、圖片、HTML 標籤換成 \0，連結留顯示的字、前後隔開，
 *   註解拿掉；強調記號留著當隔開（`＿**＿**` 算兩格），字元參照照原樣（數空格時才當成 `＿`）。
 * - starts：句子排序判斷句首、題目前面的英文（L2 第二輪）：連結與嵌入換成顯示的字，`**`、`==`、`__`、反引號拿掉。
 *   判斷句首時另外在 kinds/order.ts 的 sentenceCells 拿掉第一格前面結尾的空白、開頭的括號與引號、`*`、`_`（`他說：*==where==*`，C 的 L2 第一輪 F2）。
 * - speech：英文朗讀：嵌入換成空白、`[[連結]]` 換成顯示的字，`**`、`==`、`__`、`*`、反引號拿掉。
 */
export function visibleText(text: string, use: 'blanks' | 'starts' | 'speech'): string {
  if (use === 'starts') {
    return text
      .replace(/!?\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, linkText)
      .replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1')
      .replace(/\*\*|==|__|`/g, '');
  }
  if (use === 'speech') {
    return text
      .replace(/!\[\[[^\]]*\]\]/g, ' ')
      .replace(/\[\[([^\]|]*)(?:\|([^\]]*))?\]\]/g, linkText)
      .replace(/\*\*|==|__|\*|`/g, '');
  }
  return maskInline(text)
    .replace(/%%[^]*?%%/g, '')
    .replace(/!\[\[[^\]\n]*\]\]/g, '\0')
    .replace(/!\[[^\]\n]*\]\([^)\n]*\)/g, '\0')
    .replace(/\[\[[^\]\n|]*\|([^\]\n]*)\]\]/g, '\0$1\0')
    .replace(/\[([^\]\n]*)\]\([^)\n]*\)/g, '\0$1\0')
    .replace(/<\/?[a-zA-Z][^<>\n]*>/g, '\0');
}

type Emphasis = 'paired' | 'marks' | 'bold' | 'typed' | 'block' | 'wrapped';
/** 每一種拿掉強調記號的做法（規格表一），先後照合併前的寫法。 */
const EMPHASIS: Readonly<Record<Emphasis, (text: string) => string>> = {
  /** 成對的 `**`、`==`：比對的鍵、認名稱的結尾與字義（變化、英翻中、多音字）、多音字句。 */
  paired: text => text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/==(.+?)==/g, '$1'),
  /** 每個 `**`、`==`：文法點的提示、AI 草稿的答案在不在題目裡、朗讀的填空句。 */
  marks: text => text.replace(/\*\*|==/g, ''),
  /** 每個 `**`：AI 草稿的字與名稱、記憶錨點的長度，選項開頭的名稱。 */
  bold: text => text.replace(/\*\*/g, ''),
  /** 每個 `**`、`*`、`_`、`==`：打字的答案（中翻英、文法與變化）。 */
  typed: text => text.replace(/\*\*|\*|_|==/g, ''),
  /** 成對的 `**`、`__`、`*`，前後不接字母或數字的成對 `_`：句子排序的詞塊（L2 R6 與第二輪）。 */
  block: text => text.replace(/\*\*(.+?)\*\*/g, '$1').replace(/__(.+?)__/g, '$1').replace(/\*(.+?)\*/g, '$1')
    .replace(/(?<![\p{L}\p{N}])_(.+?)_(?![\p{L}\p{N}])/gu, '$1'),
  /** 整段外面的一對 `**`：比較卡、多音字名稱的字。 */
  wrapped: text => text.replace(/^\*\*(.+)\*\*$/, '$1'),
};

/** 拿掉強調記號，which 照用法（規格表一）。 */
export const stripEmphasis = (text: string, which: Emphasis): string => EMPHASIS[which](text);

/** 詞塊拿掉格式後還有 Markdown 的記號（未成對的 `*`、`_`，連結、程式碼、公式、跳脫、字元參照）。 */
const BLOCK_LEFT = /[*_[\]<>`$\\|~]|&#?\w+;/;
/** 多音字句拿掉成對的粗體、螢光筆後還有其他 Markdown 或 HTML 的符號，或看不見的格式字元（tasks/polyphone-pick.md §1-2）。 */
const NOT_PLAIN = /[*_`$<>[\]&~\\%#^]|\p{Cf}/u;
/** 接句：填空以外的行內 Markdown（粗體、連結、程式碼、公式、HTML、註解、跳脫、字元參照），切開會把結構拆成兩半（L2 R4）。 */
const INLINE_MARKUP = /[*_~`[\]<>$%\\&^|]/;
/** 補充分行：完整的簡單格式，裡面沒有別的記號，頭尾不是空白（頭尾是空白的星號不是格式；Codex L2 三輪的 F1）。 */
const SIMPLE = /(\*\*|\*|==|~~)(?=\S)[^*_=~`]+(?<=\S)\1|`[^`]+`/g;
/** 補充分行：拿掉簡單格式之後還剩下的記號。 */
const LEFTOVER = /[*_`~]|==/;

/**
 * 只剩允許的格式時，回傳拿掉那些格式後的字；還有別的記號是 null（規格表二）。
 * - block：句子排序的一格，成對的 `**`、`__`、`*`、`_` 拿掉後頭尾空白也拿掉（不默默改字，`A_B` 和 `AB` 不會變成同一個鍵）。
 * - sentence：多音字句，成對的 `**`、`==` 拿掉（換行、清單記號由多音字自己看）。
 * - couplet：接句照標點切之前，`==` 拿掉（填空本身）。
 * - extras：背面補充分成兩行之前，完整的簡單格式整段拿掉（只用來判斷切開會不會把格式拆成兩半）。
 */
export function plainOr(text: string, kind: 'block' | 'sentence' | 'couplet' | 'extras'): string | null {
  if (kind === 'block') {
    const bare = stripEmphasis(text, 'block').trim();
    return BLOCK_LEFT.test(bare) ? null : bare;
  }
  if (kind === 'sentence') {
    const bare = stripEmphasis(text, 'paired');
    return NOT_PLAIN.test(bare) ? null : bare;
  }
  if (kind === 'couplet') {
    const bare = text.replace(/==/g, '');
    return INLINE_MARKUP.test(bare) ? null : bare;
  }
  const bare = text.replace(SIMPLE, '');
  return LEFTOVER.test(bare) ? null : bare;
}

/**
 * 比對用的鍵：拿掉成對的 `**`、`==`（unpaired 時每個都拿），折全半形，連續空白（含全形）當一個、頭尾不留，英文不分大小寫。
 * stem 是多音字的兩句是不是同一句（tasks/polyphone-pick.md §5、L2 R2）：多音字句是純文字，畫面上的句子就是原文；先拿掉註解、
 * 照 NFKC 把編碼不同但畫面一樣的字併成一個（組合字元、康熙部首，L2 第四輪 1），再照上面的鍵，連續的底線當一個（畫面上空格都一樣長）。
 */
export function compareKey(text: string, options: { stem?: boolean; unpaired?: boolean } = {}): string {
  if (options.stem) return compareKey(withoutComments(text).normalize('NFKC')).replace(/_+/g, '_');
  const bare = stripEmphasis(text, options.unpaired ? 'marks' : 'paired');
  return foldWidth(bare).replace(/\s+/g, ' ').trim().toLowerCase();
}
