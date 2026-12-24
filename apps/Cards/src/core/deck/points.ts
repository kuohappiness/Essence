import type { Carry, Deck, Point } from './types.ts';

/** 拿掉幾個知識點：points 和 targets 一起拿，兩邊才會是同一組（tasks/format-2-reader.md §4）；只有這裡能裁。 */
export function withoutPoints(deck: Deck, drop: (point: Point) => boolean): Deck {
  const points = deck.points.filter(point => !drop(point));
  return points.length === deck.points.length ? deck : { ...deck, points, targets: points.flatMap(point => point.faces) };
}

/** 有題目寫法有問題、還不能出的每一項（知識點、`沿用`）在哪一行，照行號；舊格式就是 ok 是 false 的目標。格式 2 只停寫錯的那一題，整筆的 ok 看不出來。 */
export function brokenLines({ points, carries = [], problems }: Pick<Deck, 'points' | 'carries' | 'problems'>): number[] {
  const held = new Set([...points, ...carries].map(({ line }) => line));
  const lines = new Set(problems.flatMap(({ level, targetLine }) => level === 'error' && targetLine !== null && held.has(targetLine) ? [targetLine] : []));
  return [...lines].sort((a, b) => a - b);
}

/** 寫得下出處的一項：知識點，或格式 2 的 `沿用`。 */
export interface SourceHolder { line: number; name: string; implicit: boolean; fields: { sources: readonly string[] }; carry?: Carry }
/** 這一篇寫得下出處的每一項，照行號：編輯畫面找「這一行是哪一項的」、檢查與寫回出處都看它，不看展開的進度（一項可以有好幾份）。 */
export function sourceHolders({ points, carries = [] }: { points: readonly SourceHolder[]; carries?: readonly Carry[] }): readonly SourceHolder[] {
  if (!carries.length) return points;
  return [...points, ...carries.map((carry): SourceHolder => ({ line: carry.line, name: carry.name, implicit: false, fields: { sources: carry.sources }, carry }))].sort((a, b) => a.line - b.line);
}
