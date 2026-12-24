import type { Deck, Point } from './types.ts';

/** 拿掉幾個知識點：points 和 targets 一起拿，兩邊才會是同一組（tasks/format-2-reader.md §4）；只有這裡能裁。 */
export function withoutPoints(deck: Deck, drop: (point: Point) => boolean): Deck {
  const points = deck.points.filter(point => !drop(point));
  return points.length === deck.points.length ? deck : { ...deck, points, targets: points.flatMap(point => point.faces) };
}
