import { readEntryName } from '../entry-name.ts';
import { createFieldReader, defaultFields } from '../fields.ts';
import { fingerprint } from '../fingerprint.ts';
import { listTree, stripId } from '../markdown.ts';
import type { Item, Line } from '../markdown.ts';
import type { Carry, DeckProps, Point, Problem, TargetLayout } from '../types.ts';
import { isCarry, readCarry } from './carry.ts';
import { facesOf } from './faces.ts';
import type { Choices, EntryInfo, ReadQuestion } from './faces.ts';
import { judgeRows, readChoices } from './judge.ts';
import type { EntryContext, EntryKind } from './judge.ts';
import { hasHan, meaningOf, openingOf, PARTS } from './lines.ts';
import { collectRows, FIELDS } from './rows.ts';

// 讀格式 2 的一篇（syntax.md §12）：清單最上層的一項是一筆。先收每一行是什麼，再看這一筆是哪一種、每一題算哪一份，寫錯的標出來。
// 鍵只看這一題自己（§12-3）：看不出來的不放進 faces，不猜。

const LATIN = /[A-Za-z]/;

/**
 * 英文單字那一行（§12-2）：第一個 `｜` 左邊有英文字母、去掉最後的括號之後沒有中文，右邊有中文；整行沒有 `｜` 時才看半形 `|`。連結裡的不算。
 * 樣子對、少了一個條件時回傳 near，給提示用。
 */
function wordLine(name: string): { left: string; right: string; near: boolean } | null {
  const shown = name.replace(/\[\[[^\]\n]*\]\]/g, part => '\0'.repeat(part.length));
  const at = shown.includes('｜') ? shown.indexOf('｜') : shown.indexOf('|');
  if (at < 0) return null;
  const left = name.slice(0, at).trim(), right = name.slice(at + 1).trim();
  if (!LATIN.test(left) || hasHan(left.replace(/[（(][^（）()]*[）)]\s*$/, ''))) return null;
  return { left, right, near: !hasHan(right) };
}

export function readFormat2(lines: readonly Line[], start: number, props: DeckProps, options: { subject: string | null; problems: Problem[]; layouts: Map<number, TargetLayout> | null }): { points: Point[]; carries: Carry[] } {
  const points: Point[] = [], carries: Carry[] = [], seenIds = new Set<string>();
  for (const root of listTree(lines as Line[], start)) {
    if (isCarry(root)) { carries.push(readCarry(lines, root, props, options)); continue; }
    const entry = readEntry(lines, root, options.subject, props.selfPaced === true);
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
  return { points, carries };
}

function readEntry(lines: readonly Line[], root: Item, subject: string | null, selfPaced: boolean): { point: Point | null; problems: Problem[]; layout: ReturnType<typeof createFieldReader>['layout'] } {
  const named = readEntryName(root);
  const fields = defaultFields(), problems: Problem[] = [];
  const report = (at: { line: number }, code: Problem['code'], message: string, level: Problem['level'] = 'hint', columns?: Problem['columns']): void => {
    problems.push({ line: at.line, targetLine: root.line, level, code, message, ...(columns ? { columns } : {}) });
  };
  const reader = createFieldReader(fields, report, { rules: FIELDS });
  let stopped = false;
  /** 整筆不出（§12「標錯誤」）；ID 照補、照占用。 */
  const stop = (at: { line: number }, message: string): void => { stopped = true; report(at, 'entry-invalid', message, 'error'); };
  const { rows, choices: choiceRows, notes } = collectRows(lines, root, named.implicit, { report, stop });

  const top = openingOf(stripId(root.text).text);
  /** 少縮了一層：開頭是表上的詞、又有答案（§12-2）。不補名稱與 ID，不然會變成新的一筆。 */
  const lostName = named.implicit && top.kind !== null;
  for (const child of root.children) reader.read(child);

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

  let choices: Choices | null = null;
  if (kind === 'word' || kind === 'couplet') {
    for (const row of choiceRows) report(row, 'row-ignored', row.compare ? '單字底下不寫「比較」，這一行不採用；要比較的另外寫成一筆' : '這一種的題目不用同一層的「選項」，這一行不採用', 'error');
  } else if (choiceRows.length > 1) {
    stop(choiceRows[1], '同一筆只能有一行「選項」或「比較」，整筆先不出');
  } else if (choiceRows.length) {
    const read = readChoices(choiceRows[0]);
    if (typeof read === 'string') stop(choiceRows[0], `「${kind === 'compare' ? '比較' : '選項'}」這一行${read}，整筆先不出`);
    else choices = read;
  }

  const wordPrint = word ? fingerprint(word.left, word.right) : null;
  if (named.problem === 'misplaced-id') report(root, named.problem, 'ID 跑到名稱中間；照樣認得，存檔時移回行尾');
  if (named.problem === 'ambiguous-id') { stopped = true; report(root, named.problem, '名稱那一行有兩個以上的 ID，先不出題，等家長選要用哪一個', 'error'); }
  if (lostName) stop(root, '少縮了一層：這一行要放在某一筆底下；要自成一筆，就在上面寫一行名稱');
  const context: EntryContext = { kind, choices, meaning: bar && !bar.near ? meaningOf(bar.right) : null, english };
  const questions: ReadQuestion[] = [];
  if (!stopped) {
    if (word) questions.push({ part: '.read', word: null, prompt: { kind: 'qa', line: root.line, question: word.left, answer: word.right, extras: [], typed: null, fingerprint: wordPrint! }, style: { id: 'flip' } });
    questions.push(...judgeRows(rows, context, report));
  }

  // 有題目才是知識點；英文單字那一行、「以後再做」底下的、名稱後面有 ID 的，沒有題目也是（§12-2、§12-9）。
  if (!rows.length && !word && !root.later && named.id === null && !named.candidates) return { point: null, problems, layout: reader.layout };
  const info: EntryInfo = { id: named.id, name: named.name, line: root.line, implicit: named.implicit, section: root.section, sectionIndex: root.sectionIndex, fields, shared: notes, left: bar?.left ?? named.name, english, chinese: subject === '國語', selfPaced };
  const faces = facesOf(info, questions, problem => { problems.push({ ...problem, targetLine: root.line }); });
  return {
    point: {
      id: named.id, ...(named.candidates ? { idCandidates: named.candidates } : {}), line: root.line, name: named.name, implicit: named.implicit, fields, ok: !stopped, ...(lostName ? { noId: true as const } : named.id === null && !named.candidates && (named.implicit || top.kind !== null) ? { loose: true as const } : {}),
      prints: [...(wordPrint === null ? [] : [wordPrint]), ...rows.map(row => row.print)], faces, source: { info, context, questions },
    },
    problems, layout: reader.layout,
  };
}
