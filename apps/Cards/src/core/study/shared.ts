import type { Target } from '../deck/index.ts';
import type { DeckEntry, ReviewEntry, TodayInput } from './types.ts';

// 今天的份、全部卡與背單字共用的小函式。

export const compareText = (a: string, b: string): number => a < b ? -1 : a > b ? 1 : 0;

/** 同一篇裡照筆記的先後：行，再來是同一筆裡第幾份（格式 2 同一行有好幾份進度）。 */
export const compareNote = (a: Target, b: Target): number => a.line - b.line || (a.order ?? 0) - (b.order ?? 0);

/** 這個目標現在用的保持率（tasks/exam-scope.md §5）：今天的份、全部卡與顏色都看這一個。考試範圍內、有考試期間才提高。 */
export function retentionOf(input: Pick<TodayInput, 'exam' | 'settings'>, entry: DeckEntry, target: Target): number {
  const { exam, settings } = input;
  return exam?.hasPeriod && exam.contains(entry, target) ? Math.max(settings.retention, 0.9) : settings.retention;
}

/** 第一筆 at ≥ time 的位置；reviews 依時間排好（mergeHistory 的結果）。 */
export function firstAtOrAfter(reviews: readonly ReviewEntry[], time: number): number {
  let low = 0, high = reviews.length;
  while (low < high) {
    const middle = (low + high) >>> 1;
    if (reviews[middle].at < time) low = middle + 1;
    else high = middle;
  }
  return low;
}
