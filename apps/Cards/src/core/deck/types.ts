import type { EntryInfo, ReadQuestion } from './format2/faces.ts';
import type { EntryContext } from './format2/judge.ts';
import type { Row } from './format2/rows.ts';
import type { SourcePart } from './sources.ts';

export interface Deck {
  props: DeckProps;
  /** 照行號排。補 ID、保護、重複、備份看它；排程看 targets。 */
  points: Point[];
  /** 每個 point 的 faces 照順序接起來。 */
  targets: Target[];
  /** `沿用` 的每一項，照行號；格式 2 才有。 */
  carries?: readonly Carry[];
  problems: Problem[];
  /** 這一篇的格式讀不出來：points 只有占用的 ID，不是知識點。不能拿來和讀得出來的一版比（state/ids.ts）。 */
  unread?: true;
}
export interface DeckProps {
  term: string | null;
  subject: string | null;
  unit: { code: string; name: string } | null;
  materials: string[];
  status: 'draft' | 'active' | 'paused';
  /**
   * 屬性 `狀態` 寫得怎樣（tasks/record-gaps.md §1）：沒寫、合法，或無效（值認不得、空值、屬性區寫壞或沒有結束）。
   * status 無效時照舊當啟用（顯示與排程的預設）；紀錄端照這一欄判斷，無效的不比，不把預設值當成看到的值。
   */
  statusRead: 'missing' | 'valid' | 'invalid';
  categories: string[];
  isTranscript: boolean;
  /**
   * 屬性「需要版本」（syntax.md §0-1、§2-1）：沒寫是 null；值是字串時是那個字串，格式與新舊由知道這台版本的一方判斷；
   * 值不是字串，或屬性區讀不出來而原文含「需要版本」時是 false（有標記但壞掉，等於讀不懂）。
   */
  need: string | false | null;
  /**
   * 屬性「格式」（syntax.md §12-1）：沒寫是 1（舊格式）；有寫但讀不懂，或屬性區讀不出來而原文含「格式」時是 false。
   * 1 以外的讀不讀，由 needsNewer（need.ts）判斷。
   */
  format: 1 | 2 | false;
  /** 屬性「新卡」寫了 `自己背`（syntax.md §12-1，格式 2 才讀）。 */
  selfPaced?: true;
  /** 屬性寫法有問題（`單元: 3`、沒加引號的 `材料: [[…]]`，§9-2）：目錄與存檔的提示共用，不默默變成沒有。 */
  issues: PropertyIssue[];
}
/** line 從 0 算（檔案的第幾行）。 */
export interface PropertyIssue { line: number; message: string }
/**
 * 一個知識點：清單最上層的一項，一個 ID（tasks/format-2-reader.md §3）。舊格式的一個目標就是一個知識點。
 * 讀不懂格式的一篇，行尾有 ID 的每一行各一個，只用來占用那個 ID。
 */
export interface Point {
  id: string | null;
  /** 同 Target.idCandidates。 */
  idCandidates?: string[];
  line: number;
  name: string;
  implicit: boolean;
  fields: Fields;
  /** 整筆沒有標錯誤；格式 2 單獨一題寫錯不算（那一題不在 faces 裡，問題在 Deck.problems）。 */
  ok: boolean;
  /** 不補 ID（syntax.md §12-2）：看得出是少縮了一層，補了會變成新的一筆。其他標錯誤的照補。 */
  noId?: true;
  /** 還沒有 ID，而且最上層直接是題目，或名稱的開頭是表上的詞（§12-2）：可能是少縮了一層，要看紀錄才知道，由 state 的 tracker 判斷。 */
  loose?: true;
  /** 底下每一題的指紋，照筆記的順序，寫錯的也算：改動前後認出是同一筆。 */
  prints: readonly string[];
  /** 展開的進度，一份一個目標；沒有題目、只占用 ID 的是空的。 */
  faces: readonly Target[];
  /** 格式 2 才有：讀好、還沒展開的題目，別篇的 `沿用` 併進來時重新展開（format2/relate.ts）。 */
  source?: { info: EntryInfo; context: EntryContext; questions: readonly ReadQuestion[] };
}
/**
 * 一項 `沿用`（syntax.md §12-8）：id 是連到的那一筆（沒寫是空字串），rows 是這裡的題目，還沒判斷算哪一份（看原來那一筆，format2/relate.ts）。
 * ok 是 false 時整項不採用。
 */
export interface Carry { line: number; id: string; name: string; sources: readonly string[]; rows: readonly Row[]; ok: boolean }
/** 一項 `沿用` 在哪裡：哪一篇、它那一行、它自己的出處。 */
export interface Place { path: string; line: number; sources: readonly string[] }
export interface Target {
  id: string | null;
  name: string;
  line: number;
  implicit: boolean;
  section: string | null;
  /**
   * section 是這篇的第幾個小標題（從 0 算）；沒有標題時沒有這一欄。同一篇同名的兩首詩靠它分（接句卡 L2 R1）。
   * 不用行號：加出處這類插行的改動會讓後面的標題位移，寫回前的核對會當成內容變了（L2 R5）。
   */
  sectionIndex?: number;
  fields: Fields;
  prompts: Prompt[];
  shared: string[];
  direction: 'en-zh' | 'zh-en' | null;
  pairKey: string | null;
  ok: boolean;
  /** 只有 ambiguous-id 的目標才有：那一行出現的 ID 寫法，照出現的順序、不重複（W5 §8-3）。 */
  idCandidates?: string[];
  /**
   * 這個目標在背哪一個字（tasks/self-study-words.md §2-1），正規化後的寫法：有方向的是 pairKey，exact 含意思、base 去掉最後一組括號；
   * 國語的是名稱第一個括號或空白前面的字，兩個相同。其他目標沒有這一欄。要不要自己背不在這裡決定（core/study/self.ts）。
   * group：國語翻面作答的比較（辨字、辨詞，沒成為點選填空的相似字、相似詞）才有，整組的字，一定有自己；舊格式點選填空的組在 kind，
   * 格式 2 國語的比較組兩邊都有（kind 的 memberKeys 是另一種正規化）。
   */
  word?: { exact: string; base: string; group?: readonly string[] };
  /** 卡型（題型模組任務說明 §1-2）：一個目標最多一種；一般問答、填空、英翻中、中翻英沒有。 */
  kind?: Kind;
  /** 格式 2 才有：同一筆有好幾份進度時的先後，照題目在筆記上第一次出現的順序。line 都是那一筆的行，平手時比它。 */
  order?: number;
  /**
   * 格式 2 才有：這一份混了好幾種題型（或好幾組選項）時，一種一個，各自只帶自己那幾題（tasks/format-2-reader.md §3）。
   * 出卡前用 variantOf（core/study）選一個；這時 kind 沒有值，prompts 是全部的題目。
   */
  variants?: readonly Target[];
  /** 格式 2 才有：由孩子自己決定今天背幾個（`新卡: 自己背`，syntax.md §12-1）。讀的時候定，跟著原來那一篇，`沿用` 搬到別篇也不變。 */
  self?: true;
  /**
   * 格式 2 才有：別篇用 `沿用` 帶到的每一處（一篇一處，不含這個目標自己的那一篇，只有啟用的）：
   * 考試範圍、單篇的全部卡與小考，那幾篇也算（§12-8）。
   */
  homes?: readonly Place[];
}
/**
 * 卡型（題型模組任務說明 §1-1、§1-2）：孩子看到的那一種卡。認法在 kinds/，一種一個檔，先後在 question-types.ts。
 * - group：點選填空的比較卡（D-182、tasks/question-type-seam.md §3）。
 * - polyphone：多音字的點選填空（D-230 第 4 點、tasks/polyphone-pick.md §1）：選項是這個目標自己的，寫在名稱最後一個括號。
 * - order：排序。poem 是全詩順序卡（D-187、D-204）：名稱最後是「排序」、題目是一題好幾格的填空；
 *   sentence 是句子排序卡（D-193 第 8 點；各科都能點是 D-243）：名稱最後是「排序」、每一題都是好幾格的填空；英文卡組一題也算，別科要好幾題，lang 標中文。
 * - typing：名稱結尾是「文法」或變化種類的目標（D-193 第 5、6 點）：問答題打字。
 * - couplet：接句卡（D-185 第 8 點）：名稱最後是「接句」、題目是一題剛好一格的填空。
 * - single：單選（D-249、tasks/matching-single-choice.md §3）：目標底下一行 `選項：`；同一篇選項組相同的幾個目標組卡時併成配對。
 */
export type Kind =
  | { id: 'group'; group: PickGroup }
  | { id: 'polyphone'; polyphone: Choice }
  | { id: 'order'; order: Order }
  | { id: 'typing'; typing: Typing }
  | { id: 'couplet'; couplet: Couplet }
  | { id: 'single'; single: Single };
export type KindId = Kind['id'];
/** 排序的兩種樣子（§1-2）：只分畫面與組卡；欄位照 PoemOrder、SentenceOrder。 */
type Order = ({ style: 'poem' } & PoemOrder) | ({ style: 'sentence' } & SentenceOrder);
/**
 * 文法或變化目標（D-193、tasks/english-typed-order.md §1）：hint 是第 2 步的提示（文法點或原形），沒有是 null。
 * pair 只有變化才有：配對英翻中的鍵；exact 是名稱有括號，只配同一個意思。
 */
export interface Typing { style: 'grammar' | 'inflection'; hint: string | null; pair: { key: string; exact: boolean } | null }
/**
 * 句子排序卡（tasks/english-typed-order.md §4；各科好幾題的，D-243、題型模組任務說明 §2）：prompts 和目標的 prompts 一一對應。
 * 每一題：第一格前面的字、每一格的詞塊（拿掉結尾的標點、句首改小寫，比對與字鍵都用它）、每一格後面接的字（含拿掉的標點）、哪幾格在句首。
 * lang 是畫面的語言，照卡組的科目、解析時定（§2-2〈呈現〉）：英文的卡組沒有這一欄（和以前一樣）；其他科是 zh-Hant，句首全是 false、不讀另一種排法。
 */
export interface SentenceOrder { title: string; lang?: 'zh-Hant'; prompts: readonly SentenceCells[] }
/**
 * others：這一題底下認得的「另一種排法：」（D-238、tasks/sentence-order-alternatives.md §2），照寫的順序；沒有時不帶這一欄。
 * head、starts 只有一份，照題目那一行。
 */
/**
 * lower：句首那塊寫成大寫、出卡時照小寫出（D-266 第 4 點，parse.ts 讀完整份英文卡組才標）；沒有時不帶這一欄。
 * false 只有格式 2 有：另一種排法把它放在句中也寫大寫，是名字，照留（syntax.md §12-4）。
 */
export interface SentenceCells { head: string; words: readonly string[]; tails: readonly string[]; starts: readonly boolean[]; others?: readonly SentenceAlt[]; lower?: boolean }
/** 一種另一種排法：詞塊（和題目那一行同一組，順序不同）、每一格後面的字，source 是那一行補充的原文（畫面照它跳過那一行，§5）。 */
export interface SentenceAlt { words: readonly string[]; tails: readonly string[]; source: string }
/**
 * 全詩順序卡：詩名（名稱拿掉最後的「排序」「全詩」）、每一格的文字（照填空的順序，相同的兩句兩格都留）、
 * 第一格前面的字、每一格後面接到下一格之前的字（多半是標點）。
 * notes 是記憶錨點的子項目，一項一行，照解析器分好的結構（L2 R7）；項目裡的續行與更深的子項目接在那一行裡。
 */
export interface PoemOrder { title: string; head: string; lines: readonly string[]; tails: readonly string[]; notes: readonly string[] }
/**
 * 接句卡（tasks/couplet-cards.md §1、§2）：詩名（目標所在的小標題，沒有是 null）、第幾句（名稱的「第 N 句 接句」，讀不到是 null）、
 * 題目照句尾標點切成的每一句（原文，連同自己的標點與 ==…==）、目標底下第一個記憶錨點的子項目（和 PoemOrder.notes 同一份）、
 * 題目底下第一個記憶錨點的子項目（§2-7，L2 R2）；沒有是空的。
 */
export interface Couplet { title: string | null; index: number | null; lines: readonly string[]; notes: readonly string[]; promptNotes: readonly string[] }
/**
 * 點選填空的組：名稱的字或詞、字鍵（照括號裡寫的）、組的身分（正規化後排序的陣列的 JSON）、結尾（卡片的標題）。
 * wordKey、memberKeys 是 word、members 正規化後的寫法（memberKeys 和 members 對齊）：出題端從 deck 只拿型別，比對同一個字用它們。
 * twice：只有兩個選項時，第一次出也是一個字兩句（格式 2，syntax.md §12-5）；舊格式第一次只出一句，沒有這一欄。
 */
export interface PickGroup { word: string; members: readonly string[]; key: string; title: string; wordKey: string; memberKeys: readonly string[]; twice?: true }
/**
 * 多音字（tasks/polyphone-pick.md §1、§4-2）：選項屬於這個目標的點選填空，選項是名稱最後一個括號裡的讀音（optionKeys 是正規化後的，和 options 對齊）。
 * 不放進 group：group.key 是好幾個目標的組。answers 對齊 prompts，是每一題的答案在 options 的位置（解析時已確認畫面上沒有同一句寫兩次，
 * 所以指紋也不重複）；anchors 對齊 options，是記憶錨點裡那個讀音的說明與常用詞（第一個全形冒號後面，沒有是 null）；rest 是對不到讀音的錨點行，照原本的順序。
 */
export interface Choice { word: string; options: readonly string[]; optionKeys: readonly string[]; title: string; answers: readonly number[]; anchors: readonly (string | null)[]; rest: readonly string[] }
/**
 * 單選（tasks/matching-single-choice.md §3）：選項照寫的字（切好、去重），optionKeys 是比對鍵（和 options 對齊）；key 是組的身分（比對鍵排序後的 JSON，
 * 和比較卡的 group.key 同一種算法，組卡時先比卡型再比它）；answers 對齊 prompts，是每一題的答案在 options 的位置，一題一組（照寫的先後、去重，
 * 一個答案是一個元素的清單，tasks/matching-many.md §3）；at 是選項行在 target.shared 的第幾項（畫面不顯示它）。
 * many 是整組的（§3）：同一篇、key 相同的單選目標只要有一題的答案兩個以上就都是 true，parseDeck 讀完整篇時定；組卡、預覽、今天的份只讀它。
 */
export interface Single { options: readonly string[]; optionKeys: readonly string[]; key: string; answers: readonly (readonly number[])[]; many: boolean; at: number }
export interface Fields {
  sources: string[];
  type: string | null;
  importance: 'high' | 'medium' | 'low';
  paused: boolean;
  /** `狀態` 的第一個值認不得（tasks/record-gaps.md §1）：paused 照舊是 false，紀錄端不比。只有這種情況才有這一欄。 */
  statusInvalid?: true;
  remarks: string[];
  mistakes: string[];
  /** 格式 2 的 `份量`（syntax.md §12-4）；沒寫是必學，沒有這一欄。 */
  scope?: '標準' | '完整';
}
// front：畫面上的題目和筆記不同時才有（同一個字有好幾個意思，正面改放例句，syntax.md §12-6）；指紋照筆記算，不看它。
// from：題目寫在 `沿用` 底下時是哪一處；line 是題目在那一篇的行。
export type Prompt =
  // typed：中翻英的正確答案，答案格照 | 拆開，第一個是課本用的（D-122）；其他題目是 null。answer 與指紋仍是整個答案格。
  | { kind: 'qa'; line: number; question: string; answer: string; extras: string[]; typed: readonly string[] | null; fingerprint: string; front?: string; from?: Place }
  | { kind: 'cloze'; line: number; text: string; blanks: { start: number; end: number }[]; extras: string[]; fingerprint: string; from?: Place };
export interface Problem {
  line: number;
  level: 'error' | 'hint';
  code: ProblemCode;
  message: string;
  targetLine: number | null;
  /**
   * 資料欄位那一項的其中一段（tasks/edit-markup.md §1-2，座標照 §3-2）：line 是那一段所在的行（接續行照實），from、to 是那一行原文的位置。
   * 只有 unknown-field-value、duplicate-field（那一段的值）與 unknown-field（整段）會填；跨了兩行的不填，畫 line 那一行。
   */
  columns?: Span;
}
/**
 * 原文的一段（tasks/edit-markup.md §3-2）：line 從 0 算，是檔案的第幾行；from、to 是那一行原文的 UTF-16 位置，範圍是 [from, to)。
 * Tab、全形空白各算一個字元；縮排的顯示寬度（Item.indent、contentColumn）是另一種單位，不能拿來切字串。
 */
export interface Span { line: number; from: number; to: number }
/** 資料欄位的名稱（syntax §2-4）；份量只有格式 2 有（§12-4）。 */
export type FieldName = '出處' | '類型' | '重要性' | '狀態' | '備註' | '錯題補強' | '份量';
/**
 * 一個 `出處` 欄位（§3-3 第 1 點），照遞迴的順序；同一行用 `｜` 寫了兩個算兩個。line 是欄位那一項的第一行；
 * name、colon 各帶自己的行號（出處從接續行開始、名稱後面換行才打冒號時就在接續行）；value 是冒號後面同一行的值，那一行沒有字是 null。
 * joined：這一項用 `｜` 或半形 `|` 接了別的欄位；continued：這一項或當成出處值的子項目有接續行；children：當成出處值的子項目的第一行。
 */
export interface SourceFieldLayout { line: number; name: Span; colon: Span; value: Span | null; joined: boolean; continued: boolean; children: number[] }
/** 一個資料欄位的名稱與冒號（§3-3 第 4 點）：六個欄位都算，同一行用 `｜` 接的每一段也算；可以跨行。 */
export interface FieldColon { field: FieldName; name: Span; colon: Span }
/**
 * 一個目標的出處原文位置（§3-3），只有 parseDeck(text, { layout: true }) 才有；不放進 Target，改縮排與 ID 的保護比的是 targets（回報 R2）。
 * entries 和 fields.sources 一一對應，跨了接續行或原文沒有一段連續的字等於它時是 null；parts 是 sourceLinks 讀的時候切出的每一段，那一項是 null 時它的段也沒有位置。
 */
/** end：目標的範圍到哪一行之前（從 0 算，不含），和解析把題目歸給這個目標的範圍相同（L2 第一輪 R4）。 */
export interface TargetLayout { fields: SourceFieldLayout[]; entries: (Span | null)[]; parts: SourcePart[]; fieldColons: FieldColon[]; end: number }
export type ProblemCode =
  | 'empty-question' | 'missing-answer' | 'typed-answer-invalid'
  | 'duplicate-field' | 'unknown-field-value' | 'unknown-field'
  | 'unknown-property-value' | 'duplicate-id' | 'cloze-not-typed'
  // misplaced-id：hint，目標的 ID 不在行尾，照樣認得、存檔時移回行尾；ambiguous-id：error，目標那一行有兩個以上的 ID（D-134）。
  | 'misplaced-id' | 'ambiguous-id'
  // field-children：hint，分行的資料裡忽略的子項目（§9-4）。
  | 'field-children'
  // 點選填空（tasks/question-type-seam.md §3）：pick-answer-invalid 是 error，答案是組裡別的字；另外兩個是 hint，照原題型。一個目標最多一種。
  | 'pick-answer-invalid' | 'pick-mixed' | 'pick-not-recognized'
  // 英文句子排序的另一種排法（tasks/sentence-order-alternatives.md §1 第 5～7 點）：都是 hint。order-alt-invalid 是那一行不認或寫錯地方，
  // order-alt-all-right 是排錯的排法剩不到兩種。AI 的草稿兩個都算錯誤（§6）。
  | 'order-alt-invalid' | 'order-alt-all-right'
  // 單選的選項行（tasks/matching-single-choice.md §3）：hint，有選項行但認不成單選、或選項寫錯、放錯位置；照原本的題型出。AI 的草稿算錯誤（§6）。
  | 'options-invalid'
  // 格式 2（syntax.md §12）：question-invalid 是 error，那一題不出；entry-invalid 是 error，整筆不出；row-ignored 是 error，那一行不採用、題目照出；
  // row-note 是 hint，題目照出；entry-note 是 hint，那一項是一般筆記、不是知識點。
  // carry-waiting 是 error，`沿用` 的原來那一筆現在用不了（找不到、舊格式、草稿），底下的題目先不出，好了自動恢復。
  | 'question-invalid' | 'entry-invalid' | 'row-ignored' | 'row-note' | 'entry-note' | 'carry-waiting';
export interface AssignOptions {
  taken: ReadonlySet<string>;
  random?: () => number;
  /** 這些行的目標不補、不移動、不改縮排（待處理的，W5 §8-5）。 */
  skip?: ReadonlySet<number>;
}
export interface AssignResult {
  text: string;
  assigned: { line: number; id: string }[];
}
