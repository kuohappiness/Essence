import { stripEmphasis, writeNotes } from '../deck/index.ts';
import type { Note, NoteSection } from '../deck/index.ts';
import { verbForms } from './verb-forms.ts';

// 單字表變成筆記（tasks/english-cards-v2.md PR 4、card-rules/next/v2/words.md〈交什麼〉）：AI 一個字交一段，名稱、括號、縮排、動詞變化由程式寫。
// ID 與屬性在 notes-draft.ts 加；寫錯的題目由讀卡組的程式判斷（notes-check.ts），這裡只說讀不懂的那幾行。

/** 一行：開頭詞與後面的字；details 是跟著這一題的 `詳解`。 */
interface WordRow { label: string; text: string; details: string[] }
/** 一個字的一個意思。line 是 AI 那一段的第幾行（從 0 算）；carry 是 `沿用` 的代號。 */
export interface Word { line: number; branch: string | null; word: string; pos: string; meaning: string; noSpell: boolean; second: boolean; carry: string | null; rows: WordRow[] }
export interface WordIssue { line: number; word: string | null; message: string }
/** 「以後再做」的一行，和另外抄的那一份單字表同一種寫法：`字｜詞性｜意思`。 */
export interface ListedWord { word: string; pos: string; meaning: string }

/** 考的句子：讀卡組時一種一份進度。 */
export const QUESTIONS: readonly string[] = ['拼字', '過去式', '過去分詞', '複數', '比較級', '最高級'];
const LABEL = new RegExp(`^(${[...QUESTIONS, '例句', '怎麼記', '詳解'].join('|')})\\s*[：:]\\s*(.*)$`);
const cells = (line: string): string[] => line.split(/[｜|]/).map(cell => stripEmphasis(cell.trim(), 'wrapped'));
/** 清單符號與頭尾的空白不算，字外面的粗體也不算。 */
const plain = (line: string): string => line.trim().replace(/^[-*+]\s+/, '');
const contentOf = (segment: string): string[] => segment.trim() === '無' ? [] : segment.split(/\r?\n/);

/** 讀 `<<<單字>>>` 那一段。 */
export function readWords(segment: string): { words: Word[]; issues: WordIssue[] } {
  const words: Word[] = [], issues: WordIssue[] = [];
  let branch: string | null = null, current: Word | null = null;
  for (const [line, raw] of contentOf(segment).entries()) {
    const text = plain(raw), heading = /^#{1,6}\s+(.+)$/.exec(text), label = LABEL.exec(text);
    const wrong = (message: string): void => { issues.push({ line, word: current?.word ?? null, message }); };
    if (!text) continue;
    if (heading) { branch = heading[1].trim(); current = null; continue; }
    if (label) {
      if (!current) { wrong('這一行不在任何一個字底下'); continue; }
      const last = current.rows.at(-1);
      if (label[1] !== '詳解') current.rows.push({ label: label[1], text: label[2], details: [] });
      else if (last && QUESTIONS.includes(last.label)) last.details.push(label[2]);
      else wrong('「詳解」要寫在它說明的那一題下面');
      continue;
    }
    const [word, pos = '', meaning = '', ...marks] = cells(text);
    if (!meaning || !/[A-Za-z]/.test(word)) { wrong(`看不懂這一行：「${text}」。每個字的第一行寫「字｜詞性｜意思」，其他每一行都要有開頭詞`); continue; }
    current = { line, branch, word, pos, meaning, noSpell: false, second: false, carry: null, rows: [] };
    for (const mark of marks.flatMap(each => each.split('、')).map(each => each.trim()).filter(Boolean)) {
      const carry = /^沿用[：:\s]*\^?([a-z0-9]{6})$/.exec(mark);
      if (mark === '不拼') current.noSpell = true;
      else if (mark === '第二個意思') current.second = true;
      else if (carry) current.carry = carry[1];
      else wrong(`看不懂標記「${mark}」：只有「不拼」「第二個意思」「沿用 代號」三種`);
    }
    words.push(current);
  }
  return { words, issues };
}

/** 讀一行一個的單字：`<<<以後再做>>>`，或另外抄的那一份。讀不懂的行放 unread。 */
export function readList(segment: string): { list: ListedWord[]; unread: string[] } {
  const list: ListedWord[] = [], unread: string[] = [];
  for (const raw of contentOf(segment)) {
    const text = plain(raw), [word, pos = '', meaning = ''] = cells(text);
    if (word && pos && meaning) list.push({ word, pos, meaning }); else if (text) unread.push(text);
  }
  return { list, unread };
}

/** 名稱左邊的字。第二個意思寫進括號（syntax.md §12-6）；同一份裡排在後面的同一個字，AI 忘了標也算。 */
export function nameOf({ word, pos, meaning, second }: Word, again: boolean): string {
  if (!second && !again) return `${word}｜${pos} ${meaning}`;
  // 意思裡的括號拿掉：讀的時候只認最後一組、裡面沒有括號的。
  return `${word}（${meaning.replace(/[（(][^（）()]*[）)]/g, '').replace(/[（）()]/g, '').trim() || pos}）｜${pos} ${meaning}`;
}
export const noteOf = ({ label, text, details }: WordRow): Note => ({ text: `${label}：${text}`, children: details.map(each => ({ text: `詳解：${each}` })) });

/** 照分枝排好：筆記裡的順序。沒有分枝的只能寫在最前面，不然會算進上一枝。 */
export function branchesOf(words: readonly Word[]): { heading: string | null; words: Word[] }[] {
  const branches: { heading: string | null; words: Word[] }[] = [];
  for (const word of words) {
    const found = branches.find(each => each.heading === word.branch);
    if (found) found.words.push(word); else branches.push({ heading: word.branch, words: [word] });
  }
  return [...branches.filter(({ heading }) => heading === null), ...branches.filter(({ heading }) => heading !== null)];
}

/** 組成單字那一篇的內文。later 是「以後再做」，remarks 是備註那一段（照 AI 寫的）。 */
export function writeWords(words: readonly Word[], later: readonly ListedWord[], remarks: string): string {
  const seen = new Set<string>();
  const again = new Map(words.filter(({ carry }) => carry === null).map(word => { const key = word.word.toLowerCase(), before = seen.has(key); seen.add(key); return [word, before]; }));
  const ordered: NoteSection[] = branchesOf(words).map(branch => ({ heading: branch.heading, notes: branch.words.map((word): Note => {
    if (word.carry !== null) return { text: `沿用：${word.carry} ${word.word}`, children: word.rows.map(noteOf) };
    const forms = verbForms(word.word, word.pos);
    return { text: nameOf(word, again.get(word) ?? false), children: [...forms === null ? [] : [{ text: `動詞變化：${forms}` }], ...word.rows.map(noteOf)] };
  }) }));
  // 「以後再做」不寫 ｜：英文單字那一行本身就是題目，寫了就會排進複習（syntax.md §12-2、§12-9）。
  if (later.length) ordered.push({ heading: '以後再做', notes: later.map(({ word, pos, meaning }) => ({ text: `${word}（${pos} ${meaning}）` })) });
  const lines = contentOf(remarks).map(plain).filter(Boolean);
  return (lines.length ? ['> [!note] 給家長的備註', ...lines.map(line => `> - ${line}`)].join('\n') + '\n\n' : '') + writeNotes(ordered);
}

/** 考的那一句：前後與 `==答案==` 分開，答案照 | 切開。不是剛好一格的是 null（讀卡組時會標錯誤）。 */
export function cloze(text: string): { question: string; answers: string[] } | null {
  const blanks = [...text.matchAll(/==([^=\n]+)==/g)];
  if (blanks.length !== 1) return null;
  const [{ index, 0: all, 1: answer }] = blanks;
  return { question: `${text.slice(0, index)}＿＿${text.slice(index + all.length)}`, answers: answer.split('|').map(each => each.trim()) };
}
