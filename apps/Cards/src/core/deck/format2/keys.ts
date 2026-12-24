// 比較組的選項怎麼變成紀錄的鍵（syntax.md §12-3，D-275）。**凍結**：寫進複習紀錄就改不回來，這裡的五步與字元清單不能改，
// 也不跟著出題畫面的比對（../visible.ts 的 compareKey）改。

/** 第 1 步：看不見的字元。只有清單上的，U+0085、U+180E 這類照原樣留著。 */
const INVISIBLE = /[\u00ad\u034f\u061c\u200b-\u200f\u202a-\u202e\u2060-\u206f\ufeff\ufe00-\ufe0f]|[\u{e0100}-\u{e01ef}]/gu;
/** 第 5 步的空白。不用 `\s`：每一台認得的不一定相同。 */
const SPACES = /[\u0009-\u000d\u0020\u00a0\u1680\u2000-\u200a\u2028\u2029\u202f\u205f\u3000]+/g;

/**
 * 一個選項在鍵裡的寫法；空的，或還留著 `**`、`==`、`%%` 的是 null（那個選項算寫錯）。
 * 不折大小寫、不做 Unicode 正規化：改了只是從頭算，不會接到別的字的紀錄。
 */
export function optionKey(text: string): string | null {
  const key = text
    .replace(INVISIBLE, '')
    .replace(/\*\*([^]+?)\*\*/g, '$1')
    .replace(/[\uff01-\uff5e]/g, char => String.fromCharCode(char.charCodeAt(0) - 0xfee0))
    .replace(/[\u2018\u2019\u02bc]/g, "'").replace(/[\u201c\u201d]/g, '"')
    .replace(SPACES, ' ').replace(/^ | $/g, '');
  return !key || /\*\*|==|%%/.test(key) ? null : key;
}

/**
 * 比對用的值（§12-3）：選項重複、答案是哪一個選項、是不是同一組。不進紀錄，之後可以改。
 * 一個字一個字轉小寫：整串一起轉時 `Σ` 會看前後的字，Unicode 版本不同的裝置可能認到不同的選項。讀不成鍵的是 null。
 */
export function compareValue(text: string): string | null {
  const key = optionKey(text);
  return key === null ? null : Array.from(key.normalize('NFC'), char => char.toLowerCase()).join('');
}
