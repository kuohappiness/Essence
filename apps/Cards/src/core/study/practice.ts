import type { Target } from '../deck/index.ts';
import { cardGroupKey, cardOf, choiceCardOf, pickCardOf, singleCardKey, singleCardOf } from './compose.ts';
import { dueAt, recall, replay } from './fsrs.ts';
import { retiredTo } from './self.ts';
import { pointOf } from './keys.ts';
import { compareNote, compareText, firstAtOrAfter, retentionOf } from './shared.ts';
import { choosePrompt, joins, variantOf, wrong } from './session.ts';
import { firstOf, shownFor, shownWith } from './shown.ts';
import { dayOf, dayStart } from './time.ts';
import type { PickMate } from './compose.ts';
import type { DeckEntry, Memory, MemoryColor, Next, Past, ReviewEntry, Slot, TodayInput } from './types.ts';

// 全部卡的一輪（D-097、D-146、D-163 第 4 點）：依目標集合選卡（D-142 原則 5）。Today.slots 只有今天會出的目標，所以不能借 more。
// 一輪從 since 算：從頭練是按下去的時間，今天稍早答過的這一輪照樣出；接著做（D-269）是今天的界線，今天答對過的不再出；since 之後的作答裡最後一次是記住了或太簡單的算完成；答錯照 D-062 的時間再出。

const IMPORTANCE = { high: 0, medium: 1, low: 2 } as const;
/** 間隔超過這麼多天算很熟（D-062）。 */
const WELL_KNOWN_DAYS = 21;
/** 成對的兩張之間至少答過幾個不同的其他目標（D-189 第 1 點）。試作值，用 L3 的雙向單字、短卡組與一首絕句試過再定。 */
const PAIR_SPACING = 10;

interface Item { id: string; path: string; entry: DeckEntry; target: Target }
/** 配對與初學順序只看這幾項：全部卡的 Item 與每日的份都有。 */
interface Placed { id: string; path: string; target: Target }
type Partner<T extends Placed> = (item: Placed) => T | undefined;

/**
 * 接句卡配對用的位置：同一篇、同一個詩名小標題（照第幾個標題）、第幾句；沒有詩名或編號時 null。index 給了就換成那一句。
 * 格式 2 一筆是一聯（鍵有後面那一段，syntax.md §12-3），看同一筆的上句、下句。
 */
export function coupletKey(item: Placed, index?: number): string | null {
  const { kind, sectionIndex } = item.target;
  const couplet = kind?.id === 'couplet' ? kind.couplet : undefined;
  if (!couplet || couplet.index === null) return null;
  const point = pointOf(item.id);
  if (point !== item.id) return JSON.stringify([item.path, point, index ?? couplet.index]);
  if (couplet.title === null) return null;
  return JSON.stringify([item.path, sectionIndex, index ?? couplet.index]);
}

/**
 * 給一張卡，找它的對方（D-189 第 1 點）。english：英文的兩個方向，同一篇、同一個字（word.exact，和背單字同一個鍵）、方向相反，各方向取前面的；
 * 每日的份照 D-069，不傳。接句卡（D-185 第 8 點）：同一篇、同一個詩名小標題（照第幾個標題，同名的兩首分得開，L2 R1），第 2k−1 句和第 2k 句；
 * 缺一邊、編號重複或沒有詩名時不配對。items 是找對方的範圍，可以比要選的卡多（每日的份從整篇找，L2 R3）。
 */
export function partners<T extends Placed>(items: readonly T[], english: boolean): Partner<T> {
  const keyOf = (item: Placed, side: string | number): string => JSON.stringify([item.path, item.target.word?.exact, side]);
  const sides = new Map<string, T>();
  const lines = new Map<string, T | null>();
  for (const item of items) {
    const { word, direction } = item.target;
    const line = coupletKey(item);
    if (line !== null) lines.set(line, lines.has(line) ? null : item);
    if (!english || !word || direction === null) continue;
    const key = keyOf(item, direction);
    if (!sides.has(key)) sides.set(key, item);
  }
  return item => {
    const { direction, kind } = item.target;
    const couplet = kind?.id === 'couplet' ? kind.couplet : undefined;
    if (couplet) {
      const line = coupletKey(item);
      if (line === null || couplet.index === null || !lines.get(line)) return undefined;
      return lines.get(coupletKey(item, couplet.index % 2 ? couplet.index + 1 : couplet.index - 1) ?? '') ?? undefined;
    }
    return !english || direction === null ? undefined : sides.get(keyOf(item, direction === 'en-zh' ? 'zh-en' : 'en-zh'));
  };
}

/**
 * 全詩順序卡的初學順序（D-189 第 1 點、tasks/couplet-cards.md §5）：新的排序卡，在 fresh 裡同一篇同一個小標題（照第幾個標題）還有新的接句卡時先拿掉，
 * 不拿來填間隔；那些接句卡都出過之後才回來。排序卡學過了照自己的到期時間。
 */
export function holdOrders<T extends Placed>(fresh: readonly T[], isNew: (item: T) => boolean): T[] {
  const poemOf = (item: T): string => JSON.stringify([item.path, item.target.sectionIndex]);
  const learning = new Set(fresh.filter(item => item.target.kind?.id === 'couplet' && item.target.sectionIndex !== undefined && isNew(item)).map(poemOf));
  return fresh.filter(item => !(item.target.kind?.id === 'order' && item.target.kind.order.style === 'poem' && item.target.sectionIndex !== undefined && isNew(item) && learning.has(poemOf(item))));
}

/** 目標集合在卡組裡的樣子，照輸入的順序；不在卡組裡的（改掉了、刪掉了）不算。 */
function itemsOf(input: TodayInput, ids: readonly string[]): Item[] {
  const wanted = new Set(ids);
  const items: Item[] = [];
  for (const entry of input.decks) {
    for (const target of entry.deck.targets) {
      if (target.id !== null && wanted.delete(target.id)) items.push({ id: target.id, path: entry.path, entry, target });
    }
  }
  return items;
}

/** since 之後的作答，不含錯題補強，依時間排；any 是有任何紀錄（含錯題補強）的目標。 */
function roundAnswers(reviews: readonly ReviewEntry[], since: number): { valid: Map<string, ReviewEntry[]>; any: Set<string> } {
  const valid = new Map<string, ReviewEntry[]>(), any = new Set<string>();
  for (let i = firstAtOrAfter(reviews, since); i < reviews.length; i++) {
    const entry = reviews[i];
    any.add(entry.lt);
    if (entry.src === 'mistake') continue;
    const list = valid.get(entry.lt);
    if (list) list.push(entry);
    else valid.set(entry.lt, [entry]);
  }
  return { valid, any };
}

/** since 之後每個目標最後一次作答之後，又答過幾個不同的目標；不算錯題補強（和 roundAnswers 的 valid 相同）。 */
export function answeredAfter(reviews: readonly ReviewEntry[], since: number): Map<string, number> {
  const after = new Map<string, number>();
  const first = firstAtOrAfter(reviews, since);
  for (let i = reviews.length - 1; i >= first; i--) {
    const { lt, src } = reviews[i];
    if (src !== 'mistake' && !after.has(lt)) after.set(lt, after.size);
  }
  return after;
}

/**
 * 成對的卡隔開（D-189 第 1 點）。ready 照到期時間、fresh 照這一輪的順序。apart 是對方最後一次作答之後答過幾個不同的其他目標，對方這一輪還沒答過是 null（沒有限制）。
 * 到時間的先、再來是新的，各自只看夠隔的。新的裡面先出對方這一輪還沒答過的，一對的第二張排在每一對的第一張之後：
 * 照筆記順序一夠隔就出的話，最後幾個字沒有別張可以隔開（tasks/quiz-practice.md §2 的 40 個字）。
 * 都不夠隔時，在本來會選的那一群裡挑隔最多的，一樣多照原順序；只剩同一對也直接出，不讓學生等。
 */
export function chooseSpaced<T>(ready: readonly T[], fresh: readonly T[], apart: (item: T) => number | null): T | undefined {
  const enough = (item: T): boolean => (apart(item) ?? PAIR_SPACING) >= PAIR_SPACING;
  const found = ready.find(enough) ?? fresh.find(item => apart(item) === null) ?? fresh.find(enough);
  if (found) return found;
  let farthest: T | undefined, most = -1;
  for (const item of ready.length ? ready : fresh) {
    const gap = apart(item) ?? 0;
    if (gap > most) { farthest = item; most = gap; }
  }
  return farthest;
}

/**
 * 剛才那張（D-266 第 2 點）：最後一筆作答（錯題補強不算）所在的那一張卡的目標。同一張卡的第二行起 with 是第一行的 t（tasks/question-type-seam.md §4），
 * 寫進去的時間差不到一秒，往前找一分鐘內的就夠。
 */
export function lastCard(reviews: readonly ReviewEntry[]): Set<string> {
  const ids = new Set<string>();
  let i = reviews.length - 1;
  while (i >= 0 && reviews[i].src === 'mistake') i--;
  const last = reviews.at(i);
  if (i < 0 || !last) return ids;
  const key = last.with ?? last.t;
  for (; i >= 0 && reviews[i].at >= last.at - 60_000; i--) {
    const entry = reviews[i];
    if (entry.src !== 'mistake' && (entry.with ?? entry.t) === key) ids.add(entry.lt);
  }
  return ids;
}

/**
 * 沒有到時間、也沒有新的卡時提早出哪一張（D-062、D-266 第 2 點）：等待中的照到時間排，先取出成卡時不會帶到剛才那張（lastCard）的目標的；
 * 只剩會帶到的時候取第一個，畫面（review/session.ts）看到 early 又帶到剛才那張，先問孩子要不要現在再試。
 * 會帶到：自己在剛才那張裡，或和剛才那張裡會被併回來的目標同一組（cardGroupKey）：提早出時答錯的同組目標會併進來（joins，L2 R1）。
 * lastGroup 給剛才那張的一個目標會被併回來時的組，不會是 null；看組卡實際找同組的範圍，不只看 waiting（單元的當日卡，L2 第二輪）。
 */
export function earlyPick<T>(waiting: readonly { item: T; at: number }[], idOf: (item: T) => string, groupOf: (item: T) => string | null, last: ReadonlySet<string>, lastGroup: (lt: string) => string | null): T | undefined {
  const sorted = [...waiting].sort((a, b) => a.at - b.at);
  const groups = new Set([...last].map(lastGroup));
  groups.delete(null);
  const again = (item: T): boolean => last.has(idOf(item)) || groups.has(groupOf(item));
  return (sorted.find(each => !again(each.item)) ?? sorted.at(0))?.item;
}

/** 對方最後一次作答之後答過幾個不同的其他目標；沒有對方、對方還沒答過是 null（chooseSpaced 的 apart）。 */
export function apartOf<T extends Placed>(partner: Partner<Placed>, after: ReadonlyMap<string, number>): (item: T) => number | null {
  return item => {
    const other = partner(item);
    const gap = other && after.get(other.id);
    if (gap === undefined) return null;
    // 自己不算「其他」：對方之後又答過這一張時少算一個。
    const own = after.get(item.id);
    return own !== undefined && own < gap ? gap - 1 : gap;
  };
}

/** 一輪的總數與完成數；答錯再出不增加總數，答對才算完成。 */
export function practiceProgress(input: TodayInput, ids: readonly string[], since: number): { done: number; total: number } {
  const { valid } = roundAnswers(input.history.reviews, since);
  const items = itemsOf(input, ids);
  return { done: items.filter(item => { const last = valid.get(item.id)?.at(-1); return last !== undefined && !wrong(last); }).length, total: items.length };
}

/**
 * 這一輪的順序：今天到期的（relearn、再照今天的份的排法）→ 還沒到期的（現在最容易忘的先）→ 新卡（筆記順序；跨篇照路徑）→
 * 今天答過、還沒到期的（現在最容易忘的先；D-097 的補充，中途關掉再開時不會先把剛答過的再答一遍）；
 * 雙向配對的兩個方向都出，英翻中排在中翻英前面。記憶看 since 之前的紀錄，所以這一輪答過之後順序不會變。
 */
function roundOrder(items: readonly Item[], memories: ReadonlyMap<string, Memory>, input: TodayInput, since: number, partner: Partner<Item>): Item[] {
  const day = dayOf(since, input.offset);
  const start = dayStart(day, input.offset), end = dayStart(day + 1, input.offset);
  const dueOf = (item: Item, memory: Memory): number => dueAt(memory, retentionOf(input, item.entry, item.target));
  const bucket = (item: Item): number => {
    const memory = memories.get(item.id);
    if (!memory) return 3;
    if (dueOf(item, memory) >= end) return memory.last.at >= start ? 4 : 2;
    return wrong(memory.last) && memory.last.src !== 'mistake' ? 0 : 1;
  };
  const compare = (a: Item, b: Item): number => {
    const group = bucket(a);
    const order = group - bucket(b);
    if (order) return order;
    const x = memories.get(a.id), y = memories.get(b.id);
    if (group === 0 && x && y) return dueOf(a, x) - dueOf(b, y) || compareText(a.id, b.id);
    if (group === 1 && x && y) return IMPORTANCE[a.target.fields.importance] - IMPORTANCE[b.target.fields.importance] || recall(x, start) - recall(y, start) || compareText(a.id, b.id);
    if ((group === 2 || group === 4) && x && y) return recall(x, since) - recall(y, since) || compareText(a.id, b.id);
    return compareText(a.path, b.path) || compareNote(a.target, b.target);
  };
  const ordered = [...items].sort(compare);
  // 同一篇裡同一個字的兩個方向：英翻中排到中翻英前面。
  for (const zh of ordered.filter(item => item.target.direction === 'zh-en')) {
    const en = partner(zh);
    if (!en || ordered.indexOf(en) < ordered.indexOf(zh)) continue;
    ordered.splice(ordered.indexOf(en), 1);
    ordered.splice(ordered.indexOf(zh), 0, en);
  }
  return ordered;
}

/** 這一份在這一輪以前的作答（不含錯題補強）：出題歷史、答對過沒有，與要提早出的沿用新題（today 是這一輪開始那一天的界線，那一天已經答過這一份的不提早）。 */
function pastOf(target: Target | undefined, prior: readonly ReviewEntry[], today: number): Past {
  const seen = shownWith(new Map(), prior), last = prior.at(-1);
  const correct = prior.some(entry => entry.r === 'good' || entry.r === 'easy');
  // 自己背、還沒會過的不提早（第 4 條）；今天的份那一邊由 notScheduled 擋。
  const early = target && last && last.at < today && (correct || !target.self);
  return { seen, correct, first: early ? firstOf(target, seen) : undefined };
}

/** 這一輪下一張：規則和今天的份一樣：到時間的先，再來是新的，沒有別張時提早出（early）；成對的卡隔開（chooseSpaced）。全部答對是 done。 */
export function practiceNext(input: TodayInput, ids: readonly string[], since: number): Next {
  const reviews = input.history.reviews;
  const whole = itemsOf(input, ids);
  const wanted = new Set(whole.map(item => item.id));
  const before = reviews.slice(0, firstAtOrAfter(reviews, since)).filter(entry => wanted.has(entry.lt));
  const priorOf = (id: string): ReviewEntry[] => before.filter(entry => entry.lt === id && entry.src !== 'mistake');
  // 混了好幾種題型的一份，這一輪從頭到尾出同一種：看這一輪以前的紀錄選。
  // 要不要提早看整份的題目，所以從 whole 找，不從選好題型的 items。
  const today = dayStart(dayOf(since, input.offset), input.offset);
  const pastFor = (id: string): Past => pastOf(whole.find(item => item.id === id)?.target, priorOf(id), today);
  const items = whole.map(item => item.target.variants ? { ...item, target: variantOf(item.target, pastFor(item.id)) } : item);
  const memories = replay(before);
  const { valid, any } = roundAnswers(reviews, since);
  // 再出的時間看到現在為止全部的作答（含這一輪），和今天的份相同。
  const latest = replay(reviews.filter(entry => wanted.has(entry.lt)));
  const partner = partners(items, true);
  const ready: { item: Item; at: number }[] = [];
  const waiting: { item: Item; at: number }[] = [];
  const fresh: Item[] = [];
  for (const item of roundOrder(items, memories, input, since, partner)) {
    const entries = valid.get(item.id);
    if (!entries) { fresh.push(item); continue; }
    if (!wrong(entries.at(-1))) continue;
    const memory = latest.get(item.id);
    const at = memory ? dueAt(memory, retentionOf(input, item.entry, item.target)) : input.now;
    if (at <= input.now) ready.push({ item, at });
    else waiting.push({ item, at });
  }
  const apart = apartOf(partner, answeredAfter(reviews, since));
  const item = chooseSpaced(ready.sort((a, b) => a.at - b.at).map(each => each.item), holdOrders(fresh, each => !memories.has(each.id)), apart)
    ?? earlyPick(waiting, each => each.id, each => cardGroupKey(each.path, each.target), lastCard(reviews), lt => {
      const each = items.find(other => other.id === lt);
      return each && wrong(valid.get(lt)?.at(-1)) ? cardGroupKey(each.path, each.target) : null;
    });
  if (!item) return { kind: 'done' };
  const past = pastFor(item.id);
  // 併卡的目標（比較卡、單選）：出題歷史是本輪以前加上這一輪；答錯的到時間了才併（joins）。
  const mateOf = (each: Item): PickMate => ({ lt: each.id, target: each.target, shown: shownFor(pastFor(each.id), valid.get(each.id) ?? []) });
  const dueBy = (each: Item): boolean => {
    const memory = latest.get(each.id);
    return !memory || dueAt(memory, retentionOf(input, each.entry, each.target)) <= input.now;
  };
  const early = !ready.length && !fresh.length;
  // 照卡型選組卡的方式（題型模組任務說明 §1-4）。
  switch (item.target.kind?.id) {
    case 'group': {
      // 同一組的目標照今天的份的規則併（tasks/question-type-seam.md §5-1）。
      const key = item.target.kind.group.key;
      const others = items.filter(other => other !== item && other.path === item.path && (other.target.kind?.id === 'group' ? other.target.kind.group.key : undefined) === key
        && joins(valid.get(other.id), early, () => dueBy(other)));
      return { kind: 'card', card: pickCardOf({ deck: item.path, isNew: !memories.has(item.id) && !any.has(item.id), early }, [mateOf(item), ...others.map(mateOf)], item.entry.whole ?? item.entry.deck.targets) };
    }
    // 單選與配對（tasks/matching-single-choice.md §4）：這一輪裡同一張的目標整組出；這一輪答過了是重來，只併答錯、到時間的。
    case 'single': {
      const key = singleCardKey(item.target);
      const again = valid.has(item.id);
      const others = items.filter(other => other !== item && other.path === item.path && other.target.kind?.id === 'single' && singleCardKey(other.target) === key
        && (!again || joins(valid.get(other.id), early, () => dueBy(other))));
      return { kind: 'card', card: singleCardOf({ deck: item.path, isNew: !memories.has(item.id) && !any.has(item.id), early }, [mateOf(item), ...others.map(mateOf)]) };
    }
    // 多音字（tasks/polyphone-pick.md §3）：出題歷史是本輪以前加上這一輪，和今天的份同一種組法。
    case 'polyphone':
      return { kind: 'card', card: choiceCardOf({ lt: item.id, deck: item.path, target: item.target, isNew: !memories.has(item.id) && !any.has(item.id), early }, shownFor(past, valid.get(item.id) ?? [])) };
    case 'order': case 'typing': case 'couplet': case undefined: break;
    default: { const never: never = item.target.kind; return never; }
  }
  const slot: Slot = {
    target: item.target, pair: null, memory: memories.get(item.id) ?? null, retention: retentionOf(input, item.entry, item.target), inExam: input.exam?.contains(item.entry, item.target) ?? false,
    ...past,
  };
  const prompt = choosePrompt(slot, valid.get(item.id) ?? []);
  return { kind: 'card', card: cardOf({
    lt: item.id, deck: item.path, target: item.target, prompt,
    isNew: slot.memory === null && !any.has(item.id),
    early: !ready.length && !fresh.length,
  }, shownWith(past.seen, valid.get(item.id) ?? []).get(prompt.fingerprint)?.count) };
}

/** 卡組裡這些目標現在的記憶顏色（D-062）：灰未複習、橙到期或剛答錯、綠還沒到期、藍間隔超過 21 天。 */
export function memoryColors(input: TodayInput): Map<string, MemoryColor> {
  // 同一個 ID 只算第一次出現的（重複的 ID 不出題，D-157）。
  const owners = new Map<string, { entry: DeckEntry; target: Target }>();
  for (const entry of input.decks) for (const target of entry.deck.targets) if (target.id !== null && !owners.has(target.id)) owners.set(target.id, { entry, target });
  const memories = replay(input.history.reviews.filter(entry => owners.has(entry.lt)));
  const colors = new Map<string, MemoryColor>();
  for (const [id, { entry, target }] of owners) {
    const memory = memories.get(id);
    if (!memory) { colors.set(id, 'new'); continue; }
    const due = dueAt(memory, retentionOf(input, entry, target));
    if (wrong(memory.last) || due <= input.now) colors.set(id, 'near');
    else colors.set(id, (due - memory.last.at) / 86_400_000 > WELL_KNOWN_DAYS ? 'easy' : 'good');
  }
  // 拼對後退場的英翻中不再排，跟著接手的中翻英，不會一直顯示到期（D-273）。
  for (const [from, to] of retiredTo(input)) { const color = colors.get(to); if (color) colors.set(from, color); }
  return colors;
}
