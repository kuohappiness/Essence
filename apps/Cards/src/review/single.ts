import { blanksIn } from '../core/deck/index.ts';
import type { Card } from '../core/study/index.ts';
import { questionOf } from './english.ts';
import { extraLabel } from './extras.ts';

// 點選的一列：單選與配對的題目（tasks/matching-single-choice.md §5〈畫面〉）、對答案後接在底下的補充。畫面在 ui/PickCard.tsx。

/**
 * 這一列的題目：題幹有 `＿＿` 就填在那一格；沒有時在最後補一個，走有空格的同一條路（使用者 2026-11-28 選「接在題目後面」）：
 * 最後一行放得下就接在問號後面，放不下才自己換到下一行（rendered.ts 的 gluePunctuation 只黏前後的標點，不帶著前面的字）。
 */
export function singleQuestion(blank: Card['blanks'][number]): string {
  const text = questionOf(blank.prompt);
  return blanksIn(text) > 0 ? text : text + '＿＿';
}

/** 對答案後接在那一列底下的補充：這個目標的記憶錨點先，再來是這一題底下的補充（詳解），最後是目標的其他補充；選項行不再顯示。 */
function singleExtras(blank: Card['blanks'][number]): string[] {
  const single = blank.target.kind?.id === 'single' ? blank.target.kind.single : undefined;
  const shared = blank.target.shared.filter((_, i) => i !== single?.at);
  const anchor = (text: string): boolean => extraLabel(text).label === '記憶錨點';
  return [...shared.filter(anchor), ...blank.prompt.extras, ...shared.filter(text => !anchor(text))];
}

/**
 * 點選的卡對答案後的補充：rows 一列一份、接在那一列底下，rest 放在整張卡的最後。舊格式只有單選與配對有（singleExtras），比較卡與多音字看對照。
 * 格式 2（只有它的目標有 order）每一種點選都顯示這一題的詳解與整筆的說明（syntax.md §12-4）。同一筆有好幾列時（兩個選項出兩題、比較組），
 * 一樣的只寫一次：整張都是同一筆的，整筆的說明放最後；配對裡的放那一筆的最後一列。
 */
export function pickNotes({ group, blanks }: Pick<Card, 'group' | 'blanks'>): { rows: readonly (readonly string[])[]; rest: readonly string[] } {
  if (blanks[0].target.order === undefined) return { rows: blanks.map(blank => group?.single ? singleExtras(blank) : []), rest: [] };
  const whole = blanks.length > 1 && blanks.every(({ target }) => target.line === blanks[0].target.line);
  const rows = blanks.map(({ target, prompt }, at) => {
    const later = blanks.slice(at + 1).filter(each => each.target.line === target.line);
    const own = prompt.extras.filter(text => !later.some(each => each.prompt.extras.includes(text)));
    return whole || later.length ? own : [...own, ...target.shared];
  });
  return { rows, rest: whole ? blanks[0].target.shared : [] };
}
