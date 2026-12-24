import type { Target } from '../deck/index.ts';
import { eligibleTargets } from './eligible.ts';
import type { Eligible } from './eligible.ts';
import { dueAt, replay } from './fsrs.ts';
import { pointOf } from './keys.ts';
import { firstAtOrAfter, retentionOf } from './shared.ts';
import type { MemoryColor, ReviewEntry, TodayInput } from './types.ts';

// 背單字、學字詞（D-273、tasks/self-study-words.md §2）：哪些目標要孩子自己背、是哪一個字、會過一次了沒有、退場了沒有，全部在這裡。
// 今天的份、首頁與目錄的數字、背單字的一輪、目錄的顏色與加深都問這裡，不自己判斷。

/** 一批幾個字。 */
export const BATCH = 10;

/** 國語的哪幾篇要自己背（§2-1）：檔名的結尾。 */
const SELF_DECK = /(?:字詞|成語)$/;

interface SelfPart {
  id: string;
  /** 英文的方向；國語沒有。 */
  side: Target['direction'];
  /** 紀錄讀不懂、暫時停掉：現在練不了。 */
  stopped: boolean;
  item: Eligible;
}
/** 一個字：舊格式是同一篇、同一個鍵的目標；格式 2 是同一筆。parts 照筆記順序。 */
interface SelfWord {
  path: string;
  key: string;
  base: string;
  /** 有沒有別的意思用（retired）：舊格式兩篇寫一樣的是同一個意思；格式 2 每一筆是一個意思（syntax.md §12-6）。 */
  meaning: string;
  /** 英文（有方向的）還是國語：畫面的用詞也看它。 */
  english: boolean;
  /** 由孩子自己背。格式 2 沒寫 `新卡: 自己背` 的英文單字是 false：照每天的份自動出，但退場與變化什麼時候開始一樣看它會過沒有。 */
  self: boolean;
  parts: SelfPart[];
}

const isChinese = (item: Pick<Eligible, 'entry' | 'target'>): boolean => item.target.direction === null && item.target.word !== undefined
  && SELF_DECK.test(item.entry.path.replace(/\.md$/, '').trim());
/** 國語比較的目標（§2-1）整組的字：翻面作答的與格式 2 的看 word.group，舊格式點選填空的看卡型；不是比較的是 null。 */
const comparedOf = (target: Target): readonly string[] | null => target.word?.group ?? (target.kind?.id === 'group' ? target.kind.group.memberKeys : null);

/** 這一項屬於哪一個字；不是字、也不用自己背的是 null。 */
function wordOf({ entry, target, id }: Eligible): Omit<SelfWord, 'path' | 'parts'> | null {
  const { word, direction } = target, english = direction !== null;
  if (entry.deck.props.format === 2) {
    const self = target.self === true;
    if (!self && !english) return null;
    // 沒有字的一筆（文法、成語）自己就是一個，鍵不會和任何字相同。
    const point = '^' + pointOf(id);
    return { key: word?.exact ?? point, base: word?.base ?? point, meaning: point, english: english || entry.deck.props.subject === '英文', self };
  }
  if (!word || !(english || (isChinese({ entry, target }) && !comparedOf(target)))) return null;
  return { key: word.exact, base: word.base, meaning: word.exact, english, self: true };
}

/** 全部的字，照路徑、筆記順序（items 的順序）。 */
function wordsOf(items: readonly Eligible[]): SelfWord[] {
  const words = new Map<string, SelfWord>();
  for (const item of items) {
    const word = wordOf(item);
    if (!word) continue;
    const key = JSON.stringify([item.entry.path, word.english, word.key, word.meaning]);
    let found = words.get(key);
    if (!found) words.set(key, found = { path: item.entry.path, ...word, parts: [] });
    found.parts.push({ id: item.id, side: item.target.direction, stopped: item.stopped, item });
  }
  return [...words.values()];
}
/** 要自己背的字。 */
const selfWords = (items: readonly Eligible[]): SelfWord[] => wordsOf(items).filter(word => word.self);

/** 會過一次（§2-1）：有過一次記住了或太簡單。錯題匯入、考前抽測的不算。 */
const passes = (entry: ReviewEntry): boolean => (entry.r === 'good' || entry.r === 'easy') && entry.src !== 'mistake' && entry.src !== 'check';
function passedIds(reviews: readonly ReviewEntry[]): Set<string> {
  const passed = new Set<string>();
  for (const entry of reviews) if (passes(entry)) passed.add(entry.lt);
  return passed;
}

/** 決定這個字會過沒有的那幾份：英文有中翻英的看中翻英，其他看全部。好幾份中翻英只停掉其中幾份時看還能練的，全部停掉才等它們恢復（L2 第二輪）。 */
function deciding(word: SelfWord): SelfPart[] {
  const spelling = word.parts.filter(part => part.side === 'zh-en'), usable = spelling.filter(part => !part.stopped);
  return usable.length ? usable : spelling.length ? spelling : word.parts;
}
const wordPassed = (word: SelfWord, passed: ReadonlySet<string>): boolean => deciding(word).every(part => passed.has(part.id));
/** 這一項交給每天的複習了：自己會過；有中翻英的英翻中跟著整個字（拼對過，留著的英翻中就算那一次沒認得也交出去）。 */
const handedOver = (word: SelfWord, part: SelfPart, passed: ReadonlySet<string>): boolean =>
  part.side === 'en-zh' && word.parts.some(other => other.side === 'zh-en') ? wordPassed(word, passed) : passed.has(part.id);
/** 還要背的字：還沒會過，而且有現在練得了的。 */
const isLeft = (word: SelfWord, passed: ReadonlySet<string>): boolean => !wordPassed(word, passed) && word.parts.some(part => !part.stopped && !passed.has(part.id));

/** 拼對過就退場的英翻中 → 接手的中翻英（§2-2）。這個字有別的意思時不退場：名稱有括號的意思，或別的目標有同一個字、不同的意思。words 是全部的字。 */
function retired(words: readonly SelfWord[], passed: ReadonlySet<string>): Map<string, string> {
  const meanings = new Map<string, Set<string>>();
  for (const word of words) {
    if (!word.english) continue;
    const list = meanings.get(word.base);
    if (list) list.add(word.meaning);
    else meanings.set(word.base, new Set([word.meaning]));
  }
  const result = new Map<string, string>();
  for (const word of words) {
    const spelling = deciding(word)[0];
    if (spelling.side !== 'zh-en' || !wordPassed(word, passed) || word.key !== word.base || (meanings.get(word.base)?.size ?? 0) > 1) continue;
    for (const part of word.parts) if (part.side === 'en-zh') result.set(part.id, spelling.id);
  }
  return result;
}

/**
 * 今天不排的目標（§2-2）：還沒會過的、退場的、等字會過的變化與比較。past 是今天以前的紀錄，全部目標的都要：
 * 暫時停掉的目標不出題，但它讀得懂的紀錄照樣算會過、算開始了。
 */
export function notScheduled(items: readonly Eligible[], past: readonly ReviewEntry[]): Set<string> {
  const passed = passedIds(past), started = new Set<string>();
  for (const entry of past) started.add(entry.lt);
  const words = wordsOf(items);
  const out = new Set<string>(retired(words, passed).keys());
  const byPath = new Map<string, SelfWord[]>();
  for (const word of words) {
    const list = byPath.get(word.path);
    if (list) list.push(word);
    else byPath.set(word.path, [word]);
    if (word.self) for (const part of word.parts) if (!handedOver(word, part, passed)) out.add(part.id);
  }
  // 比較的：同一篇同一組一起看，點選填空和翻面作答的同一套。開始了沒有看那一篇的每一張，暫停、篩掉的也算（L2 第二輪）。
  const groupKey = (path: string, keys: readonly string[]): string => JSON.stringify([path, ...[...keys].sort()]);
  const groups = new Map<string, { ids: string[]; keys: readonly string[]; words: readonly SelfWord[] }>(), begun = new Set<string>();
  for (const entry of new Set(items.map(item => item.entry))) {
    for (const target of byPath.has(entry.path) ? entry.deck.targets : []) {
      const keys = target.id !== null && started.has(target.id) ? comparedOf(target) : null;
      if (keys) begun.add(groupKey(entry.path, keys));
    }
  }
  for (const item of items) {
    const near = byPath.get(item.entry.path);
    if (!near) continue;
    const { target } = item;
    const pair = target.kind?.id === 'typing' ? target.kind.typing.pair : null;
    if (pair) {
      // 變化（D-193 第 5 點）：名稱有括號的只配同一個意思，沒有括號的配這個字任一個意思；配不到照常出。
      const mates = near.filter(word => word.english && (pair.exact ? word.key : word.base) === pair.key);
      if (!started.has(item.id) && mates.length && !mates.some(word => wordPassed(word, passed))) out.add(item.id);
      continue;
    }
    const keys = target.direction === null && target.word ? comparedOf(target) : null;
    if (!keys) continue;
    const key = groupKey(item.entry.path, keys);
    const found = groups.get(key);
    if (found) found.ids.push(item.id);
    else groups.set(key, { ids: [item.id], keys, words: near });
  }
  for (const [key, { ids, keys, words: near }] of groups) {
    if (!begun.has(key) && near.some(word => word.self && !word.english && keys.includes(word.key) && !wordPassed(word, passed))) for (const id of ids) out.add(id);
  }
  return out;
}

/** 這幾篇裡現在練得了的、要自己背的目標：背到一半改成一般題、暫停的，從這一批拿掉。 */
export function selfIds(input: TodayInput, paths: readonly string[]): Set<string> {
  const { items } = eligibleTargets({ ...input, decks: input.decks.filter(entry => paths.includes(entry.path)) });
  return new Set(selfWords(items).flatMap(word => word.parts).filter(part => !part.stopped).map(part => part.id));
}

/** 退場的英翻中 → 接手的中翻英，看現在的紀錄：目錄的顏色與加深的記穩了跟著中翻英（§2-5、§2-6）。 */
export function retiredTo(input: Pick<TodayInput, 'decks' | 'history' | 'settings'>): Map<string, string> {
  return retired(wordsOf(eligibleTargets(input).items), passedIds(input.history.reviews));
}

/** 一篇背不熟的（§2-5）：begun 是這一篇開始背了沒有（有不是灰點的）；ids 照筆記順序。 */
export interface WeakDeck { begun: boolean; ids: string[] }
/**
 * 背不熟的（§2-5）：要自己背的那幾篇裡，目錄上是灰點（還沒背）和橙點（到期、剛答錯）的，也就是全部卡拿掉記得的；鍵是路徑。
 * 拼對後退場的英翻中不算，顏色是跟著中翻英的。colors 是 memoryColors 算好的，不再重播一次紀錄。
 */
export function weakTargets(input: TodayInput, colors: ReadonlyMap<string, MemoryColor>): Map<string, WeakDeck> {
  const { items } = eligibleTargets(input);
  // 退不退場看全部的字（和每天的份、retiredTo 同一套）：同一個字有別的意思寫在不自己背的卡組時，看英文想意思不退場。
  const words = selfWords(items), gone = retired(wordsOf(items), passedIds(input.history.reviews));
  const decks = new Map<string, WeakDeck>(words.map(word => [word.path, { begun: false, ids: [] }]));
  for (const { id, entry, stopped } of items) {
    const deck = decks.get(entry.path), color = colors.get(id) ?? 'new';
    if (!deck || stopped) continue;
    if (color !== 'new') deck.begun = true;
    if (!gone.has(id) && (color === 'new' || color === 'near')) deck.ids.push(id);
  }
  return decks;
}

/** 一篇還沒會過的（§2-4）：left 是幾個字；recent 是最近一次背這一篇（作答時還沒交給每天的複習）的時間，沒背過是 null。 */
export interface SelfLeft { path: string; english: boolean; left: number; recent: number | null }
export function selfLeft(input: TodayInput): SelfLeft[] {
  const { reviews } = input.history;
  const words = selfWords(eligibleTargets(input).items);
  const owner = new Map<string, { word: SelfWord; part: SelfPart }>();
  for (const word of words) for (const part of word.parts) owner.set(part.id, { word, part });
  // 交給每天的複習之後的作答不算在背；一次走完，順便記會過沒有。
  const passed = new Set<string>(), recent = new Map<string, number>();
  for (const entry of reviews) {
    const own = owner.get(entry.lt);
    if (!own || entry.src === 'mistake' || entry.src === 'check' || handedOver(own.word, own.part, passed)) continue;
    recent.set(own.word.path, entry.at);
    if (passes(entry)) passed.add(entry.lt);
  }
  const rows = new Map<string, SelfLeft>();
  for (const word of words) {
    let row = rows.get(word.path);
    if (!row) rows.set(word.path, row = { path: word.path, english: word.english, left: 0, recent: recent.get(word.path) ?? null });
    if (isLeft(word, passed)) row.left++;
  }
  return [...rows.values()];
}

/**
 * 背單字的一批（§2-3）：paths 這幾篇裡還沒會過的前 10 個字，照 since（按下去）以前的紀錄選。一批只選一次，之後同步進來的不重選（state 留著）。
 * targets 是這一輪要出的：還沒會過的，加上認得過、現在又到期或答錯的英翻中（先想起意思再拼）；words 是選到的字，做完時用 selfLearned 數會了幾個。
 */
export function selfRound(input: TodayInput, paths: readonly string[], since: number): { targets: string[]; words: SelfWord[] } {
  const { reviews } = input.history;
  const wanted = new Set(paths);
  const past = reviews.slice(0, firstAtOrAfter(reviews, since)), passed = passedIds(past);
  const words = selfWords(eligibleTargets(input).items).filter(word => wanted.has(word.path) && isLeft(word, passed)).slice(0, BATCH);
  const known = new Map(words.flatMap(word => word.parts).filter(part => !part.stopped && passed.has(part.id) && part.side === 'en-zh').map(part => [part.id, part.item]));
  const memories = replay(past.filter(entry => known.has(entry.lt)));
  const again = (id: string): boolean => {
    const item = known.get(id), memory = memories.get(id);
    return !!item && !!memory && (memory.last.r === 'miss' || memory.last.r === 'near' || dueAt(memory, retentionOf(input, item.entry, item.target)) <= since);
  };
  return { targets: words.flatMap(word => word.parts).filter(part => !part.stopped && (!passed.has(part.id) || again(part.id))).map(part => part.id), words };
}

/** 一批裡會了幾個字：照現在的筆記看（和首頁還剩幾個同一條規則），已經不用自己背、暫停的照選這一批時看（L2 第三輪）。 */
export function selfLearned(input: TodayInput, batch: readonly SelfWord[]): number {
  const passed = passedIds(input.history.reviews);
  const now = new Map(selfWords(eligibleTargets(input).items).flatMap(word => word.parts.map(part => [part.id, word])));
  return batch.filter(word => wordPassed(word.parts.map(part => now.get(part.id)).find(found => found !== undefined) ?? word, passed)).length;
}
