import type { DeepenRow } from '../core/ai/index.ts';
import { scopeAfter, scopeCountdown, scopeDates, scopeHasSubject, scopeLabels, scopeNotes, scopeStartDate } from '../core/catalog/index.ts';
import { folderLabel, mergeable, subjectLabels } from '../core/deck/index.ts';
import type { FolderIssue } from '../core/deck/index.ts';
import type { Pick } from '../core/study/index.ts';
import type { Catalog, SelfRow, State } from '../state/index.ts';

// 入口畫面的資料（D-095、D-133、任務說明 §2、§8）：純程式，順序已在 progress() 排好，畫面不重排。

interface EntryRow {
  name: string;
  done: number;
  total: number;
  /** 這一科還要花的分鐘數；做完是 0。 */
  minutes: number;
  finished: boolean;
  /** 今天沒有要複習的，只是還有字沒背才列出來（D-273）：total 是 0，沒有開始的按鈕。 */
  idle: boolean;
  pick: Pick;
  /** 科目名稱底下的倒數（D-095）：幾天或今天；這份範圍沒寫到這一科、日期未定或有問題是 null。 */
  countdown: number | 'today' | null;
  /** 還有字沒背的課（tasks/self-study-words.md §2-4）：露出來的一課與收起來的；沒有是 null。 */
  words: { shown: SelfRowView; others: SelfRowView[]; more: string } | null;
}
/** 一課還有幾個字沒背：「U5 單字：還有 36 個沒背」，word 是「背」或「學」；action 是按鈕的字。 */
export interface SelfRowView { key: string; name: string; left: number; word: string; action: string }
export type EntryView =
  /** 還在讀，或 state 還沒建好。 */
  | { kind: 'loading' }
  /** rows 空的就是今天沒有卡、也沒有字要背。more：全部做完而且還有可以再複習的。 */
  | { kind: 'ready'; done: number; total: number; finished: boolean; rows: EntryRow[]; more: boolean };

export function entryView(state: State | null): EntryView {
  if (!state) return { kind: 'loading' };
  let progress;
  let more;
  // 還沒 ready 時 progress() 丟錯是預期的（State 的註解），不是故障。
  try { progress = state.progress(); more = state.today().more.length > 0; } catch { return { kind: 'loading' }; }
  const name = subjectLabels(state.decks());
  const words = state.selfRows();
  const common = (subject: string | null) =>
    ({ name: name(subject), pick: { subject }, countdown: countdownOf(state, subject), words: wordsOf(words.filter(row => row.subject === subject)) });
  const planned = progress.subjects.map((row): EntryRow => {
    const finished = row.done >= row.total;
    return { ...common(row.subject), done: row.done, total: row.total, minutes: finished ? 0 : Math.max(1, Math.ceil(row.remainingSeconds / 60)), finished, idle: false };
  });
  // 今天沒有要複習的科目，還有字沒背就列出來：排在還沒做完的後面、做完的前面，彼此照目錄的順序。
  const idle = [...new Set(words.map(row => row.subject))].filter(subject => !progress.subjects.some(row => row.subject === subject))
    .map((subject): EntryRow => ({ ...common(subject), done: 0, total: 0, minutes: 0, finished: false, idle: true }));
  const rows = [...planned.filter(row => !row.finished), ...idle, ...planned.filter(row => row.finished)];
  const finished = progress.total > 0 && progress.done >= progress.total;
  return { kind: 'ready', done: progress.done, total: progress.total, finished, rows, more: finished && more };
}

const selfView = ({ key, name, left, english }: SelfRow): SelfRowView => ({ key, name, left, word: english ? '背' : '學', action: english ? '背單字' : '學字詞' });
/** 每一課還有字沒背的，照單元的鍵：目錄的按鈕。還沒 ready 是空的。 */
export const selfRows = (state: State | null): ReadonlyMap<string, SelfRowView> => new Map(state?.selfRows().map(row => [row.key, selfView(row)]));
/** 一科只露出一課：最近背過的；都沒背過時考試範圍內的先，再照目錄的順序。其他收起來。 */
function wordsOf(rows: readonly SelfRow[]): EntryRow['words'] {
  if (!rows.length) return null;
  const latest = rows.reduce((best, row) => (row.recent ?? -Infinity) > (best.recent ?? -Infinity) ? row : best);
  const first = latest.recent !== null ? latest : rows.find(row => row.inExam) ?? rows[0];
  const others = rows.filter(row => row !== first);
  return { shown: selfView(first), others: others.map(selfView), more: `其他 ${String(others.length)} 課還有 ${String(others.reduce((sum, row) => sum + row.left, 0))} 個` };
}

function countdownOf(state: State, subject: string | null): number | 'today' | null {
  // 設定頁的開關只管這一行（tasks/settings-page.md §5）：目錄標題旁的倒數不受影響（D-097）。
  if (!state.currentSettings().examCountdown) return null;
  const { file, usable, period, day } = state.exam();
  return file && usable && subject !== null && scopeHasSubject(file, subject) ? scopeCountdown(period, day) : null;
}

/** 目錄的科目標題旁（D-097）：只有這份範圍寫到這個學期的這一科才有。 */
export function examSubject(state: State | null, term: string, subject: string): string | null {
  if (!state) return null;
  const { file, usable, period, day } = state.exam();
  if (!file || !usable || period.kind !== 'ok' || !scopeHasSubject(file, subject, term)) return null;
  const left = scopeCountdown(period, day);
  return left === 'today' ? '今天考試' : `距離考試：${String(left)} 天（${scopeStartDate(period)}）`;
}

/** 入口與目錄的「考試範圍與日期」那一列（tasks/exam-scope.md §7、§2-6）。status 是標題旁的字；還在讀是 null。 */
/** subjects 的 name 是畫面上的科目名稱（照學段），subject 是範圍檔寫的原字。 */
export interface ExamRowView { status: string | null; subjects: { subject: string; name: string; label: string }[]; after: string | null; notes: string[] }

export function examRow(state: State | null): ExamRowView {
  const nothing: ExamRowView = { status: null, subjects: [], after: null, notes: [] };
  const catalog = state?.examCatalog() ?? null;
  if (!state || !catalog) return nothing;
  const { settled, missing, file, usable, period } = state.exam();
  if (!file && (!settled || missing > 0)) return { ...nothing, status: '暫時讀不到' };
  if (!file) return { ...nothing, status: '還沒設定' };
  const { unreadable, unmatched } = scopeNotes(file, catalog);
  const count = (n: number, word: string): string[] => n > 0 ? [`有 ${String(n)} ${word}`] : [];
  return {
    status: period.kind === 'ok' ? scopeDates(period) : period.kind === 'none' ? '日期未定' : '考試日期有問題',
    subjects: usable ? scopeLabels(file, catalog) : [],
    after: usable ? scopeAfter(file, catalog) : null,
    notes: [...count(unreadable, '行看不懂'), ...count(unmatched, '行對不到卡組'), ...count(missing, '份暫時讀不到')],
  };
}

/** 目錄的資料；還沒 ready 是 null（同上，丟錯是預期的）。 */
export function catalogView(state: State | null): Catalog | null {
  if (!state) return null;
  try { return state.catalog(); } catch { return null; }
}

/** 提醒一區用到的系統資料夾防呆（src/obsidian/folder-guard.ts 的一部分）。 */
export interface FolderActions {
  issues(): readonly FolderIssue[];
  /** 「搬回原位」：成功是 true；結果的通知由防呆自己發。 */
  moveBack(issue: FolderIssue): Promise<boolean>;
  /** 「合併」（tasks/moved-records.md §3）：成功是 true；結果的通知由防呆自己發。 */
  merge(issue: FolderIssue): Promise<boolean>;
  /** 「不用了」。 */
  dismiss(folder: string): void;
}
/**
 * 提醒一區的加深那幾行（tasks/ai-cards-deepen.md §4）：rows 是背景算好的；act 交給主程式，點下去時重新算一次，條件不成立就通知並重畫。
 */
export interface DeepenActions {
  rows(): readonly DeepenRow[];
  act(row: DeepenRow, action: 'deepen' | 'skip' | 'open' | 'cancel'): void;
}
/** 搬錯位置的系統資料夾（tasks/system-folder-guard.md §2-4）一項：action 是那一項的按鈕（搬回原位、合併、不用了），沒有按鈕是 null。 */
interface FolderReminder { folder: string; text: string; action: 'move' | 'merge' | 'dismiss' | null; issue: FolderIssue }
/** 提醒一區（D-163 第 5 點）：讀不到、需要新版、搬錯位置的系統資料夾；count 是幾項（狀態列寫「2 項提醒」）。 */
export interface ReminderView { unread: readonly string[]; needsUpdate: boolean; folders: FolderReminder[]; deepen: readonly DeepenRow[]; count: number }

/** deepen：加深的列（只有電腦），每篇算一項（§4-2）。 */
export function reminderView(state: State | null, issues: readonly FolderIssue[] = [], deepen: readonly DeepenRow[] = []): ReminderView {
  const folders = issues.map(folderReminder);
  if (!state) return { unread: [], needsUpdate: false, folders, deepen: [], count: folders.length };
  const unread = state.unread();
  const blocked = state.blocked();
  const needsUpdate = blocked.decks.length > 0 || blocked.targets.length > 0 || blocked.all;
  return { unread, needsUpdate, folders, deepen, count: (unread.length ? 1 : 0) + (needsUpdate ? 1 : 0) + folders.length + deepen.length };
}

/** 資料夾不在原位時看不到什麼（tasks/moved-records.md §4）：照資料夾說，沒有列的寫「裡面的東西」。 */
const LOST: Record<string, string> = {
  'Essence Cards': '卡組與複習進度',
  '紀錄': '複習進度',
  '紀錄/錯誤': '錯誤紀錄',
  '紀錄/AI 輸出': 'AI 製卡的紀錄',
  '紀錄/考試切面': '考試的紀錄',
  '考試範圍': '考試範圍與倒數',
  '考試範圍/小考': '小考',
};

/** 「被移到哪裡」：別處的上一層，Essence Cards 底下的寫相對路徑（「學業」），上一層是 vault 最上層的寫「vault 最上層」。 */
function placeOf(at: string): string {
  const up = at.includes('/') ? at.slice(0, at.lastIndexOf('/')) : '';
  if (!up) return 'vault 最上層';
  return up === 'Essence Cards' || up.startsWith('Essence Cards/') ? folderLabel(up) : up;
}

/** 文字先說發生什麼、資料還在，再說怎麼做（使用者 2026-12-15 iPhone 實測時提的）。 */
function folderReminder(issue: FolderIssue): FolderReminder {
  const label = folderLabel(issue.folder);
  const name = label.slice(label.lastIndexOf('/') + 1);
  const up = issue.folder.includes('/') ? '「' + issue.folder.slice(0, issue.folder.lastIndexOf('/')) + '」底下' : ' vault 最上層';
  const quote = (paths: readonly string[]): string => paths.map(path => '「' + path + '」').join('、');
  const lost = LOST[label] ?? '裡面的東西';
  if (issue.kind === 'missing') return { folder: issue.folder, issue, action: 'dismiss', text: `找不到「${label}」資料夾。如果改了名或搬到別處，請改回「${name}」、放回${up}` };
  if (issue.kind === 'both') {
    const other = issue.at.length === 1 ? `「${placeOf(issue.at[0])}」裡的另一個` : `另外 ${String(issue.at.length)} 個：${quote(issue.at)}`;
    const head = `有${issue.at.length === 1 ? '兩' : ` ${String(issue.at.length + 1)} `}個「${label}」資料夾：原位的「${issue.folder}」，和${other}。`;
    if (mergeable(issue)) return { folder: issue.folder, issue, action: 'merge', text: `${head}${lost}暫時只看得到原位那一部分，資料都還在。按「合併」，外掛會把兩邊的檔合在一起，一筆都不會少` };
    return { folder: issue.folder, issue, action: null, text: `${head}外掛只讀原位那一個，別處的檔都還在。請把要用的檔搬進「${issue.folder}」，再刪掉空的資料夾` };
  }
  if (issue.at.length === 1) return { folder: issue.folder, issue, action: 'move', text: `「${label}」資料夾被移到「${placeOf(issue.at[0])}」裡了，${lost}暫時看不到，資料都還在。按「搬回原位」就會回來` };
  return { folder: issue.folder, issue, action: null, text: `「${label}」資料夾不在原位，有好幾個同名的：${quote(issue.at)}。${lost}暫時看不到，資料都還在。把對的那一個搬回${up}就會回來` };
}
