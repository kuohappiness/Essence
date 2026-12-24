import type { Prompt, Target } from '../deck/index.ts';
import { cardGroupKey, cardOf, choiceCardOf, pickCardOf, rotation, singleCardKey, singleCardOf } from './compose.ts';
import { dueAt, review } from './fsrs.ts';
import { compareText, firstAtOrAfter } from './shared.ts';
import { shownFor, shownWith } from './shown.ts';
import { dayOf, dayStart } from './time.ts';
import { answeredAfter, apartOf, chooseSpaced, coupletKey, earlyPick, holdOrders, lastCard, partners, practiceNext, practiceProgress } from './practice.ts';
import type { PickMate } from './compose.ts';
import type { Card, Next, Past, Pick, Progress, QueueItem, ReviewEntry, ScopeCount, Slot, SubjectRow, Today, TodayInput } from './types.ts';

interface Answers {
  /** 今天的作答，不含錯題補強，依時間排。 */
  valid: Map<string, ReviewEntry[]>;
  /** 今天有任何紀錄（含錯題補強）的目標。 */
  any: Set<string>;
}

/** 今天的作答：照排這一份時的時區算今天從什麼時候開始，和記憶狀態用同一條界線。 */
function answersOf(today: Today, input: TodayInput): Answers {
  const reviews = input.history.reviews;
  const valid = new Map<string, ReviewEntry[]>(), any = new Set<string>();
  for (let i = firstAtOrAfter(reviews, dayStart(today.day, today.offset)); i < reviews.length; i++) {
    const entry = reviews[i];
    any.add(entry.lt);
    if (entry.src === 'mistake') continue;
    const list = valid.get(entry.lt);
    if (list) list.push(entry);
    else valid.set(entry.lt, [entry]);
  }
  return { valid, any };
}

function slotOf(today: Today, lt: string): Slot {
  const slot = today.slots.get(lt);
  if (!slot) throw Error('今天的份裡沒有 ' + lt + '：today 不是 planToday 的結果');
  return slot;
}

export const wrong = (entry: ReviewEntry | undefined): boolean => entry?.r === 'miss' || entry?.r === 'near';

/** 等再出的時間：今天以前的記憶依序套上今天的作答。 */
function againAt(slot: Slot, entries: readonly ReviewEntry[]): number {
  let memory = review(slot.memory, entries[0]);
  for (let i = 1; i < entries.length; i++) memory = review(memory, entries[i]);
  return dueAt(memory, slot.retention);
}

export function choosePrompt(slot: Past & { target: Target }, entries: readonly ReviewEntry[]): Prompt {
  const { prompts } = slot.target;
  const last = entries.at(-1);
  if (last && wrong(last)) {
    const again = prompts.find(prompt => prompt.fingerprint === last.v);
    if (again) return again;
  }
  const early = entries.length ? undefined : prompts.find(prompt => slot.first?.has(prompt.fingerprint));
  if (early) return early;
  if (!slot.correct && !entries.some(entry => entry.r === 'good' || entry.r === 'easy')) return prompts[0];
  if (prompts.length === 1) return prompts[0];
  const seen = shownWith(slot.seen, entries);
  // 進階題裡最久沒出的：從沒出過的先（照筆記順序），再來是最後一次出現最早的。
  let best = prompts[1], bestAt = seen.get(best.fingerprint)?.at ?? -Infinity;
  for (const prompt of prompts.slice(2)) {
    const at = seen.get(prompt.fingerprint)?.at ?? -Infinity;
    if (at < bestAt) { best = prompt; bestAt = at; }
  }
  return best;
}

/**
 * 這一份混了好幾種題型（或好幾組選項）時出哪一種（格式 2，Target.variants）：每一種各挑一題它接下來會出的，出最久沒出過的那一題所在的那一種，
 * 所以每一種都輪得到。只有一種的就是它自己。今天的份與全部卡的一輪開始時選一次，之後那一天、那一輪都用它；目錄、張數與記憶顏色看整份。
 */
export function variantOf(target: Target, past: Past): Target {
  const { variants } = target;
  if (!variants) return target;
  const seen = shownFor(past, []);
  const next = variants.map(each => each.kind?.id === 'single' ? rotation(each, seen)[0] : choosePrompt({ ...past, target: each }, []));
  return variants[next.indexOf(rotation({ prompts: next }, seen)[0])];
}

/**
 * 範圍裡同一組的另一個目標併不併進這張比較卡（tasks/question-type-seam.md §5-1）：還沒答的併；答錯的，到時間了才併，選中的是提早出時也併；答對的不併。
 * entries 是它這次的作答；dueBy 只在答錯時才問。
 */
export function joins(entries: readonly ReviewEntry[] | undefined, early: boolean, dueBy: () => boolean): boolean {
  if (!entries) return true;
  return wrong(entries.at(-1)) && (early || dueBy());
}

/** 選中的目標有 group 時的卡：範圍裡該併的目標併成一張（§5-1）。 */
function pickCard(item: QueueItem, slot: Slot, scope: readonly QueueItem[], today: Today, input: TodayInput, answers: Answers, early: boolean): Card {
  const { valid, any } = answers;
  const mateOf = (lt: string): PickMate => { const each = slotOf(today, lt); return { lt, target: each.target, shown: shownFor(each, valid.get(lt) ?? []) }; };
  const others = scope.filter(other => {
    if (other.lt === item.lt || other.deck !== item.deck) return false;
    const each = slotOf(today, other.lt);
    if ((each.target.kind?.id === 'group' ? each.target.kind.group.key : undefined) !== (slot.target.kind?.id === 'group' ? slot.target.kind.group.key : undefined)) return false;
    const entries = valid.get(other.lt);
    return joins(entries, early, () => againAt(each, entries ?? []) <= input.now);
  });
  const entry = input.decks.find(each => each.path === item.deck);
  const deckTargets = entry ? entry.whole ?? entry.deck.targets : [slot.target];
  return pickCardOf({ deck: item.deck, isNew: slot.memory === null && !any.has(item.lt), early }, [mateOf(item.lt), ...others.map(other => mateOf(other.lt))], deckTargets);
}

/**
 * 選中的目標是單選時的卡（tasks/matching-single-choice.md §4）：今天的份裡同一張的目標（singleCardKey）併成一張，不看範圍：
 * 選中的今天還沒答過就整組（連沒到期的、今天答對的也併）；答過了是重來，照比較卡只併答錯、到時間的（joins）。
 */
function singleCard(item: QueueItem, slot: Slot, today: Today, input: TodayInput, answers: Answers, early: boolean): Card {
  const { valid, any } = answers;
  const mateOf = (lt: string): PickMate => { const each = slotOf(today, lt); return { lt, target: each.target, shown: shownFor(each, valid.get(lt) ?? []) }; };
  const key = singleCardKey(slot.target);
  const again = valid.has(item.lt);
  const seen = new Set([item.lt]);
  const others = [...today.share, ...today.more].filter(other => {
    if (seen.has(other.lt) || other.deck !== item.deck) return false;
    seen.add(other.lt);
    const each = slotOf(today, other.lt);
    if (each.target.kind?.id !== 'single' || singleCardKey(each.target) !== key) return false;
    const entries = valid.get(other.lt);
    return !again || joins(entries, early, () => againAt(each, entries ?? []) <= input.now);
  });
  return singleCardOf({ deck: item.deck, isNew: slot.memory === null && !any.has(item.lt), early }, [mateOf(item.lt), ...others.map(other => mateOf(other.lt))]);
}

export function nextCard(today: Today, input: TodayInput, pick: Pick): Next {
  if (input.offset !== today.offset || dayOf(input.now, input.offset) !== today.day) return { kind: 'stale' };
  if ('targets' in pick && 'since' in pick) return practiceNext(input, pick.targets, pick.since);
  const answers = answersOf(today, input);
  const { valid, any } = answers;
  let scope: QueueItem[];
  if ('more' in pick) scope = today.more.filter(item => { const pair = slotOf(today, item.lt).pair; return pair === null || !valid.has(pair); });
  else scope = shareOf(today, pick);

  // 接句一聯兩張隔開、全詩順序卡等同一首的新接句卡（D-189 第 1 點、tasks/couplet-cards.md §4、§5）：和全部卡同一套選法，作答從今天開始算；
  // 只認接句，英文照 D-069。
  const placed = scope.map(item => ({ id: item.lt, path: item.deck, target: slotOf(today, item.lt).target, item }));
  const ready: { each: typeof placed[number]; at: number }[] = [];
  const waiting: { item: QueueItem; at: number }[] = [];
  const fresh: typeof placed = [];
  for (const each of placed) {
    const entries = valid.get(each.id);
    if (!entries) { fresh.push(each); continue; }
    if (!wrong(entries.at(-1))) continue;
    const at = againAt(slotOf(today, each.id), entries);
    if (at <= input.now) ready.push({ each, at });
    else waiting.push({ item: each.item, at });
  }
  // 對方先從這個範圍找，再加今天答過的：不在這個範圍（還沒到期、在另一個佇列）但今天答過的也要隔開（L2 R3）；
  // 範圍外今天沒答過的同編號卡（暫停、停用、分到另一個佇列）不當對方（L2 R7、R8）。範圍外今天答過的，和範圍裡的卡同一個位置時讓給範圍裡的，
  // 不把這個範圍裡完整的一對算成編號重複（L2 R8）；今天答過才暫停的照樣算。
  const inScope = new Set(placed.map(each => each.id));
  const taken = new Set(placed.map(each => coupletKey(each)));
  const pool = [...placed, ...input.decks.flatMap(entry => entry.deck.targets.flatMap(target => {
    if (target.id === null || inScope.has(target.id) || !valid.has(target.id)) return [];
    const each = { id: target.id, path: entry.path, target }, key = coupletKey(each);
    return key !== null && taken.has(key) ? [] : [each];
  }))];
  const apart = apartOf(partners(pool, false), answeredAfter(input.history.reviews, dayStart(today.day, today.offset)));
  const early = !ready.length && !fresh.length;
  const item = chooseSpaced(ready.sort((a, b) => a.at - b.at).map(({ each }) => each), holdOrders(fresh, each => slotOf(today, each.id).memory === null), apart)?.item
    ?? earlyPick(waiting, each => each.lt, each => cardGroupKey(each.deck, slotOf(today, each.lt).target), lastCard(input.history.reviews), lt => {
      // 照組卡實際找同組的範圍（L2 第二、三輪）：比較卡從這個範圍（pickCard），單選從今天的份（share、more，singleCard）。
      const single = today.slots.get(lt)?.target.kind?.id === 'single';
      const each = (single ? [...today.share, ...today.more] : scope).find(other => other.lt === lt);
      return each && wrong(valid.get(lt)?.at(-1)) ? cardGroupKey(each.deck, slotOf(today, lt).target) : null;
    });
  if (!item) return { kind: 'done' };
  const slot = slotOf(today, item.lt);
  // 照卡型選組卡的方式（題型模組任務說明 §1-4）：比較卡併同組的目標；多音字（tasks/polyphone-pick.md §3）一個目標一張、好幾格，題目照出題歷史挑，不併別的目標。
  switch (slot.target.kind?.id) {
    case 'group': return { kind: 'card', card: pickCard(item, slot, scope, today, input, answers, early) };
    case 'polyphone': return { kind: 'card', card: choiceCardOf({ lt: item.lt, deck: item.deck, target: slot.target, isNew: slot.memory === null && !any.has(item.lt), early }, shownFor(slot, valid.get(item.lt) ?? [])) };
    case 'single': return { kind: 'card', card: singleCard(item, slot, today, input, answers, early) };
    case 'order': case 'typing': case 'couplet': case undefined: break;
    default: { const never: never = slot.target.kind; return never; }
  }
  const prompt = choosePrompt(slot, valid.get(item.lt) ?? []);
  return { kind: 'card', card: cardOf({
    lt: item.lt, deck: item.deck, target: slot.target, prompt,
    isNew: slot.memory === null && !any.has(item.lt),
    early,
  }, shownWith(slot.seen, valid.get(item.lt) ?? []).get(prompt.fingerprint)?.count) };
}

/** 今天的份裡屬於這個範圍的；再複習一些不算。 */
function shareOf(today: Today, pick: Exclude<Pick, { more: true }>): QueueItem[] {
  // 用「沿用」帶到這一篇的也算（syntax.md §12-8）。
  if ('deck' in pick) return today.share.filter(item => item.deck === pick.deck || slotOf(today, item.lt).target.homes?.some(home => home.path === pick.deck));
  if ('targets' in pick) { const ids = new Set(pick.targets); return today.share.filter(item => ids.has(item.lt)); }
  return today.share.filter(item => item.subject === pick.subject);
}

/** 這個範圍現在的總數與完成數；答錯再出不增加總數，答對才算完成。再複習一些是 null。 */
export function scopeCount(today: Today, input: TodayInput, pick: Pick): ScopeCount | null {
  if ('more' in pick) return null;
  if ('targets' in pick && 'since' in pick) return practiceProgress(input, pick.targets, pick.since);
  const { valid } = answersOf(today, input);
  const items = shareOf(today, pick);
  return { done: items.filter(item => { const last = valid.get(item.lt)?.at(-1); return last !== undefined && !wrong(last); }).length, total: items.length };
}

/** 今天的份裡還沒完成的目標（單元的當日卡 N）。 */
export function todayLeft(today: Today, input: TodayInput): Set<string> {
  const { valid } = answersOf(today, input);
  return new Set(today.share.filter(item => { const last = valid.get(item.lt)?.at(-1); return !last || wrong(last); }).map(item => item.lt));
}

export function progress(today: Today, input: TodayInput): Progress {
  const { valid } = answersOf(today, input);
  const rows = new Map<string | null, SubjectRow>();
  // 這一科在今天的份裡一開始要花的秒數：做完的列照當天一開始的順序排。
  const planned = new Map<SubjectRow, number>();
  for (const item of today.share) {
    let row = rows.get(item.subject);
    if (!row) rows.set(item.subject, row = { subject: item.subject, done: 0, total: 0, remainingSeconds: 0, inExam: false });
    row.total++;
    planned.set(row, (planned.get(row) ?? 0) + item.seconds);
    const last = valid.get(item.lt)?.at(-1);
    // 還沒碰過、等再出的都還要一份時間；答對才算完成。
    if (!last || wrong(last)) row.remainingSeconds += item.seconds;
    else row.done++;
  }
  if (input.exam) {
    for (const item of [...today.share, ...today.more]) {
      const row = rows.get(item.subject);
      if (row && slotOf(today, item.lt).inExam) row.inExam = true;
    }
  }
  const finished = (row: SubjectRow): number => row.done === row.total ? 1 : 0;
  // 學業以外的那一列（null）排在學業科目後面，沒做完、做完的都一樣（D-133）。
  const other = (row: SubjectRow): number => row.subject === null ? 1 : 0;
  const subjects = [...rows.values()].sort((a, b) => finished(a) - finished(b) || other(a) - other(b) || Number(b.inExam) - Number(a.inExam)
    || (finished(a) ? (planned.get(b) ?? 0) - (planned.get(a) ?? 0) : b.remainingSeconds - a.remainingSeconds)
    || compareSubject(a.subject, b.subject));
  return { done: subjects.reduce((sum, row) => sum + row.done, 0), total: subjects.reduce((sum, row) => sum + row.total, 0), subjects };
}

function compareSubject(a: string | null, b: string | null): number {
  if (a === null || b === null) return a === b ? 0 : a === null ? 1 : -1;
  return compareText(a, b);
}

/**
 * 打字卡比對的一個單位：一個字元，或一段連續的空白；key 是比對用的寫法，text 是原本的字。
 * key 可能不只一個 code point（İ 小寫後是 i 加 U+0307），逐字比對要照 key 的 code point 比，才和整段的 typedKey 一致。
 */
export interface TypedUnit { text: string; key: string }

/**
 * 打字卡的比對規則只寫在這裡（D-158）：彎的單引號 ‘ ’ 當成 '，空白字元（\p{Zs}）與 Tab 當成空白、連續的算一個，不分大小寫。
 * 只用在比對，不改卡組的答案與題目指紋；ʼ、＇、雙引號、零寬字元、全形字母照舊不同。不去頭尾的空白（照打還沒打完時要留著尾端）。
 * 小寫整串一起轉（詞尾的 Σ 要看前後文才知道是 ς），再照每個單位單獨轉小寫的長度切回去：小寫後的長度不受前後文影響（2026-10-31 逐一驗過所有 code point）。
 */
export function typedUnits(text: string): TypedUnit[] {
  const parts = text.match(/[\p{Zs}\t]+|./gsu) ?? [];
  const plain = parts.map(part => /^[\p{Zs}\t]/u.test(part) ? ' ' : part.replace(/[‘’]/g, "'"));
  const lower = plain.join('').toLowerCase();
  let at = 0;
  return parts.map((part, i) => ({ text: part, key: lower.slice(at, at += plain[i].toLowerCase().length) }));
}
/** 整段字的比對寫法：去掉頭尾空白之後照 typedUnits；兩段的 key 相同就算一樣（D-122、D-158）。 */
export const typedKey = (text: string): string => typedUnits(text.trim()).map(unit => unit.key).join('');

/**
 * 縮寫寫開的比對寫法：n't（含 won't、can't、shan't）、'm、're、've、'll 和全寫相同。's、'd 各有兩種全寫（is／has、would／had），不寫開。
 * 只決定算不算對，不改題目指紋，標出錯字的畫面也照 typedUnits（tasks/english-cards-v2.md〈每個 PR 怎麼算做完〉PR 2）。
 */
const fullKey = (text: string): string => typedKey(typedKey(text)
  .replace(/\bwon't\b/g, 'will not').replace(/\bcan't\b/g, 'cannot').replace(/\bshan't\b/g, 'shall not')
  .replace(/([a-z])n't\b/g, '$1 not')
  .replace(/'m\b/g, ' am').replace(/'re\b/g, ' are').replace(/'ve\b/g, ' have').replace(/'ll\b/g, ' will'));

/** 對中的那一個答案：先找寫法相同的（D-122、D-158 的 typedKey），再找縮寫寫開之後相同的；都沒有是 undefined。 */
export const matchTyped = (answers: readonly string[], input: string): string | undefined =>
  answers.find(answer => typedKey(answer) === typedKey(input)) ?? answers.find(answer => fullKey(answer) === fullKey(input));

/** 對中 prompt.typed 的任何一個就算對。不是打字題時丟出錯誤。 */
export function checkTyped(prompt: Prompt, input: string): boolean {
  if (prompt.kind !== 'qa' || prompt.typed === null) throw TypeError('不是打字題');
  return matchTyped(prompt.typed, input) !== undefined;
}
