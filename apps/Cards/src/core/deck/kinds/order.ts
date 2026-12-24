import { maskInline, questionSyntax } from '../markdown.ts';
import type { PoemOrder, Prompt, SentenceAlt, SentenceCells, SentenceOrder, Target } from '../types.ts';
import { readGroup } from './group.ts';
import type { PickReading } from './group.ts';
import { plainOr, visibleText } from '../visible.ts';
import { endingOf } from './shared.ts';

// ── 全詩順序卡（D-187 第 3、10 點、D-204）：點選填空的一種，用填空寫，從名稱最後的「排序」認；和比較卡不互搶（比較卡的題目都是問答）。 ──

/**
 * 這個目標是不是全詩順序卡：名稱最後一段是「排序」（前面要有空白或右括號），只有一題，是兩格以上的填空。
 * 不是時照原題型（填空翻面），不另外提示。英文卡組裡沒寫「全詩」的是句子排序（readSentence），不在這裡認。
 */
export function readOrder(target: Target, notes: readonly string[], english = false): PoemOrder | null {
  const { name, prompts } = target;
  if (english && !/(^|\s)全詩\s*排序$/.test(name)) return null;
  if (target.implicit || target.direction !== null || endingOf(name) !== '排序') return null;
  const title = name.replace(/\s*排序$/, '').replace(/(^|\s)全詩$/, '').trim();
  return prompts.length === 1 ? poemOf(title, prompts[0], notes) : null;
}
/** 一題全詩順序：兩格以上的填空，每一格有字；不是時是 null。格式 2 直接用（詩名是小標題，syntax.md §12-4）。 */
export function poemOf(title: string, prompt: Prompt, notes: readonly string[]): PoemOrder | null {
  if (prompt.kind !== 'cloze' || prompt.blanks.length < 2) return null;
  const { text, blanks } = prompt;
  const lines = blanks.map(blank => text.slice(blank.start + 2, blank.end - 2).trim());
  if (lines.some(line => !line)) return null;
  const tails = blanks.map((blank, i) => text.slice(blank.end, blanks.at(i + 1)?.start ?? text.length));
  return { title, head: text.slice(0, blanks[0].start), lines, tails, notes };
}

// ── 句子排序（D-193 第 8 點、§4；各科都能點是 D-243）：英文卡組裡結尾是「排序」、沒寫「全詩」的；別科的是好幾題、沒寫「全詩」的。 ──

/** 句末的標點（§4-5）：只拿掉最後一格的，而且後面只剩空白與結束的引號。 */
const FINAL = /[.?!]+$/;
/** 英文句子的開頭（§4-6）：前面沒有字，或最後一個字是中文、全形標點。 */
const OPENS = /(?:^|[\p{Script=Han}\u3000-\u303f\uff00-\uffef])$/u;

/** 一題的格（§4-5、§4-6）；不到兩格、有一格沒有字（空的或只有標點）時是 null。句首只在英文的卡組標（題型模組任務說明 §2-2〈呈現〉）。 */
function sentenceCells(prompt: Prompt, english: boolean): SentenceCells | null {
  if (prompt.kind !== 'cloze') return null;
  const { text, blanks } = prompt;
  const blocks = readBlocks(text, blanks);
  if (!blocks) return null;
  const head = visibleText(text.slice(0, blanks[0].start), 'starts').replace(/[\s\p{Ps}\p{Pi}"'*_]+$/u, '');
  const starts = blocks.words.map((_, i) => english && i === 0 && OPENS.test(head));
  return { head: text.slice(0, blanks[0].start), words: blocks.words, tails: blocks.tails, starts };
}

/**
 * 一行填空的詞塊與每一格後面的字（§4-3、§4-5）：題目那一行與另一種排法共用同一套（tasks/sentence-order-alternatives.md §2）。
 * 不到兩格、有一格不是純文字或只有標點時是 null。
 */
function readBlocks(text: string, blanks: readonly { start: number; end: number }[]): { words: string[]; tails: string[] } | null {
  if (blanks.length < 2) return null;
  // 詞塊是純文字（L2 R6 與第二輪）：成對的粗體、斜體拿掉，鍵、句首大寫與比對都照看得到的字；題目的指紋照原文。
  const read = blanks.map(blank => plainOr(text.slice(blank.start + 2, blank.end - 2), 'block'));
  if (read.some(word => word === null)) return null;
  const words = read as string[];
  const tails = blanks.map((blank, i) => text.slice(blank.end, blanks.at(i + 1)?.start ?? text.length));
  const last = words.length - 1;
  const mark = FINAL.exec(words[last])?.[0] ?? '';
  const bare = words[last].slice(0, words[last].length - mark.length).trim();
  // 句末才拿：後面只剩空白與結束的引號、括號；拿掉後還有點的是縮寫（U.S.），不拿。
  if (mark && /^[\s\p{Pe}\p{Pf}"'*_]*$/u.test(tails[last]) && bare && !bare.includes('.')) {
    words[last] = bare;
    tails[last] = mark + tails[last];
  }
  // 只有標點的格不是詞塊（`==?==`）：照原題型。
  if (words.some(word => !/[\p{L}\p{N}]/u.test(word))) return null;
  return { words, tails };
}

// ── 有另一種排法時畫面上的字（tasks/sentence-order-alternatives.md §5）：純函式，畫面只拿來用。 ──

/** 畫面要的那幾欄：CardGroup.order（core/study）和 SentenceCells 都是這個樣子。 */
interface SentenceShape { head: string; tails: readonly string[]; starts?: readonly boolean[]; others?: readonly SentenceAlt[] }

/** 第 i 種對的順序的格後面的字：0 是題目那一行，其他照 others。 */
const tailsOf = (order: SentenceShape, i: number): readonly string[] => i === 0 ? order.tails : order.others?.[i - 1]?.tails ?? order.tails;

/**
 * 每一格後面顯示的字：orders（PickView.orders）每一種都一樣的位置照顯示；不一樣的位置（只會是標點與空白，§1 第 4 點）顯示一個空白，
 * 最後一格後面不一樣時什麼都不顯示。沒有 orders（沒有另一種排法）照題目那一行。
 */
export function shownTails(order: SentenceShape, orders: readonly number[] | undefined): string[] {
  if (!orders?.length) return [...order.tails];
  const all = orders.map(i => tailsOf(order, i));
  return all[0].map((tail, at) => all.every(each => each[at] === tail) ? tail : at === all[0].length - 1 ? '' : ' ');
}

/**
 * 格後面的字在每一種對的順序都一樣嗎（§5）：不一樣的位置（true）畫面另外放、作答時只換那裡的字，句子本身不重新渲染（L2 第一輪：重畫會閃一下）。
 * 沒有另一種排法時都是 false。
 */
export function movingTails(order: SentenceShape): boolean[] {
  return order.tails.map((tail, at) => (order.others ?? []).some(other => other.tails[at] !== tail));
}

/**
 * 結果是第 result 種時，其他對的順序的整句（照寫的順序，題目那一行最前）：題目第一格前面看得到的英文（sentenceLead），
 * 接上詞塊與格後面的字，句首大寫照 starts。words 是題目那一行的詞塊（CardGroup.members）。
 */
export function otherSentences(order: SentenceShape, result: number, words: readonly string[]): string[] {
  const lead = sentenceLead(order.head);
  const orders = [{ words, tails: order.tails }, ...(order.others ?? [])];
  return orders.flatMap((each, i) => i === result ? [] : [lead + each.words.map((word, at) => (order.starts?.[at] ? word.charAt(0).toUpperCase() + word.slice(1) : word) + each.tails[at]).join('')]);
}

/**
 * 題目第一格前面看得到的英文：最後一個中文或全形標點之後的字，開頭的結束括號與空白拿掉（半形的 `(用 because 合成一句) ` 不留 `) `）。
 */
function sentenceLead(head: string): string {
  const visible = visibleText(head, 'starts');
  const cut = [...visible.matchAll(/[\p{Script=Han}\u3000-\u303f\uff00-\uffef]/gu)].at(-1);
  return (cut ? visible.slice(cut.index + cut[0].length) : visible).replace(/^[\s\p{Pe}]+/u, '');
}

/**
 * 句子排序卡（§4-1）：名稱最後一段是「排序」、沒有「全詩」、沒有方向，名稱也讀不出點選填空的組；每一題都是兩格以上的填空。
 * 各科都認（D-243）；一題的在別科先被 readOrder 讀成全詩（題型模組任務說明 §2-2）。english 是卡組的科目是英文：不是時畫面是中文（lang），句首不標。
 * 不是時照原題型（填空翻面），不提示；AI 的草稿另外擋（§5，只有英文）。英文的卡組順便讀每一題底下的另一種排法，problems 是它們的提示；
 * 別科不讀（格式查核 F1，D-238、D-240 的範圍），寫了的由 parse.ts 提示 order-alt-invalid、照背面補充顯示。
 */
export function readSentence(target: Target, english: boolean): { sentence: SentenceOrder | null; problems: KindProblem[] } {
  const { name, prompts } = target;
  if (target.implicit || target.direction !== null || readGroup(name) || endingOf(name) !== '排序' || /(^|\s)全詩\s*排序$/.test(name) || !prompts.length) return { sentence: null, problems: [] };
  return sentenceOf(name.replace(/\s*排序$/, '').trim(), prompts, english);
}
/**
 * 這幾題讀成句子排序（§4-1）；有一題讀不成就是 null。格式 2 直接用（syntax.md §12-4），也只有它給 looseCase：另一種排法的詞塊可以只差大小寫，
 * 句首的大小寫看每一行一起決定；第一格前面的字結尾是開頭的引號或括號、又寫了另一種排法的，這一題讀不成（problems 是原因）。
 */
export function sentenceOf(title: string, prompts: readonly Prompt[], english: boolean, looseCase = false): { sentence: SentenceOrder | null; problems: KindProblem[] } {
  const cells: SentenceCells[] = [], problems: KindProblem[] = [];
  for (const prompt of prompts) {
    const each = sentenceCells(prompt, english);
    if (!each) return { sentence: null, problems: [] };
    if (!english) { cells.push(each); continue; }
    if (looseCase && prompt.extras.some(source => ALT_LIKE.test(source)) && opensFirstBlock(each.head)) {
      return { sentence: null, problems: [{ line: prompt.line, level: 'error', code: 'order-alt-invalid', message: '第一個空格前面是開頭的引號或括號，每一種排法都會在句首帶著它，不能寫「另一種排法」；換一句，或拿掉引號、括號' }] };
    }
    const read = readOthers(prompt.line, prompt.extras, each, looseCase);
    problems.push(...read.problems);
    cells.push(read.others.length ? { ...read.cells, others: read.others } : each);
  }
  return { sentence: { title, ...(english ? {} : { lang: 'zh-Hant' as const }), prompts: cells }, problems };
}

type KindProblem = PickReading['problems'][number];

// ── 另一種排法（D-238、D-240、tasks/sentence-order-alternatives.md §1）：句子排序的題目底下的子項目，一行一種。 ──

/** 認得的開頭：全形冒號緊接（和其他背面補充的名稱一樣，review/extras.ts）。 */
const ALT_LABEL = '另一種排法：';
/** 看起來是另一種排法的補充（冒號前有空白、半形冒號、加粗或螢光的標籤也算，L2 第二輪 F2）：認不得的、放錯地方的都用它找出來提示（§1 第 5、6 點）。 */
export const ALT_LIKE = /^[*_=~\s]*另一種排法[*_=~\s]*[：:]/u;
/**
 * 一項的文字裡寫在行首、看起來是另一種排法的行（§1 第 6 點，L2 第二輪 F2）：回傳第幾行（0 是這一項本身那一行，之後是接續行）。
 * 行內程式碼、公式、`%%` 註解裡的是字面的內容，不算。寫在一行中間的不找（L2 第三輪 F7）：分不清是不是連結標題、HTML 屬性這類看不到的地方。
 */
export function altMentions(text: string): number[] {
  // 每一項都會問；沒有這幾個字的不用切（大部分都沒有）。
  if (!text.includes('另一種排法')) return [];
  const masked = maskInline(text).replace(/%%[^]*?%%/g, part => part.replace(/[^\n]/g, '\0'));
  const lines = masked.split('').map((char, i) => text[i] === '\n' ? '\n' : char).join('').split('\n');
  return lines.flatMap((line, at) => ALT_LIKE.test(line) ? [at] : []);
}
/** 字元參照寫的引號、括號、空白（`&quot;`、`&#34;`、`&nbsp;`）也看得出來（R1）：解開數字的參照與這些名稱（大小寫都算，HTML 也認 `&QUOT;`，L2 第二輪），其他照原文。 */
const NAMED: Readonly<Record<string, string>> = {
  quot: '"', apos: "'", ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', laquo: '«', raquo: '»', lsaquo: '‹', rsaquo: '›',
  opencurlydoublequote: '“', closecurlydoublequote: '”', opencurlyquote: '‘', closecurlyquote: '’',
  lpar: '(', rpar: ')', lsqb: '[', rsqb: ']', lbrack: '[', rbrack: ']', lcub: '{', rcub: '}', lbrace: '{', rbrace: '}',
  nbsp: ' ', ensp: ' ', emsp: ' ', thinsp: ' ',
};
const decoded = (text: string): string => text.replace(/&(?:#[xX]([0-9a-fA-F]+)|#(\d+)|([a-zA-Z][a-zA-Z0-9]*));/g, (match, hex?: string, decimal?: string, name?: string) => {
  if (name !== undefined) return Object.hasOwn(NAMED, name.toLowerCase()) ? NAMED[name.toLowerCase()] : match;
  const point = hex !== undefined ? parseInt(hex, 16) : parseInt(decimal ?? '', 10);
  return point <= 0x10ffff ? String.fromCodePoint(point) : match;
});

/**
 * 題目第一格前面的字結尾是開頭的引號或括號嗎（§1 第 5 點最後一項）：引號跟著第一格，換一種排法就跟錯詞塊。看解開字元參照後看得到的字（L2 第二輪 F1、F3）：
 * - 開頭的括號、引號（`(`、`“`、`「`…）是；
 * - 雙直引號（半形、全形當同一種）照成對數：到這裡是單數個，最後一個就是開頭的（`—"`、`:"` 是，`"I'm tired," ` 不是）；
 * - 單直引號不數（L2 第三輪 F6）：前一個字是字母或數字的是所有格或結束的引號（`boys' `），不是；其他的看不出來，當成是；
 * - 最後是認不得的字元參照：看不出是不是引號，當成是（這一題只照題目那一行判）。
 */
function opensFirstBlock(head: string): boolean {
  const visible = decoded(visibleText(head, 'starts')).replace(/\s+$/u, '');
  if (/&#?[a-zA-Z0-9]+;$/.test(visible)) return true;
  const chars = [...visible];
  const last = chars.at(-1) ?? '';
  if (/[\p{Ps}\p{Pi}]/u.test(last)) return true;
  const word = (char: string | undefined): boolean => char !== undefined && /[\p{L}\p{N}]/u.test(char);
  if (last === '"' || last === '＂') return chars.filter(char => char === '"' || char === '＂').length % 2 === 1;
  // 單引號也當撇號用（所有格 boys'、年代 '90s），數不準（L2 第三輪 F6）：前一個字是字母或數字的是所有格或結束的引號，其他的看不出來，算開頭。
  if (last === "'" || last === '＇') return !word(chars.at(-2));
  return false;
}

/** 一題底下的另一種排法（§1 第 1～7 點）：認得的照寫的順序放進 others；認不得的提示，照背面補充顯示（prompt.extras 不動）。 */
function readOthers(line: number, extras: readonly string[], cells: SentenceCells, looseCase: boolean): { cells: SentenceCells; others: SentenceAlt[]; problems: KindProblem[] } {
  const others: SentenceAlt[] = [], written: string[][] = [], problems: KindProblem[] = [];
  const opening = opensFirstBlock(cells.head);
  for (const source of extras) {
    if (!ALT_LIKE.test(source)) continue;
    const read = readOther(source, cells, others, opening, looseCase);
    if (typeof read === 'string') problems.push({ line, level: 'hint', code: 'order-alt-invalid', message: `這一行另一種排法不認，照背面補充顯示：${read}` });
    else { others.push(read.other); written.push(read.written); }
  }
  if (others.length && arrangements(cells.words) - 1 - others.length < 2) {
    problems.push({ line, level: 'hint', code: 'order-alt-all-right', message: '詞塊的排法扣掉列出的對的順序，排錯的剩不到兩種，很容易猜對；換一句，或多挖一塊' });
  }
  return { ...looseCase && others.length ? settleCase(cells, others, written) : { cells, others }, problems };
}

/**
 * 字鍵的大小寫看每一行一起決定（syntax.md §12-4，只有格式 2）：同一塊有一行寫小寫的，大寫是因為放在句首，用小寫的寫法；
 * 每一行都大寫、其中有一行不在句首的是名字，照留（lower 是 false，markLowerHeads 不再判斷）；其餘的照 §2-3，由 markLowerHeads 決定。
 */
function settleCase(cells: SentenceCells, others: readonly SentenceAlt[], written: readonly (readonly string[])[]): { cells: SentenceCells; others: SentenceAlt[] } {
  const rows = [{ words: cells.words, as: cells.words }, ...others.map((other, i) => ({ words: other.words, as: written[i] }))];
  const small = new Map<string, string>();
  rows.forEach(row => { row.words.forEach((word, at) => { if (isCapital(word) && !isCapital(row.as[at])) small.set(word, row.as[at]); }); });
  const settled = (words: readonly string[]): string[] => words.map(word => small.get(word) ?? word);
  const [first] = settled(cells.words);
  const named = isCapital(first) && rows.some(row => row.words.some((word, at) => word === first && !(at === 0 && cells.starts[0])));
  return { cells: { ...cells, words: settled(cells.words), ...named ? { lower: false } : {} }, others: others.map(other => ({ ...other, words: settled(other.words) })) };
}
/** 詞塊的第一個字母是大寫嗎（前面可以有引號）。 */
const isCapital = (block: string): boolean => /^[^\p{L}]*\p{Lu}/u.test(block);

/** 一行另一種排法：認得的回傳詞塊與格後面的字，認不得的回傳原因（給家長看的一句）。written 是這一行自己寫的詞塊，只有 looseCase 時會和題目那一行差大小寫。 */
function readOther(source: string, cells: SentenceCells, before: readonly SentenceAlt[], opening: boolean, looseCase: boolean): { other: SentenceAlt; written: string[] } | string {
  if (source.includes('\n')) return '另一種排法寫在同一行，底下不放子項目、程式碼或其他內容';
  if (!source.startsWith(ALT_LABEL)) return '開頭寫成「另一種排法：」（全形冒號，前面不空格）';
  if (opening) return '題目第一格前面的字結尾是開頭的引號或括號，每一種排法都會在句首帶著它；這一題只照題目那一行判';
  const text = source.slice(ALT_LABEL.length);
  const { blanks } = questionSyntax(text);
  const blocks = readBlocks(text, blanks);
  if (!blocks) return '要和題目一樣是兩格以上的填空，每一格是純文字的詞塊（不放連結、程式碼、底線，不能只有標點）';
  const { tails } = blocks;
  const words = looseCase ? pairedBlocks(blocks.words, cells.words) : blocks.words;
  if (words.length !== cells.words.length) return `詞塊有 ${String(words.length)} 塊，題目那一行是 ${String(cells.words.length)} 塊；每一種排法用同樣的詞塊，只換順序`;
  const extra = without(words, cells.words), missing = without(cells.words, words);
  if (extra.length) return `詞塊和題目那一行不一樣（這一行有「${extra.join('」「')}」，題目那一行是「${missing.join('」「')}」）；每一種排法用同樣的詞塊，只換順序，句首那塊也寫小寫`;
  const space = (part: string): string => part.replace(/\s+/g, ' ').trim();
  const head = space(text.slice(0, blanks[0].start));
  if (!space(cells.head).endsWith(head)) return `第一格前面的「${head}」不是題目第一格前面那段的結尾；可以不寫，要寫就照抄題目那段的結尾`;
  const at = tails.findIndex((tail, i) => tail !== cells.tails[i] && !(plainMarks(tail) && plainMarks(cells.tails[i])));
  if (at >= 0 && /[\p{L}\p{N}]/u.test(tails[at] + cells.tails[at])) return `第 ${String(at + 1)} 格後面的字和題目那一行不同（「${tails[at]}」對「${cells.tails[at]}」）；空格外面的字每一種排法都要一樣，只有標點可以不同，會移動的字挖成詞塊`;
  if (at >= 0) return `第 ${String(at + 1)} 格後面不一樣的地方只能是一般的標點與空白（「${tails[at]}」對「${cells.tails[at]}」）；* _ % # & [ ] \\ 和 :: 在 Obsidian 是格式記號，放在會移動的位置會讓空格跑掉`;
  const same = (other: readonly string[]): boolean => other.every((word, i) => word === words[i]);
  if (same(cells.words)) return '和題目那一行的順序相同';
  if (before.some(other => same(other.words))) return '和前面另一行的順序相同';
  return { other: { words, tails, source }, written: blocks.words };
}

/** 這一行的每一塊換成題目那一行的寫法：先配一字不差的，剩下的不分大小寫，配得到唯一的一種才換；配不到的照原文（上面會說哪一塊不一樣）。 */
function pairedBlocks(words: readonly string[], base: readonly string[]): string[] {
  const left = without(base, words), rest = without(words, base);
  const found = new Map<string, string[]>();
  for (const word of new Set(rest)) found.set(word, [...new Set(left.filter(each => each.toLowerCase() === word.toLowerCase()))]);
  const used = [...base];
  return words.map(word => {
    const at = used.indexOf(word);
    if (at >= 0) { used.splice(at, 1); return word; }
    const same = found.get(word) ?? [];
    return same.length === 1 ? same[0] : word;
  });
}

/**
 * 格後面會因排法不同的字只能是一般的標點與空白（§1 第 4 點，L2 第一輪 R4）：Obsidian 的格式記號（`%%` 註解、`::` 問答、`*`、`_`、`#` 標籤、
 * `&` 字元參照、`[`、`]`、`\\`）和其他符號（`=`、`~`、`$`…）不算，拼在一起會吃掉空格的記號，畫面就把格子放到句尾。
 */
const plainMarks = (tail: string): boolean => /^[\s\p{P}]*$/u.test(tail) && !/[*_\\%#&[\]]|::/.test(tail);

/** a 有、b 沒有的詞塊（同一塊寫兩次算兩塊）。 */
function without(a: readonly string[], b: readonly string[]): string[] {
  const left = [...b];
  return a.filter(word => {
    const i = left.indexOf(word);
    if (i < 0) return true;
    left.splice(i, 1);
    return false;
  });
}

/** 詞塊有幾種不同的排法（相同文字的詞塊互換算同一種，§1 第 7 點）：n! 除以每一種重複次數的階乘，一塊一塊乘上去。 */
function arrangements(words: readonly string[]): number {
  const seen = new Map<string, number>();
  let total = 1;
  words.forEach((word, i) => {
    const count = (seen.get(word) ?? 0) + 1;
    seen.set(word, count);
    total = total * (i + 1) / count;
  });
  return total;
}

// ── 句首那塊的大寫（D-266 第 4 點）：寫成大寫會洩漏誰在第一個，出卡時照小寫出；專有名詞這類一律大寫的照留。 ──

/** 在哪裡都大寫的字：星期、月份（May 也是助動詞，不列）、稱謂。 */
const ALWAYS_CAPITAL = new Set([
  'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday',
  'January', 'February', 'March', 'April', 'June', 'July', 'August', 'September', 'October', 'November', 'December',
  'Mr', 'Mrs', 'Ms', 'Dr',
]);

/**
 * 卡組裡寫在句子中間的大寫字（前面是小寫字母或逗號、分號、冒號加空白；== * _ 先拿掉）：當成人名、地名這類專有名詞。
 * 只看解析好的目標名稱與題目（問答的題目與答案、填空那一行；沒寫名稱的目標不讀名稱），屬性、備註、補充、另一種排法（寫錯位置的也算）與一般筆記不算
 * （L2 R2、第二輪、第三輪）；一行一行分開找，連結照顯示的字：上一行的最後一個字和下一行的句首不連起來。
 * 連字號接著的算同一個字（Anne-Marie）；前一個大寫字不吃掉後一個的位置（John Smith 兩個都算）。
 */
function capitalNames(targets: readonly Target[]): Set<string> {
  const names = new Set<string>();
  // 不用 lookbehind（iOS 16.4 以前不支援）：每找到一個，從它最後一個字母接著找，下一個名字前面的小寫字母才不會被吃掉。
  const find = /[\p{Ll},;:][ \t\u00a0]+(\p{Lu}\p{L}*(?:-\p{L}+)*)/gu;
  for (const target of targets) {
    // 沒寫名稱的目標，名稱是題目接成一行（換行變空白），題目已經會讀：不讀名稱（L2 第三輪）。
    const texts = [...target.implicit ? [] : [target.name], ...target.prompts.flatMap(prompt => prompt.kind === 'qa' ? [prompt.question, prompt.answer] : [prompt.text])];
    // 一行一行找；寫錯位置的另一種排法（和題目同層、接在答案的續行）也不算，認法和 parse.ts 的提示同一個 ALT_LIKE。
    for (const line of texts.flatMap(text => text.split('\n'))) {
      if (ALT_LIKE.test(line)) continue;
      const plain = visibleText(line, 'starts').replace(/[=*_]/g, '');
      find.lastIndex = 0;
      for (let match = find.exec(plain); match; match = find.exec(plain)) {
        names.add(match[1]);
        find.lastIndex = match.index + match[0].length - 1;
      }
    }
  }
  return names;
}

/** 句首那塊要不要照小寫出：第一個字開頭大寫，又不是 I（含 I'm）、兩個字母以上全大寫（含 U.S. 這種帶句點的縮寫）、一律大寫的字或卡組裡句中也大寫的字。 */
function lowersHead(block: string, names: ReadonlySet<string>): boolean {
  const word = /^\p{L}[\p{L}'’-]*/u.exec(block)?.[0];
  if (!word || !/^\p{Lu}/u.test(word)) return false;
  if (word === 'I' || /^I['’]/u.test(word)) return false;
  // 帶句點的縮寫（U.S.、U.K.）也算全大寫（GitHub 上的 Codex 審查）。
  if (/^(?:\p{Lu}\.){2,}/u.test(block)) return false;
  const bare = word.replace(/['’].*$/u, '');
  if (bare.length >= 2 && bare === bare.toUpperCase()) return false;
  return !ALWAYS_CAPITAL.has(bare) && !names.has(bare);
}

/** 英文卡組的句子排序，句首那塊要照小寫出的題標上 lower（parse.ts 讀完整份才呼叫，人名要看整份卡組）。`沿用` 併進新的題目之後會再算一次，上次標的不算數。 */
export function markLowerHeads(targets: readonly Target[]): void {
  let names: Set<string> | null = null;
  for (const target of targets) {
    const kind = target.kind;
    if (kind?.id !== 'order' || kind.order.style !== 'sentence' || kind.order.lang !== undefined) continue;
    const order = kind.order;
    if (!order.prompts.some(cells => cells.lower !== false && cells.starts[0] && /^\p{Lu}/u.test(cells.words[0]))) continue;
    names ??= capitalNames(targets);
    const seen = names;
    target.kind = { id: 'order', order: { ...order, prompts: order.prompts.map(cells => {
      if (cells.lower === false) return cells;
      const { lower: _, ...fresh } = cells;
      return cells.starts[0] && lowersHead(cells.words[0], seen) ? { ...fresh, lower: true as const } : fresh;
    }) } };
  }
}
