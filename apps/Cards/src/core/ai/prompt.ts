import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex, utf8ToBytes } from '@noble/hashes/utils.js';
import { compareCode, compareTerm } from '../catalog/index.ts';
import type { Deck, Prompt as DeckPrompt, Target } from '../deck/index.ts';
import { compareKey, learnedWord, termKey, termRank } from '../deck/index.ts';
import { formatTime } from '../study/index.ts';
import type { EmbeddedRule, RuleSubject } from './rules.ts';

// 提示的組成（tasks/ai-cards-mvp.md §3）：規則組的每一份 → 任務段，照順序、中間空一行接起來；每一部分與整份提示各算 SHA-256。

/** §3 的任務段與附加說明的版號：改字就加一（§1〈提示模板的版本〉）。 */
const PROMPT_VERSION = '提示 v6'; // v6：已有目標帶選項（tasks/matching-single-choice.md §6）
/** 用三層共用核心的科目的任務段（D-259，tasks/rule-restructure-plugin.md §5-2）：不送點選填空與比對的說明、已有目標寫精簡清單。其他科照舊是 PROMPT_VERSION。 */
const CORE_PROMPT_VERSION = '提示 v7';
export const PURPOSES = ['準備段考', '準備小考', '平常複習'] as const;
export type Purpose = (typeof PURPOSES)[number];

/** 製卡畫面第一步的表單（§2）。subject 是規則表的 key。 */
export interface CardForm {
  subject: string;
  term: string;
  unit: string;
  purpose: Purpose;
  supplement: boolean;
  /**
   * 點選填空（D-182、D-192、D-210）：要不要把容易混淆的比較題寫成點選填空。`提示 v4` 之前存的工作沒有這一欄（tasks/ai-cards-materials.md §2-3），
   * 複製之後就用不到。
   */
  pick?: boolean;
  /** 這次的調整：寫進任務資料的「家長調整」；空的寫「無」。 */
  adjust: string;
  /** 教材：家長自己的說明，寫進任務資料與快照；程式沒有看過教材。 */
  material: string;
}

/**
 * 學生已有的一個學習目標（§2）：送出時在哪一篇（之後轉成連結時核對，§5）。first 是送出的第一題（tasks/ai-cards-add.md §5 第 1 點，`提示 v3`）；
 * 沒有題目、或 `提示 v3` 之前存的工作沒有這一欄。options 是單選目標的選項，用 `;;` 接（tasks/matching-single-choice.md §6，`提示 v6`）；
 * 不是單選、或 `提示 v6` 之前存的工作沒有這一欄。unit 是目標所在卡組的年級學期與單元編號（精簡清單用，`提示 v7`）；之前存的工作沒有這一欄，
 * 只用來算提示，貼回用不到。
 */
export interface ExistingTarget { id: string; name: string; source: string; path: string; first?: string; options?: string; unit?: string }

/** 第一題的一行：問答寫 `題目 :: 答案`、填空整行；多行答案用「／」接；圖寫「［圖］」。 */
export function firstLine(prompt: DeckPrompt): string {
  const image = (text: string): string => text.replace(/!\[\[[^\]]*\]\]|!\[[^\]]*\]\([^)]*\)/g, '［圖］');
  const flat = (text: string): string => image(text).split('\n').map(line => line.trim()).filter(Boolean).join('／');
  return prompt.kind === 'qa' ? `${flat(prompt.question)} :: ${flat(prompt.answer)}` : flat(prompt.text);
}
/**
 * 單選目標的選項（tasks/matching-single-choice.md §6）：照選項行的寫法用 `;;` 接起來，兩邊留一格空白，選項頭尾剛好有一個分號的
 * 重讀時才不黏進分隔（D-250，L2 第二輪 6）；不是單選的是 undefined。製卡與加深的清單共用。
 */
export const optionsOf = (target: Target): string | undefined => target.kind?.id === 'single' ? target.kind.single.options.join(' ;; ') : undefined;
/** 清單那一行最後接的選項：不以「選項」開頭，免得 AI 照抄成接在出處那一行的寫法。 */
export const optionsSuffix = (options: string | undefined): string => options === undefined ? '' : `｜這個目標的選項：${options}`;
/** 清單上有選項的目標怎麼加題（§6、§7）：只在清單上有這種目標時送。製卡與加深共用，寫在「另外」底下。 */
export function optionsRule(has: boolean): string[] {
  return has ? ['- 清單上寫了「這個目標的選項」的學習目標：那是清單的格式，不是選項行的寫法。加題到這種目標時不寫選項行，答案用那一組裡的字，一字不差。'] : [];
}
/** 送出的一部分：名稱、版號、全文與它的 SHA-256。 */
export interface SentPart { name: string; version: string; text: string; sha256: string }
export interface Prompt { parts: SentPart[]; text: string; sha256: string }

export const sha256Hex = (text: string): string => bytesToHex(sha256(utf8ToBytes(text)));
/** 一份檔的位元組的 SHA-256（直接製作的教材檔，tasks/ai-direct.md §7）。 */
export const sha256OfBytes = (data: Uint8Array): string => bytesToHex(sha256(data));
/** 帶時區、到秒的時間（快照的 `時間`、`複製時間`）。 */
export const stamp = (ms: number, offset: number): string => formatTime(Math.floor(ms / 1000) * 1000, offset).replace(/\.\d{3}(?=[+-])/, '');

const STAGES: Record<string, string> = { 小: '國小', 國: '國中', 高: '高中' };
/** 「學生」那一行：`國二上` → `國中二年級（國二上）`；認不得的年級學期照原字。 */
export function studentOf(term: string): string {
  const key = termKey(term);
  if (termRank(key) === null) return term;
  return `${STAGES[key[0]]}${key[1]}年級（${key}）`;
}

/** 單元欄的編號：第一個空白前（syntax §2-1）；沒有空白時整段就是編號。 */
export function unitCode(unit: string): string {
  const text = unit.trim();
  const at = text.search(/[ \t　]/);
  return at < 0 ? text : text.slice(0, at);
}

/** 一課分成幾篇時的篇名開頭（§3、§4）：`<年級學期><科目> <單元編號>`；一般知識不分篇，是 null。 */
export function titlePrefix(form: Pick<CardForm, 'term' | 'unit'>, subject: Pick<RuleSubject, 'subject'>): string | null {
  return subject.subject === null ? null : `${form.term.trim()}${subject.subject} ${unitCode(form.unit)}`;
}

/**
 * 會一起送出的已有學習目標（§2）：同一科、年級學期在這一篇之前或相同（認不得的年級學期只算完全相同的）、啟用與暫停的卡組裡讀得懂、有 ID 的目標；
 * 草稿、轉錄稿不算，需要新版的卡組呼叫的一方不傳進來。skip 是不能用的 ID（重複的，D-157）。照年級學期、單元、筆記順序排。
 * 一般知識（subject 是 null）：不是學業卡組的卡組裡的目標。格式 2 的卡組不列：題目還加不進去（tasks/format-2-reader.md §9）。
 */
export function existingTargets(decks: readonly { path: string; deck: Deck }[], subject: string | null, term: string, skip: ReadonlySet<string> = new Set()): ExistingTarget[] {
  return existingDecks(decks, subject, term).filter(({ deck }) => deck.props.format !== 2).flatMap(({ path, deck: { props, targets } }) => usable(targets, skip).map(t => {
    const unit = [props.term, props.unit?.code].filter(Boolean).join(' ');
    const where = [unit, t.fields.sources.join('、')].filter(Boolean).join(' ');
    const first = t.prompts.at(0), options = optionsOf(t);
    return { id: t.id!, name: t.name, source: where, path, ...first ? { first: firstLine(first) } : {}, ...options === undefined ? {} : { options }, unit };
  }));
}

/** existingTargets 與 learnedWords 共用的卡組篩選與排序（tasks/ai-cards-materials.md §1-2）。 */
function existingDecks<T extends { path: string; deck: Deck }>(decks: readonly T[], subject: string | null, term: string): T[] {
  const mine = termKey(term.trim()), rank = termRank(mine);
  const before = (other: string): boolean => {
    const key = termKey(other.trim()), at = termRank(key);
    return rank !== null && at !== null ? at <= rank : key === mine;
  };
  const chosen = decks.filter(({ deck: { props } }) => props.status !== 'draft' && !props.isTranscript && (subject === null
    ? props.subject === null && props.term === null
    : props.subject?.trim() === subject && props.term !== null && before(props.term)));
  return [...chosen].sort((a, b) => compareTerm(a.deck.props.term ?? '', b.deck.props.term ?? '')
    || compareCode(a.deck.props.unit?.code ?? '', b.deck.props.unit?.code ?? '') || (a.path < b.path ? -1 : a.path > b.path ? 1 : 0));
}
/** 會送出的目標：有 ID、讀得懂、不是不能用的 ID。 */
const usable = (targets: readonly Target[], skip: ReadonlySet<string>): Target[] => targets.filter(t => t.id !== null && t.ok && !skip.has(t.id));

/**
 * 孩子已有的英文單字（D-193 第 10 點、D-210 第 4 點、tasks/ai-cards-materials.md §1）：和 existingTargets 同一批目標（格式 2 的也算，只列字、不列 ID），取 learnedWord；
 * 同一個字（compareKey：大小寫、全半形、連續空白不分）只列一次，照第一次出現的寫法與位置。
 */
export function learnedWords(decks: readonly { path: string; deck: Deck }[], subject: string, term: string, skip: ReadonlySet<string> = new Set()): string[] {
  const seen = new Set<string>(), words: string[] = [];
  for (const { deck } of existingDecks(decks, subject, term)) {
    for (const target of usable(deck.targets, skip)) {
      const word = learnedWord(target);
      if (word === null || seen.has(compareKey(word))) continue;
      seen.add(compareKey(word));
      words.push(word);
    }
  }
  return words;
}

/**
 * 和已有目標比對的說明（`提示 v3`，tasks/ai-cards-add.md §5 第 2、3、5 點）：同池例與另立例、拿不準的放進候選（不算上限）、
 * 一律用清單的 ID、兩個引言框的短範例。只在有已有目標時送。
 */
function existingRules(r3: boolean): string[] {
  return [
    '- 「學生已有的學習目標」每一項寫 `ID 名稱｜出處｜第一題`，第一題是那個目標現在的第一題。這次的內容和它們比對：',
    '  - 換了情境，答題靠的還是同一個判準：加題，寫在「加進已有的學習目標」。例如兩題都要用「地勢平坦、交通方便」解釋人口分布，換了地點也是加題。',
    '  - 要用新的機制才答得對：另立新的學習目標。例如新題要用「工作機會吸引人口」才答得對，就另立。',
    '  - 拿不準是不是同一個（第一題和名稱對不上、只涵蓋一部分、要看圖才答得出、合起來仍確認不了）：寫成完整的新目標放進候選卡片，理由那一行寫 `理由：可能重複 <ID>｜<哪裡拿不準>`。這種不算進候選卡片最多 5 個的上限，上限只算其他的候選。',
    '  - 提到已有的學習目標一律用這份清單的 ID，不要自己編。',
    ...r3 ? ['  - 架構段的比對結果寫「加題」「另立」或「放進候選」，加一句理由；全貌寫到和已有目標的關係時，用一句話寫清楚是哪兩個目標、為什麼有關。'] : [],
    '  - 兩個引言框的寫法與順序（加進已有的放在學習目標之後，候選卡片放在最後）：',
    '',
    '    ```markdown',
    '    > [!note] 加進已有的學習目標',
    '    > - <ID> <已有的名稱>',
    '    >     - 出處：<這次的頁碼>',
    '    >     - <新的題目> :: <答案>',
    '',
    '    > [!note]- 候選卡片',
    '    > - <新目標的名稱>',
    '    >     - 理由：可能重複 <ID>｜<哪裡拿不準>',
    '    >     - 出處：<這次的頁碼>',
    '    >     - <題目> :: <答案>',
    '    ```',
    '',
  ];
}

/** 用三層共用核心的科目，已有目標的說明只有這一行（next/README〈精簡清單組〉，字以那份為準）；怎麼比對寫在核心與製作模組。 */
export const LEAN_LINE = '- 「學生已有的學習目標」英文單字一個字一行：`字｜方向或變化 ID、…｜英翻中的答案｜所在的單元`（沒有英翻中的字寫第一題）；其他每一項 `ID 名稱｜所在的單元｜第一題`。怎麼比對照規則〈和學生已有的目標比對〉。';
const WORD_NAME = /^(.*) (英翻中|中翻英|過去式|過去分詞|複數|比較級|最高級)$/;

/**
 * 精簡清單（D-229，next/README〈精簡清單組〉；比較測試工具的精簡組也用這一份）：名稱結尾是方向或變化的，同一個字（去掉結尾那一段）一行，欄位是
 * `字｜方向 ID、…｜英翻中第一題的答案｜所在的單元`；英翻中沒有或讀不出答案時寫這一行第一個目標的第一題，都沒有就空著。單元取這一行第一個目標的。
 * 其他一個目標一行 `ID 名稱｜所在的單元｜第一題`，沒有題目不寫第三欄；單選的選項照一般清單接在最後。
 * 所在的單元是 unit；沒有這一欄的（比較測試凍結的快照）取出處開頭的兩段。
 */
export function leanList(targets: readonly ExistingTarget[]): string[] {
  const unitOf = (target: ExistingTarget): string => target.unit ?? target.source.split(' ').slice(0, 2).join(' ');
  const answer = (first: string | undefined): string | null => {
    const at = first?.indexOf(' :: ') ?? -1;
    return first === undefined || at < 0 ? null : first.slice(at + 4);
  };
  type Row = { word: string; unit: string; items: { kind: string; id: string; first: string | undefined }[] } | { other: string };
  const rows: Row[] = [], byWord = new Map<string, Extract<Row, { word: string }>>();
  for (const target of targets) {
    // 有選項的目標（單選）不併進變化的那一行，選項才不丟（L2 第一輪 R8：英文手寫的 `能分辨形容詞的 比較級` 帶選項行也是單選）。
    const match = target.options === undefined ? WORD_NAME.exec(target.name) : null;
    if (!match) {
      rows.push({ other: `  - ${target.id} ${target.name}｜${unitOf(target)}${target.first ? `｜${target.first}` : ''}${optionsSuffix(target.options)}` });
      continue;
    }
    let row = byWord.get(match[1]);
    if (!row) { row = { word: match[1], unit: unitOf(target), items: [] }; byWord.set(match[1], row); rows.push(row); }
    row.items.push({ kind: match[2], id: target.id, first: target.first });
  }
  return rows.map(row => {
    if ('other' in row) return row.other;
    const meaning = row.items.find(item => item.kind === '英翻中');
    const shown = meaning ? answer(meaning.first) : null;
    const third = shown ?? (row.items[0].first ? `第一題：${row.items[0].first}` : '');
    return `  - ${row.word}｜${row.items.map(item => `${item.kind} ${item.id}`).join('、')}｜${third}｜${row.unit}`;
  });
}

/** 任務資料裡點選填空那一行（D-210 第 1 點）：沒有這一欄當成沒勾。 */
export const pickLine = (pick: boolean | undefined): string => `- 點選填空：${pick === true ? '要' : '不要'}`;

/** 英文的已有單字那一行（D-210 第 4 點、tasks/ai-cards-materials.md §1-3）；不是英文是 null。 */
export function wordsLine(words: readonly string[] | null): string[] {
  if (words === null) return [];
  return [`- 孩子已有的英文單字（只用來挑記憶錨點的連結，不用來判斷加題）：${words.length ? words.join('、') : '無'}`];
}

/**
 * 點選填空的規則（D-210 第 1 點、tasks/ai-cards-materials.md §3）：製卡與加深共用，寫在「另外」底下。
 * 社會的配對與單選先不送：第 1 段（tasks/matching-single-choice.md §7）與第 2 段（tasks/matching-many.md §8，規則全文在 commit c4dbc093）的試作停損都成立，規則改好、再試過才加回這裡。
 */
export function pickRules(pick: boolean | undefined): string[] {
  if (pick !== true) {
    return [
      // L2 第一輪 R1：名稱結尾單獨寫「比較」「相似字」（tasks/polyphone-pick.md §2 加「相似詞」）又沒有括號的組，貼回時會被當成沒寫好的點選填空擋下。R2：排序照 D-187 第 8 點不做。
      '- 家長沒勾點選填空：比較題寫成一般的問答題，名稱不要寫括號的組，最後也不要單獨寫「比較」「相似字」或「相似詞」（程式會當成沒寫好的點選填空，擋下存檔），例如 `質量和重量的差別`、`寨 辨字`。排序的題型（例如英文的排序、國語的全詩順序卡）不做。',
    ];
  }
  return [
    '- 家長勾了點選填空：容易混淆的一組字、詞或觀念（說得出這一課容易錯在哪），寫成點選填空的比較：',
    '  - 組裡每一個一個學習目標，名稱寫 `<這一個>（<整組，用頓號隔開>） 比較`，例如 `borrow（borrow、lend） 比較`、`質量（質量、重量） 比較`；國語的相似字結尾寫「相似字」、詞寫「相似詞」。',
    '  - 題目是一句話，要考的那一個寫成 ＿＿，答案只有組裡的那一個；每一個至少兩句，只有兩個的組至少三句。試填組裡的每一個，有兩個說得通就改句子。',
    '  - 每一個都寫分辨的線索，放在自己目標底下的記憶錨點。',
    '  - 規則寫得更細的（例如英文介系詞的組用整個片語當名稱）照規則。',
  ];
}

/** 組提示要知道的科目欄位；core 沒有（舊的工作存的）當成不用三層核心。 */
export type PromptSubject = Pick<RuleSubject, 'subject' | 'r3'> & Partial<Pick<RuleSubject, 'core'>>;

/**
 * 任務段（§3）：`## 這一次的任務`、任務資料、附加說明。words：英文的已有單字（learnedWords），其他科是 null。
 * 用三層核心的科目照 next/README〈任務段〉改兩處：不送點選填空的說明（核心〈比較與點選填空〉〈配對（選項行）〉已有，送了會有兩份說法），
 * 已有目標寫精簡清單、比對說明只留 LEAN_LINE 一行（§5-2）；清單上有選項的目標怎麼加題（optionsRule）核心沒寫，照送。
 */
export function taskSection(form: CardForm, subject: PromptSubject, existing: readonly ExistingTarget[], words: readonly string[] | null = null): string {
  const prefix = titlePrefix(form, subject), core = subject.core === true;
  const lines = [
    '## 這一次的任務',
    '',
    `- 學生：${studentOf(form.term)}`,
    `- 科目：${subject.subject ?? '一般知識'}`,
    `- 單元：${form.unit.trim()}`,
    `- 學習目的：${form.purpose}`,
    `- 允許 AI 補充：${form.supplement ? '是' : '否'}`,
    pickLine(form.pick),
    `- 家長調整：${form.adjust.trim() || '無'}`,
    `- 教材：${form.material.trim() ? `附件（${form.material.trim()}）` : '附件的課本頁面'}`,
    existing.length ? '- 學生已有的學習目標：' : '- 學生已有的學習目標：無',
    ...core ? leanList(existing) : existing.map(each => `  - ${each.id} ${each.name}｜${each.source}${each.first === undefined ? '' : `｜第一題：${each.first}`}${optionsSuffix(each.options)}`),
    ...wordsLine(words),
    '',
    '另外：',
    '',
    '- 教材在附件。附件沒有圖檔可以連，**不要寫 `![[…]]`**；要提到課本的圖，在出處寫圖號（例如 `p.42、圖 2`）。',
    ...core ? [] : pickRules(form.pick),
    ...optionsRule(existing.some(each => each.options !== undefined)),
    ...!existing.length ? [] : core ? [LEAN_LINE] : existingRules(subject.r3),
    ...prefix === null ? [] : [`- 一課分成幾篇時，篇名照 \`${prefix} <篇名>\` 寫${subject.subject === '英文' ? `，例如 \`${prefix} 單字\`` : ''}，單獨一行、前面不加 \`#\`。`],
    '- 不要寫學習目標 ID 與屬性區，程式會加。',
    ...subject.r3 ? ['- 照規則交三段，標記照抄（`<<<全貌>>>`、`<<<架構>>>`、`<<<卡組>>>`）。'] : [],
    '- 回覆的最後單獨一行寫 `<<<完>>>`。',
    // 提示 v2（真人測試 2026-11-07）：網頁的回覆複製按鈕會壓平縮排或跳脫清單符號；程式碼區塊的「複製」照原文。
    '- 整段回覆放進**一個**程式碼區塊：第一行寫 ````markdown（四個反引號），最後一行寫 ````，`<<<完>>>` 是框裡的最後一行。家長會按程式碼區塊的「複製」把它貼回來，框外不用寫說明。',
  ];
  return lines.join('\n');
}

/** 整份提示：規則組照順序，最後是任務段；部分之間空一行。 */
export function buildPrompt(form: CardForm, subject: PromptSubject, rules: readonly EmbeddedRule[], existing: readonly ExistingTarget[], words: readonly string[] | null = null): Prompt {
  const task = taskSection(form, subject, existing, words);
  const parts: SentPart[] = [
    ...rules.map(rule => ({ name: rule.name, version: rule.version, text: rule.text, sha256: rule.sha256 })),
    { name: '任務段', version: subject.core === true ? CORE_PROMPT_VERSION : PROMPT_VERSION, text: task, sha256: sha256Hex(task) },
  ];
  const text = parts.map(part => part.text).join('\n\n');
  return { parts, text, sha256: sha256Hex(text) };
}
