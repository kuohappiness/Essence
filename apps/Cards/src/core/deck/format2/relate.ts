import { settleTargets } from '../question-types.ts';
import type { Carry, Deck, Place, Point, Problem, Target } from '../types.ts';
import { facesOf } from './faces.ts';
import type { ReadQuestion } from './faces.ts';
import { frontOf } from './front.ts';
import { judgeRows } from './judge.ts';
import type { Report } from './rows.ts';

// 要看整個 vault 才知道的（syntax.md §12-6、§12-8）：`沿用` 的題目併進原來那一筆；同一個字有好幾個意思時，看英文想意思的正面改放例句。
// 交進來的卡組已經拿掉待處理、重複 ID 與需要新版的；改過的卡組是複製的，交進來的不動（parse 的結果 state 會一直用）。
// 這裡之後不能再用行號找目標：搬到沿用那一篇的，行號是沿用那一行。

interface Entry { path: string; deck: Deck }
/** 一項採用的 `沿用`：題目已經照原來那一筆判斷好。 */
interface Placed { entry: Entry; carry: Carry; questions: readonly ReadQuestion[] }

const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

/** order 是兩篇單元的先後（年級學期、編號），平手比路徑、行。problems 照路徑分，行號是寫錯的那一篇的；回傳的卡組也加上了。 */
export function relate<T extends Entry>(decks: T[], order: (a: Deck, b: Deck) => number): { decks: T[]; problems: ReadonlyMap<string, readonly Problem[]> } {
  const problems = new Map<string, Problem[]>();
  if (!decks.some(({ deck }) => deck.props.format === 2)) return { decks, problems };
  const add = (path: string, problem: Problem): void => {
    const list = problems.get(path);
    if (list) list.push(problem); else problems.set(path, [problem]);
  };

  /** 每個 ID 是哪一筆；兩筆以上用同一個的是 null。 */
  const owners = new Map<string, { entry: T; point: Point } | null>();
  for (const entry of decks) for (const point of entry.deck.points) {
    if (point.id !== null) owners.set(point.id, owners.has(point.id) ? null : { entry, point });
  }

  const placed = new Map<Point, Placed[]>();
  for (const entry of decks) for (const carry of entry.deck.carries ?? []) {
    if (!carry.ok) continue;
    const report: Report = (at, code, message, level = 'hint') => { add(entry.path, { line: at.line, targetLine: carry.line, level, code, message }); };
    const owner = owners.get(carry.id), waiting = waitingFor(carry, owner);
    if (waiting !== null) { report(carry, 'carry-waiting', waiting + '；底下的題目先不出，好了會自動恢復', 'error'); continue; }
    const { entry: origin, point: { source } } = owner!;
    if ((origin.deck.props.subject ?? '').trim() !== (entry.deck.props.subject ?? '').trim()) {
      report(carry, 'entry-invalid', '原來那一筆是別科的，底下的題目不出；跨科用「同一個道理」連過去', 'error');
      continue;
    }
    if (source!.context.kind === 'couplet') for (const row of carry.rows) report(row, 'question-invalid', '一聯詩不能沿用題目，這一題不出', 'error');
    const questions = source!.context.kind === 'couplet' ? [] : judgeRows(carry.rows, source!.context, report);
    // 展開時才看得出的提示（句子排序的另一種排法），記在這一篇；展開的結果不用。
    facesOf(source!.info, questions, problem => { report(problem, problem.code, problem.message, problem.level); });
    const list = placed.get(owner!.point), item = { entry, carry, questions };
    if (list) list.push(item); else placed.set(owner!.point, [item]);
  }

  /** 換過的知識點、搬走的、搬進來的。 */
  const changed = new Map<Point, Point>(), moved = new Set<Point>(), arrived = new Map<string, Point[]>();
  const byUnit = (a: Placed, b: Placed): number => order(a.entry.deck, b.entry.deck) || compareText(a.entry.path, b.entry.path) || a.carry.line - b.carry.line;
  for (const { entry, point } of [...owners.values()].filter(owner => owner !== null)) {
    const { source } = point, active = (placed.get(point) ?? []).filter(each => each.entry.deck.props.status === 'active').sort(byUnit);
    if (!source || !active.length) continue;
    const paused = entry.deck.props.status !== 'active', home = paused ? active[0].entry : entry;
    // 原來那一篇暫停：搬到第一個啟用的沿用處，只出沿用處自己寫的那幾題；一題都沒有就照舊停著。
    if (paused && active.every(each => !each.questions.length)) continue;
    const homes = new Map<string, Place>();
    for (const { entry: { path }, carry } of active) if (path !== home.path && !homes.has(path)) homes.set(path, { path, line: carry.line, sources: carry.sources });
    const carried = active.flatMap(({ entry: { path }, carry, questions }, at): ReadQuestion[] => paused && at === 0 ? [...questions] : questions.map(question => ({ ...question, prompt: { ...question.prompt, from: { path, line: carry.line, sources: carry.sources } } })));
    const info = { ...source.info, homes: [...homes.values()], ...(paused ? { line: active[0].carry.line, fields: { ...source.info.fields, sources: [...active[0].carry.sources] } } : {}) };
    const next: Point = { ...point, line: info.line, fields: info.fields, faces: facesOf(info, paused ? carried : [...source.questions, ...carried], () => {}) };
    if (!paused) { changed.set(point, next); continue; }
    moved.add(point);
    const list = arrived.get(home.path);
    if (list) list.push(next); else arrived.set(home.path, [next]);
  }

  // 看英文想意思的正面（§12-6）：名稱有括號，或讀到的格式 2 卡組（草稿、暫停的也算）裡有另一筆是同一個字。
  const meanings = new Map<string, number>();
  const readings = decks.filter(({ deck }) => deck.props.format === 2).flatMap(({ path, deck }) => deck.points.map(point => ({ path, point, word: point.faces.find(face => face.direction === 'en-zh')?.word })));
  for (const { word } of readings) if (word) meanings.set(word.base, (meanings.get(word.base) ?? 0) + 1);
  for (const { path, point, word } of readings) {
    if (!word || (word.exact === word.base && meanings.get(word.base) === 1)) continue;
    const { text, example } = frontOf(point.source!.info);
    if (!example) add(path, { line: point.line, targetLine: point.line, level: 'hint', code: 'row-note', message: '這個字有好幾個意思，正面要放例句才分得出是哪一個：補一行「例句：」，寫英文的句子' });
    const now = changed.get(point) ?? point;
    changed.set(point, { ...now, faces: now.faces.map(face => face.direction === 'en-zh' ? { ...face, prompts: face.prompts.map(prompt => prompt.kind === 'qa' ? { ...prompt, front: text } : prompt) } : face) });
  }

  return {
    problems,
    decks: decks.map((given): T => {
      const found = problems.get(given.path), entry = found ? { ...given, deck: { ...given.deck, problems: [...given.deck.problems, ...found] } } : given;
      const { points, props } = entry.deck, extra = arrived.get(entry.path) ?? [];
      if (!extra.length && !points.some(point => changed.has(point) || moved.has(point))) return entry;
      const kept = points.filter(point => !moved.has(point)).map(point => changed.get(point) ?? point);
      // 整篇讀完才知道的（一列可以放好幾個、句首的大小寫）照併好的題目再算一次，所以每一份都先複製。
      const next = [...kept, ...extra].sort((a, b) => a.line - b.line).map(point => ({ ...point, faces: point.faces.map(copyOf) }));
      const targets = next.flatMap(point => point.faces);
      settleTargets(targets, props.subject?.trim() === '英文');
      return { ...entry, deck: { ...entry.deck, points: next, targets } };
    }),
  };
}

/**
 * 預覽要的這一篇（tasks/format-2-reader.md §5 PR 5）：`沿用` 底下的題目也要看得到，別篇的題目不要。做法是只當這一篇在啟用（草稿也看得到）、
 * 別篇都暫停：原來那一筆就只剩這裡寫的題目，搬到這一篇。decks 是讀得懂的卡組。
 */
export function previewDeck<T extends Entry>(path: string, deck: Deck, decks: readonly T[], order: (a: Deck, b: Deck) => number): Deck {
  if (deck.props.format !== 2) return deck;
  const as = (each: Deck, status: 'active' | 'paused'): Deck => ({ ...each, props: { ...each.props, status } });
  const others = decks.filter(each => each.path !== path).map((each): Entry => ({ path: each.path, deck: each.deck.props.status === 'active' ? as(each.deck, 'paused') : each.deck }));
  return { ...relate([{ path, deck: as(deck, 'active') }, ...others], order).decks[0].deck, props: deck.props };
}

const copyOf = (target: Target): Target => ({ ...target, ...(target.variants ? { variants: target.variants.map(copyOf) } : {}) });

/** 原來那一筆現在能不能沿用；不能的回傳原因（§12-8 的表：標待確認）。 */
function waitingFor(carry: Carry, owner: { entry: Entry; point: Point } | null | undefined): string | null {
  if (!carry.id) return '「沿用」要連到原來那一筆，寫成 [[檔名#^編號|名稱]]';
  if (!owner) return '找不到原來那一筆，或它的編號有兩筆在用';
  if (!owner.point.source) return '原來那一筆在舊格式的卡組，還不能沿用';
  if (owner.entry.deck.props.status === 'draft') return '原來那一篇還是草稿';
  return owner.point.ok ? null : '原來那一筆寫法有問題，要先改好';
}
