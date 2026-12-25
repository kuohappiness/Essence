import { topicName } from '../deck/index.ts';
import { counterItems, counterPrompt, readCounter } from './counter.ts';
import { againPrompt, baseWord, content, draftOf, learnedLines, listed, mergeWords, nameIn, segments, taskLines, withNotices, wordDiffs, wordsToFix } from './lesson.ts';
import type { Fix, LessonAsk, LessonDone, LessonInput, LessonReplies, LessonStep, LessonUnread } from './lesson.ts';
import { bodyLines } from './notes-draft.ts';
import { mentions } from './words-check.ts';
import { readWords, writeWords } from './words.ts';
import type { ListedWord } from './words.ts';

// 貼上一串單字做成一篇單字卡（tasks/paste-words.md）：一課流程的單字那一段。沒有教材，貼上的那一份就是單字表，也拿它來對照。

export interface WordListInput extends LessonInput {
  /** 家長貼上的原文。 */
  pasted: string;
  /** 學過的字，新舊格式都算（state 的 aiWords）：只在舊格式有的還不能沿用，會多一份進度，寫在草稿最上面讓家長決定。 */
  learned: readonly string[];
}

/** 沒有課本的單元（syntax.md §12-10），冒號一律全形；沒寫名稱是 null。 */
export function topicUnit(name: string): string | null {
  const unit = `主題：${name.trim().replace(/^主題\s*[：:]\s*/, '')}`;
  return topicName(unit) ? unit : null;
}

const POS = /[\s(（｜|]((?:(?:n|v|vt|vi|aux|adj|adv|prep|conj|pron|int|art|num|det|phr)\.[\s/&,、]*)+)$/i;
const EDGE = /^[\s\-–—:：=｜|,，、;；~]+|[\s\-–—:：=｜|,，、;；~]+$/g;

/** 讀貼上的單字：一行一個，後面有沒有詞性、中文都可以。repeated 是貼了兩次、只算一次的；unread 是沒有英文的行。 */
export function readPasted(text: string): { words: ListedWord[]; repeated: string[]; unread: string[] } {
  const words: ListedWord[] = [], repeated: string[] = [], unread: string[] = [];
  for (const raw of text.split(/\r\n?|\n/)) {
    const line = raw.trim().replace(/^(?:[-*+•・●□☐]\s*)?(?:[(（]?\d+(?:[.)、．）:：]\s*|\s+))?/, '');
    if (!line) continue;
    // 第一個中文字（連同它前面的括號）起是中文，前面是英文與詞性。
    const at = line.search(/[(（]?\p{Script=Han}/u), meaning = (at < 0 ? '' : line.slice(at)).replace(/^[(（]([^()（）]*)[)）]$/, '$1').replace(/[｜|]/g, '、').trim();
    const left = ` ${(at < 0 ? line : line.slice(0, at)).replace(EDGE, '').replace(/([a-z]\.)[)）]$/i, '$1')}`, found = POS.exec(left);
    const word = (found ? left.slice(0, found.index) : left).replace(EDGE, ''), pos = found ? found[1].replace(EDGE, '') : '';
    if (!/[A-Za-z]/.test(word)) { unread.push(raw.trim()); continue; }
    const same = words.find(each => each.word.toLowerCase() === word.toLowerCase() && (each.meaning === meaning || !each.meaning || !meaning));
    if (!same) { words.push({ word, pos, meaning }); continue; }
    repeated.push(word);
    same.meaning ||= meaning;
    same.pos ||= pos;
  }
  return { words, repeated, unread };
}

const NO_MATERIAL = `### 這一次沒有教材

單字是家長貼上的，沒有課本，也沒有講義。上面說的單字表，就是下面〈貼上的單字〉。其他照舊，只有這幾件不同：

1. 每一個都做，不放進「以後再做」，也不多加別的字。沒寫詞性的自己補。
2. 沒寫中文的：學過的同一個字，用學過的那個意思，標 \`沿用\`；沒學過的，寫這個年級最先學的那一個意思。
3. 拼錯、但看得出是哪個字的：用對的拼法做，備註寫 \`拼錯：recieve，卡片用 receive\`。
4. 字和中文對不上，看不出家長要的是哪一個的：這個字不做，備註寫 \`對不上：desert 貼的是「甜點」；desert 是沙漠，甜點是 dessert\`。
5. 沒有課文的句子可以用：句子都自己造，只用這個年級學過的字和文法。`;

function wordListPrompt(input: WordListInput, words: readonly ListedWord[]): string {
  return [
    input.rules.words.trim(), taskLines(input, '沒有').join('\n'), NO_MATERIAL,
    [...listed('貼上的單字', words.map(({ word, pos, meaning }) => `- ${[word, pos, meaning].filter(Boolean).join('｜')}`)), ...learnedLines(input.known, words)].join('\n').trim(),
  ].join('\n\n') + '\n';
}

/** 下一步要做什麼；和 nextLesson 同一種用法，只有單字、找反例、退回一次三步。 */
export function nextWordList(input: WordListInput, replies: LessonReplies): LessonAsk | LessonDone | LessonUnread {
  const ask = (step: LessonStep, worker: LessonAsk['worker'], messages: LessonAsk['messages'], optional: boolean): LessonAsk => ({ kind: 'ask', step, worker, messages, after: messages.length > 1 ? 'words' : null, material: false, optional });
  const pasted = readPasted(input.pasted).words, prompt = wordListPrompt(input, pasted);
  if (replies.words === undefined || replies.words === null) return ask('words', 'make', [{ role: 'user', text: prompt }], false);
  const parts = segments(replies.words);
  if (!parts.has('單字')) return { kind: 'unread', step: 'words', message: '回覆少了「單字」那一段' };
  const remarks = content(parts.get('備註')), first = readWords(parts.get('單字')!);
  let words = first.words, unread = first.issues.map(({ message }) => message);
  const written = (): string => bodyLines(writeWords(words, [], remarks)).join('\n');
  const check = (): { drafts: ReturnType<typeof draftOf>; fixes: Fix[] } => {
    const drafts = draftOf(input, [{ title: '單字', body: written(), selfPaced: true }]);
    // 備註說明過的（拼錯、對不上）家長看得到，不再比。
    const unsaid = ({ word }: { word: string }): boolean => !mentions(remarks, word);
    return { drafts, fixes: wordsToFix(words, drafts[0].issues, unread, wordDiffs(words.filter(unsaid), [], pasted.filter(unsaid), '貼上的單字')) };
  };
  let now = check();

  const items = counterItems(now.drafts);
  if (items.length && replies.counter === undefined) return ask('counter', 'counter', [{ role: 'user', text: counterPrompt(input.rules.counter, items) }], true);
  const counter = readCounter(replies.counter ?? '', items), fixes = [...now.fixes, ...counter.findings.map(({ item, message }) => ({ at: item.at, message }))];
  if (fixes.length && replies['words-again'] === undefined) {
    return ask('words-again', 'make', [{ role: 'user', text: prompt }, { role: 'assistant', text: replies.words }, { role: 'user', text: againPrompt(fixes, nameIn(written()), false, '貼上的單字') }], true);
  }
  if (replies['words-again']) ({ words, unread } = mergeWords(words, segments(replies['words-again'])));
  now = check();

  const linked = new Set(input.known.flatMap(({ word }) => word === null ? [] : [baseWord(word)])), old = new Set(input.learned.map(baseWord).filter(word => !linked.has(word)));
  const twice = words.filter(({ word, carry }) => carry === null && old.has(baseWord(word))).map(({ word }) => word);
  const label = nameIn(written());
  const notices = [
    ...twice.length ? [`這幾個字舊的卡組已經有了，這裡又做一筆，進度會分開算；不想重背的，把這一篇的那一筆刪掉：${[...new Set(twice)].join('、')}`] : [],
    ...items.length && !replies.counter ? ['反例，這一項沒有檢查'] : counter.missed.length ? [`有 ${String(counter.missed.length)} 個題目沒有檢查到反例`] : [],
    ...now.fixes.map(({ at, message }) => at === null || at < 0 ? message : `「${label(at)}」：${message}`),
  ];
  return { kind: 'done', checklist: '', notices, pieces: [{ title: '單字', body: withNotices(written(), notices), selfPaced: true }] };
}
