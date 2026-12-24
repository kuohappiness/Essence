import { countBlanks, forbiddenOption, poemOf, sentenceOf, typedAnswer } from '../question-types.ts';
import type { Prompt } from '../types.ts';
import { stripEmphasis, withoutComments } from '../visible.ts';
import type { Choices, ReadQuestion, Style } from './faces.ts';
import { compareValue, optionKey } from './keys.ts';
import { hasHan, hasSeparator, likelyWord, PARTS, splitChoices } from './lines.ts';
import type { PartWord } from './lines.ts';
import type { ChoiceLine, Report, Row } from './rows.ts';

// 每一題算哪一份、出成哪一種（syntax.md §12-3～§12-5）：看這一筆的種類與選項，`沿用` 底下的題目看原來那一筆的（relate.ts）。
// 鍵只看這一題自己：看不出來的標錯誤、不出題，不猜。

export type EntryKind = 'general' | 'word' | 'compare' | 'couplet';
/** 判斷一題要看的：這一筆的種類、同一層的選項；meaning 是英文單字那一行的意思，沒有中文的句子畫面在後面接上它，名稱不是那種寫法時是 null；english 是英文的卡組。 */
export interface EntryContext { kind: EntryKind; choices: Choices | null; meaning: string | null; english: boolean }

/** 讀一行選項；讀不成時回傳原因。 */
export function readChoices({ body, nested }: ChoiceLine): Choices | string {
  if (nested) return '選項要寫在同一行，用 ;; 隔開';
  const texts = splitChoices(body), keys = texts.map(optionKey), values = texts.map(compareValue);
  if (texts.length < 2) return '至少要兩個，用 ;; 隔開';
  if (keys.some(key => key === null)) return '有一個是空的，或還留著 **、==、%%';
  // 寫的字和鍵各看一次：鍵會去掉粗體與看不見的字元，去掉之後才連成的 `::`、`;;` 也不能進紀錄。
  const forbidden = forbiddenOption(texts) ?? forbiddenOption(keys as string[]);
  if (forbidden) return '的' + forbidden;
  if (new Set(values).size < values.length) return '有重複的';
  return { texts, keys: keys as string[], values: values as string[], group: JSON.stringify([...values].sort()) };
}

/** 要寫的字也出現在意思裡（`go｜v. 去 (go-went-gone)`）：接上去就是把答案寫在題目上。整個字才算。 */
function shows(meaning: string, answers: readonly string[]): boolean {
  const words = (text: string): string => ` ${text.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()} `;
  return answers.some(answer => words(meaning).includes(words(answer)));
}

export function judgeRows(rows: readonly Row[], { kind, choices, meaning, english }: EntryContext, report: Report): ReadQuestion[] {
  const wrong = (at: { line: number }, message: string, code: Parameters<Report>[1] = 'question-invalid'): void => { report(at, code, message, 'error'); };
  const ignored = (at: { line: number }, message: string): void => { report(at, 'row-ignored', message, 'error'); };
  const questions: ReadQuestion[] = [];
  /** 答案是哪幾個選項；讀不成時回傳原因。 */
  function answersIn(answer: string, among: Choices, many: boolean): number[] | string {
    if (!many && hasSeparator(answer)) return '只能有一個答案';
    const items = many ? splitChoices(answer) : [withoutComments(answer).trim()];
    const found = items.map(item => { const value = compareValue(stripEmphasis(item, 'paired')); return value === null ? -1 : among.values.indexOf(value); });
    if (found.includes(-1)) return `答案「${items[found.indexOf(-1)]}」不在選項裡`;
    return new Set(found).size < found.length ? '答案寫了兩次一樣的' : found;
  }
  /** 剛好一個空格的一題（打字、點選）：`==答案==`，或 `::` 左邊最多一個 `＿＿`。挖空的換成 `＿＿`；讀不成時回傳原因。 */
  function oneBlank(row: Row): { question: string; answer: string } | string {
    if (row.colon >= 0) {
      if (row.stacked || row.answer.includes('\n')) return '答案要寫在同一行';
      return countBlanks(row.question) > 1 ? '只能有一個空格' : { question: row.question, answer: row.answer };
    }
    if (row.blanks.length !== 1) return '只能有一個空格';
    const [{ start, end }] = row.blanks;
    return { question: row.body.slice(0, start) + '＿＿' + row.body.slice(end), answer: row.body.slice(start + 2, end - 2).trim() };
  }
  const qa = (row: Row, { question, answer }: { question: string; answer: string }, typed: readonly string[] | null): Prompt => ({ kind: 'qa', line: row.line, question, answer, extras: row.extras, typed, fingerprint: row.print });
  const flip = (row: Row): Prompt => row.colon >= 0 ? qa(row, row, null) : { kind: 'cloze', line: row.line, text: row.body, blanks: row.blanks, extras: row.extras, fingerprint: row.print };
  const accept = (row: Row, part: string, style: Style, prompt: Prompt): void => { questions.push({ part, word: row.word !== null && row.word in PARTS ? row.word as PartWord : null, prompt, style }); };

  /** 照自己這一題的選項、或同一層的選項點選；沒有選項就翻面。 */
  function pickOrFlip(row: Row, own: Row['own'], part: string, shared: Choices | null): void {
    let among = shared;
    if (own.length > 1) { wrong(own[1], '同一題底下只能有一行「選項」，這一題先不出'); return; }
    if (own.length) {
      const read = readChoices(own[0]);
      if (typeof read === 'string') { wrong(own[0], `「選項」這一行${read}，這一題先不出`); return; }
      among = read;
    }
    if (!among) { accept(row, part, { id: 'flip' }, flip(row)); return; }
    const read = oneBlank(row);
    if (typeof read === 'string') { wrong(row, `有選項的題目${read}`); return; }
    const answers = answersIn(read.answer, among, true);
    if (typeof answers === 'string') { wrong(row, answers); return; }
    accept(row, part, { id: 'single', choices: among, answers }, qa(row, read, null));
  }
  function typedQuestion(row: Row, part: string): void {
    const read = oneBlank(row);
    if (typeof read === 'string') { wrong(row, `打字的題目${read}`); return; }
    if (hasSeparator(read.answer)) { wrong(row, '打字的題目不能用 ;;；好幾種說法都算對時，用一條直線 | 隔開'); return; }
    const { typed, problem } = typedAnswer(read.answer, row.word ?? '打字');
    if (problem) { wrong(row, problem.message, problem.code); return; }
    const bare = part !== '' && !hasHan(read.question);
    const added = bare && meaning && !shows(meaning, typed ?? []) ? `${read.question}（${meaning}）` : null;
    if (bare && added === null) report(row, 'row-note', meaning ? '名稱那一行的意思裡有這一題的答案，不接在題目後面；在這一行後面補上中文意思' : '這一行沒有中文，畫面上看不出要寫哪個字；在後面補上中文意思');
    accept(row, part, { id: 'typing' }, { ...qa(row, read, typed), ...added === null ? {} : { front: added } });
  }

  /** 一聯詩（§12-3）：剛好一個空格，而且只有一邊有字；字在後面是上句。 */
  const lineOf = (row: Row): 1 | 2 | null => {
    if (row.word !== '接句' || row.colon >= 0 || row.blanks.length !== 1) return null;
    const spoken = (part: string): boolean => /[\p{L}\p{N}]/u.test(part);
    const before = spoken(row.body.slice(0, row.blanks[0].start)), after = spoken(row.body.slice(row.blanks[0].end));
    return before === after ? null : after ? 1 : 2;
  };
  const poemWords = (row: Row): string => row.body.replace(/[^\p{L}\p{N}]/gu, '');

  function readRow(row: Row): void {
    if (row.colon < 0 && !row.blanks.length) { wrong(row, `「${row.word ?? ''}」這一行沒有答案：寫成 ==答案==，或「題目 :: 答案」`, 'missing-answer'); return; }
    if (row.colon >= 0 && !row.question) { wrong(row, '這一題 :: 的左邊沒有題目', 'empty-question'); return; }
    if (row.colon >= 0 && !row.answer.trim()) { wrong(row, '這一題 :: 的右邊沒有答案', 'missing-answer'); return; }
    if (row.linked && kind !== 'general') { wrong(row, '單字、比較與一聯詩的連結底下不放題目：看不出算哪一份'); return; }
    // 選項寫在不用選項的題目底下：那一行不採用，題目照原本的樣子出（§12-5）。
    let { own } = row;
    if (own.length && (kind === 'compare' || (row.word !== null && row.word !== '讀音'))) {
      for (const at of own) ignored(at, kind === 'compare' ? '比較的題目底下不寫「選項」，這一行不採用' : `「${row.word ?? ''}」的題目底下不寫「選項」，這一行不採用`);
      own = [];
    }
    if (kind === 'word') {
      if (row.word !== null && !(row.word in PARTS)) { wrong(row, `「${row.word}」的題目不放在字詞這一筆，看不出算哪一份；另外寫成一筆`); return; }
      if (row.word === null) { const meant = likelyWord(row.text); wrong(row, `看不出這一題算哪一份${meant ? `；是不是要寫「${meant}」` : '，前面要寫「拼字：」「字形：」這類開頭詞'}`); return; }
      const part = row.word as PartWord, suffix = '.' + PARTS[part];
      if (part === '字形' || part === '讀音' || part === '字義') pickOrFlip(row, own, suffix, null);
      else typedQuestion(row, suffix);
      return;
    }
    if (kind === 'compare') {
      if (row.word !== null) { wrong(row, `比較的題目前面不寫「${row.word}」`); return; }
      if (!choices) return;
      const read = oneBlank(row);
      if (typeof read === 'string') { wrong(row, `比較的題目${read}`); return; }
      const answers = answersIn(read.answer, choices, false);
      if (typeof answers === 'string') { wrong(row, `比較的題目${answers}`); return; }
      const question = countBlanks(read.question) ? read.question : read.question + ' ＿＿';
      accept(row, ':' + choices.keys[answers[0]], { id: 'group', choices, at: answers[0] }, qa(row, { question, answer: read.answer }, null));
      return;
    }
    if (kind === 'couplet') {
      const index = lineOf(row);
      if (index === null) wrong(row, '一聯詩寫成「接句：白日依山盡，==黃河入海流==。」：前面寫「接句」，只挖一句，另一句留著');
      else if (questions.some(each => each.style.id === 'couplet' && each.style.index === index)) wrong(row, '上句、下句各只能有一題');
      else accept(row, '.' + String(index), { id: 'couplet', index }, flip(row));
      return;
    }
    // 只有 `沿用` 的題目會走到這裡：一筆自己的題目有這些開頭詞，就不是一般的一筆。
    if (row.word !== null && (row.word in PARTS || row.word === '接句')) { wrong(row, `原來那一筆不是${row.word === '接句' ? '一聯詩' : '字詞'}，「${row.word}」的題目看不出算哪一份`); return; }
    if (row.word === '打字') { typedQuestion(row, ''); return; }
    if (row.word === '排序' || row.word === '全詩') {
      const prompt = flip(row);
      const read = row.word === '全詩' ? { sentence: poemOf('', prompt, []), problems: [] } : sentenceOf('', [prompt], english, true);
      if (!read.sentence) { wrong(row, read.problems.at(0)?.message ?? `「${row.word}」要在一行裡挖兩格以上，每一格是純文字：==甲==、==乙==`); return; }
      accept(row, '', { id: row.word === '全詩' ? 'poem' : 'sentence' }, prompt);
      return;
    }
    const meant = likelyWord(row.text);
    if (meant) report(row, 'row-note', `是不是要寫「${meant}」？現在當成沒有開頭詞的題目`);
    pickOrFlip(row, own, '', choices);
  }

  rows.forEach(readRow);
  if (kind !== 'couplet') return questions;
  // 兩行要是同一聯（§12-4）：不是的兩題都不出，其中一行挖壞了也比：分不出它原本是不是這一聯。
  const verses = rows.filter(row => row.word === '接句');
  if (new Set(verses.map(poemWords)).size <= 1) return questions;
  for (const row of verses) if (lineOf(row) !== null) wrong(row, '兩行接句不是同一聯：去掉 == 與標點之後，要一字不差');
  return [];
}
