import { readEntryName } from '../entry-name.ts';
import { createFieldReader, defaultFields } from '../fields.ts';
import type { FieldRules, ReportProblem } from '../fields.ts';
import { fingerprint } from '../fingerprint.ts';
import { listTree, markdownOf, questionSyntax, rawItem, stripId } from '../markdown.ts';
import type { Item, Line } from '../markdown.ts';
import { countBlanks, forbiddenOption, poemOf, sentenceOf, typedAnswer } from '../question-types.ts';
import type { DeckProps, Point, Problem, Prompt, TargetLayout } from '../types.ts';
import { stripEmphasis, withoutComments } from '../visible.ts';
import { facesOf } from './faces.ts';
import type { Choices, EntryInfo, ReadQuestion, Style } from './faces.ts';
import { compareValue, optionKey } from './keys.ts';
import { DATA, hasAnswer, hasSeparator, isBrokenChoices, likelyWord, noteLine, openingOf, PARTS, splitChoices } from './lines.ts';
import type { LinkWord, PartWord, QuestionWord } from './lines.ts';

// 讀格式 2 的一篇（syntax.md §12）：清單最上層的一項是一筆。先收每一行是什麼，再看這一筆是哪一種、每一題算哪一份，寫錯的標出來。
// 鍵只看這一題自己（§12-3）：看不出來的不放進 faces，不猜。

const isData = (text: string): boolean => openingOf(text).kind === 'data';
const FIELDS: FieldRules = { names: DATA, starts: isData, separator: /｜|\|(?=\s*(?:\*\*)?\s*(?:出處|份量|狀態|備註|錯題補強|類型|重要性)\s*(?:\*\*)?\s*[：:])/, bold: true };
const HAN = /\p{Script=Han}/u, LATIN = /[A-Za-z]/;
/** `沿用` 不是新的一筆（§12-8）：題目算原來那一筆的，要看整個 vault 才知道，這裡不讀。 */
const CARRY = /^\s*(?:\*\*\s*沿用\s*(?:\*\*\s*[：:]|[：:]\s*\*\*)|沿用\s*[：:])/;

/** 收好的一題，還沒判斷算哪一份。colon 小於 0 是沒有 `::`；own 是寫在這一題底下的選項行。 */
interface Row {
  node: Item;
  word: QuestionWord | null;
  body: string;
  colon: number;
  blanks: { start: number; end: number }[];
  question: string;
  answer: string;
  /** 答案寫在下一層。 */
  stacked: boolean;
  extras: string[];
  own: { node: Item; body: string }[];
  linked: boolean;
  print: string;
}
interface ChoiceRow { node: Item; compare: boolean; body: string }
type EntryKind = 'general' | 'word' | 'compare' | 'couplet';

/** 連結那一行連到的 ID（§12-7）：只認 `#^ID`，沒有是空字串；不看另一端存不存在。 */
const linkedId = (body: string): string => /\[\[[^\]|]*#\^([A-Za-z0-9-]+)/.exec(body)?.[1] ?? '';

/**
 * 英文單字那一行（§12-2）：第一個 `｜` 左邊有英文字母、去掉最後的括號之後沒有中文，右邊有中文；整行沒有 `｜` 時才看半形 `|`。連結裡的不算。
 * 樣子對、少了一個條件時回傳 near，給提示用。
 */
function wordLine(name: string): { left: string; right: string; near: boolean } | null {
  const shown = name.replace(/\[\[[^\]\n]*\]\]/g, part => '\0'.repeat(part.length));
  const at = shown.includes('｜') ? shown.indexOf('｜') : shown.indexOf('|');
  if (at < 0) return null;
  const left = name.slice(0, at).trim(), right = name.slice(at + 1).trim();
  if (!LATIN.test(left) || HAN.test(left.replace(/[（(][^（）()]*[）)]\s*$/, ''))) return null;
  return { left, right, near: !HAN.test(right) };
}

export function readFormat2(lines: readonly Line[], start: number, props: DeckProps, options: { subject: string | null; problems: Problem[]; layouts: Map<number, TargetLayout> | null }): Point[] {
  const points: Point[] = [], seenIds = new Set<string>();
  for (const root of listTree(lines as Line[], start)) {
    if (CARRY.test(root.text)) continue;
    const entry = readEntry(lines, root, options.subject);
    if (entry.point === null) { options.problems.push(...entry.problems.filter(problem => problem.code === 'entry-note')); continue; }
    options.problems.push(...entry.problems);
    const { id } = entry.point;
    if (id !== null) {
      if (seenIds.has(id)) options.problems.push({ line: root.line, targetLine: root.line, level: 'hint', code: 'duplicate-id', message: '這個 ID 和同一篇前面的重複；用了同一個 ID 的先都不出題，等家長選哪一個是新加的' });
      seenIds.add(id);
    }
    points.push(entry.point);
    options.layouts?.set(root.line, entry.layout(props, root.end));
  }
  return points;
}

function readEntry(lines: readonly Line[], root: Item, subject: string | null): { point: Point | null; problems: Problem[]; layout: ReturnType<typeof createFieldReader>['layout'] } {
  const named = readEntryName(root);
  const fields = defaultFields(), problems: Problem[] = [];
  const report: ReportProblem = (node, code, message, level = 'hint', columns) => {
    problems.push({ line: node.line, targetLine: root.line, level, code, message, ...(columns ? { columns } : {}) });
  };
  const reader = createFieldReader(fields, report, { rules: FIELDS });
  let stopped = false;
  /** 整筆不出（§12「標錯誤」）；ID 照補、照占用。 */
  const stop = (node: Item, message: string): void => { stopped = true; report(node, 'entry-invalid', message, 'error'); };
  const wrong = (node: Item, message: string, code: Problem['code'] = 'question-invalid'): void => { report(node, code, message, 'error'); };
  const ignored = (node: Item, message: string): void => { report(node, 'row-ignored', message, 'error'); };
  const text = (node: Item): string => markdownOf(lines, node, isData);

  const rows: Row[] = [], choiceRows: ChoiceRow[] = [], notes: string[] = [];

  // ── 每一行是什麼（§12-4） ──

  /** 縮太多的題目：題目、說明底下又有一行有答案，照文字顯示、不出題（§12-4）。只跟著一題的那幾種不算。 */
  const tooDeep = (nodes: readonly Item[]): void => {
    for (const node of nodes) {
      const body = stripId(node.text).text, opening = openingOf(body);
      if (opening.kind !== 'below' && opening.kind !== 'options' && opening.kind !== 'compare' && opening.kind !== 'data' && hasAnswer(opening.body)) report(node, 'row-note', '這一行縮太多，不會出題；是題目的話，往外移到和其他題目同一層');
      tooDeep(node.children);
    }
  };
  /** 選項行放錯地方（§12-5）：只有題目底下直接的那一層、和題目同一層的才算。 */
  const strayOptions = (nodes: readonly Item[]): void => {
    for (const node of nodes) {
      if (openingOf(stripId(node.text).text).kind === 'options') ignored(node, '「選項」寫在這裡不算：要和題目同一層，或直接寫在那一題底下');
      strayOptions(node.children);
    }
  };
  function addNote(node: Item, note: string): void {
    notes.push(note);
    tooDeep(node.children);
    strayOptions(node.children);
  }
  function addQuestion(node: Item, link: { word: LinkWord; id: string } | null): void {
    const { word, body } = openingOf(stripId(node.text).text) as { word: QuestionWord | null; body: string };
    const { colon, blanks } = questionSyntax(body);
    const extras: string[] = [], own: Row['own'] = [], below: Item[] = [];
    let answer = colon >= 0 ? body.slice(colon + 2).trim() : '';
    const stacked = colon >= 0 && !answer;
    for (const child of node.children) {
      const childText = stripId(child.text).text, opening = openingOf(childText);
      if (opening.kind === 'data') continue;
      if (opening.kind === 'options') { own.push({ node: child, body: opening.body }); strayOptions(child.children); continue; }
      strayOptions(child.children);
      if (opening.kind === 'below') {
        if (opening.word === '另一種排法' && word === '排序') extras.push(noteLine('另一種排法', openingOf(rawItem(lines, child)).body));
        else if (opening.word === '另一種排法') { report(child, 'order-alt-invalid', '另一種排法只有「排序」的題目底下認得，這裡照文字顯示'); extras.push(text(child)); }
        else extras.push(noteLine(opening.word, openingOf(text(child)).body));
        tooDeep(child.children);
      } else if (stacked) below.push(child);
      else { extras.push(text(child)); tooDeep([child]); }
    }
    if (stacked) answer = below.map(text).filter(Boolean).join('\n');
    const question = colon >= 0 ? body.slice(0, colon).trim() : '';
    const print = colon >= 0 ? fingerprint(question, answer, link ?? undefined) : fingerprint(body, '', link ?? undefined);
    rows.push({ node, word, body, colon, blanks, question, answer, stacked, extras, own, linked: link !== null, print });
  }
  function addRow(node: Item): void {
    const opening = openingOf(stripId(node.text).text);
    switch (opening.kind) {
      case 'data': return;
      case 'options': case 'compare': choiceRows.push({ node, compare: opening.kind === 'compare', body: opening.body }); strayOptions(node.children); return;
      case 'link': {
        const link = { word: opening.word, id: linkedId(opening.body) };
        for (const child of node.children) {
          const each = openingOf(stripId(child.text).text);
          if (each.kind === 'question' || (each.kind === null && hasAnswer(each.body))) addQuestion(child, link);
          else { tooDeep(child.children); strayOptions([child]); }
        }
        return;
      }
      case 'note':
        if (questionSyntax(opening.body).colon >= 0) report(node, 'row-note', `「${opening.word}」是說明，這一行有 :: 也不會出題；要出題就拿掉開頭的「${opening.word}：」`);
        addNote(node, noteLine(opening.word, openingOf(text(node)).body));
        return;
      case 'below':
        if (opening.word === '另一種排法') report(node, 'order-alt-invalid', '另一種排法要縮到那一題底下，當那一題的子項目；寫在這裡照文字顯示');
        addNote(node, noteLine(opening.word, openingOf(text(node)).body));
        return;
      case 'question': addQuestion(node, null); return;
      case null:
        if (hasAnswer(opening.body)) addQuestion(node, null);
        else addNote(node, text(node));
    }
  }
  /** 分不出是哪一種選項行的、`比較` 沒有和題目同一層的：寫在哪一層都一樣，整筆不出（§12-4、§12-5）。 */
  const findBroken = (nodes: readonly Item[], depth: number): void => {
    for (const node of nodes) {
      const body = stripId(node.text).text;
      if (isBrokenChoices(body)) stop(node, '這一行像是「選項」或「比較」打錯了，分不出是哪一種，整筆先不出；改成「選項：」或「比較：」');
      else if (depth > 1 && openingOf(body).kind === 'compare') stop(node, '「比較」要和題目同一層，寫在這裡整筆先不出');
      findBroken(node.children, depth + 1);
    }
  };

  const top = openingOf(stripId(root.text).text);
  /** 少縮了一層：開頭是表上的詞、又有答案（§12-2）。不補名稱與 ID，不然會變成新的一筆。 */
  const lostName = named.implicit && top.kind !== null;
  findBroken(root.children, 1);
  for (const child of root.children) reader.read(child);
  if (named.implicit) addQuestion(root, null);
  else for (const child of root.children) addRow(child);

  // ── 這一筆是哪一種（§12-2），由上往下第一個符合的 ──

  const bar = named.implicit ? null : wordLine(named.name);
  const english = subject === '英文';
  const word = bar !== null && !bar.near && english ? bar : null;
  if (bar && !word) {
    const without = !rows.length && named.id === null && !root.later;
    const code = without ? 'entry-note' : 'row-note';
    if (english) report(root, code, '「｜」右邊要有中文意思，這一行才會出「看英文想意思」');
    else if (subject === null && !bar.near) report(root, code, '這一行像英文單字，但這一篇的屬性沒有寫「科目: 英文」，所以不出「看英文想意思」');
  }
  const kind: EntryKind = word ? 'word' : choiceRows.some(row => row.compare) ? 'compare' : rows.some(row => row.word !== null && row.word in PARTS) ? 'word' : rows.some(row => row.word === '接句') ? 'couplet' : 'general';

  // ── 選項（§12-5） ──

  function readChoices(node: Item, body: string): Choices | string {
    if (node.text.includes('\n') || node.children.some(child => !isData(child.text))) return '選項要寫在同一行，用 ;; 隔開';
    const texts = splitChoices(body), keys = texts.map(optionKey), values = texts.map(compareValue);
    if (texts.length < 2) return '至少要兩個，用 ;; 隔開';
    if (keys.some(key => key === null)) return '有一個是空的，或還留著 **、==、%%';
    // 寫的字和鍵各看一次：鍵會去掉粗體與看不見的字元，去掉之後才連成的 `::`、`;;` 也不能進紀錄。
    const forbidden = forbiddenOption(texts) ?? forbiddenOption(keys as string[]);
    if (forbidden) return '的' + forbidden;
    if (new Set(values).size < values.length) return '有重複的';
    return { texts, keys: keys as string[], values: values as string[], group: JSON.stringify([...values].sort()) };
  }
  let choices: Choices | null = null;
  if (kind === 'word' || kind === 'couplet') {
    for (const { node, compare } of choiceRows) ignored(node, compare ? '單字底下不寫「比較」，這一行不採用；要比較的另外寫成一筆' : '這一種的題目不用同一層的「選項」，這一行不採用');
  } else if (choiceRows.length > 1) {
    stop(choiceRows[1].node, '同一筆只能有一行「選項」或「比較」，整筆先不出');
  } else if (choiceRows.length) {
    const read = readChoices(choiceRows[0].node, choiceRows[0].body);
    if (typeof read === 'string') stop(choiceRows[0].node, `「${kind === 'compare' ? '比較' : '選項'}」這一行${read}，整筆先不出`);
    else choices = read;
  }

  // ── 每一題算哪一份、出成哪一種 ──

  const questions: ReadQuestion[] = [];
  /** 答案是哪幾個選項；讀不成時回傳原因。 */
  function answersIn(answer: string, among: Choices, many: boolean): number[] | string {
    if (!many && hasSeparator(answer)) return '只能有一個答案';
    const items = many ? splitChoices(answer) : [withoutComments(answer).trim()];
    const found = items.map(item => { const value = compareValue(stripEmphasis(item, 'paired')); return value === null ? -1 : among.values.indexOf(value); });
    if (found.includes(-1)) return `答案「${items[found.indexOf(-1)]}」不在選項裡`;
    return new Set(found).size < found.length ? '答案寫了兩次一樣的' : found;
  }
  /** 剛好一個空格的一題（打字、點選）：`==答案==`，或 `::` 左邊最多一個 `＿＿`。挖空的換成 `＿＿`；讀不成時回傳原因。 */
  function oneBlank(row: Row): { question: string; answer: string } | string {
    if (row.colon >= 0) {
      if (row.stacked || row.answer.includes('\n')) return '答案要寫在同一行';
      return countBlanks(row.question) > 1 ? '只能有一個空格' : { question: row.question, answer: row.answer };
    }
    if (row.blanks.length !== 1) return '只能有一個空格';
    const [{ start, end }] = row.blanks;
    return { question: row.body.slice(0, start) + '＿＿' + row.body.slice(end), answer: row.body.slice(start + 2, end - 2).trim() };
  }
  const qa = (row: Row, { question, answer }: { question: string; answer: string }, typed: readonly string[] | null): Prompt => ({ kind: 'qa', line: row.node.line, question, answer, extras: row.extras, typed, fingerprint: row.print });
  const flip = (row: Row): Prompt => row.colon >= 0 ? qa(row, row, null) : { kind: 'cloze', line: row.node.line, text: row.body, blanks: row.blanks, extras: row.extras, fingerprint: row.print };
  const accept = (row: Row, part: string, style: Style, prompt: Prompt): void => { questions.push({ part, word: row.word !== null && row.word in PARTS ? row.word as PartWord : null, line: row.node.line, prompt, style }); };

  /** 照自己這一題的選項、或同一層的選項點選；沒有選項就翻面。 */
  function pickOrFlip(row: Row, part: string, shared: Choices | null): void {
    let among = shared;
    if (row.own.length > 1) { wrong(row.own[1].node, '同一題底下只能有一行「選項」，這一題先不出'); return; }
    if (row.own.length) {
      const read = readChoices(row.own[0].node, row.own[0].body);
      if (typeof read === 'string') { wrong(row.own[0].node, `「選項」這一行${read}，這一題先不出`); return; }
      among = read;
    }
    if (!among) { accept(row, part, { id: 'flip' }, flip(row)); return; }
    const read = oneBlank(row);
    if (typeof read === 'string') { wrong(row.node, `有選項的題目${read}`); return; }
    const answers = answersIn(read.answer, among, true);
    if (typeof answers === 'string') { wrong(row.node, answers); return; }
    accept(row, part, { id: 'single', choices: among, answers }, qa(row, read, null));
  }
  function typedQuestion(row: Row, part: string): void {
    const read = oneBlank(row);
    if (typeof read === 'string') { wrong(row.node, `打字的題目${read}`); return; }
    if (hasSeparator(read.answer)) { wrong(row.node, '打字的題目不能用 ;;；好幾種說法都算對時，用一條直線 | 隔開'); return; }
    const { typed, problem } = typedAnswer(read.answer, row.word ?? '打字');
    if (problem) { wrong(row.node, problem.message, problem.code); return; }
    if (part && !word && !HAN.test(read.question)) report(row.node, 'row-note', '這一行沒有中文，畫面上看不出要寫哪個字；在後面補上中文意思');
    accept(row, part, { id: 'typing' }, qa(row, read, typed));
  }

  /** 一聯詩（§12-3）：剛好一個空格，而且只有一邊有字；字在後面是上句。 */
  const lineOf = (row: Row): 1 | 2 | null => {
    if (row.word !== '接句' || row.colon >= 0 || row.blanks.length !== 1) return null;
    const spoken = (part: string): boolean => /[\p{L}\p{N}]/u.test(part);
    const before = spoken(row.body.slice(0, row.blanks[0].start)), after = spoken(row.body.slice(row.blanks[0].end));
    return before === after ? null : after ? 1 : 2;
  };
  const poemWords = (row: Row): string => row.body.replace(/[^\p{L}\p{N}]/gu, '');

  function readRow(row: Row): void {
    const { node } = row;
    if (row.colon < 0 && !row.blanks.length) { wrong(node, `「${row.word ?? ''}」這一行沒有答案：寫成 ==答案==，或「題目 :: 答案」`, 'missing-answer'); return; }
    if (row.colon >= 0 && !row.question) { wrong(node, '這一題 :: 的左邊沒有題目', 'empty-question'); return; }
    if (row.colon >= 0 && !row.answer.trim()) { wrong(node, '這一題 :: 的右邊沒有答案', 'missing-answer'); return; }
    if (row.linked && kind !== 'general') { wrong(node, '單字、比較與一聯詩的連結底下不放題目：看不出算哪一份'); return; }
    // 選項寫在不用選項的題目底下：那一行不採用，題目照原本的樣子出（§12-5）。
    if (row.own.length && (kind === 'compare' || (row.word !== null && row.word !== '讀音'))) {
      for (const { node: at } of row.own) ignored(at, kind === 'compare' ? '比較的題目底下不寫「選項」，這一行不採用' : `「${row.word ?? ''}」的題目底下不寫「選項」，這一行不採用`);
      row.own = [];
    }
    if (kind === 'word') {
      if (row.word !== null && !(row.word in PARTS)) { wrong(node, `「${row.word}」的題目不放在字詞這一筆，看不出算哪一份；另外寫成一筆`); return; }
      if (row.word === null) { const meant = likelyWord(row.node.text); wrong(node, `看不出這一題算哪一份${meant ? `；是不是要寫「${meant}」` : '，前面要寫「拼字：」「字形：」這類開頭詞'}`); return; }
      const part = row.word as PartWord, suffix = '.' + PARTS[part];
      if (part === '字形' || part === '讀音' || part === '字義') pickOrFlip(row, suffix, null);
      else typedQuestion(row, suffix);
      return;
    }
    if (kind === 'compare') {
      if (row.word !== null) { wrong(node, `比較的題目前面不寫「${row.word}」`); return; }
      if (!choices) return;
      const read = oneBlank(row);
      if (typeof read === 'string') { wrong(node, `比較的題目${read}`); return; }
      const answers = answersIn(read.answer, choices, false);
      if (typeof answers === 'string') { wrong(node, `比較的題目${answers}`); return; }
      const question = countBlanks(read.question) ? read.question : read.question + ' ＿＿';
      accept(row, ':' + choices.keys[answers[0]], { id: 'group', choices, at: answers[0] }, qa(row, { question, answer: read.answer }, null));
      return;
    }
    if (kind === 'couplet') {
      const index = lineOf(row);
      if (index === null) wrong(node, '一聯詩寫成「接句：白日依山盡，==黃河入海流==。」：前面寫「接句」，只挖一句，另一句留著');
      else if (questions.some(each => each.style.id === 'couplet' && each.style.index === index)) wrong(node, '上句、下句各只能有一題');
      else accept(row, '.' + String(index), { id: 'couplet', index }, flip(row));
      return;
    }
    if (row.word === '打字') { typedQuestion(row, ''); return; }
    if (row.word === '排序' || row.word === '全詩') {
      const prompt = flip(row);
      if (row.word === '全詩' ? !poemOf('', prompt, []) : !sentenceOf('', [prompt], english).sentence) { wrong(node, `「${row.word}」要在一行裡挖兩格以上，每一格是純文字：==甲==、==乙==`); return; }
      accept(row, '', { id: row.word === '全詩' ? 'poem' : 'sentence' }, prompt);
      return;
    }
    const meant = likelyWord(node.text);
    if (meant) report(node, 'row-note', `是不是要寫「${meant}」？現在當成沒有開頭詞的題目`);
    pickOrFlip(row, '', choices);
  }

  const wordPrint = word ? fingerprint(word.left, word.right) : null;
  if (named.problem === 'misplaced-id') report(root, named.problem, 'ID 跑到名稱中間；照樣認得，存檔時移回行尾');
  if (named.problem === 'ambiguous-id') { stopped = true; report(root, named.problem, '名稱那一行有兩個以上的 ID，先不出題，等家長選要用哪一個', 'error'); }
  if (lostName) stop(root, '少縮了一層：這一行要放在某一筆底下；要自成一筆，就在上面寫一行名稱');
  if (!stopped) {
    if (word) questions.push({ part: '.read', word: null, line: root.line, prompt: { kind: 'qa', line: root.line, question: word.left, answer: word.right, extras: [], typed: null, fingerprint: wordPrint! }, style: { id: 'flip' } });
    rows.forEach(readRow);
    // 兩行要是同一聯（§12-4）：不是的兩題都不出，其中一行挖壞了也比：分不出它原本是不是這一聯。
    const verses = rows.filter(row => kind === 'couplet' && row.word === '接句');
    if (new Set(verses.map(poemWords)).size > 1) {
      for (const row of verses) if (lineOf(row) !== null) wrong(row.node, '兩行接句不是同一聯：去掉 == 與標點之後，要一字不差');
      questions.length = 0;
    }
  }

  // 有題目才是知識點；英文單字那一行、「以後再做」底下的、名稱後面有 ID 的，沒有題目也是（§12-2、§12-9）。
  if (!rows.length && !word && !root.later && named.id === null && !named.candidates) return { point: null, problems, layout: reader.layout };
  // `為什麼` 放最上面，其他照筆記的順序（§12-4）。
  const shared = [...notes.filter(note => note.startsWith('為什麼：')), ...notes.filter(note => !note.startsWith('為什麼：'))];
  const info: EntryInfo = { id: named.id, name: named.name, line: root.line, implicit: named.implicit, section: root.section, sectionIndex: root.sectionIndex, fields, shared, left: bar?.left ?? named.name, english };
  const faces = facesOf(info, questions, problem => { problems.push({ ...problem, targetLine: root.line }); });
  return {
    point: {
      id: named.id, ...(named.candidates ? { idCandidates: named.candidates } : {}), line: root.line, name: named.name, implicit: named.implicit, fields, ok: !stopped, ...(lostName ? { noId: true as const } : named.id === null && !named.candidates && (named.implicit || top.kind !== null) ? { loose: true as const } : {}),
      prints: [...(wordPrint === null ? [] : [wordPrint]), ...rows.map(row => row.print)], faces,
    },
    problems, layout: reader.layout,
  };
}
