import type { Deck, Point, Target } from './types.ts';

/**
 * 拿掉幾份進度：points 的 faces 和 targets 一起拿，兩邊才會是同一組（tasks/format-2-reader.md §4）；只有這裡能裁。
 * 全部被拿掉的知識點也不留；原本就沒有題目、只占用 ID 的照留。
 */
export function withoutTargets(deck: Deck, drop: (target: Target) => boolean): Deck {
  const points = deck.points.flatMap((point): Point[] => {
    const faces = point.faces.filter(face => !drop(face));
    return faces.length === point.faces.length ? [point] : faces.length ? [{ ...point, faces }] : [];
  });
  return { ...deck, points, targets: deck.targets.filter(target => !drop(target)) };
}
