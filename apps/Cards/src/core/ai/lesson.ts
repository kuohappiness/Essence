import { compareValue, linesOf, listTree } from '../deck/index.ts';
import type { Deck } from '../deck/index.ts';
import { counterItems, counterPrompt, readCounter } from './counter.ts';
import type { CounterFinding } from './counter.ts';
import { checkNotes } from './notes-check.ts';
import { bodyLines, planNotes } from './notes-draft.ts';
import type { KnownPoint, NotesPiece } from './notes-draft.ts';
import { studentOf } from './prompt.ts';
import type { CardForm, PromptSubject } from './prompt.ts';
import { checkWords, compareWords } from './words-check.ts';
import { branchesOf, readList, readWords, writeWords } from './words.ts';
import type { ListedWord, Word } from './words.ts';

// 用新規則製卡的流程（tasks/english-cards-v2.md §2、PR 5）：吃到目前為止的回覆，吐下一則要問的，或做好的兩篇內文。
// 每次都從第一份回覆重算一次，所以中斷在哪一步都接得回來；送出、存回覆、記用量都是呼叫端的事。

/** 每一份規則送出的部分（標記以下）。 */
export interface LessonRules { why: string; english: string; words: string; counter: string }
export interface LessonInput {
  form: CardForm;
  subject: PromptSubject;
  rules: LessonRules;
  /** 以前的卡組裡連得到的每一筆（knownPoints）。 */
  known: readonly KnownPoint[];
  /** 照整個 vault 讀一篇還沒存的草稿（state 的 preview）：`沿用` 的題目要看原來那一筆。 */
  preview: (path: string, text: string) => Deck;
}
/**
 * 照先後；存回覆的鍵。說明先寫、先找反例（最多改兩輪），定了才寫題目（tasks/english-cards-v2.md〈先驗說明再寫題目〉）。
 * counter 找的是說明與連結，counter-again、counter-again-2 只再看改過的說明；counter-questions 找題目別的答案。
 */
export type LessonStep = 'copy' | 'why' | 'words' | 'counter' | 'why-again' | 'counter-again' | 'why-again-2' | 'counter-again-2' | 'questions' | 'counter-questions' | 'questions-again' | 'words-again';
export const LESSON_STEPS: readonly LessonStep[] = ['copy', 'why', 'words', 'counter', 'why-again', 'counter-again', 'why-again-2', 'counter-again-2', 'questions', 'counter-questions', 'questions-again', 'words-again'];
/** 收到的回覆；null 是這一步試過、不做了（只有 optional 的步驟可以）。 */
export type LessonReplies = Readonly<Partial<Record<LessonStep, string | null>>>;
export interface LessonAsk {
  kind: 'ask';
  step: LessonStep;
  /** 找誰：抄、想通的、單字、挑說明的錯、找題目別的答案；每一種用的模型與思考程度由送出的那一邊決定。 */
  worker: 'copy' | 'make' | 'words' | 'counter' | 'questions';
  /** 這一段對話；教材附在第一則。 */
  messages: { role: 'user' | 'assistant'; text: string }[];
  /** 接著哪一步的對話：messages 最後一則之前，就是那一步為止的整段。新開的是 null。 */
  after: LessonStep | null;
  material: boolean;
  /** 做不成也能往下走：把這一步的回覆存成 null，草稿最上面會寫「沒有檢查」。 */
  optional: boolean;
}
/** 兩篇的內文可以直接給 planNotes。notices 是草稿最上面寫的那幾句（已經寫進內文），畫面也列。 */
export interface LessonDone { kind: 'done'; pieces: NotesPiece[]; checklist: string; notices: string[] }
/** 回覆少了要的那一段：那一步要重送。 */
export interface LessonUnread { kind: 'unread'; step: LessonStep; message: string }

const COPY_RULE = `## 你要做的事

把附件的教材抄成兩份清單，給另一位老師對照有沒有漏。只抄，不解釋、不補充，也不改教材的字。

1. **單字表**：教材單字表的每一個字和片語，照順序，一行一個，寫 \`字｜詞性｜中文\`。片語的詞性寫 \`phr.\`。只抄單字表，課文裡的字不抄。
2. **文法項目**：文法單元的每一個標題、框起來的句型、並排比較的說明（包括講義把兩個字放在一起說明差別的），一行一個，寫 \`頁碼｜項目\`。練習題不抄。

## 交什麼

交兩段，標記照抄，前後不加別的話。沒有內容的那一段寫「無」。

\`\`\`
<<<單字表>>>
fly｜v.｜飛
look after｜phr.｜照顧
<<<文法項目>>>
p.62｜現在完成式：have／has 加過去分詞
p.63｜for 和 since 的差別
\`\`\``;

/** 照標記切開；標記外面的字（開場白、程式碼區塊的框）不要。 */
export function segments(reply: string): Map<string, string> {
  const found = new Map<string, string>();
  let name: string | null = null, body: string[] = [], fence: string | null = null;
  const close = (): void => {
    if (name === null) return;
    const last = body.findLastIndex(line => line.trim() !== '');
    if (fence !== null && body[last]?.trim() === fence) body.length = last;
    // 第一行的縮排留著：題目照它對齊（questionLines）。
    found.set(name, body.join('\n').replace(/^(?:[ \t]*\n)+/, '').trimEnd());
  };
  for (const line of reply.replace(/\r\n?/g, '\n').split('\n')) {
    const marker = /^\s*<<<\s*(.+?)\s*>>>\s*$/.exec(line);
    if (marker) { close(); name = marker[1]; body = []; } else if (name === null) fence = /^\s*(`{3,}|~{3,})/.exec(line)?.[1] ?? fence;
    else body.push(line);
  }
  close();
  return found;
}
/** 一段裡面又包了程式碼框（```markdown 與收尾的 ```）：框裡的整筆會讀不到，框拿掉。卡組筆記不用程式碼框。 */
const unfenced = (text: string): string => text.split('\n').filter(line => !/^\s*(?:`{3,}|~{3,})\s*(?:markdown|md)?\s*$/i.test(line)).join('\n');
export const content = (text: string | undefined): string => text === undefined || text === '無' ? '' : text;
const rootsOf = (body: string): ReturnType<typeof listTree> => listTree(linesOf(body), 0);

/** 必學清單的一行。items 是頁碼後面寫的〈教材列出的項目〉號碼。 */
interface Row { text: string; entry: string | null; items: number[] }
function readChecklist(text: string): Row[] {
  return content(text).split('\n').map(line => line.trim().replace(/^[-*+]\s+/, '')).filter(Boolean).map(line => {
    const cells = line.split(/[｜|]/).map(cell => cell.trim()), listed = /項目\s*([\d、,，\s]+)/.exec(cells[0])?.[1];
    return { text: line, entry: cells.length < 3 ? null : cells.slice(2).join('｜'), items: (listed?.match(/\d+/g) ?? []).map(Number) };
  });
}

/** 要 AI 改的一件事：at 是第幾筆（從 0 算），整份的或要新增的是 null。 */
export interface Fix { at: number | null; message: string }
/** 第幾筆的名稱。 */
export const nameIn = (body: string) => (at: number): string => rootsOf(body)[at]?.text.split('\n')[0] ?? '';
/** 另外抄的那一份。 */
interface Copied { words: ListedWord[]; items: string[] }

/** 清單每一項找得到那一筆；抄到的文法項目清單裡都有。那一筆有沒有題目由 checkNotes 看。 */
function checkChecklist(rows: readonly Row[], body: string, copied: Copied | null): Fix[] {
  const carryId = (text: string): string | undefined => /^沿用\s*[：:]\s*\^?([a-z0-9]{6})(?![a-z0-9])/.exec(text)?.[1];
  const names = rootsOf(body).filter(({ later }) => !later).map(({ text }) => text.split('\n')[0].trim());
  const fixes = rows.flatMap(({ text, entry }): Fix[] => {
    if (entry === null) return [{ at: null, message: `必學清單這一行少了一格：「${text}」` }];
    const id = carryId(entry);
    return names.some(name => compareValue(name) === compareValue(entry) || (id !== undefined && carryId(name) === id)) ? [] : [{ at: null, message: `必學清單寫由「${entry}」考到，筆記裡沒有這一筆` }];
  });
  const covered = new Set(rows.flatMap(({ items }) => items));
  return [...fixes, ...(copied?.items ?? []).flatMap((item, i): Fix[] => covered.has(i + 1) ? [] : [{ at: null, message: `〈教材列出的項目〉第 ${String(i + 1)} 項「${item}」，必學清單裡沒有` }])];
}

/** 兩份單字表不同的地方，寫成一句一句。 */
export function wordDiffs(words: readonly Word[], later: readonly ListedWord[], listed: readonly ListedWord[], source: string): string[] {
  const { missing, extra, spelling, meaning } = compareWords(words, later, listed);
  return [
    ...missing.map(each => `${source}有「${[each.word, each.pos, each.meaning].filter(Boolean).join('｜')}」，單字卡沒有`),
    ...extra.length ? [`${source}沒有這幾個字：${extra.join('、')}`] : [],
    ...spelling.map(each => `單字卡寫「${each.made}」，${source}寫「${each.copied}」`),
    ...meaning.map(each => `「${each.word}」單字卡寫「${each.made.join('、')}」，${source}寫「${each.copied}」`),
  ];
}

/** 兩篇：文法（想通的）與單字。 */
type Which = 'notes' | 'words';
const WHICH: readonly Which[] = ['notes', 'words'];

/** 先用暫時的 ID 存一次，看讀起來有什麼問題；真正的 ID 等全部做完才配。 */
export function draftOf(input: LessonInput, pieces: readonly NotesPiece[]): { text: string; deck: Deck; start: number; issues: Fix[] }[] {
  let n = 0;
  const used = new Set(input.known.map(({ id }) => id));
  const next = (): string => { let id: string; do id = 'z' + String(n++).padStart(5, '0'); while (used.has(id)); return id; };
  const bodies = pieces.map(({ body }) => body);
  const draft = planNotes(pieces, input.form, input.subject, input.known, next, new Set(), '2000-01-01');
  return draft.decks.map(({ path, text }, i) => {
    const deck = input.preview(path, text), start = text.split('\n').length - 1 - bodies[i].split('\n').length, roots = rootsOf(bodies[i]), lines = bodies[i].split('\n');
    const found = [...checkNotes(text, deck), ...draft.waiting.filter(each => each.path === path)];
    return { text, deck, start, issues: found.map(({ line, message }): Fix => {
      const own = line - start, at = roots.findIndex(root => root.line <= own && own < root.end);
      return { at: at < 0 ? null : at, message: at >= 0 && roots[at].line === own ? message : `「${lines[own]?.trim() ?? ''}」${message}` };
    }) };
  });
}

/** 單字那一份要改的：讀草稿看到的、讀不懂的行、每個字自己的，和 diffs（跟另一份對照出來的）。第幾筆照筆記裡的順序。 */
export function wordsToFix(words: readonly Word[], drafted: readonly Fix[], unread: readonly string[], diffs: readonly string[]): Fix[] {
  const order = branchesOf(words).flatMap(branch => branch.words);
  return [...drafted, ...unread.map(message => ({ at: null, message })), ...checkWords(words).map(({ line, word, message }) => ({ at: order.findIndex(each => each.line === line && each.word === word), message })), ...diffs.map(message => ({ at: null, message }))];
}

export function taskLines({ form, subject }: LessonInput, material = form.material.trim() ? `附件（${form.material.trim()}）` : '附件的課本頁面'): string[] {
  return [
    '## 這一次的任務', '',
    `- 學生：${studentOf(form.term)}`, `- 科目：${subject.subject ?? '一般知識'}`, `- 單元：${form.unit.trim()}`, `- 學習目的：${form.purpose}`,
    `- 允許 AI 補充：${form.supplement ? '是' : '否'}`, `- 家長調整：${form.adjust.trim() || '無'}`,
    `- 教材：${material}`,
  ];
}
export const listed = (title: string, rows: readonly string[]): string[] => ['', `### ${title}`, '', ...rows.length ? rows : ['無']];
const pointLine = ({ id, name }: KnownPoint): string => `- ${id} ${name}`;
export const baseWord = (word: string): string => word.replace(/\s*[（(][^（）()]*[）)]\s*$/, '').trim().toLowerCase();
/** 單字任務只做單字；分枝從想通的那一份的標題來。 */
const headingsOf = (body: string): string[] => body.split('\n').flatMap(line => /^##\s+(.+?)\s*$/.exec(line)?.[1] ?? []).filter(each => each !== '以後再做');

function whyPrompt(input: LessonInput, copied: Copied | null): string {
  const { form, rules, known } = input;
  return [rules.why.trim(), rules.english.trim(), [
    ...taskLines(input),
    ...form.pick === true ? [] : ['- 不寫 `選項`、`比較`、`排序`，改成一般的題目。'],
    ...copied === null ? [] : listed('教材列出的項目', copied.items.map((item, i) => `${String(i + 1)}. ${item}`)),
    ...listed('學過的知識點', known.filter(({ word }) => word === null).map(pointLine)),
  ].join('\n'), WHY_FIRST].join('\n\n') + '\n';
}
/** 任務資料的〈學過的同一個字〉。words 是 null：沒有抄好的單字表，不知道是哪幾個字，學過的全部給它看。 */
export function learnedLines(known: readonly KnownPoint[], words: readonly ListedWord[] | null): string[] {
  const wanted = words && new Set(words.map(({ word }) => baseWord(word)));
  return listed('學過的同一個字', known.filter(({ word }) => word !== null && (wanted === null || wanted.has(baseWord(word)))).map(pointLine));
}
function wordsPrompt(input: LessonInput, copied: Copied | null, notes: string): string {
  return [input.rules.words.trim(), [...taskLines(input), ...learnedLines(input.known, copied && copied.words), ...listed('這一課的分枝', headingsOf(notes).map(each => `- ${each}`))].join('\n')].join('\n\n') + '\n';
}

/** 退回一次：同一份的問題合成一則，只重交有問題的那幾筆。 */
export function againPrompt(fixes: readonly Fix[], nameAt: (at: number) => string, checklist: boolean, source = '教材'): string {
  const at = [...new Set(fixes.flatMap(fix => fix.at === null ? [] : [fix.at]))].sort((a, b) => a - b), whole = fixes.filter(fix => fix.at === null);
  return [
    `有幾個地方要再看一次${source}。只重交要改的，其他的照原樣留著，不用再寫。`, '',
    ...at.flatMap(each => [`第 ${String(each + 1)} 筆　${nameAt(each)}`, ...fixes.filter(fix => fix.at === each).map(({ message }) => `- ${message}`), '']),
    ...whole.length ? ['整份的：', ...whole.map(({ message }) => `- ${message}`), ''] : [],
    '怎麼交：', '',
    '- 要改的，一筆一段，標記寫 `<<<第 幾 筆>>>`（例如 `<<<第 3 筆>>>`），底下是改好的整筆，寫法和原本一樣。要拿掉的，底下寫「刪掉」。',
    '- 漏掉要補的，寫在 `<<<新增>>>` 底下，前面照樣寫 `## 枝名`。',
    ...checklist ? ['- 最後把改好的必學清單整份寫在 `<<<必學清單>>>` 底下。'] : [],
    `- 上面列的可能是別人看錯：看過${source}，確定原本是對的，就不用重交。一筆都不用改，只寫 \`<<<沒有要改的>>>\`。`,
    '- 標記照抄，前後不加別的話。',
  ].join('\n') + '\n';
}
const replaced = (found: ReadonlyMap<string, string>): Map<number, string> => new Map([...found].flatMap(([name, text]): [number, string][] => { const no = /^第\s*(\d+)\s*筆$/.exec(name)?.[1]; return no === undefined ? [] : [[Number(no) - 1, text]]; }));
const DELETE = /^刪掉[。.]?$/;

/** 把 AI 重交的那幾筆換進去；changed 是換過的：換完之後的第幾筆 → 原本的第幾筆，新增的是 null。 */
function mergeNotes(body: string, found: ReadonlyMap<string, string>): { body: string; changed: Map<number, number | null> } {
  const roots = rootsOf(body), lines = body.split('\n'), parts = replaced(found), changed = new Map<number, number | null>();
  const swapped = new Map<string, number | null>();
  for (const [at, root] of [...roots.entries()].reverse()) {
    const text = parts.get(at);
    if (text === undefined) continue;
    const mine = DELETE.test(text) ? [] : bodyLines(unfenced(text)).filter(line => !/^#{1,6}\s/.test(line));
    if (mine.length) swapped.set(mine[0], at);
    lines.splice(root.line, root.end - root.line, ...mine, ...mine.length ? [''] : []);
  }
  // 新增的接在同一枝的最後面；沒有那一枝的，放在「以後再做」前面。
  let branch: string | null = null;
  const added = new Map<string | null, string[]>();
  for (const line of content(found.get('新增')) ? bodyLines(unfenced(content(found.get('新增')))) : []) {
    const heading = /^##\s+(.+?)\s*$/.exec(line);
    if (heading) branch = heading[1]; else added.set(branch, [...added.get(branch) ?? [], line]);
    if (/^[-*+]\s/.test(line)) swapped.set(line, null);
  }
  for (const [name, mine] of added) {
    const heads = lines.flatMap((line, i) => { const text = /^##\s+(.+?)\s*$/.exec(line)?.[1]; return text === undefined ? [] : [{ i, text }]; });
    const own = heads.findIndex(({ text }) => text === name), later = heads.find(({ text }) => text === '以後再做')?.i ?? lines.length;
    const to = own < 0 ? later : heads[own + 1]?.i ?? lines.length;
    lines.splice(to, 0, ...lines[to - 1]?.trim() ? [''] : [], ...own < 0 && name !== null ? [`## ${name}`, ''] : [], ...mine, '');
  }
  const merged = bodyLines(lines.join('\n')).join('\n').replace(/\n{4,}/g, '\n\n\n'), after = merged.split('\n');
  for (const [at, root] of rootsOf(merged).entries()) { const from = swapped.get(after[root.line]); if (from !== undefined) changed.set(at, from); }
  return { body: merged, changed };
}

/** 單字那一份：第幾筆照筆記裡的順序（分枝排過）。 */
export function mergeWords(words: readonly Word[], found: ReadonlyMap<string, string>): { words: Word[]; unread: string[] } {
  const parts = replaced(found), unread: string[] = [];
  const read = (text: string, branch?: string | null): Word[] => {
    const result = readWords(text);
    unread.push(...result.issues.map(({ message }) => message));
    return branch === undefined ? result.words : result.words.map(word => ({ ...word, branch }));
  };
  const merged = branchesOf(words).flatMap(branch => branch.words).flatMap((word, at) => {
    const text = parts.get(at);
    return text === undefined ? [word] : DELETE.test(text) ? [] : read(text, word.branch);
  });
  return { words: [...merged, ...read(content(found.get('新增')))], unread };
}

/** 被推翻、沒改好的那幾筆拿掉。 */
function without(body: string, drop: ReadonlySet<number>): string {
  const lines = body.split('\n');
  for (const [at, root] of [...rootsOf(body).entries()].reverse()) if (drop.has(at)) lines.splice(root.line, root.end - root.line);
  return lines.join('\n');
}
export const withNotices = (body: string, notices: readonly string[]): string => notices.length ? ['> [!warning] 還沒處理好的', ...notices.map(each => `> - ${each.replace(/\s*\n\s*/g, ' ')}`), '', body].join('\n') : body;

/** 說明先寫：第一次只交說明，題目等說明檢查過再寫。 */
const WHY_FIRST = [
  '## 這一次分兩次交', '',
  '這一次只交必學清單，和每一筆的名稱、`出處`、`為什麼`、`怎麼分辨`、`什麼時候不適用`、`份量`、連結與 `沿用`，**先不寫題目**（`選項`、`比較`、`排序` 那一行也是題目，先不寫）。說明會先給另一位老師找反例，定了再請你寫題目。',
].join('\n');
/** 說明那幾行；寫題目時不能動。 */
const SKELETON = /^[-*+]\s+(?:出處|為什麼|怎麼分辨|什麼時候不適用|份量|同一個道理|要先會|容易搞混)\s*[：:]/;
const PICK = /^\s*[-*+]\s+(?:選項|比較)\s*[：:]/;
const FENCE = /^\s*(?:`{3,}|~{3,})/;
/** 一筆不含後面空行的那幾行。 */
const ownLines = (lines: readonly string[], root: { line: number; end: number }): string[] => {
  let end = root.end;
  while (end > root.line + 1 && !lines[end - 1].trim()) end--;
  return lines.slice(root.line, end);
};

/** 一筆的題目：說明那幾行與又寫一次的名稱拿掉，縮排改成在那一筆底下。 */
function questionLines(text: string, name: string): string[] {
  const rows = text.replace(/\r\n?/g, '\n').replace(/\t/g, '    ').split('\n').filter(line => line.trim() && !FENCE.test(line));
  const depth = (line: string): number => /^ */.exec(line)![0].length;
  if (rows.length && compareValue(rows[0].trim().replace(/^[-*+]\s+/, '')) === compareValue(name)) rows.shift();
  if (!rows.length) return [];
  // 說明那幾行連同底下的都不要：題目底下不會有說明，在哪一層都拿掉。
  let skip: number | null = null;
  const kept = rows.filter(line => {
    const at = depth(line);
    if (skip !== null && at > skip) return false;
    skip = SKELETON.test(line.trim()) ? at : null;
    return skip === null;
  });
  if (!kept.length) return [];
  const base = Math.min(...kept.map(depth));
  return kept.map(line => ' '.repeat(4 + depth(line) - base) + line.trim());
}
/**
 * 把題目接在每一筆的說明後面，筆的順序與數目不變。說明那一份只留名稱與說明那幾行：先寫了題目的拿掉，免得出兩次；
 * `選項`、`比較` 那一行題目那邊沒有寫才留。
 */
function withQuestions(body: string, questions: ReadonlyMap<number, readonly string[]>): string {
  const lines = body.split('\n'), roots = rootsOf(body), depth = (line: string): number => /^ */.exec(line.replace(/\t/g, '    '))![0].length;
  for (const [at, root] of [...roots.entries()].reverse()) {
    const mine = questions.get(at);
    if (!mine?.length) continue;
    const own = ownLines(lines, root), pick = mine.some(line => PICK.test(line)), top = Math.min(...own.slice(1).filter(line => line.trim()).map(depth));
    let keep = true;
    const kept = own.filter((line, i) => {
      if (i === 0) return true;
      if (line.trim() && depth(line) <= top) keep = SKELETON.test(line.trim()) || (!pick && PICK.test(line));
      return keep;
    });
    lines.splice(root.line, own.length, ...kept, ...mine);
  }
  return lines.join('\n');
}
function questionsPrompt(body: string, writable: readonly number[]): string {
  const lines = body.split('\n'), roots = rootsOf(body);
  return [
    '說明檢查過了。現在照下面每一筆定好的說明寫題目，照規則的〈第三步：寫題目〉〈說明怎麼寫〉〈寫法〉和科目那一份的題型。', '',
    '- 說明已經定了，不要改，也不用再寫：每一筆只交題目，連同 `選項`、`比較` 那一行和每一題的 `詳解`。',
    '- 必學清單的一項裡有好幾種情況的，每一種都要有題目。',
    '- 一筆一段，標記寫 `<<<第 幾 筆>>>`（例如 `<<<第 3 筆>>>`），底下是這一筆的題目，縮排照規則的例子。下面列的每一筆都要交。',
    '- 標記照抄，前後不加別的話。', '',
    ...writable.flatMap(at => [`### 第 ${String(at + 1)} 筆`, '', ...ownLines(lines, roots[at]), '']),
  ].join('\n').trimEnd() + '\n';
}
function questionsAgainPrompt(fixes: readonly Fix[], nameAt: (at: number) => string): string {
  const at = [...new Set(fixes.flatMap(fix => fix.at === null ? [] : [fix.at]))].sort((a, b) => a - b);
  return [
    '有幾題要再看一次教材。只重交要改的那幾筆，其他的照原樣留著，不用再寫。', '',
    ...at.flatMap(each => [`第 ${String(each + 1)} 筆　${nameAt(each)}`, ...fixes.filter(fix => fix.at === each).map(({ message }) => `- ${message}`), '']),
    '怎麼交：', '',
    '- 要改的，一筆一段，標記寫 `<<<第 幾 筆>>>`，底下是這一筆改好的**全部題目**（沒問題的那幾題也照抄）。說明已經定了，不用寫，也不能改。',
    '- 上面列的可能是別人看錯：看過教材，確定原本是對的，就不用重交。一筆都不用改，只寫 `<<<沒有要改的>>>`。',
    '- 標記照抄，前後不加別的話。',
  ].join('\n') + '\n';
}

/**
 * 重交之後，原本的第幾筆現在是第幾筆：沒有重寫的照名稱對回去；重寫過的與新增的在 changed 裡（mergeNotes 給的）。
 */
function follow(before: string, after: string, changed: ReadonlyMap<number, number | null>): Map<number, number> {
  const first = (body: string): string[] => rootsOf(body).map(({ text }) => text.split('\n')[0]);
  const old = first(before), touched = new Set([...changed.values()].filter(each => each !== null)), used = new Set<number>(), moved = new Map<number, number>();
  for (const [at, name] of first(after).entries()) {
    if (changed.has(at)) continue;
    const from = old.findIndex((each, i) => each === name && !touched.has(i) && !used.has(i));
    if (from >= 0) { used.add(from); moved.set(from, at); }
  }
  return moved;
}

/** 下一步要做什麼。input 每次都要一樣（known 照開始那一刻的），回覆才對得上。 */
export function nextLesson(input: LessonInput, replies: LessonReplies): LessonAsk | LessonDone | LessonUnread {
  const ask = (step: LessonStep, worker: LessonAsk['worker'], messages: LessonAsk['messages'], optional: boolean, after: LessonStep | null = null): LessonAsk =>
    ({ kind: 'ask', step, worker, messages, after, material: worker !== 'counter' && worker !== 'questions', optional });
  const one = (text: string): LessonAsk['messages'] => [{ role: 'user', text }];

  // 1. 抄
  if (replies.copy === undefined) return ask('copy', 'copy', one([COPY_RULE, taskLines(input).join('\n')].join('\n\n') + '\n'), true);
  const copyParts = segments(replies.copy ?? '');
  const copied: Copied | null = copyParts.has('單字表') && copyParts.has('文法項目')
    ? { words: readList(copyParts.get('單字表')!).list, items: content(copyParts.get('文法項目')).split('\n').map(line => line.trim().replace(/^[-*+]\s+/, '')).filter(Boolean) } : null;

  // 2. 想通的：這一次只有說明
  const whyAsk = whyPrompt(input, copied);
  if (replies.why === undefined || replies.why === null) return ask('why', 'make', one(whyAsk), false);
  const whyParts = segments(replies.why);
  if (!whyParts.has('筆記') || !whyParts.has('必學清單')) return { kind: 'unread', step: 'why', message: '回覆少了「必學清單」或「筆記」那一段' };
  let notes = bodyLines(unfenced(whyParts.get('筆記')!)).join('\n'), checklist = content(whyParts.get('必學清單'));

  // 3. 單字
  const wordsAsk = wordsPrompt(input, copied, notes);
  if (replies.words === undefined || replies.words === null) return ask('words', 'words', one(wordsAsk), false);
  const wordParts = segments(replies.words);
  if (!wordParts.has('單字')) return { kind: 'unread', step: 'words', message: '回覆少了「單字」那一段' };
  const later = readList(content(wordParts.get('以後再做'))), remarks = content(wordParts.get('備註'));
  const first = readWords(wordParts.get('單字')!);
  let words = first.words, unread = first.issues.map(({ message }) => message);
  const written = (): string => bodyLines(writeWords(words, later.list, remarks)).join('\n');
  const drafted = (body: string): ReturnType<typeof draftOf> => draftOf(input, [{ title: '文法', body, selfPaced: false }, { title: '單字', body: written(), selfPaced: true }]);
  const found = (which: Which, findings: readonly CounterFinding[]): Fix[] => findings.filter(({ item }) => item.piece === WHICH.indexOf(which)).map(({ item, message }) => ({ at: item.at, message }));

  // 4. 說明找反例：還沒有題目，只送說明與連結；被推翻的改，改過的再看，最多兩輪。
  const chain: LessonAsk['messages'] = [...one(whyAsk), { role: 'assistant', text: replies.why }];
  let last: LessonStep = 'why';
  const items = counterItems(drafted(notes)).filter(({ code }) => !code.startsWith('Q'));
  if (items.length && replies.counter === undefined) return ask('counter', 'counter', one(counterPrompt(input.rules.counter, items)), true);
  const checked = readCounter(replies.counter ?? '', items), skipped = { counter: items.length > 0 && !replies.counter, questions: false };
  const missed = skipped.counter ? [] : [...checked.missed];
  const notesFound = checked.findings.filter(({ item }) => item.piece === 0);
  let bad = new Map(notesFound.filter(({ overturned }) => overturned).map(finding => [finding.item.at, finding] as const));
  let more: Fix[] = [...notesFound.filter(({ overturned }) => !overturned).map(({ item, message }) => ({ at: item.at, message })), ...checkChecklist(readChecklist(checklist), notes, copied)];
  for (const [fixStep, checkStep] of [['why-again', 'counter-again'], ['why-again-2', 'counter-again-2']] as const) {
    const fixes = [...[...bad].map(([at, { message }]) => ({ at, message })), ...more];
    if (!fixes.length) break;
    const prompt = againPrompt(fixes, nameIn(notes), true);
    if (replies[fixStep] === undefined) return ask(fixStep, 'make', [...chain, { role: 'user', text: prompt }], true, last);
    const reply = replies[fixStep];
    if (!reply) break;
    chain.push({ role: 'user', text: prompt }, { role: 'assistant', text: reply });
    last = fixStep;
    const parts = segments(reply), before = notes;
    let changed: Map<number, number | null>;
    ({ body: notes, changed } = mergeNotes(notes, parts));
    checklist = content(parts.get('必學清單')) || checklist;
    more = [];
    // 沒有重寫的照舊算被推翻；重寫過的與新增的再看一次。
    const moved = follow(before, notes, changed), recheck = new Set([...changed].flatMap(([at, from]) => from === null || bad.has(from) ? [at] : []));
    bad = new Map([...bad].flatMap(([at, finding]) => moved.has(at) ? [[moved.get(at)!, finding] as const] : []));
    const again = recheck.size ? counterItems(drafted(notes), (piece, at) => piece === 0 && recheck.has(at)) : [];
    if (!again.length) break;
    if (replies[checkStep] === undefined) return ask(checkStep, 'counter', one(counterPrompt(input.rules.counter, again)), true);
    const result = readCounter(replies[checkStep] ?? '', again);
    missed.push(...result.missed);
    for (const finding of result.findings) if (finding.overturned) bad.set(finding.item.at, finding);
  }

  // 還是被推翻的：不出那一筆；它自己說不確定的留著，寫在草稿最上面。
  const names = rootsOf(notes).map(({ text }) => text.split('\n')[0]), drop = new Map<number, string>(), notices: Record<Which, string[]> = { notes: [], words: [] };
  for (const [at, { unsure, message }] of [...bad].sort(([a], [b]) => a - b)) if (unsure) notices.notes.push(`「${names[at]}」的說明可能有錯。${message}`); else drop.set(at, message);

  // 5. 照定好的說明寫題目
  const writable = rootsOf(notes).flatMap(({ later }, at) => later || drop.has(at) ? [] : [at]);
  const asked = questionsPrompt(notes, writable);
  if (replies.questions === undefined || replies.questions === null) return ask('questions', 'make', [...chain, { role: 'user', text: asked }], false, last);
  const sent = replaced(segments(replies.questions)), nameAt = nameIn(notes);
  const questions = new Map(writable.flatMap(at => { const text = sent.get(at); return text === undefined ? [] : [[at, questionLines(text, nameAt(at))] as const]; }));
  if (!questions.size && writable.length) return { kind: 'unread', step: 'questions', message: '回覆沒有「第幾筆」的題目' };
  chain.push({ role: 'user', text: asked }, { role: 'assistant', text: replies.questions });
  const skeleton = notes;
  notes = withQuestions(skeleton, questions);

  // 6. 檢查題目：程式的，加上另一個 AI 找別的答案
  const check = (): { drafts: ReturnType<typeof draftOf>; fixes: Record<Which, Fix[]> } => {
    const drafts = drafted(notes);
    return { drafts, fixes: {
      notes: [...drafts[0].issues, ...checkChecklist(readChecklist(checklist), notes, copied)],
      words: wordsToFix(words, drafts[1].issues, unread, copied ? wordDiffs(words, later.list, copied.words, '另外抄的單字表') : []),
    } };
  };
  let now = check();
  const askable = counterItems(now.drafts).filter(({ code, piece, at }) => code.startsWith('Q') && !(piece === 0 && drop.has(at)));
  if (askable.length && replies['counter-questions'] === undefined) return ask('counter-questions', 'questions', one(counterPrompt(input.rules.counter, askable)), true);
  const other = readCounter(replies['counter-questions'] ?? '', askable);
  skipped.questions = askable.length > 0 && !replies['counter-questions'];
  if (!skipped.questions) missed.push(...other.missed);

  // 7. 退回一次：題目只重交那幾筆的題目，說明不動
  const noteFixes = [...now.fixes.notes, ...found('notes', other.findings)].filter(({ at }) => at !== null && writable.includes(at));
  const wordFixes = [...now.fixes.words, ...found('words', checked.findings), ...found('words', other.findings)];
  if (noteFixes.length && replies['questions-again'] === undefined) return ask('questions-again', 'make', [...chain, { role: 'user', text: questionsAgainPrompt(noteFixes, nameAt) }], true, 'questions');
  if (wordFixes.length && replies['words-again'] === undefined) {
    return ask('words-again', 'words', [...one(wordsAsk), { role: 'assistant', text: replies.words }, { role: 'user', text: againPrompt(wordFixes, nameIn(written()), false) }], true, 'words');
  }
  if (replies['questions-again']) {
    for (const [at, text] of replaced(segments(replies['questions-again']))) if (writable.includes(at)) questions.set(at, questionLines(text, nameAt(at)));
    notes = withQuestions(skeleton, questions);
  }
  if (replies['words-again']) ({ words, unread } = mergeWords(words, segments(replies['words-again'])));
  now = check();

  // 8. 做好的兩篇
  if (replies.copy === null || copied === null) for (const which of WHICH) notices[which].push(which === 'notes' ? '文法項目有沒有漏，這一項沒有檢查' : '單字有沒有漏，這一項沒有檢查');
  for (const [which, list, text] of [['counter', items, '說明有沒有反例，這一項沒有檢查'], ['questions', askable, '題目有沒有別的答案，這一項沒有檢查']] as const) {
    if (skipped[which]) for (const [piece, each] of WHICH.entries()) if (list.some(item => item.piece === piece)) notices[each].push(text);
  }
  for (const [piece, which] of WHICH.entries()) {
    const left = missed.filter(item => item.piece === piece).length;
    if (left) notices[which].push(`有 ${String(left)} 個說明或題目沒有檢查到反例`);
    const label = nameIn(which === 'notes' ? notes : written());
    for (const { at, message } of now.fixes[which]) if (at === null || which !== 'notes' || !drop.has(at)) notices[which].push(at === null || at < 0 ? message : `「${label(at)}」：${message}`);
  }
  for (const [at, message] of drop) notices.notes.push(`「${names[at]}」這一筆拿掉了，它的說明是錯的。${message}`);
  return {
    kind: 'done', checklist, notices: [...notices.notes, ...notices.words],
    pieces: [
      { title: '單字', body: withNotices(written(), notices.words), selfPaced: true },
      { title: '文法', body: withNotices(without(notes, new Set(drop.keys())), notices.notes), selfPaced: false },
    ],
  };
}
