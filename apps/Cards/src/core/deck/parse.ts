import { isMap, isScalar, parseDocument } from 'yaml';
import { readEntryName } from './entry-name.ts';
import { fingerprint } from './fingerprint.ts';
import { splitUnit } from './sources.ts';
import { createFieldReader, defaultFields, fieldStart, FORMAT1_FIELDS } from './fields.ts';
import { linesOf, listTree, markdownOf, nameIds, questionSyntax, rawItem, stripId } from './markdown.ts';
import type { Item, Line } from './markdown.ts';
import { ALT_LIKE, altMentions, bareOptionProblems, comparedWith, markLowerHeads, hasOptionSeparator, optionsTaken, leadWordOf, pairWordOf, readKind, readTyping, typedAnswer } from './question-types.ts';
import type { OptionLine } from './question-types.ts';
import { readFormat2 } from './format2/read.ts';
import type { Deck, DeckProps, Point, Problem, ProblemCode, Prompt, Target, TargetLayout } from './types.ts';

/** 背面補充「記憶錨點：」（和 review/extras.ts 的 extraLabel 一樣只認全形冒號）；1 是寫在同一行的內容。 */
const ANCHOR_LABEL = /^記憶錨點：([\s\S]*)$/;
/** 單選的選項行（tasks/matching-single-choice.md §2）：只認全形冒號、緊接「選項」。 */
const OPTIONS_LABEL = /^選項：/;
/** 像選項行的寫法（§3〈寫法不對、放錯位置〉）：冒號全半形、前面可以有空白，前後可以有粗體。 */
const OPTIONS_LIKE = /^\s*(?:\*\*)?\s*選項\s*(?:\*\*)?\s*[：:]/;
/** 選項行寫在最上層時的提示（L2 第一輪 R7、第二輪 7）。 */
const ROOT_OPTIONS = '選項行要自己一行，寫在學習目標底下、和題目同一層；寫在這裡照原本的讀法，不算選項';
const defaultProps = (): DeckProps => ({ term: null, subject: null, unit: null, materials: [], status: 'active', statusRead: 'missing', categories: [], isTranscript: false, need: null, format: 1, issues: [] });
const string = (value: unknown): string | null => typeof value === 'string' ? value : null;
const strings = (value: unknown): string[] => typeof value === 'string' ? [value] : Array.isArray(value) ? value.filter((v): v is string => typeof v === 'string') : [];

/** YAML 雙引號字串的單字元跳脫（YAML 1.2 §5.7）。 */
const ESCAPES: Record<string, string> = { '0': '\0', a: '\x07', b: '\b', t: '\t', '\t': '\t', n: '\n', v: '\v', f: '\f', r: '\r', e: '\x1b',
  ' ': ' ', '"': '"', '/': '/', '\\': '\\', N: '\x85', _: '\xa0', L: ' ', P: ' ' };
/** 照 YAML 雙引號字串的規則解開跳脫：`需` 這類跳脫字元、行尾 `\` 接下一行（去掉下一行開頭的空白）；認不得的照原文留著。 */
function unescapeYaml(text: string): string {
  return text.replace(/\\(?:x([0-9a-fA-F]{2})|u([0-9a-fA-F]{4})|U([0-9a-fA-F]{8})|(\n)[ \t]*|([^]))/g,
    (match, x?: string, u?: string, wide?: string, eol?: string, single?: string) => {
      const code = x ?? u ?? wide;
      if (code !== undefined) {
        const point = parseInt(code, 16);
        return point <= 0x10ffff ? String.fromCodePoint(point) : match;
      }
      if (eol !== undefined) return '';
      return single !== undefined && Object.hasOwn(ESCAPES, single) ? ESCAPES[single] : match;
    });
}
/**
 * 屬性區讀不出來時（YAML 寫壞、最上層不是對照表、沒有結束）：原文或解開跳脫之後含「需要版本」「格式」，就算有寫但讀不懂
 * （syntax.md §2-1、§12-1，Codex 格式查核 F1）。縮排、引號、跳脫的鍵名、冒號前的空白都擋得到；寫在值或註解裡也算，寧可多擋。
 */
function markedIn(raw: string): Pick<DeckProps, 'need' | 'format'> {
  const mentions = (key: string): boolean => raw.includes(key) || unescapeYaml(raw).includes(key);
  return { need: mentions('需要版本') ? false : null, format: mentions('格式') ? false : 1 };
}
/** 屬性「格式」的值（syntax.md §12-1）：數字 2，或去掉頭尾空白後是半形、全形 2 的文字。 */
const readFormat = (value: unknown): 2 | false => value === 2 || (typeof value === 'string' && /^[2２]$/.test(value.trim())) ? 2 : false;

/**
 * 屬性區在哪幾行，讀、標記、狀態都看這裡（L2 的 R1：判斷不同時，寫的一方會在屬性區上面再建一個）：
 * 第一行去掉 BOM 與前後空白是 `---`；Obsidian 只認 `---` 當結尾，YAML 的 `...` 不算（W5 對照，2026-10-25）。
 * 沒有屬性區是 null，有開頭沒結束是 'unclosed'。
 */
export function frontmatterLines(lines: readonly Line[]): { close: number } | 'unclosed' | null {
  if (lines[0]?.raw.replace(/^\uFEFF/, '').trim() !== '---') return null;
  const close = lines.findIndex((line, index) => index > 0 && /^---\s*$/.test(line.raw));
  return close < 0 ? 'unclosed' : { close };
}

/** 屬性區讀不出來時怎麼做：原文有「格式」或「需要版本」的整篇停（§2-1、§12-1），要改好的是屬性區，不是更新外掛。 */
const broken = (props: DeckProps): string => props.format === false || props.need === false ? '這一篇先不出題、不改它，請改好屬性區' : '先使用預設值';

export function readProperties(lines: Line[]): { props: DeckProps; start: number; problems: Problem[] } {
  const props = defaultProps();
  const problems: Problem[] = [];
  const bounds = frontmatterLines(lines);
  if (bounds === null) return { props, start: 0, problems };
  const hint = (line: number, message: string): void => { problems.push({ line, level: 'hint', code: 'unknown-property-value', message, targetLine: null }); };
  // 沒有結束的屬性區，Obsidian 當成一般文字，底下的清單照樣顯示（W5 對照）。
  if (bounds === 'unclosed') {
    props.statusRead = 'invalid';
    // 沒有結束就看到檔尾（syntax.md §2-1）。
    Object.assign(props, markedIn(lines.slice(1).map(line => line.raw).join('\n')));
    hint(0, '屬性區塊沒有結束，Obsidian 把它當成一般文字；' + broken(props));
    return { props, start: 0, problems };
  }
  const start = bounds.close + 1;
  const raw = lines.slice(1, bounds.close).map(line => line.raw).join('\n');
  try {
    const doc = parseDocument(raw);
    if (doc.errors.length) throw Error('無法解析屬性');
    const data: unknown = doc.toJS();
    if (data !== null && (typeof data !== 'object' || Array.isArray(data))) throw Error('屬性不是對照表');
    // `null`、`~` 的 toJS 也是 null，但不是空的屬性區（L2 的 R7）：顯示與排程照舊用預設值，紀錄端不把它當成沒寫狀態。
    if (data === null && doc.contents !== null) props.statusRead = 'invalid';
    const values = (data ?? {}) as Record<string, unknown>;
    /** 這個屬性在檔案的第幾行（從 0 算）：看 YAML 解析出來的鍵，加引號、跳脫、冒號前有空白都找得到；找不到是屬性區開頭那一行。 */
    const lineOf = (key: string): number => {
      if (!isMap(doc.contents)) return 0;
      const found = doc.contents.items.find(pair => isScalar(pair.key) && pair.key.value === key)?.key;
      const at = isScalar(found) ? found.range?.[0] : undefined;
      return at === undefined ? 0 : raw.slice(0, at).split('\n').length;
    };
    props.term = string(values['年級學期']);
    props.subject = string(values['科目']);
    const unit = string(values['單元']);
    if (unit !== null) props.unit = splitUnit(unit);
    // 不一律轉成字串：`單元: 03` 的原寫法已經不見（§9-2），所以給提示、請家長加引號。
    if (unit === null && values['單元'] !== null && values['單元'] !== undefined) props.issues.push({ line: lineOf('單元'), message: '屬性「單元」要加引號，例如 單元: "3"' });
    props.materials = strings(values['材料']);
    const materials = values['材料'];
    const bad = Array.isArray(materials) ? materials.some(value => typeof value !== 'string') : materials !== null && materials !== undefined && typeof materials !== 'string';
    if (bad) props.issues.push({ line: lineOf('材料'), message: '屬性「材料」的連結要加引號，例如 材料: "[[教材]]"' });
    props.categories = strings(values['分類']);
    props.isTranscript = Object.hasOwn(values, '來源類型');
    if (Object.hasOwn(values, '需要版本')) props.need = string(values['需要版本']) ?? false;
    if (Object.hasOwn(values, '格式')) {
      props.format = readFormat(values['格式']);
      if (props.format === false) hint(lineOf('格式'), '屬性「格式」的值認不得：這一篇先不出題、不改它，請改成 2，或更新外掛');
    }
    if (props.format === 2 && Object.hasOwn(values, '新卡')) {
      if (string(values['新卡'])?.trim() === '自己背') props.selfPaced = true;
      else hint(lineOf('新卡'), '屬性「新卡」只能寫「自己背」，這一行先當作沒寫');
    }
    if (Object.hasOwn(values, '狀態')) {
      const status = values['狀態'];
      props.statusRead = status === '草稿' || status === '暫停' || status === '啟用' ? 'valid' : 'invalid';
      if (status === '草稿') props.status = 'draft';
      else if (status === '暫停') props.status = 'paused';
      else if (status !== '啟用') hint(lineOf('狀態'), '屬性「狀態」的值認不得，先當作啟用');
    }
  } catch {
    const read: DeckProps = { ...defaultProps(), statusRead: 'invalid', ...markedIn(raw) };
    hint(0, '屬性區塊寫法有問題，' + broken(read));
    return { props: read, start, problems };
  }
  return { props, start, problems };
}

/**
 * 讀卡組。給 `{ layout: true }` 時另外回傳每個目標的出處原文位置（tasks/edit-markup.md §3-1），讀法完全一樣。
 * `subject` 是屬性沒寫科目時用的科目（AI 草稿還沒有屬性時，tasks/english-typed-order.md §1-1）；屬性寫了照屬性。
 */
export function parseDeck(text: string, options: { layout: true; subject?: string | null }): Deck & { layout: Map<number, TargetLayout> };
/**
 * bare：加進已有的框（AI 的草稿，src/core/ai/check.ts）。只補選項行、沒有題目的項目不是目標，但選項行的提示照報（L2 第三輪 4）；卡組本身不給。
 */
export function parseDeck(text: string, options: { subject?: string | null; bare?: boolean }): Deck;
// 沒給選項的寫在最後：ReturnType<typeof parseDeck> 取最後一個。
export function parseDeck(text: string): Deck;
export function parseDeck(text: string, options?: { layout?: boolean; subject?: string | null; bare?: boolean }): Deck & { layout?: Map<number, TargetLayout> } {
  const lines = linesOf(text);
  const { props, start, problems } = readProperties(lines);
  const targets: Target[] = [];
  const layouts = options?.layout ? new Map<number, TargetLayout>() : null;
  const result = (points: Point[]): Deck & { layout?: Map<number, TargetLayout> } => ({ props, points, targets, problems, ...(layouts ? { layout: layouts } : {}) });
  if (props.isTranscript) return result([]);
  if (props.format === false) return { ...result(unreadPoints(lines)), unread: true };
  // 文法、變化與句子排序只在英文的卡組（§1-1）：結尾的詞別科也會用。
  const subject = (props.subject ?? options?.subject ?? null)?.trim();
  if (props.format === 2) {
    const points = readFormat2(lines, start, props, { subject: subject ?? null, problems, layouts });
    targets.push(...points.flatMap(point => point.faces));
    return finish(points);
  }
  const english = subject === '英文';
  const bare = options?.bare === true;
  const seenIds = new Set<string>();
  for (const root of listTree(lines, start)) {
    const { name, implicit, id, problem: idProblem, candidates: idCandidates } = readEntryName(root);
    // 方向前面的空白半形全形都算，pairKey 不留尾端空白（tasks/question-type-seam.md §3 第 2 點）。
    const directionMatch = /[ 　]+(英翻中|中翻英)$/.exec(name);
    const fields = defaultFields();
    const target: Target = { id, name, line: root.line, implicit, section: root.section, ...(root.sectionIndex === null ? {} : { sectionIndex: root.sectionIndex }),
      fields, prompts: [], shared: [], direction: directionMatch ? directionMatch[1] === '英翻中' ? 'en-zh' : 'zh-en' : null,
      pairKey: directionMatch ? name.slice(0, directionMatch.index) : null, ok: true, ...(idCandidates ? { idCandidates } : {}) };
    // 文法與變化（tasks/english-typed-order.md §1）：從名稱認，題目讀之前就要知道要不要打字（認卡型的名稱階段，題型模組任務說明 §1-3）。
    const typing = english ? readTyping(target) : null;
    if (typing) target.kind = { id: 'typing', typing };
    if (target.pairKey !== null) target.word = pairWordOf(target.pairKey);
    else if (subject === '國語') target.word = leadWordOf(name);
    const addProblem = (node: Item, code: ProblemCode, message: string, level: 'error' | 'hint' = 'hint', columns?: Problem['columns']): void => {
      problems.push({ line: node.line, targetLine: root.line, level, code, message, ...(columns ? { columns } : {}) });
      if (level === 'error') target.ok = false;
    };
    if (idProblem === 'misplaced-id') addProblem(root, idProblem, '學習目標 ID 跑到名稱中間；照樣認得，存檔時移回行尾');
    if (idProblem === 'ambiguous-id') addProblem(root, idProblem, '學習目標那一行有兩個以上的 ID，先不出題，等家長選要用哪一個', 'error');
    const reader = createFieldReader(fields, addProblem, { unknown: (node, segment, columns) => {
      if (OPTIONS_LIKE.test(segment)) addProblem(node, 'options-invalid', '選項行要自己一行，寫在學習目標底下、和題目同一層，不接在資料欄位那一行；這一段已忽略', 'hint', columns);
    } });
    // 補充或多行答案裡的資料也屬於整個目標。
    for (const child of root.children) reader.read(child);
    const markdown = (node: Item): string => markdownOf(lines, node, FORMAT1_FIELDS.starts);
    /**
     * 題目的一項補充。另一種排法照它在原文的範圍放（L2 第一輪 R2、第二輪 F4、第三輪 F9、第四輪 F11）：底下的資料欄位、子項目，清單不建項目的圍欄程式碼與引言都在，
     * 有就多出一行、不認（order.ts 的 readOther）；欄位照樣屬於整個目標。
     */
    const extraOf = (child: Item): string => ALT_LIKE.test(child.text) ? rawItem(lines, child) : markdown(child);
    /** 寫在題目的下一層、當成那一題補充的另一種排法：句子排序在 readKind 讀，其他卡型下面提示；其他位置的由 misplaced 提示。 */
    const placed = new Set<Item>();
    const placeAlternatives = (children: readonly Item[]): void => {
      for (const child of children) if (ALT_LIKE.test(child.text)) placed.add(child);
    };
    function prompt(node: Item): Prompt {
      const body = stripId(node.text).text;
      const { colon, blanks } = questionSyntax(body);
      const children = node.children.filter(child => !fieldStart.test(child.text));
      if (colon >= 0) {
        const question = body.slice(0, colon).trim();
        let answer = body.slice(colon + 2).trim();
        const multiline = !answer;
        if (multiline) stacked.add(node.line);
        if (multiline) answer = children.map(child => markdown(child)).filter(Boolean).join('\n');
        const extras = multiline ? [] : children.map(child => markdown(child));
        if (!multiline) placeAlternatives(children);
        if (!question) addProblem(node, 'empty-question', '這一題 :: 的左邊沒有題目', 'error');
        if (!answer.trim()) addProblem(node, 'missing-answer', '這一題 :: 的底下沒有答案', 'error');
        let typed: readonly string[] | null = null;
        // 文法與變化照中翻英（§1-3）：只在英文的卡組，讀不成打字是錯誤。
        if (target.direction === 'zh-en' || typing) {
          const read = typedAnswer(answer, typing ? '文法與變化' : '中翻英');
          typed = read.typed;
          if (read.problem) addProblem(node, read.problem.code, read.problem.message, read.problem.level);
        }
        return { kind: 'qa', line: node.line, question, answer, extras, typed, fingerprint: fingerprint(question, answer) };
      }
      if (target.direction === 'zh-en') addProblem(node, 'cloze-not-typed', '中翻英的填空題照一般翻面，不要求打字');
      else if (typing) addProblem(node, 'cloze-not-typed', '文法與變化的填空題照一般翻面，不要求打字；要打字改成問答題');
      const cloze: Prompt = { kind: 'cloze', line: node.line, text: body, blanks, extras: children.map(extraOf), fingerprint: fingerprint(body, '') };
      placeAlternatives(children);
      const own = anchorNotes(children);
      if (own) promptNotes.set(cloze, own);
      return cloze;
    }
    // 全詩順序卡與接句卡的解釋（D-204 第 5、7 點、L2 R7、D-185 第 4 點）：第一個記憶錨點寫在同一行的內容與底下的子項目，一項一行，照這裡分好的結構，複習端不再切字串。
    // 接句卡的題目底下也可以有自己的記憶錨點（§2-7，接句卡 L2 R2），同樣分好，放 promptNotes。
    const anchorNotes = (items: readonly Item[]): string[] | null => {
      for (const child of items) {
        const anchor = ANCHOR_LABEL.exec(child.text);
        if (anchor) return [anchor[1].trim(), ...child.children.map(each => markdown(each).trim())].filter(Boolean);
      }
      return null;
    };
    const promptNotes = new Map<Prompt, string[]>();
    /** 答案寫在下一層的題目（多行答案）的行號：只寫一個子項目時答案沒有換行，單選照寫法不認（L2 第一輪 R2）。 */
    const stacked = new Set<number>();
    let notes: string[] | null = null;
    /** 目標底下、和題目同一層的選項行（§3）：單選在 readKind 認。 */
    const options: OptionLine[] = [];
    if (implicit) target.prompts.push(prompt(root));
    else for (const child of root.children) {
      if (fieldStart.test(child.text)) continue;
      const syntax = questionSyntax(stripId(child.text).text);
      if (syntax.colon >= 0 || syntax.blanks.length) target.prompts.push(prompt(child));
      else {
        if (OPTIONS_LABEL.test(child.text)) options.push({ at: target.shared.length, line: child.line, text: child.text, solid: !child.text.includes('\n') && !child.children.length });
        target.shared.push(markdown(child));
      }
      const anchor: RegExpExecArray | null = notes === null ? ANCHOR_LABEL.exec(child.text) : null;
      if (anchor) notes = [anchor[1].trim(), ...child.children.map(each => markdown(each).trim())].filter(Boolean);
    }
    // 選項寫錯、放錯位置（§3〈寫法不對、放錯位置〉）：照現在的讀法，只提示。目標底下那一行全形的「選項：」由 readKind 認；多行答案的行、記憶錨點的子項目不看。
    const isPrompt = (node: Item): boolean => { const { colon, blanks } = questionSyntax(stripId(node.text).text); return colon >= 0 || blanks.length > 0; };
    const answerBelow = (node: Item): boolean => { const body = stripId(node.text).text, { colon } = questionSyntax(body); return colon >= 0 && !body.slice(colon + 2).trim(); };
    const optionsAt = (node: Item, depth: number): void => {
      const own = depth === 1 && !implicit;
      if (OPTIONS_LIKE.test(node.text) && !(own && OPTIONS_LABEL.test(node.text) && !isPrompt(node))) {
        addProblem(node, 'options-invalid', !own ? '選項行要自己一行，寫在學習目標底下、和題目同一層；寫在這裡照原本的讀法，不算選項'
          : isPrompt(node) ? '選項裡不能有 ==、::；這一行現在讀成題目'
          : /^\s*\*\*/.test(node.text) ? '「選項」不要粗體；這一行現在是背面的補充'
          : '「選項」後面直接接全形冒號（選項：）；這一行現在是背面的補充');
      }
      if (ANCHOR_LABEL.test(node.text) || (own && answerBelow(node))) return;
      for (const child of node.children) optionsAt(child, depth + 1);
    };
    if (!target.prompts.length) {
      // 一般筆記不是目標，不回報它的欄位提示。加進已有的框只補選項行的項目（bare，tasks/matching-single-choice.md §6）例外：題目在筆記裡，
      // 選項行的提示照報，草稿和加入時用同一套讀法（L2 第二輪 2、第三輪 4）；答案在不在選項裡，加入時核對。
      for (let i = problems.length - 1; i >= 0 && problems[i].targetLine === root.line; i--) if (!bare || problems[i].code !== 'options-invalid') problems.splice(i, 1);
      if (bare) {
        for (const { line, level, code, message } of bareOptionProblems(options)) problems.push({ line, targetLine: root.line, level, code, message });
        for (const child of root.children) optionsAt(child, 1);
      }
      // 只有選項行、少縮一層寫到最上層的（L2 第二輪 7）：不是目標，但還是提示放錯位置（下面寫在最上層的那一條）。
      // 要有 `;;` 才算：「- 選項：搭火車、搭公車」這種一般的清單不提示（L2 第三輪 5）。
      if (OPTIONS_LIKE.test(root.text) && hasOptionSeparator(root.text)) addProblem(root, 'options-invalid', ROOT_OPTIONS);
      continue;
    }
    // 認卡型的題目階段（題型模組任務說明 §1-3）：比較卡、多音字、排序、接句照順序，讀成或有提示就停；文法與變化在名稱階段認了，不走這裡。
    // 多音字（tasks/polyphone-pick.md §1-2）：比較卡先認，認不成又沒有提示時才看；兩種的提示一個目標只有一種。
    const pick = typing ? { kind: null, problems: optionsTaken(options, 'typing') } : readKind(target, notes ?? [], promptNotes.get(target.prompts[0]) ?? [], english, options, stacked);
    if (pick.kind) target.kind = pick.kind;
    if (target.word && target.pairKey === null && target.kind?.id !== 'group') {
      const group = comparedWith(target, target.word.exact);
      if (group) target.word.group = group;
    }
    for (const { line, level, code, message } of pick.problems) {
      problems.push({ line, targetLine: root.line, level, code, message });
      if (level === 'error') target.ok = false;
    }
    // 另一種排法寫在別的地方（§1 第 6 點）：英文句子排序的題目底下的在 readKind 讀了；其他卡型與別科的句子排序（題型模組格式查核 F1）照背面補充顯示，新舊版一致。
    const sentence = target.kind?.id === 'order' && target.kind.order.style === 'sentence' && target.kind.order.lang === undefined;
    for (const each of target.prompts) {
      if (!sentence && each.extras.some(extra => ALT_LIKE.test(extra))) problems.push({ line: each.line, targetLine: root.line, level: 'hint', code: 'order-alt-invalid', message: '另一種排法只有英文句子排序的題目底下認得，這裡不算對的順序，照這種卡原本的樣子顯示（翻面卡在背面補充，全詩排序的畫面不顯示）' });
    }
    // 寫在題目的下一層以外的地方（§1 第 6 點、L2 第一輪 R3）：照現在的讀法（另一題、共用補充、補充或答案的一部分），只提示。
    const misplaced = (node: Item, depth: number): void => {
      const mentions = altMentions(node.text);
      // 寫成接續行（前面沒有清單符號，L2 第二輪）：照現在是這一項的文字。
      for (const at of mentions) {
        if (at === 0) continue;
        problems.push({ line: node.starts[at]?.line ?? node.line, targetLine: root.line, level: 'hint', code: 'order-alt-invalid', message: '另一種排法要另起一行、前面加「- 」，當那一題的子項目；沒有清單符號時會接在上一項後面，當成同一項的文字' });
      }
      if (mentions.includes(0) && !placed.has(node)) {
        addProblem(node, 'order-alt-invalid', depth === 0 ? '另一種排法要縮到那一題底下，當那一題的子項目；寫在最上層會被當成另一個學習目標'
          : depth === 1 ? '另一種排法要縮到那一題底下，當那一題的子項目；寫在學習目標底下會被當成另一題或整個目標共用的補充'
          : '另一種排法要直接寫在那一題的下一層；寫在補充、答案或別的子項目底下，照原本的讀法顯示，不算對的順序');
      }
      for (const child of node.children) misplaced(child, depth + 1);
    };
    misplaced(root, 0);
    // 寫在最上層的（L2 第一輪 R7）：是一個目標的名稱或隱式題，不是選項行。
    if (OPTIONS_LIKE.test(root.text)) addProblem(root, 'options-invalid', ROOT_OPTIONS);
    if (!implicit || !answerBelow(root)) for (const child of root.children) optionsAt(child, implicit ? 2 : 1);
    if (target.id) {
      if (seenIds.has(target.id)) addProblem(root, 'duplicate-id', '這個學習目標 ID 和同一篇前面的重複；用了同一個 ID 的目標先都不出題，等家長選哪一個是新加的');
      seenIds.add(target.id);
    }
    targets.push(target);
    if (layouts) {
      layouts.set(root.line, reader.layout(props, root.end));
    }
  }
  return finish(targets.map(pointOfTarget));

  /** 要整篇讀完才知道的：一列可以放好幾個的單選、英文句子排序句首那塊寫成大寫的（D-266 第 4 點：哪些字在句中也大寫）。 */
  function finish(points: Point[]): ReturnType<typeof result> {
    const shown = targets.flatMap(target => target.variants ?? [target]);
    manyGroups(shown);
    if (subject === '英文') markLowerHeads(shown);
    problems.sort((a, b) => a.line - b.line);
    return result(points);
  }
}

/** 舊格式：一個目標就是一個知識點。 */
const pointOfTarget = (target: Target): Point => ({
  id: target.id, ...(target.idCandidates ? { idCandidates: target.idCandidates } : {}), line: target.line, name: target.name, implicit: target.implicit,
  fields: target.fields, ok: target.ok, prints: target.prompts.map(prompt => prompt.fingerprint), faces: [target],
});

/** 讀不懂格式的一篇：看不出哪些行是知識點，每一行的 ID 都算占用（行尾的和 blockIds 同一個認法，行中的和名稱行同一個認法）。 */
function unreadPoints(lines: readonly Line[]): Point[] {
  return lines.flatMap((line, at) => {
    const { trailing, middle } = nameIds(line.raw);
    const ids = new Set([...trailing ? [trailing.id] : [], ...middle.map(each => each.id)]);
    return [...ids].map((id): Point => ({ id, line: at, name: line.raw.trim(), implicit: false, fields: defaultFields(), ok: false, prints: [], faces: [] }));
  });
}

/**
 * 一列可以放好幾個是整組的（tasks/matching-many.md §3）：同一篇、key 相同的單選目標（有沒有 ID、暫停沒有都算）只要有一題的答案兩個以上，
 * 這些目標的 many 都是 true。今天只出一部分的列時，卡的樣子才不會變。
 */
function manyGroups(targets: readonly Target[]): void {
  const many = new Set<string>();
  for (const target of targets) if (target.kind?.id === 'single' && target.kind.single.many) many.add(target.kind.single.key);
  for (const target of targets) {
    if (target.kind?.id === 'single' && !target.kind.single.many && many.has(target.kind.single.key)) target.kind = { id: 'single', single: { ...target.kind.single, many: true } };
  }
}
