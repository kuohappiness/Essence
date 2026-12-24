import type { Target } from '../deck/index.ts';
import { cardGroupKey, SINGLE } from './compose.ts';
import { eligibleTargets } from './eligible.ts';
import { dueAt, recall, replay } from './fsrs.ts';
import { notScheduled } from './self.ts';
import { variantOf } from './session.ts';
import { compareNote, compareText, firstAtOrAfter, retentionOf } from './shared.ts';
import { addShown, firstOf } from './shown.ts';
import { dayOf, dayStart } from './time.ts';
import type { DeckEntry, Lane, Memory, Past, QueueItem, ReviewEntry, Shown, Slot, Today, TodayInput } from './types.ts';

const LANES: readonly Lane[] = ['relearn', 'exam-due', 'exam-new', 'due', 'new'];
const IMPORTANCE = { high: 0, medium: 1, low: 2 } as const;
const DEFAULT_SECONDS = 15;
const MIN_GAPS = 30;
const MAX_GAP = 120_000;

interface Candidate {
  entry: DeckEntry;
  /** 今天出的樣子：混了好幾種題型的一份，今天選定的那一種（variantOf）。source 是卡組裡的那一份。 */
  target: Target;
  source: Target;
  id: string;
  past: Past;
  memory: Memory | null;
  retention: number;
  inExam: boolean;
  due: number | null;
  /** 今天以前的記憶在今天開始時的 recall；新卡是 0。 */
  recall: number;
  lane: Lane;
}

/** 每一科最近 30 天作答間隔的中位數（秒）；間隔不夠的科目用預設。 */
function secondsBySubject(reviews: readonly ReviewEntry[], from: number, to: number, subjectOf: ReadonlyMap<string, string | null>): Map<string | null, number> {
  const gaps = new Map<string | null, number[]>();
  let previous: number | null = null, batch: string | null = null;
  for (let i = firstAtOrAfter(reviews, from); i < reviews.length && reviews[i].at < to; i++) {
    const entry = reviews[i];
    if (entry.src === 'mistake') continue;
    const gap = previous === null ? 0 : entry.at - previous;
    previous = entry.at;
    // 同一張比較卡的行（tasks/question-type-seam.md §5-4）：with 等於前一行的批次時不算一個間隔。第一行還沒同步時，看得到的第一行代表這張卡。
    const sameCard = entry.with !== undefined && entry.with === batch;
    batch = entry.with ?? entry.t;
    const subject = subjectOf.get(entry.lt);
    if (sameCard || gap <= 0 || gap > MAX_GAP || subject === undefined) continue;
    const list = gaps.get(subject);
    if (list) list.push(gap);
    else gaps.set(subject, [gap]);
  }
  const seconds = new Map<string | null, number>();
  for (const [subject, list] of gaps) {
    if (list.length < MIN_GAPS) continue;
    list.sort((a, b) => a - b);
    const middle = list.length >> 1;
    const median = list.length % 2 ? list[middle] : (list[middle - 1] + list[middle]) / 2;
    seconds.set(subject, Math.max(1, Math.round(median / 1000)));
  }
  return seconds;
}

export function planToday(input: TodayInput): Today {
  const { settings, exam, offset } = input;
  const reviews = input.history.reviews;
  const day = dayOf(input.now, offset);
  const start = dayStart(day, offset), end = dayStart(day + 1, offset);
  const decks = [...input.decks].sort((a, b) => compareText(a.path, b.path));

  const { items, duplicated, subjectOf } = eligibleTargets(input);
  const chosen = items.filter(item => !item.stopped);

  // 只用今天以前的紀錄；記憶狀態只有候選用得到，各目標的重播互不影響。
  const ids = new Set(chosen.map(c => c.id));
  const past = reviews.slice(0, firstAtOrAfter(reviews, start));
  const before = past.filter(entry => ids.has(entry.lt));
  const memories = replay(before);
  const correct = new Set<string>();
  const seen = new Map<string, Shown>();
  for (const entry of before) {
    if (entry.src === 'mistake') continue;
    if (entry.r === 'good' || entry.r === 'easy') correct.add(entry.lt);
    const shown = seen.get(entry.lt);
    if (shown) addShown(shown, entry);
    else seen.set(entry.lt, addShown(new Map(), entry));
  }

  // 還沒會過的字、拼對後退場的英翻中、等字會過的變化與比較：哪一種隊伍都不進（D-273）。
  const out = notScheduled(items, past);
  const candidates = new Map<string, Candidate>();
  for (const { entry, target, id } of chosen) {
    if (out.has(id)) continue;
    const inExam = exam !== null && exam.contains(entry, target);
    const retention = retentionOf(input, entry, target);
    const memory = memories.get(id) ?? null;
    const shownBefore = seen.get(id) ?? new Map() as Shown;
    const asked: Past = { seen: shownBefore, correct: correct.has(id), first: firstOf(target, shownBefore) };
    // 沿用的新題提早出：當成今天到期（syntax.md §12-8）。
    const due = memory && (asked.first ? Math.min(dueAt(memory, retention), start) : dueAt(memory, retention));
    let lane: Lane;
    if (!memory) lane = inExam ? 'exam-new' : 'new';
    // 考試範圍生效時，課外層（延伸）連重學也排在範圍內的目標後面（D-142 第 5 點、tasks/ai-cards-deepen.md §6）：放進一般的到期那一條。
    else if ((memory.last.r === 'miss' || memory.last.r === 'near') && memory.last.src !== 'mistake') lane = exam?.outside?.(entry, target) ? 'due' : 'relearn';
    else lane = inExam ? 'exam-due' : 'due';
    const shape = target.variants ? variantOf(target, asked) : target;
    candidates.set(id, { entry, target: shape, source: target, id, past: asked, memory, retention, inExam, due, recall: memory ? recall(memory, start) : 0, lane });
  }
  const shows = (c: Candidate): boolean => c.due === null || c.due < end;

  // 英文的兩個方向：同一篇裡同一個字（word.exact，和背單字同一個鍵），各方向取行號小的；重複的 ID 不算，另一個方向照「這個方向不在」排。
  const pairOf = new Map<string, string>();
  const dropped = new Set<string>();
  for (const entry of decks) {
    if (entry.deck.props.isTranscript || entry.deck.props.status !== 'active') continue;
    const pairs = new Map<string, { en?: Target; zh?: Target }>();
    for (const target of entry.deck.targets) {
      if (!target.word || target.direction === null || target.id === null || duplicated.has(target.id)) continue;
      const pair = pairs.get(target.word.exact) ?? {};
      const side = target.direction === 'en-zh' ? 'en' : 'zh';
      if (!pair[side] || target.line < pair[side].line) pair[side] = target;
      pairs.set(target.word.exact, pair);
    }
    for (const { en, zh } of pairs.values()) {
      if (!en || !zh) continue;
      if (en.id !== null && zh.id !== null) { pairOf.set(en.id, zh.id); pairOf.set(zh.id, en.id); }
      const e = en.id === null ? undefined : candidates.get(en.id);
      const z = zh.id === null ? undefined : candidates.get(zh.id);
      if (!z || z.source !== zh) continue;
      if (!e || e.source !== en) continue;
      // 兩個方向今天都要出時（這個字有別的意思，英翻中沒有退場），只留比較快忘的；相同時留英翻中。
      if (shows(e) && shows(z)) dropped.add(z.recall < e.recall ? e.id : z.id);
    }
  }

  const sorted = [...candidates.values()].filter(c => shows(c) && !dropped.has(c.id));
  sorted.sort((a, b) => LANES.indexOf(a.lane) - LANES.indexOf(b.lane) || compareInLane(a, b) || compareText(a.id, b.id));
  const ordered = newGroupsTogether(sorted);
  // 配對整組出（tasks/matching-single-choice.md §4〈配對〉）：同一張的單選有一個今天要出，其他沒到期的也跟著出（followers），照筆記順序。
  const shown = new Set(ordered);
  const followers = new Map<string, Candidate[]>();
  for (const c of candidates.values()) {
    const key = shown.has(c) || dropped.has(c.id) ? null : groupKey(c);
    if (key === null || !key.startsWith(SINGLE)) continue;
    const list = followers.get(key);
    if (list) list.push(c);
    else followers.set(key, [c]);
  }
  // 一張配對今天要出的格數，占時間照這個算（§4〈估時〉）；跟著出的沒到期目標不算。一組幾個都是一張，不切（§4〈上限〉）。
  const shownIn = new Map<string, number>();
  for (const c of ordered) { const key = groupKey(c); if (key?.startsWith(SINGLE)) shownIn.set(key, (shownIn.get(key) ?? 0) + 1); }

  const seconds = secondsBySubject(reviews, dayStart(day - 30, offset), start, subjectOf);
  const budget = settings.capMinutes * 60;
  const share: QueueItem[] = [], more: QueueItem[] = [];
  const slots = new Map<string, Slot>();
  let used = 0;
  // 同一組的比較卡是一張（tasks/question-type-seam.md §5-4）：第一個決定放哪裡、占時間；後面同組的跟著它，不占時間。放好之後秒數平均分。
  // 單選與配對（tasks/matching-single-choice.md §4〈估時〉）：第一個決定放哪裡，占今天要出的那幾格的時間；跟著出的沒到期目標不占，
  // 每一格照自己的秒數算進那一張（不平均分）。
  const cards = new Map<string, { list: QueueItem[]; items: QueueItem[] }>();
  const place = (c: Candidate, list: QueueItem[] | null): { item: QueueItem; list: QueueItem[] } => {
    const subject = c.entry.deck.props.subject;
    const item: QueueItem = { lt: c.id, deck: c.entry.path, subject, lane: c.lane, seconds: seconds.get(subject) ?? DEFAULT_SECONDS };
    const cells = shownIn.get(groupKey(c) ?? '');
    const cost = item.seconds * (cells ?? 1);
    // 第一個放不下的和它後面的全部進 more，不跳過去找小的。一張配對（好幾格）自己就超過上限、今天的份還空著時照放，
    // 不然孩子整天開始不了（L2 第三輪 1）；其他卡一張只算一格，支援的上限（最少 5 分鐘）放得下。
    const chosen = list ?? (more.length === 0 && (used + cost <= budget || (cells !== undefined && share.length === 0)) ? share : more);
    if (!list && chosen === share) used += cost;
    chosen.push(item);
    slots.set(c.id, { target: c.target, pair: pairOf.get(c.id) ?? null, memory: c.memory, retention: c.retention, inExam: c.inExam, ...c.past });
    return { item, list: chosen };
  };
  for (const c of ordered) {
    const key = groupKey(c);
    const card = key === null ? undefined : cards.get(key);
    const { item, list } = place(c, card?.list ?? null);
    if (card) card.items.push(item);
    else if (key !== null) {
      cards.set(key, { list, items: [item] });
      for (const each of followers.get(key) ?? []) place(each, list);
    }
  }
  for (const [key, { items }] of cards) if (!key.startsWith(SINGLE)) for (const item of items) item.seconds /= items.length;
  return { day, offset, share, more, slots };
}

const groupKey = (c: Candidate): string | null => cardGroupKey(c.entry.path, c.target);

/** 排好順序後，新的目標碰到同組的第一個時，同組其他新的目標緊接在它後面（§5-4）。 */
function newGroupsTogether(sorted: readonly Candidate[]): Candidate[] {
  const isNew = (c: Candidate): boolean => c.lane === 'new' || c.lane === 'exam-new';
  const groups = new Map<string, Candidate[]>();
  for (const c of sorted) {
    const key = isNew(c) ? groupKey(c) : null;
    if (key === null) continue;
    const list = groups.get(key);
    if (list) list.push(c);
    else groups.set(key, [c]);
  }
  const placed = new Set<Candidate>();
  const result: Candidate[] = [];
  for (const c of sorted) {
    if (placed.has(c)) continue;
    const key = isNew(c) ? groupKey(c) : null;
    for (const each of key === null ? [c] : groups.get(key) ?? [c]) { placed.add(each); result.push(each); }
  }
  return result;
}

function compareInLane(a: Candidate, b: Candidate): number {
  switch (a.lane) {
    case 'relearn': return (a.due ?? 0) - (b.due ?? 0);
    case 'exam-due':
    case 'due': return IMPORTANCE[a.target.fields.importance] - IMPORTANCE[b.target.fields.importance] || a.recall - b.recall;
    default: return compareText(a.entry.path, b.entry.path) || compareNote(a.target, b.target);
  }
}
