import type { Deck, Prompt, SentenceAlt, Target } from '../deck/index.ts';

export type Rating = 'easy' | 'good' | 'near' | 'miss';

/** 一個目標每一句（指紋）最後出的時間與次數（tasks/question-type-seam.md §4）；和評分分開。 */
export type Shown = Map<string, { at: number; count: number }>;

interface Stamp {
  t: string;
  at: number;
  offset: number;
}

export interface ReviewEntry extends Stamp {
  kind: 'review';
  lt: string;
  r: Rating;
  v: string | null;
  /** 打字卡的作答方式；沒有這一欄是 null，認不得的字串原樣保留。 */
  typed: string | null;
  src: string | null;
  /** 比較卡同一張的第一行的 t，第二行起才有（tasks/question-type-seam.md §4）：只用在秒數。 */
  with?: string;
  /** 比較卡同一個目標其他格的指紋：只用在出題歷史，評分只看最上層。 */
  also?: readonly string[];
}

export interface UndoEntry extends Stamp {
  kind: 'undo';
  undo: string;
}

export interface ChangeEntry extends Stamp {
  kind: 'change';
  set: string;
  deck: string | null;
  lt: string | null;
  val: unknown;
}

export type LogEntry = ReviewEntry | UndoEntry | ChangeEntry;

export type NewEntry =
  // typed：打字卡第 1 步的結果；retry：第 2 步（原形提示）的結果，第 1 步 wrong／skip 時一定寫，跳過第 2 步寫 not-needed
  // （D-121、D-115、syntax.md §5）。評分只看第 1 步；retry 只是證據，parseLine 不讀它。
  // pick、also、with：比較卡（tasks/question-type-seam.md §4）。pick 是對答案時那一格的字，第一次按「沒印象」是 null；also 是同一個目標的其他格。
  // 一列可以放好幾個的卡（tasks/matching-many.md §5〈紀錄〉）pick 是一個以上字串的清單，照孩子放的先後。
  // input：typed 是 wrong 時孩子第 1 步送出的原字，最多 INPUT_LIMIT 個 code point；只是證據，parseLine 不讀（D-256、tasks/typed-wrong-input.md §2）。
  | { lt: string; r: Rating; v: string; typed?: 'right' | 'wrong' | 'skip'; input?: string; cell?: number; pick?: PickWords; retry?: 'right' | 'wrong' | 'skip' | 'not-needed'; also?: readonly PickCell[]; with?: string; src?: 'check' }
  | { lt: string; r: 'miss'; src: 'mistake' }
  | { undo: string }
  | { set: 'cap'; val: number }
  | { set: 'retention'; val: number }
  | { set: 'semester'; val: string }
  | { set: 'filter'; val: string[] }
  // 版本行（syntax.md §5-1）：val 是 BUILD 原樣，沒有 deck、lt。
  | { set: 'app'; val: string }
  | { set: 'status'; deck: string; val: '草稿' | '啟用' | '暫停' }
  | { set: 'status'; lt: string; val: '啟用' | '暫停' }
  // 考試範圍（syntax.md §5、tasks/exam-scope.md §2-5）：只記外掛自己的寫入。
  | { set: 'exam'; val: ExamLog };

/** 對答案時那一格的字（syntax.md §5）：一格一個字的是字串，一列可以放好幾個的是清單；第一次按「沒印象」是 null。 */
export type PickWords = string | readonly string[] | null;
/** 比較卡同一個目標的另一格：意思和那一行最上層的同名欄位相同。 */
export interface PickCell { v: string; r: Rating; pick: PickWords; retry?: 'right' | 'wrong' | 'skip'; cell?: number }

export interface ExamLog {
  id: string;
  do: '建立' | '改' | '提前結束';
  /** 寫完之後讀得懂的每一行：年級學期、科目、編號，照檔案的順序。 */
  units: string[];
  start?: string;
  end?: string;
  ended?: string;
  /** 這次寫入之前的內容；只有「改」。 */
  old?: { id?: string; units: string[]; start?: string; end?: string };
}

export interface History {
  reviews: ReviewEntry[];
  changes: ChangeEntry[];
  problems: { path: string; line: number; message: string }[];
  /**
   * 被取消的 t（所有 undo 行指的，不論那一筆作答在不在），照字串排序、不重複。
   * appendLine 靠它讓取消之後才加進來的同一筆作答仍然取消，和重新 mergeHistory 相同（Codex 審查 W5 的 F2）。
   */
  cancelled: string[];
  /**
   * 原始紀錄每一行出現過的 lt 屬於哪一筆（keys.ts 的 pointOf；作答、變更都算，被取消的也算，取消行多帶的也算），照字串排序、不重複。配新 ID 時避開（D-134）。
   * 壞掉的行（能救回的也一樣）整行寬鬆地找：救回時讀的每一段、每一段 `{"t":` 開頭的尾段、`"lt": "…"` 的字串都算，
   * 多避開幾個不會錯配（Codex 審查 W5 第二部分的 F3、R1）。讀不懂的行（下面的 held）裡的也算。
   */
  seen: string[];
  /**
   * 讀不懂的行（need 比這台新或格式不對，syntax.md §5-2）停掉的學習目標，照字串排序、不重複：那一行的 lt，以及 undo
   * 指到的作答的 lt，照原文；停到哪裡問 keys.ts 的 stoppedBy。停掉的不排程、不出題、不寫作答；這不是「狀態：暫停」，換成讀得懂的版本就恢復。
   */
  held: string[];
  /**
   * 分開記過的那幾筆的 ID，照字串排序、不重複（syntax.md §12-3〈以前分開記、現在讀成一份的，先停〉）：沒被取消的作答，加上讀不懂的行，
   * lt 有後面那一段的（`u4a2tr.spell`、`x9k2mq:測`），記前面那一段。現在的鍵是裸的 ID 時不出題、不寫作答，問 keys.ts 的 stoppedBy。
   */
  split: string[];
  /** 有一行讀不懂、又辨認不出它影響哪些目標（§5-2 的三個條件）：整份紀錄不完整，全部學習目標都停。 */
  incomplete: boolean;
}

/** 排進寫入的一行與它的檔案。不是寫成的憑據（flush 才是）；失敗重試沿用同一行。 */
export interface QueuedLine { t: string; line: string; path: string }

export interface LogWriter {
  /** 排進背景佇列即回傳，不等待寫檔。要那一行或路徑時用回傳的，不重新編碼。值不合那一種的契約就丟錯，不排進去。near 是從哪一毫秒開始找沒人用過的時間（補寫原本的作答，§4），沒有就用現在。 */
  write(entry: NewEntry, near?: number): QueuedLine;
  /** 等到目前排隊的都寫完，並重試先前失敗的；仍失敗就 reject。 */
  flush(): Promise<void>;
}

export interface Memory {
  stability: number;
  difficulty: number;
  last: ReviewEntry;
  reps: number;
}

// ── W4 今天的佇列 ──

export interface DeckEntry {
  /** vault 裡的路徑；同時是排序與「當日卡」的鍵。 */
  path: string;
  deck: Deck;
  /**
   * 這篇全部的目標，只有 deck.targets 裁過才有（ID 重複、和需要新版的卡組同一個 ID：不排程、不出題）。
   * 比較卡的字鍵與對照看這份：不出題的字還是要比較（tasks/question-type-seam.md §5-1、L2 的 R2）。
   */
  whole?: readonly Target[];
}

export interface Settings {
  /** 每日時間上限，全部科目加起來（分鐘）。 */
  capMinutes: number;
  /** 目標保持率，例如 0.8。 */
  retention: number;
  /** 濾網：卡組的分類，或「重要性：高／中／低」。 */
  filter: readonly string[];
}

/** 目前生效的考試範圍；沒有生效的範圍時傳 null。 */
export interface ExamScope {
  contains(entry: DeckEntry, target: Target): boolean;
  /** 填了考試期間；生效就表示結束日還沒過。 */
  hasPeriod: boolean;
  /** 課外層（延伸，tasks/ai-cards-deepen.md §6）：連重學也排在範圍內的目標後面。沒給是都不算。 */
  outside?(entry: DeckEntry, target: Target): boolean;
}

export interface TodayInput {
  decks: readonly DeckEntry[];
  /**
   * 用 reviews、held、incomplete，不讀 changes。reviews 依時間排好（mergeHistory 的結果；作答後新的一筆加在最後）；
   * held 的目標與 incomplete 時的全部目標不排程（syntax.md §5-2）。
   */
  history: History;
  settings: Settings;
  exam: ExamScope | null;
  now: number;
  offset: number;
}

export type Lane = 'relearn' | 'exam-due' | 'exam-new' | 'due' | 'new';

export interface QueueItem {
  lt: string;
  /** DeckEntry.path */
  deck: string;
  /** 卡組的「科目」；學業以外的卡組是 null。 */
  subject: string | null;
  lane: Lane;
  /** 估計要花的秒數。 */
  seconds: number;
}

/** planToday 時記下的單一學習目標；只給 nextCard、progress 用。 */
/** 這一份以前的作答裡，選題目要看的兩樣。 */
export interface Past {
  /** 以前答對過（good、easy）。 */
  correct: boolean;
  /** 以前每個題目指紋的出題歷史。 */
  seen: Shown;
  /** 沿用的新題要提早出時，那幾題的指紋（shown.ts 的 firstOf）：這次還沒答過這一份時先出。 */
  first?: ReadonlySet<string> | undefined;
}

/** 今天的份裡的一份；correct、seen 只算今天以前的。 */
export interface Slot extends Past {
  target: Target;
  /** 配對的另一個方向的 ID。 */
  pair: string | null;
  /** 今天以前的記憶狀態。 */
  memory: Memory | null;
  retention: number;
  inExam: boolean;
}

export interface Today {
  /** dayOf(now, offset) */
  day: number;
  /** 排這一份時的時區；換了時區 nextCard 回 stale，要重新 planToday。 */
  offset: number;
  /** 今天的份，照出卡順序。 */
  share: QueueItem[];
  /** 「再複習一些」，接在 share 後面的順序。 */
  more: QueueItem[];
  /** 內部資料，不屬於介面；畫面與測試不讀（發布前比較的轉接器讀 retention 與 target，tools/compare/adapter.ts）。 */
  slots: ReadonlyMap<string, Slot>;
}

export type Pick =
  | { subject: string | null }
  | { deck: string }
  | { more: true }
  // 今天的份裡的這些目標（單元的當日卡）。
  | { targets: readonly string[] }
  // 全部卡的一輪（D-163 第 4 點）：這些目標，從 since 算。
  | { targets: readonly string[]; since: number };

/** 一次複習範圍的總數與完成數；再複習一些沒有總數。選卡、上方的「還剩 N 張」與完成畫面都照它（技術債「一次複習的範圍」）。 */
export interface ScopeCount { done: number; total: number }

/** 記憶配色（D-062）：灰未複習、橙快忘了、綠記得、藍很熟。 */
export type MemoryColor = 'new' | 'near' | 'good' | 'easy';

/** 一張卡的一格：只對一個學習目標（D-114）。 */
export interface Blank {
  lt: string;
  target: Target;
  prompt: Prompt;
  /** 比較卡才有：這一格對的字鍵，照 CardGroup.members 的寫法。一列可以放好幾個的卡（CardGroup.many）沒有，看 answers。 */
  answer?: string;
  /** 單選與配對才有（tasks/matching-many.md §4）：這一格對的那一組字鍵，照寫的先後；判分與紀錄只看它。一列一個的卡是一個元素、和 answer 相同。 */
  answers?: readonly string[];
  /** 全詩順序卡才有：這一題的第幾格，從 0 算（同一題好幾格，紀錄要分得出是哪一格）。 */
  cell?: number;
}

/** 比較卡的組（tasks/question-type-seam.md §5、§7）：標題、括號的順序、打散的字鍵、每個字一行的對照。對照裡的 lt 是這篇卡組裡這個字的目標，不一定在這次的範圍裡。 */
export interface CardGroup {
  title: string;
  members: readonly string[];
  keys: readonly string[];
  rows: readonly { member: string; lt: string | null; anchor: string | null }[];
  /**
   * 排序卡才有（D-187、D-204）：第一格前面的字、每一格後面接的字。這時 title 是詩名、members 是每一格的句子、rows 是空的。
   * 句子排序（tasks/english-typed-order.md §4，各科都能點是 D-243）多一個 starts：哪幾格在句首，放進去的字第一個字母顯示成大寫（別科的全是 false）；這時 members 是詞塊。
   * 句子排序寫了另一種排法時多一個 others（tasks/sentence-order-alternatives.md §3）：每一種的詞塊、格後面的字與那一行的原文；沒寫時不帶。
   */
  order?: { head: string; tails: readonly string[]; starts?: readonly boolean[]; others?: readonly SentenceAlt[] };
  /**
   * 多音字才有（tasks/polyphone-pick.md §4）：這時 title 是「讀音：長」、members 是括號裡的讀音、rows 是每個讀音一行的對照；
   * rest 是記憶錨點裡對不到讀音的行，照原本的順序接在對照後面。
   */
  choice?: { rest: readonly string[] };
  /**
   * 單選與配對才有（tasks/matching-single-choice.md §5）：這時 title 是空的、畫面不印；members 是選中的目標的選項，keys 是打散的選項；
   * rows 是空的，每一列的記憶錨點與詳解從那一格自己的目標與題目拿。
   */
  single?: true;
  /** 一列可以放好幾個（tasks/matching-many.md §4）：整組的 single.many 是 true 才有；作答走 review/pick-many.ts。 */
  many?: true;
}

export interface Card {
  lt: string;
  deck: string;
  target: Target;
  /** 這次出哪一題。 */
  prompt: Prompt;
  /** 從來沒有作答過：卡片角落標「新」。 */
  isNew: boolean;
  /** 要打字。 */
  typed: boolean;
  /** 剛答錯、還沒到時間就提早出。 */
  early: boolean;
  /** 這張卡的每一格，至少一格，照畫面的順序；翻面與打字就是自己那一格（D-181）。 */
  blanks: readonly Blank[];
  /** 比較卡才有；這時 lt、target、prompt 是選中的目標在畫面上的第一格。 */
  group?: CardGroup;
}

export type Next =
  | { kind: 'card'; card: Card }
  | { kind: 'done' }
  | { kind: 'stale' };

export interface SubjectRow {
  subject: string | null;
  done: number;
  total: number;
  remainingSeconds: number;
  /** 這一科有學習目標在考試範圍裡。 */
  inExam: boolean;
}

export interface Progress {
  done: number;
  total: number;
  subjects: SubjectRow[];
}
