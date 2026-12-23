import type { Target } from '../deck/index.ts';
import { findDuplicateIds } from './duplicates.ts';
import { compareText } from './shared.ts';
import type { DeckEntry, TodayInput } from './types.ts';

// 可以排程的目標：今天的份與背單字（self.ts）用同一組條件，「還剩幾個沒背」和真的排得到的才會一致。

const IMPORTANCE_LABEL = { 高: 'high', 中: 'medium', 低: 'low' } as const;

/** stopped：會排程、只是紀錄裡有讀不懂的行而停掉的（syntax §5-2）：不出題，配對、變化與比較的開始條件照算。 */
export interface Eligible { entry: DeckEntry; target: Target; id: string; stopped: boolean }

export interface EligibleSet {
  /** 卡組照路徑、目標照筆記順序。 */
  items: Eligible[];
  /** 輸入裡重複的 ID：這些目標都不出、不占配對。 */
  duplicated: ReadonlySet<string>;
  /** 每個 ID 的科目，不能排程的也有（估秒用）；重複的 ID 沒有。 */
  subjectOf: ReadonlyMap<string, string | null>;
}

export function eligibleTargets({ decks, history, settings }: Pick<TodayInput, 'decks' | 'history' | 'settings'>): EligibleSet {
  const levels = new Set<string>(), categories = new Set<string>();
  for (const label of settings.filter) {
    const level = /^重要性\s*[：:]\s*(高|中|低)$/.exec(label)?.[1] as keyof typeof IMPORTANCE_LABEL | undefined;
    if (level) levels.add(IMPORTANCE_LABEL[level]);
    else categories.add(label);
  }
  // 前提是 state 交進來的 ID 不重複（D-157：用了重複 ID 的目標已經拿掉）。直接收到重複的 ID 時（測試）是防呆：
  // 不照位置或路徑決定誰保留，輸入裡這個 ID 的目標都不出、不占配對、作答不算進估秒。只看輸入裡的，不冒充檢查過 state 已經拿掉的。
  const duplicated = new Set(findDuplicateIds(decks).map(each => each.id));
  const subjectOf = new Map<string, string | null>();
  const items: Eligible[] = [];
  // 讀不懂的紀錄行停掉的目標（syntax.md §5-2）：只是不排程，科目與配對照算。
  const held = new Set(history.held);
  for (const entry of [...decks].sort((a, b) => compareText(a.path, b.path))) {
    const { props, targets } = entry.deck;
    const active = !props.isTranscript && props.status === 'active';
    const filtered = props.categories.some(category => categories.has(category));
    for (const target of targets) {
      const id = target.id;
      if (id === null || duplicated.has(id)) continue;
      subjectOf.set(id, props.subject);
      if (active && target.ok && !target.fields.paused && target.prompts.length > 0 && !filtered && !levels.has(target.fields.importance)) {
        items.push({ entry, target, id, stopped: history.incomplete || held.has(id) });
      }
    }
  }
  return { items, duplicated, subjectOf };
}
