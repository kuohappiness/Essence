import { parseDeck } from '../../src/core/deck/index.ts';
import { encodeEntry } from '../../src/core/study/index.ts';
import type { State } from '../../src/state/index.ts';

/** 以前背過的紀錄放的檔：和測試自己的紀錄檔分開。 */
const LEARNED = 'Essence Cards/紀錄/2026-10 iPad-test.jsonl';

/**
 * 英文的字要會過一次才排進每天的複習（D-273）。測試要今天的份出英文卡時，替每個字補一筆 10-08 的「記住了」（10-24 到期），照筆記的先後一分鐘一筆：
 * 有中翻英的補中翻英，只有英翻中的補英翻中。
 */
export function learned(texts: Record<string, string>): Record<string, string> {
  const lines = Object.values(texts).flatMap(text => {
    const targets = parseDeck(text).targets.filter(target => target.id !== null && target.direction !== null && target.ok);
    return targets.filter(target => target.direction === 'zh-en' || !targets.some(other => other.direction === 'zh-en' && other.pairKey === target.pairKey)).map(target => target.id ?? '');
  });
  if (!lines.length) return texts;
  return { ...texts, [LEARNED]: [...new Set(lines)].map((lt, i) => encodeEntry(`2026-10-08T19:${String(i).padStart(2, '0')}:00.000+08:00`, { lt, r: 'good', v: '12345678' })).join('\n') + '\n' };
}

/** 從首頁的第一課按「背單字」，一批全部答對；回傳出過的目標。clock 是那個 state 的時間，一張 20 秒。 */
export function studyBatch(state: State, clock: { now: number }): string[] {
  const seen: string[] = [], [row] = state.selfRows(), pick = { self: row.key, since: clock.now };
  for (let next = state.next(pick); next.kind === 'card' && seen.length < 50; next = state.next(pick)) {
    seen.push(next.card.lt);
    clock.now += 20_000;
    state.answer({ lt: next.card.lt, r: 'good', v: '12345678' });
  }
  return seen;
}
