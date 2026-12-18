import { termKey, termRank } from './sources.ts';
import type { DeckProps } from './types.ts';

// 畫面上的科目名稱照學段（Kuo 2026-12-18）：國小國語、國中英文、國小社會、國中自然。
// 只改顯示：卡組屬性 `科目` 的值、篇名、找已有目標與考試範圍比對都照原字（syntax §2-1）。

const STAGE_NAME: Readonly<Record<string, string>> = { 小: '國小', 國: '國中', 高: '高中' };
const HAS_STAGE = /^(?:國小|國中|高中)/;

/**
 * 一科在畫面上的名稱：屬性 `科目` 的值前面加學段，學段從這一科卡組的年級學期看出來。
 * 年級學期都認不得、或同一科跨了學段時照原字（分不出是哪個學段，不猜）；沒寫年級學期的不算；已經寫了學段的不再加。
 * 不是學業的卡組（null）是「其他」。
 */
export function subjectLabel(subject: string | null, terms: Iterable<string | null>): string {
  if (subject === null) return '其他';
  if (HAS_STAGE.test(subject)) return subject;
  const stages = new Set<string>();
  for (const term of terms) {
    if (term === null || !term.trim()) continue;
    const key = termKey(term);
    stages.add(termRank(key) === null ? '' : key[0]);
  }
  const [stage] = stages;
  return stages.size === 1 && stage ? STAGE_NAME[stage] + subject : subject;
}

/** 沒有年級學期可看的畫面（今日複習、小考列）：照讀得懂的卡組裡同一科的年級學期給名稱。 */
export function subjectLabels(decks: readonly { deck: { props: Pick<DeckProps, 'subject' | 'term'> } }[]): (subject: string | null) => string {
  const terms = new Map<string, (string | null)[]>();
  for (const { deck } of decks) {
    const { subject, term } = deck.props;
    if (subject === null) continue;
    const list = terms.get(subject);
    if (list) list.push(term); else terms.set(subject, [term]);
  }
  return subject => subjectLabel(subject, subject === null ? [] : terms.get(subject) ?? []);
}
