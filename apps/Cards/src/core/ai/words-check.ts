import { cloze, QUESTIONS } from './words.ts';
import type { ListedWord, Word, WordIssue } from './words.ts';

// 單字表的檢查（tasks/english-cards-v2.md PR 4）：每個字自己寫得對不對，和另外抄的那一份比有沒有漏。題目的寫法由讀卡組的程式判斷（notes-check.ts）。

/** 英文比對用：不分大小寫，標點、中文與連續空白都當成一個空白。 */
const english = (text: string): string => text.toLowerCase().replace(/[’‘]/g, "'").replace(/[^a-z0-9']+/g, ' ').trim();
/** text 裡看得到 words 這個英文字或片語（words 先整理過）。 */
const shows = (text: string, words: string): boolean => words !== '' && ` ${english(text)} `.includes(` ${words} `);
/** 一句英文的樣子：中文不看，考的句子把答案填回去。 */
const sentence = (text: string): string => { const read = cloze(text); return english(read ? read.question.replace('＿＿', read.answers[0]) : text); };

/** 每個字的問題，照順序。會退回給 AI 重寫那幾個字。 */
export function checkWords(words: readonly Word[]): WordIssue[] {
  const issues: WordIssue[] = [], used = new Map<string, string>(), seen = new Set<string>();
  for (const word of words) {
    const wrong = (message: string): void => { issues.push({ line: word.line, word: word.word, message }); };
    const entry = `${word.word.toLowerCase()}｜${word.meaning}`;
    if (seen.has(entry)) wrong('同一個字、同一個意思寫了兩次');
    seen.add(entry);
    const spelled = word.rows.some(({ label }) => label === '拼字');
    if (!word.rows.some(({ label }) => label === '例句')) wrong('少了「例句」');
    if (!word.noSpell && !spelled) wrong('少了「拼字」；只要認得的字要標「不拼」');
    if (word.noSpell && spelled) wrong('標了「不拼」，又寫了「拼字」');
    for (const { label, text } of word.rows) {
      if (label !== '例句' && !QUESTIONS.includes(label)) continue;
      const same = sentence(text), before = used.get(same);
      if (same && before !== undefined) wrong(`「${text}」和${before === word.word ? '這個字的另一句' : `「${before}」的`}句子相同，換一句`);
      used.set(same, word.word);
      const read = label === '例句' ? null : cloze(text);
      if (!read) continue;
      // 括號裡給的原形也在題目裡：規則沒變的（cut、put）不出。
      const shown = read.answers.find(answer => shows(read.question, english(answer)));
      if (shown !== undefined) wrong(`「${label}」的題目裡看得到答案「${shown}」`);
      // 連介系詞一起拼的，開頭是那個字；片語的時態、受詞會變，不比。同一個說法的別種寫法（color | colour）有一個是就好。
      const own = english(word.word);
      if (label === '拼字' && /^[a-z'-]+$/i.test(word.word) && !read.answers.some(answer => ` ${english(answer)} `.startsWith(` ${own} `))) wrong(`「拼字」要打的是「${read.answers[0]}」，不是「${word.word}」的原形`);
    }
  }
  return issues;
}

/** 一段說明裡提到這個字。 */
export const mentions = (text: string, word: string): boolean => shows(text, english(word));

/** 和另外抄的那一份比出來的。兩份都可能錯，不知道誰對，所以一起交給製卡的 AI 再看一次教材。 */
interface WordDiff {
  /** 抄的那一份有、單字卡沒有。 */
  missing: ListedWord[];
  /** 單字卡有、抄的那一份沒有；標「不拼」的多半是講義的片語，本來就不在單字表，不列。 */
  extra: string[];
  /** 只差一兩個字母：多半是其中一份抄錯。 */
  spelling: { made: string; copied: string }[];
  /** 同一個字，意思沒有一個相同。 */
  meaning: { word: string; made: string[]; copied: string }[];
}

/** 意思拆成一個一個的說法；括號裡的補充不算。 */
const senses = (meaning: string): string[] => meaning.replace(/[（(][^（）()]*[）)]/g, '').split(/[、，,；;／/\s]+/).map(each => each.replace(/的$/, '')).filter(Boolean);
/** 差幾個字母（增、刪、改各算一個）。 */
function distance(a: string, b: string): number {
  let row = Array.from({ length: b.length + 1 }, (_, i) => i);
  for (let i = 1; i <= a.length; i++) {
    const next = [i];
    for (let j = 1; j <= b.length; j++) next.push(Math.min(row[j] + 1, next[j - 1] + 1, row[j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1)));
    row = next;
  }
  return row[b.length];
}

/** made 是單字卡做的，later 是它放進「以後再做」的（算有看到），copied 是另外抄的那一份。 */
export function compareWords(made: readonly Word[], later: readonly ListedWord[], copied: readonly ListedWord[]): WordDiff {
  const keyOf = ({ word }: { word: string }): string => english(word.replace(/[（(][^（）()]*[）)]/g, ''));
  const known = new Map<string, string[]>();
  for (const each of [...made, ...later]) known.set(keyOf(each), [...known.get(keyOf(each)) ?? [], each.meaning]);
  const listed = new Set(copied.map(keyOf));
  let missing = copied.filter(each => !known.has(keyOf(each))), extra = made.filter(each => !listed.has(keyOf(each)));
  const spelling: WordDiff['spelling'] = [];
  for (const each of extra) {
    const key = keyOf(each), close = key.length < 4 ? undefined : missing.find(other => distance(key, keyOf(other)) <= 2);
    if (!close) continue;
    spelling.push({ made: each.word, copied: close.word });
    missing = missing.filter(other => other !== close);
    extra = extra.filter(other => other !== each);
  }
  const meaning = copied.flatMap(each => {
    const mine = known.get(keyOf(each)), wanted = senses(each.meaning);
    // 沒有附中文的（家長貼上的單字）沒得比。
    return mine && wanted.length && !mine.some(one => senses(one).some(sense => wanted.some(other => sense.includes(other) || other.includes(sense)))) ? [{ word: each.word, made: mine, copied: each.meaning }] : [];
  });
  return { missing, extra: extra.filter(({ noSpell }) => !noSpell).map(({ word }) => word), spelling, meaning };
}
