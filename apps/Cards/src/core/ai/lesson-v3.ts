import { compareValue, linesOf, listTree, readProperties, visibleText } from '../deck/index.ts';
import type { Deck, Item, Prompt, Target } from '../deck/index.ts';
import { matchTyped } from '../study/index.ts';
import { againPrompt, content, draftOf, learnedLines, listed, mergeWords, nameIn, segments, taskLines, withNotices, wordDiffs, wordsToFix } from './lesson.ts';
import type { Fix, LessonInput } from './lesson.ts';
import { bodyLines } from './notes-draft.ts';
import type { KnownPoint } from './notes-draft.ts';
import { extractSections } from './rule-sections.ts';
import type { StepTask, StrategyNext, StrategyOptions, StrategyReplies } from './strategy.ts';
import { readList, readWords, writeWords } from './words.ts';
import type { ListedWord } from './words.ts';

// v3 平行製卡管線：五階段策略（plans/lesson-v3-parallel.md §四）。
// 核心模組不出現任何模型 ID 或廠商名，只透過抽象角色（ingest / core / counter / bulk）交由呼叫端路由。

/** v3 各階段的薄膠水規則（docs/card-rules/next/v3/*.md 送給 AI 的部分）。 */
export interface LessonV3Glue {
  ingestIndex: string;
  ingestContent: string;
  skeleton: string;
  counterSkeleton: string;
  fillGrammar: string;
  qaGrammar: string;
  direct: string;
}

export interface LessonV3Input extends LessonInput {
  glue: LessonV3Glue;
  options?: StrategyOptions;
}

/** 頁次索引的一列。 */
type PageTag = '教學與例題' | '純測驗題' | '含關鍵圖表';
interface IndexedPage { pdfPage: number; printedPage: string; tag: PageTag; summary: string }

/** 骨架裡的一筆知識點（以原始 0-based key 穩定追蹤，跨多輪修補與刪除不移位）。 */
interface SkeletonEntry {
  key: number;
  branch: string | null;
  later: boolean;
  lines: string[];
  deleted: boolean;
}

/** 骨架階段（W／L）的反例檢查條目。 */
interface SkeletonCounterItem {
  code: string;
  kind: 'W' | 'L';
  entryKey: number;
  name: string;
  lines: string[];
}

interface SkeletonCounterFinding {
  item: SkeletonCounterItem;
  overturned: boolean;
  linkBroken: boolean;
  unsure: boolean;
  message: string;
}

/** 文法 Q 盲解條目，保留在 notes 裡的精準行號以便程式自動並收或單題外科修補。 */
interface QaGrammarItem {
  code: string;
  at: number;
  name: string;
  reasons: string[];
  bodyLine: number;
  question: string;
  answers: readonly string[];
  isPick: boolean;
}

interface QaGrammarPatch {
  item: QaGrammarItem;
  reason: string;
}

/** 長 PDF 自動執行 ingest 的頁數門檻（≤ 10 頁短視覺來源自動跳過）。 */
const SHORT_MATERIAL_PAGES = 10;
/** 內容轉錄切兩批平行跑的頁數門檻。 */
const SPLIT_INGEST_THRESHOLD = 6;
/** 階段 4 文法分批填題的最大批數。 */
const MAX_GRAMMAR_BATCHES = 3;

const REASON_LINE = /^(?:為什麼|怎麼分辨|什麼時候不適用)\s*[：:]/;
const LINKED_LINE = /^同一個道理\s*[：:]\s*(.+)$/;
const DELETE_MARK = /^刪掉[。.]?$/;
const HEADING_H2 = /^##\s+(.+?)\s*$/;

const plain = (text: string): string => visibleText(text, 'speech').trim();
const wordCount = (text: string): number => text.trim().split(/\s+/).length;
const pointLine = ({ id, name }: KnownPoint): string => `- ${id} ${name}`;

const V2_SECTIONS = {
  whySkeleton: ['孩子怎麼用這些卡', '六條底線', '第一步：列必學清單，畫出全貌', '第二步：每一枝找出「為什麼」', '份量', '和學過的連起來'],
  englishSkeleton: ['英文：這一份要做什麼', '一個用法，一個「為什麼」'],
  whyFill: ['六條底線', '說明怎麼寫', '寫法'],
  englishFill: ['打字題', '只有一個答案', '容易搞混的', '排順序', '一課的樣子'],
  wordsAll: ['你要做的事', '哪些字要做', '每個字怎麼寫', '例句', '拼字的句子', '只有一個答案', '變化', '詳解和怎麼記', '交什麼'],
  counterSkeleton: ['你要做的事', '一、說明（代號 W）', '三、連結（代號 L）'],
  counterQa: ['你要做的事'],
} as const;

const one = (text: string): StepTask['messages'] => [{ role: 'user', text }];

const makeTask = (id: string, label: string, role: StepTask['role'], text: string, attachMaterial: boolean, optional: boolean): StepTask =>
  ({ id, label, role, messages: one(text), attachMaterial, optional });

/** 是否自動跳過階段 1 視覺轉錄。 */
function shouldSkipIngest(options?: StrategyOptions): boolean {
  if (options?.skipIngest === true) return true;
  if (options?.sourceText !== undefined && options.sourceText !== null && options.sourceText.trim() !== '') return true;
  if (options?.materialPages === null) return true;
  if (typeof options?.materialPages === 'number' && options.materialPages <= SHORT_MATERIAL_PAGES) return true;
  return false;
}

/** 解析 `<<<頁次索引>>>`；忽略空白與無法辨識頁碼的行。 */
function parsePageIndex(segment: string, materialPages?: number | null): IndexedPage[] {
  const byPage = new Map<number, IndexedPage>();
  for (const raw of content(segment).split('\n')) {
    const line = raw.trim().replace(/^[-*+]\s+/, '');
    if (!line) continue;
    const cells = line.split(/[｜|]/).map(cell => cell.trim());
    const numMatch = /(\d+)/.exec(cells[0] ?? '');
    if (!numMatch) continue;
    const pdfPage = Number(numMatch[1]);
    if (!Number.isInteger(pdfPage) || pdfPage < 1) continue;
    const printedPage = cells[1] ?? `p.${String(pdfPage)}`;
    const rawTag = cells[2] ?? '';
    const tag: PageTag = rawTag.includes('純測驗') ? '純測驗題' : rawTag.includes('圖表') ? '含關鍵圖表' : '教學與例題';
    const summary = cells.slice(3).join('｜');
    if (!byPage.has(pdfPage)) byPage.set(pdfPage, { pdfPage, printedPage, tag, summary });
  }
  // 程式核對 PDF 總頁數：未列出的頁保守視為教學與例題，確保 0 漏頁。
  if (typeof materialPages === 'number' && materialPages > 0) {
    for (let page = 1; page <= materialPages; page++) {
      if (!byPage.has(page)) byPage.set(page, { pdfPage: page, printedPage: `PDF第${String(page)}頁`, tag: '教學與例題', summary: '索引未列，保守納抽' });
    }
  }
  return [...byPage.values()].sort((a, b) => a.pdfPage - b.pdfPage);
}

/** 檢查哪些應轉錄的頁沒有出現在合併後的轉錄文字裡。 */
function findMissingPages(pages: readonly IndexedPage[], transcript: string): IndexedPage[] {
  return pages.filter(({ pdfPage }) => !new RegExp(`PDF\\s*第\\s*${String(pdfPage)}\\s*頁`).test(transcript));
}

/** 切分頁清單為 1 或 2 批平行轉錄。 */
function splitPageBatches(pages: readonly IndexedPage[]): IndexedPage[][] {
  if (pages.length < SPLIT_INGEST_THRESHOLD) return [pages.slice()];
  const mid = Math.ceil(pages.length / 2);
  return [pages.slice(0, mid), pages.slice(mid)];
}

/** 取出筆記或骨架開頭的 `> [!note]` 備註區塊。 */
export function extractNoteCallout(body: string): string {
  const lines = bodyLines(body);
  const out: string[] = [];
  for (const line of lines) {
    if (line.trim().startsWith('>')) out.push(line);
    else if (out.length && line.trim() === '') break;
    else if (line.trim() !== '') break;
  }
  return out.join('\n').trim();
}

/** 把骨架文字解析為穩定的條目清單（含各筆所屬分枝與 later 標記）。 */
export function parseSkeletonEntries(body: string): SkeletonEntry[] {
  const lines = bodyLines(body);
  const roots = listTree(linesOf(lines.join('\n')), 0);
  return roots.map((root, key) => {
    let branch: string | null = null;
    for (let i = root.line - 1; i >= 0; i--) {
      const heading = HEADING_H2.exec(lines[i]);
      if (heading) { branch = heading[1].trim(); break; }
    }
    return { key, branch, later: Boolean(root.later), lines: lines.slice(root.line, root.end), deleted: false };
  });
}

/** 取出單筆知識點的名稱（去掉 `- ` 與尾端 ID）。 */
export function entryNameOf(lines: readonly string[]): string {
  return plain((lines[0] ?? '').replace(/^[-*+]\s+/, '').replace(/\s*\^[a-z0-9]{6}$/, ''));
}

/** 取出骨架中每一筆的說明（W）與同一個道理連結（L）供獨立反例檢查。 */
export function skeletonCounterItems(entries: readonly SkeletonEntry[], onlyKeys?: ReadonlySet<number>): SkeletonCounterItem[] {
  const made: Record<'W' | 'L', SkeletonCounterItem[]> = { W: [], L: [] };
  for (const entry of entries) {
    if (entry.later || entry.deleted) continue;
    if (onlyKeys && !onlyKeys.has(entry.key)) continue;
    const text = entry.lines.join('\n');
    const [root] = listTree(linesOf(text), 0);
    if (!root) continue;
    const name = entryNameOf(entry.lines);
    const texts = root.children.map((child: Item) => plain(child.text.replace(/\n/g, ' ')));
    const reasons = texts.filter(each => REASON_LINE.test(each));
    if (reasons.length) made.W.push({ code: `W${String(made.W.length + 1)}`, kind: 'W', entryKey: entry.key, name, lines: reasons });
    if (!onlyKeys) {
      for (const each of texts) {
        const other = LINKED_LINE.exec(each)?.[1];
        if (other) made.L.push({ code: `L${String(made.L.length + 1)}`, kind: 'L', entryKey: entry.key, name, lines: [`${name}　和　${other}`] });
      }
    }
  }
  return [...made.W, ...made.L];
}

/** 組出階段 3 反例閘門的完整提示（只送 W 與 L，不附題目、不附答案）。 */
export function skeletonCounterPrompt(counterRule: string, counterGlue: string, items: readonly SkeletonCounterItem[], includeLinks: boolean): string {
  const headings = includeLinks ? V2_SECTIONS.counterSkeleton : ['你要做的事', '一、說明（代號 W）'];
  const baseRule = extractSections(counterRule, headings, 'counter.md');
  const wItems = items.filter(({ kind }) => kind === 'W');
  const lItems = items.filter(({ kind }) => kind === 'L');
  const parts: string[] = [
    baseRule,
    counterGlue.trim(),
    '## 要檢查的',
    '不用查資料，直接回答。',
    `### 說明\n\n${wItems.length ? wItems.map(({ code, name, lines }) => [`${code}　${name}`, ...lines].join('\n')).join('\n\n') : '（沒有）'}`,
  ];
  if (includeLinks) {
    parts.push(`### 連結\n\n${lItems.length ? lItems.map(({ code, lines }) => `${code}　${lines.join('')}`).join('\n') : '（沒有）'}`);
  }
  return parts.join('\n\n') + '\n';
}

/** 解析骨架反例檢查（W／L）的回覆；認不得或漏答的進 missed。 */
export function readSkeletonCounter(reply: string, items: readonly SkeletonCounterItem[]): { findings: SkeletonCounterFinding[]; missed: SkeletonCounterItem[] } {
  const answers = new Map<string, string[]>();
  for (const line of reply.split(/\r?\n/)) {
    const [code, ...cells] = line.trim().split(/[｜|]/).map(cell => cell.trim());
    if (/^[WL]\d+$/.test(code) && cells[0] && !answers.has(code)) answers.set(code, cells);
  }
  const findings: SkeletonCounterFinding[] = [];
  const missed: SkeletonCounterItem[] = [];
  for (const item of items) {
    const cells = answers.get(item.code);
    const first = cells?.[0] ?? '';
    const said = cells?.join('；') ?? '';
    const unsure = said.includes('不確定');
    if (item.kind === 'W') {
      if (/^(?:推錯|推不出來)/.test(first)) findings.push({ item, overturned: true, linkBroken: false, unsure, message: `另一位老師照著說明推：${said}` });
      else if (!/^(?:找不到|少見|兩種都對)/.test(first)) missed.push(item);
    } else if (first.startsWith('不通')) {
      findings.push({ item, overturned: false, linkBroken: true, unsure, message: `連結「${item.lines[0]}」${said}` });
    } else if (!first.startsWith('通')) {
      missed.push(item);
    }
  }
  return { findings, missed };
}

/** 組出骨架說明修補提示（只送被推翻或連結不通的那幾筆，不重吐整份骨架與必學清單）。 */
export function skeletonFixPrompt(entries: readonly SkeletonEntry[], findings: readonly SkeletonCounterFinding[], round: number, transcript: string | null, keepQuestions = false): string {
  const byKey = new Map<number, SkeletonCounterFinding[]>();
  for (const finding of findings) {
    byKey.set(finding.item.entryKey, [...byKey.get(finding.item.entryKey) ?? [], finding]);
  }
  const blocks = [...byKey.entries()].sort((a, b) => a[0] - b[0]).map(([key, list]) => {
    const entry = entries.find(each => each.key === key);
    const title = entry ? entryNameOf(entry.lines) : '';
    return [
      `### 第 ${String(key + 1)} 筆　${title}`,
      '目前內容：',
      '```markdown',
      ...(entry?.lines ?? []),
      '```',
      '反例檢查發現的問題：',
      ...list.map(({ message }) => `- ${message}`),
    ].join('\n');
  });
  const intro = keepQuestions
    ? `反例檢查（第 ${String(round)} 輪）發現以下幾筆的說明有漏洞，請只修補這幾筆（連同該筆受影響的題目與詳解一起調整），不用重吐其他筆或必學清單。`
    : `骨架反例檢查（第 ${String(round)} 輪）發現以下幾筆的說明或連結有漏洞，請只修補這幾筆，不用寫題目，也不用重吐其他筆或必學清單。`;
  return [
    intro,
    '',
    ...blocks,
    '',
    '怎麼交：',
    `- 一筆一段，標記寫 \`<<<第 幾 筆>>>\`（例如 \`<<<第 2 筆>>>\`），底下交修好後的整筆${keepQuestions ? '筆記' : '骨架'}（保留原本格式）。`,
    '- 若確定該知識點不成立應刪除，底下寫「刪掉」。',
    '- 標記照抄，前後不加別的話。',
    ...transcript ? ['', '### 教材內容參考', '', transcript] : [],
  ].join('\n') + '\n';
}

/** 解析 `<<<第 N 筆>>>` 並只更新對應的骨架條目，回傳有實際重寫的 key 集合。 */
export function mergeSkeletonFix(entries: readonly SkeletonEntry[], reply: string): { entries: SkeletonEntry[]; rewritten: Set<number> } {
  const found = segments(reply);
  const parts = new Map<number, string>();
  for (const [name, text] of found) {
    const match = /^第\s*(\d+)\s*筆$/.exec(name);
    if (match) parts.set(Number(match[1]) - 1, text);
  }
  const rewritten = new Set<number>();
  const next = entries.map(entry => {
    const replacement = parts.get(entry.key);
    if (replacement === undefined) return entry;
    if (DELETE_MARK.test(replacement)) return { ...entry, deleted: true };
    const cleaned = bodyLines(replacement).filter(line => !/^#{1,6}\s/.test(line));
    if (!cleaned.length) return entry;
    rewritten.add(entry.key);
    return { ...entry, lines: cleaned };
  });
  return { entries: next, rewritten };
}

/** 把非 later 的骨架條目依 `## 枝名` 分組，再均分成 1～3 批供平行填題。 */
interface BranchGroup { heading: string | null; entries: SkeletonEntry[] }

function groupSkeletonBranches(entries: readonly SkeletonEntry[]): BranchGroup[] {
  const groups: BranchGroup[] = [];
  for (const entry of entries) {
    if (entry.later || entry.deleted) continue;
    const existing = groups.find(each => each.heading === entry.branch);
    if (existing) existing.entries.push(entry);
    else groups.push({ heading: entry.branch, entries: [entry] });
  }
  return groups;
}

function splitBranchBatches(groups: readonly BranchGroup[]): BranchGroup[][] {
  if (groups.length <= 1) return groups.length ? [groups.slice()] : [];
  const totalEntries = groups.reduce((sum, each) => sum + each.entries.length, 0);
  const batchCount = groups.length === 2 || totalEntries <= 16 ? Math.min(2, groups.length) : Math.min(MAX_GRAMMAR_BATCHES, groups.length);
  // 依原分枝順序切批，讓重組後的筆記順序穩定一致。
  const target = totalEntries / batchCount;
  const batches: BranchGroup[][] = [];
  let current: BranchGroup[] = [];
  let count = 0;
  for (let i = 0; i < groups.length; i++) {
    const group = groups[i];
    const remainingGroups = groups.length - i;
    const remainingBatches = batchCount - batches.length;
    if (current.length > 0 && (remainingGroups < remainingBatches || (count >= target && remainingBatches > 1))) {
      batches.push(current);
      current = [];
      count = 0;
    }
    current.push(group);
    count += group.entries.length;
  }
  if (current.length) batches.push(current);
  return batches;
}

function renderBranchBatch(batch: readonly BranchGroup[]): string {
  return batch.map(({ heading, entries }) => [
    ...heading !== null ? [`## ${heading}`, ''] : [],
    ...entries.flatMap(entry => [...entry.lines, '']),
  ].join('\n').trimEnd()).join('\n\n');
}

/** 嚴格只取文法篇的打字題與點選題供階段 5 盲解（不送單字題、不送排序題）。 */
function qaGrammarItems(notes: string, draft: { text: string; deck: Deck; start: number }): QaGrammarItem[] {
  const deckLines = linesOf(draft.text);
  const roots = listTree(deckLines, readProperties(deckLines).start);
  const items: QaGrammarItem[] = [];
  for (const [at, root] of roots.entries()) {
    if (root.later) continue;
    const name = plain(root.text.split('\n')[0].replace(/\s*\^[a-z0-9]{6}$/, ''));
    const texts = root.children.map((child: Item) => plain(child.text.replace(/\n/g, ' ')));
    const reasons = texts.filter(each => REASON_LINE.test(each));
    const seen = new Set<string>();
    for (const target of draft.deck.targets) {
      for (const prompt of target.prompts) {
        if (prompt.line <= root.line || prompt.line >= root.end || prompt.kind !== 'qa') continue;
        const formatted = formatGrammarQuestion(target, prompt);
        if (formatted === null || seen.has(formatted.question)) continue;
        seen.add(formatted.question);
        items.push({
          code: `Q${String(items.length + 1)}`,
          at,
          name,
          reasons,
          bodyLine: prompt.line - draft.start,
          question: formatted.question,
          answers: prompt.typed ?? [plain(prompt.answer)],
          isPick: formatted.isPick,
        });
      }
    }
  }
  return items;
}

function formatGrammarQuestion(target: Target, prompt: Prompt): { question: string; isPick: boolean } | null {
  const { kind } = target;
  if (prompt.kind !== 'qa' || kind?.id === 'order' || kind?.id === 'couplet' || target.direction === 'en-zh') return null;
  const options = kind?.id === 'single' ? kind.single.options : kind?.id === 'group' ? kind.group.members : kind?.id === 'polyphone' ? kind.polyphone.options : null;
  if (options === null && prompt.typed === undefined) return null;
  const suffix = options ? `（選一個：${options.join('、')}）` : `（空格 ${String(wordCount(prompt.typed![0]))} 個字）`;
  return { question: `${plain(prompt.question)}${suffix}`, isPick: options !== null };
}

/** 程式直接把 `同目標並收` 的另一答案補進該題的 `==原答案 | 另一答案==`。 */
function appendEquivalentAnswer(line: string, alt: string): { line: string; changed: boolean } {
  const match = /==([^=\n]+)==/.exec(line);
  if (!match) return { line, changed: false };
  const cleanedAlt = alt.split(/[；;｜|]/)[0].replace(/[（(][^（）()]*[）)]$/, '').trim();
  if (!cleanedAlt) return { line, changed: false };
  const existing = match[1].split('|').map(each => each.trim()).filter(Boolean);
  if (matchTyped(existing, cleanedAlt) !== undefined) return { line, changed: false };
  const replaced = `${line.slice(0, match.index)}==${existing.join(' | ')} | ${cleanedAlt}==${line.slice(match.index + match[0].length)}`;
  return { line: replaced, changed: true };
}

/** 解析階段 5 文法 Q 盲解回覆，區分「同目標並收」、「漏線索／答案錯」與「不確定」。 */
function applyQaGrammarReply(notes: string, reply: string, items: readonly QaGrammarItem[]): {
  notes: string;
  patches: QaGrammarPatch[];
  unsureNotices: string[];
  missed: QaGrammarItem[];
} {
  const answers = new Map<string, string[]>();
  for (const line of reply.split(/\r?\n/)) {
    const [code, ...cells] = line.trim().split(/[｜|]/).map(cell => cell.trim());
    if (/^Q\d+$/.test(code) && cells[0] && !answers.has(code)) answers.set(code, cells);
  }
  const noteLines = notes.split('\n');
  const patches: QaGrammarPatch[] = [];
  const unsureNotices: string[] = [];
  const missed: QaGrammarItem[] = [];

  for (const item of items) {
    const cells = answers.get(item.code);
    if (!cells || cells.length < 2) { missed.push(item); continue; }
    const [aiAnswer, statusRaw, ...rest] = cells;
    const status = [statusRaw, ...rest].join('；');
    const said = cells.join('；');
    if (said.includes('不確定')) {
      unsureNotices.push(`題目「${item.question}」盲解結果不確定：${said}`);
      continue;
    }
    const same = matchTyped(item.answers, aiAnswer) !== undefined;
    const mergeMatch = /^同目標並收\s*[：:]\s*(.+)$/.exec(statusRaw);
    if (mergeMatch && !item.isPick) {
      let current = noteLines[item.bodyLine] ?? '';
      // 若盲解主答案與原答案不同但也標同目標並收，一併確保收錄。
      if (!same) current = appendEquivalentAnswer(current, aiAnswer).line;
      current = appendEquivalentAnswer(current, mergeMatch[1]).line;
      noteLines[item.bodyLine] = current;
      continue;
    }
    if (/^(?:漏線索|答案錯)/.test(statusRaw) || (mergeMatch && item.isPick)) {
      patches.push({ item, reason: `盲解回報（${status}）；另一位老師答「${aiAnswer}」` });
      continue;
    }
    if (!same) {
      patches.push({ item, reason: `盲解得出不同答案「${aiAnswer}」（原答案：${item.answers.join(' | ')}）` });
    }
  }
  return { notes: noteLines.join('\n'), patches, unsureNotices, missed };
}

/** 找出筆記中第 `bodyLine` 行題目與它底下緊鄰的 `詳解：` 行範圍 `[bodyLine, end)`。 */
function questionSpan(lines: readonly string[], bodyLine: number): number {
  const baseIndent = (/^(\s*)/.exec(lines[bodyLine] ?? '')?.[1] ?? '').length;
  let end = bodyLine + 1;
  while (end < lines.length) {
    const line = lines[end];
    if (line.trim() === '') break;
    const indent = (/^(\s*)/.exec(line)?.[1] ?? '').length;
    if (indent > baseIndent) end++;
    else break;
  }
  return end;
}

/** 組出階段 5 單題外科修補提示（只送有問題的題目與所屬為什麼，不重寫整筆、不重吐必學清單）。 */
function qaGrammarPatchPrompt(notes: string, patches: readonly QaGrammarPatch[]): string {
  const lines = notes.split('\n');
  const blocks = patches.map(({ item, reason }) => {
    const end = questionSpan(lines, item.bodyLine);
    const rawBlock = lines.slice(item.bodyLine, end).map(line => line.trim()).join('\n');
    return [
      `### ${item.code}（所屬知識點：${item.name}）`,
      ...item.reasons.map(each => `- ${each}`),
      '原題目：',
      '```markdown',
      rawBlock,
      '```',
      `問題：${reason}`,
    ].join('\n');
  });
  return [
    '以下幾題文法題在盲解檢查中被標出問題。請只修補這幾題本身，讓每題都只有唯一正確答案（鎖緊時間或情境線索），**不要重寫整筆其他題目，也不要重交必學清單**。',
    '',
    ...blocks,
    '',
    '怎麼交：',
    '- 一題一段，標記寫 `<<<Q編號>>>`（例如 `<<<Q1>>>`），底下交修改後的單一題目行（需要時下方接 `詳解：...`）。',
    '- 若確認原題沒有問題、不用改，只寫 `<<<沒有要改的>>>`。',
    '- 標記照抄，前後不加別的話。',
  ].join('\n') + '\n';
}

/** 外科單題替換：只替換 `<<<Q編號>>>` 指定的單題行與其詳解，其餘題目一字不動。 */
function applyQaGrammarPatch(notes: string, reply: string, patches: readonly QaGrammarPatch[]): string {
  const found = segments(reply);
  if (found.has('沒有要改的')) return notes;
  const lines = notes.split('\n');
  const ordered = [...patches].sort((a, b) => b.item.bodyLine - a.item.bodyLine);
  for (const { item } of ordered) {
    const segment = found.get(item.code);
    if (!segment) continue;
    const rawLines = bodyLines(segment).map(line => line.trim()).filter(Boolean);
    if (!rawLines.length) continue;
    const origLine = lines[item.bodyLine] ?? '';
    const indent = /^(\s*)/.exec(origLine)?.[1] ?? '    ';
    const [first, ...rest] = rawLines;
    const formattedFirst = `${indent}- ${first.replace(/^[-*+]\s+/, '')}`;
    const formattedRest = rest.map(each => `${indent}    - ${each.replace(/^[-*+]\s+/, '')}`);
    const end = questionSpan(lines, item.bodyLine);
    lines.splice(item.bodyLine, end - item.bodyLine, formattedFirst, ...formattedRest);
  }
  return lines.join('\n');
}

/** 檢查必學清單是否每一項都對應到最終文法筆記裡的某筆（已刪掉的除外）。 */
function checkChecklistCoverage(checklist: string, notes: string, droppedNames: ReadonlySet<string>): string[] {
  const carryId = (text: string): string | undefined => /^沿用\s*[：:]\s*\^?([a-z0-9]{6})(?![a-z0-9])/.exec(text)?.[1];
  const names = listTree(linesOf(notes), 0).filter(({ later }) => !later).map(({ text }) => text.split('\n')[0].trim());
  const notices: string[] = [];
  for (const raw of content(checklist).split('\n')) {
    const line = raw.trim().replace(/^[-*+]\s+/, '');
    if (!line) continue;
    const cells = line.split(/[｜|]/).map(cell => cell.trim());
    if (cells.length < 3) { notices.push(`必學清單這一行少了一格：「${line}」`); continue; }
    const entry = cells.slice(2).join('｜');
    if (droppedNames.has(entry)) continue;
    const id = carryId(entry);
    const matched = names.some(name => compareValue(name) === compareValue(entry) || (id !== undefined && carryId(name) === id));
    if (!matched) notices.push(`必學清單寫由「${entry}」考到，筆記裡沒有這一筆`);
  }
  return notices;
}

/** v3 五階段平行策略純函式入口：每次從頭重算，回傳下一批可平行送出的任務、重送錯誤，或做好的格式 2 草稿。 */
export function nextLessonStaged(input: LessonV3Input, replies: StrategyReplies): StrategyNext {
  const { form, rules, glue, known, options } = input;
  const skipIngest = shouldSkipIngest(options);
  const noteNotices: string[] = [];
  const wordNotices: string[] = [];

  let transcript: string | null = options?.sourceText?.trim() ? options.sourceText.trim() : null;
  let copiedWords: ListedWord[] | null = null;
  let hasKeyDiagrams = false;

  // === 階段 1：通用輸入正規化（長份掃描 PDF 才跑，純文字／短圖檔／skipIngest 自動跳過） ===
  if (!skipIngest) {
    if (replies['ingest-index'] === undefined) {
      const pageHint = typeof options?.materialPages === 'number' ? `- 附件 PDF 總頁數：${String(options.materialPages)} 頁（第 1 頁到第 ${String(options.materialPages)} 頁都要列出）` : '';
      const prompt = [glue.ingestIndex.trim(), [...taskLines(input), ...pageHint ? [pageHint] : []].join('\n')].join('\n\n') + '\n';
      return { kind: 'run', tasks: [makeTask('ingest-index', '建立頁次索引', 'ingest', prompt, true, true)] };
    }
    if (replies['ingest-index'] !== null) {
      const indexParts = segments(replies['ingest-index']);
      if (!indexParts.has('頁次索引')) {
        return { kind: 'unread', stepId: 'ingest-index', message: '回覆少了「頁次索引」那一段' };
      }
      const indexed = parsePageIndex(indexParts.get('頁次索引')!, options?.materialPages);
      hasKeyDiagrams = indexed.some(({ tag }) => tag === '含關鍵圖表');
      const targetPages = indexed.filter(({ tag }) => tag !== '純測驗題');
      if (targetPages.length) {
        const batches = splitPageBatches(targetPages);
        const pendingContent: StepTask[] = [];
        for (const [i, batch] of batches.entries()) {
          const id = `ingest-content-${String(i + 1)}`;
          if (replies[id] !== undefined) continue;
          const pageList = batch.map(({ pdfPage, printedPage, tag, summary }) => `- PDF 第 ${String(pdfPage)} 頁（${printedPage}，${tag}${summary ? `：${summary}` : ''}）`);
          const prompt = [
            glue.ingestContent.trim(),
            [...taskLines(input), ...listed('本次指派轉錄頁次', pageList)].join('\n'),
          ].join('\n\n') + '\n';
          pendingContent.push(makeTask(id, `轉錄教學內容（第 ${String(i + 1)}/${String(batches.length)} 批）`, 'ingest', prompt, true, false));
        }
        if (pendingContent.length) return { kind: 'run', tasks: pendingContent };

        const transcriptParts: string[] = [];
        const collectedWords: ListedWord[] = [];
        for (let i = 0; i < batches.length; i++) {
          const id = `ingest-content-${String(i + 1)}`;
          const raw = replies[id];
          if (!raw) return { kind: 'unread', stepId: id, message: `「${id}」沒有轉錄內容` };
          const parts = segments(raw);
          if (!parts.has('教學內容')) return { kind: 'unread', stepId: id, message: '回覆少了「教學內容」那一段' };
          transcriptParts.push(content(parts.get('教學內容')));
          const wordSeg = content(parts.get('字詞清單'));
          if (wordSeg) collectedWords.push(...readList(wordSeg).list);
        }
        let combined = transcriptParts.filter(Boolean).join('\n\n');
        // 程式核對缺頁補抽：索引標記為教學與例題／含關鍵圖表的任何一頁沒出現，自動補抽一次。
        const missing = findMissingPages(targetPages, combined);
        if (missing.length && replies['ingest-missing'] === undefined) {
          const pageList = missing.map(({ pdfPage, printedPage, tag }) => `- PDF 第 ${String(pdfPage)} 頁（${printedPage}，${tag}）`);
          const prompt = [
            glue.ingestContent.trim(),
            [...taskLines(input), ...listed('以下頁次在前一次轉錄漏掉，請補抽這些頁', pageList)].join('\n'),
          ].join('\n\n') + '\n';
          return { kind: 'run', tasks: [makeTask('ingest-missing', '補抽缺漏頁內容', 'ingest', prompt, true, true)] };
        }
        if (replies['ingest-missing']) {
          const parts = segments(replies['ingest-missing']);
          const extra = content(parts.get('教學內容'));
          if (extra) combined = [combined, extra].filter(Boolean).join('\n\n');
          const extraWords = content(parts.get('字詞清單'));
          if (extraWords) collectedWords.push(...readList(extraWords).list);
        }
        const stillMissing = findMissingPages(targetPages, combined);
        if (stillMissing.length) {
          noteNotices.push(`轉錄仍缺少以下頁次，建議確認原教材：${stillMissing.map(({ pdfPage, printedPage }) => `PDF第${String(pdfPage)}頁（${printedPage}）`).join('、')}`);
        }
        transcript = combined;
        if (collectedWords.length) copiedWords = collectedWords;
      }
    } else {
      noteNotices.push('頁次索引未完成，已改為直接附教材製作');
    }
  }
  const hasTranscript = transcript !== null && transcript !== '';
  if (hasKeyDiagrams) {
    noteNotices.push('教材包含「含關鍵圖表」頁次，目前以文字圖說轉錄，確認圖表題時請核對原教材');
  }

  // === 階段 2：文法／概念骨架與「為什麼」（不寫題目與詳解） ===
  if (replies['skeleton'] === undefined || replies['skeleton'] === null) {
    const whyCore = extractSections(rules.why, V2_SECTIONS.whySkeleton, 'why.md');
    const engCore = extractSections(rules.english, V2_SECTIONS.englishSkeleton, 'english.md');
    const prompt = [
      whyCore,
      engCore,
      glue.skeleton.trim(),
      [
        ...taskLines(input, hasTranscript ? '見下方已整理的教材內容（不需重讀原檔）' : undefined),
        ...form.pick === true ? [] : ['- 題型不寫 `選項`、`比較`、`排序`，改用 `打字` 或 `翻面`。'],
        ...listed('學過的知識點', known.filter(({ word }) => word === null).map(pointLine)),
        ...hasTranscript ? listed('教材內容', [transcript!]) : [],
      ].join('\n'),
    ].join('\n\n') + '\n';
    return { kind: 'run', tasks: [makeTask('skeleton', '建立文法與概念骨架', 'core', prompt, !hasTranscript, false)] };
  }
  const skeletonParts = segments(replies['skeleton']);
  if (!skeletonParts.has('必學清單') || !skeletonParts.has('骨架')) {
    return { kind: 'unread', stepId: 'skeleton', message: '回覆少了「必學清單」或「骨架」那一段' };
  }
  const checklist = content(skeletonParts.get('必學清單'));
  const rawSkeletonBody = skeletonParts.get('骨架')!;
  const skeletonCallout = extractNoteCallout(rawSkeletonBody);
  let entries = parseSkeletonEntries(rawSkeletonBody);

  // === 階段 3：骨架反例閘門與最多 2 輪修補（精準只重驗被推翻筆） ===
  const droppedNames = new Set<string>();
  const counterItems1 = skeletonCounterItems(entries);
  if (counterItems1.length && replies['counter-skeleton-1'] === undefined) {
    const prompt = skeletonCounterPrompt(rules.counter, glue.counterSkeleton, counterItems1, true);
    return { kind: 'run', tasks: [makeTask('counter-skeleton-1', '骨架反例檢查（第 1 輪）', 'counter', prompt, false, true)] };
  }

  let missedSkeletonCounter = 0;
  if (counterItems1.length && !replies['counter-skeleton-1']) {
    noteNotices.push('骨架反例，這一項沒有檢查');
  } else if (counterItems1.length && replies['counter-skeleton-1']) {
    const round1 = readSkeletonCounter(replies['counter-skeleton-1'], counterItems1);
    missedSkeletonCounter += round1.missed.length;
    for (const finding of round1.findings) {
      if (finding.unsure) noteNotices.push(`「${finding.item.name}」的說明可能有錯（不確定）。${finding.message}`);
    }
    const actionable1 = round1.findings.filter(({ overturned, linkBroken, unsure }) => !unsure && (overturned || linkBroken));
    const overturnedKeys1 = new Set(actionable1.filter(({ overturned }) => overturned).map(({ item }) => item.entryKey));

    if (actionable1.length) {
      if (replies['skeleton-fix-1'] === undefined) {
        const prompt = skeletonFixPrompt(entries, actionable1, 1, transcript);
        return { kind: 'run', tasks: [makeTask('skeleton-fix-1', '修補骨架說明（第 1 輪）', 'core', prompt, !hasTranscript, true)] };
      }
      const merged1 = replies['skeleton-fix-1'] ? mergeSkeletonFix(entries, replies['skeleton-fix-1']) : { entries, rewritten: new Set<number>() };
      entries = merged1.entries;

      // 被推翻卻沒有重寫的筆，直接拿掉；有重寫的才進第 2 輪精準複驗。
      const toRecheck1 = new Set<number>();
      for (const key of overturnedKeys1) {
        if (merged1.rewritten.has(key)) {
          toRecheck1.add(key);
        } else {
          const target = entries.find(each => each.key === key);
          if (target && !target.deleted) {
            const name = entryNameOf(target.lines);
            const reason = actionable1.find(each => each.item.entryKey === key && each.overturned)?.message ?? '';
            target.deleted = true;
            droppedNames.add(name);
            noteNotices.push(`「${name}」這一筆拿掉了，它的說明被推翻且未修補。${reason}`);
          }
        }
      }

      const recheckItems1 = toRecheck1.size ? skeletonCounterItems(entries, toRecheck1) : [];
      if (recheckItems1.length && replies['counter-skeleton-2'] === undefined) {
        const prompt = skeletonCounterPrompt(rules.counter, glue.counterSkeleton, recheckItems1, false);
        return { kind: 'run', tasks: [makeTask('counter-skeleton-2', '骨架反例複驗（第 2 輪）', 'counter', prompt, false, true)] };
      }
      if (recheckItems1.length && replies['counter-skeleton-2']) {
        const round2 = readSkeletonCounter(replies['counter-skeleton-2'], recheckItems1);
        missedSkeletonCounter += round2.missed.length;
        for (const finding of round2.findings) {
          if (finding.unsure) noteNotices.push(`「${finding.item.name}」的說明可能有錯（不確定）。${finding.message}`);
        }
        const actionable2 = round2.findings.filter(({ overturned, unsure }) => !unsure && overturned);
        const overturnedKeys2 = new Set(actionable2.map(({ item }) => item.entryKey));

        if (actionable2.length) {
          if (replies['skeleton-fix-2'] === undefined) {
            const prompt = skeletonFixPrompt(entries, actionable2, 2, transcript);
            return { kind: 'run', tasks: [makeTask('skeleton-fix-2', '修補骨架說明（第 2 輪）', 'core', prompt, !hasTranscript, true)] };
          }
          const merged2 = replies['skeleton-fix-2'] ? mergeSkeletonFix(entries, replies['skeleton-fix-2']) : { entries, rewritten: new Set<number>() };
          entries = merged2.entries;

          const toRecheck2 = new Set<number>();
          for (const key of overturnedKeys2) {
            if (merged2.rewritten.has(key)) {
              toRecheck2.add(key);
            } else {
              const target = entries.find(each => each.key === key);
              if (target && !target.deleted) {
                const name = entryNameOf(target.lines);
                const reason = actionable2.find(each => each.item.entryKey === key)?.message ?? '';
                target.deleted = true;
                droppedNames.add(name);
                noteNotices.push(`「${name}」這一筆拿掉了，經兩輪修補後說明仍被推翻。${reason}`);
              }
            }
          }

          const recheckItems2 = toRecheck2.size ? skeletonCounterItems(entries, toRecheck2) : [];
          if (recheckItems2.length && replies['counter-skeleton-3'] === undefined) {
            const prompt = skeletonCounterPrompt(rules.counter, glue.counterSkeleton, recheckItems2, false);
            return { kind: 'run', tasks: [makeTask('counter-skeleton-3', '骨架反例最終複驗（第 3 輪）', 'counter', prompt, false, true)] };
          }
          if (recheckItems2.length && replies['counter-skeleton-3']) {
            const round3 = readSkeletonCounter(replies['counter-skeleton-3'], recheckItems2);
            missedSkeletonCounter += round3.missed.length;
            for (const finding of round3.findings) {
              if (finding.unsure) {
                noteNotices.push(`「${finding.item.name}」的說明可能有錯（不確定）。${finding.message}`);
              } else if (finding.overturned) {
                const target = entries.find(each => each.key === finding.item.entryKey);
                if (target && !target.deleted) {
                  const name = entryNameOf(target.lines);
                  target.deleted = true;
                  droppedNames.add(name);
                  noteNotices.push(`「${name}」這一筆拿掉了，經兩輪修補後說明仍被推翻。${finding.message}`);
                }
              }
            }
          }
        }
      }
    }
  }
  if (missedSkeletonCounter) noteNotices.push(`有 ${String(missedSkeletonCounter)} 個骨架說明或連結沒有檢查到反例`);

  // === 階段 4：平行填題（記憶型 fill-words ‖ 理解型 fill-grammar-1..K） ===
  const activeBranches = groupSkeletonBranches(entries);
  const branchHeadings = activeBranches.flatMap(({ heading }) => heading ? [heading] : []);
  const grammarBatches = splitBranchBatches(activeBranches);
  const laterEntries = entries.filter(({ later, deleted }) => later && !deleted);

  const pendingFill: StepTask[] = [];
  if (replies['fill-words'] === undefined || replies['fill-words'] === null) {
    const wordsRule = extractSections(rules.words, V2_SECTIONS.wordsAll, 'words.md');
    const prompt = [
      wordsRule,
      [
        ...taskLines(input, hasTranscript ? '見下方已整理的教材內容（不需重讀原檔）' : undefined),
        ...learnedLines(known, copiedWords),
        ...listed('這一課的分枝', branchHeadings.map(each => `- ${each}`)),
        ...copiedWords ? listed('教材字詞清單（請確保零漏字）', copiedWords.map(each => `${each.word}｜${each.pos}｜${each.meaning}`)) : [],
        ...hasTranscript ? listed('教材內容', [transcript!]) : [],
      ].join('\n'),
    ].join('\n\n') + '\n';
    pendingFill.push(makeTask('fill-words', '產生單字卡內容', 'bulk', prompt, !hasTranscript, false));
  }

  const whyFillRule = extractSections(rules.why, V2_SECTIONS.whyFill, 'why.md');
  const engFillRule = extractSections(rules.english, V2_SECTIONS.englishFill, 'english.md');
  for (const [i, batch] of grammarBatches.entries()) {
    const id = `fill-grammar-${String(i + 1)}`;
    if (replies[id] !== undefined && replies[id] !== null) continue;
    const prompt = [
      whyFillRule,
      engFillRule,
      glue.fillGrammar.trim(),
      [
        ...taskLines(input, hasTranscript ? '見下方已驗證骨架與教材內容（不需重讀原檔）' : undefined),
        ...form.pick === true ? [] : ['- 不寫 `選項`、`比較`、`排序`，改成一般的題目。'],
        ...listed('本批已驗證通過的鎖死骨架', [renderBranchBatch(batch)]),
        ...hasTranscript ? listed('教材內容參考', [transcript!]) : [],
      ].join('\n'),
    ].join('\n\n') + '\n';
    pendingFill.push(makeTask(id, `填入文法題目（第 ${String(i + 1)}/${String(grammarBatches.length)} 批）`, 'bulk', prompt, !hasTranscript, false));
  }
  if (pendingFill.length) return { kind: 'run', tasks: pendingFill };

  // 解析階段 4 單字與文法回覆。
  const wordParts = segments(replies['fill-words']!);
  if (!wordParts.has('單字')) return { kind: 'unread', stepId: 'fill-words', message: '回覆少了「單字」那一段' };
  const laterWords = readList(content(wordParts.get('以後再做')));
  const wordRemarks = content(wordParts.get('備註'));
  const firstWords = readWords(wordParts.get('單字')!);
  let words = firstWords.words;
  let unreadWords = firstWords.issues.map(({ message }) => message);
  const writtenWords = (): string => bodyLines(writeWords(words, laterWords.list, wordRemarks)).join('\n');

  const grammarChunks: string[] = [];
  for (let i = 0; i < grammarBatches.length; i++) {
    const id = `fill-grammar-${String(i + 1)}`;
    const parts = segments(replies[id]!);
    if (!parts.has('筆記')) return { kind: 'unread', stepId: id, message: '回覆少了「筆記」那一段' };
    grammarChunks.push(bodyLines(parts.get('筆記')!).join('\n'));
  }
  const laterSection = laterEntries.length ? ['## 以後再做', '', ...laterEntries.flatMap(entry => entry.lines)].join('\n') : '';
  let notes = [skeletonCallout, ...grammarChunks, laterSection].filter(Boolean).join('\n\n');

  // === 階段 5：確定性程式護欄＋單字補漏＋文法 Q 盲解＋同目標並收＋外科單題修補 ===
  const runChecks = (): { drafts: ReturnType<typeof draftOf>; wordFixes: Fix[] } => {
    const drafts = draftOf(input, [
      { title: '文法', body: notes, selfPaced: false },
      { title: '單字', body: writtenWords(), selfPaced: true },
    ]);
    const diffs = copiedWords ? wordDiffs(words, laterWords.list, copiedWords, '教材字詞清單') : [];
    const wordFixes = wordsToFix(words, drafts[1].issues, unreadWords, diffs);
    return { drafts, wordFixes };
  };

  let checked = runChecks();

  // 5a. 單字漏字或格式錯：只針對有問題的那幾個字補交一次，不重做整篇。
  if (checked.wordFixes.length && replies['fill-words-patch'] === undefined) {
    const prompt = [
      againPrompt(checked.wordFixes, nameIn(writtenWords()), false, hasTranscript ? '教材內容' : '教材'),
      ...listed('這一課的分枝', branchHeadings.map(each => `- ${each}`)),
      ...hasTranscript ? listed('教材內容參考', [transcript!]) : [],
    ].join('\n') + '\n';
    return { kind: 'run', tasks: [makeTask('fill-words-patch', '補齊單字漏字或格式問題', 'bulk', prompt, !hasTranscript, true)] };
  }
  if (replies['fill-words-patch']) {
    ({ words, unread: unreadWords } = mergeWords(words, segments(replies['fill-words-patch'])));
    checked = runChecks();
  }

  // 5b. 文法 Q 盲解（嚴格只送文法打字與點選題，不送單字題與排序題）。
  const qaItems = qaGrammarItems(notes, checked.drafts[0]);
  if (qaItems.length && replies['qa-grammar'] === undefined) {
    const qaBase = extractSections(rules.counter, V2_SECTIONS.counterQa, 'counter.md');
    const prompt = [
      qaBase,
      glue.qaGrammar.trim(),
      '## 要檢查的文法題',
      '不用查資料，直接回答。',
      qaItems.map(({ code, question }) => `${code}　${question}`).join('\n'),
    ].join('\n\n') + '\n';
    return { kind: 'run', tasks: [makeTask('qa-grammar', '文法題盲解檢查', 'bulk', prompt, false, true)] };
  }

  let qaPatches: QaGrammarPatch[] = [];
  if (qaItems.length && !replies['qa-grammar']) {
    noteNotices.push('文法題盲解，這一項沒有檢查');
  } else if (qaItems.length && replies['qa-grammar']) {
    const applied = applyQaGrammarReply(notes, replies['qa-grammar'], qaItems);
    notes = applied.notes;
    qaPatches = applied.patches;
    noteNotices.push(...applied.unsureNotices);
    if (applied.missed.length) noteNotices.push(`有 ${String(applied.missed.length)} 題文法題沒有盲解檢查結果`);
  }

  // 5c. 外科單題修補：只送有問題的那幾題，只換那幾題，不重寫整筆與必學清單。
  if (qaPatches.length && replies['qa-grammar-patch'] === undefined) {
    const prompt = qaGrammarPatchPrompt(notes, qaPatches);
    return { kind: 'run', tasks: [makeTask('qa-grammar-patch', '外科修補單一文法題', 'bulk', prompt, false, true)] };
  }
  if (qaPatches.length && replies['qa-grammar-patch']) {
    notes = applyQaGrammarPatch(notes, replies['qa-grammar-patch'], qaPatches);
  }

  // 5d. 最終確定性檢查，彙整剩餘提醒。
  checked = runChecks();
  const noteLabel = nameIn(notes);
  for (const { at, message } of checked.drafts[0].issues) {
    noteNotices.push(at === null || at < 0 ? message : `「${noteLabel(at)}」：${message}`);
  }
  noteNotices.push(...checkChecklistCoverage(checklist, notes, droppedNames));
  const wordLabel = nameIn(writtenWords());
  for (const { at, message } of checked.wordFixes) {
    wordNotices.push(at === null || at < 0 ? message : `「${wordLabel(at)}」：${message}`);
  }

  return {
    kind: 'done',
    checklist,
    notices: [...noteNotices, ...wordNotices],
    pieces: [
      { title: '單字', body: withNotices(writtenWords(), wordNotices), selfPaced: true },
      { title: '文法', body: withNotices(notes, noteNotices), selfPaced: false },
    ],
  };
}
