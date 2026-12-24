import { linesOf, listTree, readProperties, readSourceParts, refsOf, SOURCE_PROBLEM_ORDER, SOURCE_PROBLEM_TEXT, sourceHolders } from '../deck/index.ts';
import type { Deck } from '../deck/index.ts';
import { languageStats } from './language.ts';

// 格式 2 草稿的檢查（tasks/english-cards-v2.md PR 3）：退回一次與檢視畫面看同一份。寫法對不對由讀卡組的程式判斷，這裡只補它看不出來的；
// 不為小情境加檢查，同一種毛病在兩課都出現才加。舊格式的在 check.ts。

/** 草稿的一個問題：line 從 0 算；entry 是哪一筆的名稱，不屬於哪一筆是 null。wrong 是有東西不出題或不見了，其他只是提醒。 */
export interface NoteIssue { line: number; entry: string | null; wrong: boolean; message: string }

/**
 * text 是一篇草稿（有屬性區），deck 是照整個 vault 讀的這一篇（state 的 preview：`沿用` 的題目照原來那一筆判斷過）。
 * known 是整個 vault 有的 ID：給了才看連結連不連得到（還沒存的草稿不給，名稱還沒換成 ID）。
 */
export function checkNotes(text: string, deck: Deck, known?: ReadonlySet<string>): NoteIssue[] {
  const lines = linesOf(text), start = readProperties(lines).start, roots = listTree(lines, start);
  const holders = sourceHolders(deck), refs = refsOf(text), carried = new Set(refs.filter(ref => ref.carry).map(({ line }) => line));
  const issues: NoteIssue[] = [];
  const rootAt = (line: number): typeof roots[number] | undefined => roots.find(root => root.line <= line && line < root.end);
  const nameAt = (line: number): string | null => {
    const root = rootAt(line);
    return root ? holders.find(each => each.line === root.line)?.name ?? root.text.split('\n')[0] : null;
  };
  const add = (line: number, wrong: boolean, message: string): void => { issues.push({ line, entry: nameAt(line), wrong, message }); };

  for (const { line, level, message } of deck.problems) add(line, level === 'error', message);
  if (known) for (const { line, carry, id, body } of refs) if (!carry && !known.has(id) && !deck.points.some(point => point.id === id)) add(line, false, `「${body.trim()}」連不到那一筆；打 [[ 選原來那一筆，或把這一行刪掉`);
  // 寫了 ID、題目卻刪光的也算；「以後再做」底下的本來就沒有題目。
  const points = new Set(deck.points.filter(({ faces, ok }) => faces.length > 0 || !ok).map(({ line }) => line));
  for (const { line, later } of roots) if (!later && !points.has(line) && !carried.has(line) && !deck.problems.some(problem => problem.line === line)) add(line, true, '這一筆沒有題目');
  if (!roots.length) add(start, true, '這一篇沒有任何一筆');

  // 不在任何一筆底下的字：清單符號或縮排跑掉的，讀的時候會整行不見。標題、引言框、程式碼區塊與分隔線不算。
  let fenced = false;
  for (let i = start; i < lines.length; i++) {
    const raw = lines[i].raw, shown = raw.trim();
    if (!shown || shown.startsWith('>') || rootAt(i)) continue;
    if (/^(?:`{3,}|~{3,})/.test(shown)) { fenced = !fenced; continue; }
    if (!fenced && !/^#{1,6}\s/.test(shown) && !/^(?:[-*_][ \t]*){3,}$/.test(shown)) add(i, true, '這一行不在任何一筆底下，不會出題');
  }

  for (const { line, fields } of holders) for (const { items } of readSourceParts(fields.sources, deck.props)) {
    const problem = SOURCE_PROBLEM_ORDER.find(each => items.some(item => item.problem === each));
    if (problem) add(line, false, `出處「${items.map(item => item.text).join('、')}」：${SOURCE_PROBLEM_TEXT[problem]}`);
  }
  for (const [line, { raw }] of lines.entries()) {
    if (line < start) continue;
    if (/!\[\[[^\]]*\]\]/.test(raw)) add(line, false, '附件沒有圖檔，這張圖不會顯示');
    const { simplified, terms } = languageStats(raw), found = Object.entries(terms).flatMap(([term, count]) => count ? [term] : []);
    if (simplified) add(line, false, '有簡體字');
    if (found.length) add(line, false, `有中國用語：${found.join('、')}`);
  }
  return issues.sort((a, b) => a.line - b.line);
}
