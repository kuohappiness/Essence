import test from 'node:test';
import assert from 'node:assert/strict';
import { lastCard } from '../src/core/study/index.ts';
import type { ReviewEntry } from '../src/core/study/index.ts';

// 剛才那張（D-266 第 2 點）；提早出的選法在 review-session.test.ts 的 D-266 兩則。預期值照決定手寫。

const entry = (t: string, at: number, lt: string, extra: Partial<ReviewEntry> = {}): ReviewEntry => ({ kind: 'review', t, at, offset: 480, lt, r: 'miss', v: null, typed: null, src: null, ...extra });

void test('剛才那張：最後一筆作答，同一張卡的好幾行（with）都算；錯題補強不算；沒有紀錄是空的', () => {
  assert.deepEqual([...lastCard([])], []);
  assert.deepEqual([...lastCard([entry('t1', 1000, 'a'), entry('t2', 2000, 'b')])], ['b']);
  const card = [entry('t1', 1000, 'a'), entry('t2', 2000, 'b'), entry('t3', 2001, 'c', { with: 't2' }), entry('t4', 2002, 'd', { with: 't2' })];
  assert.deepEqual([...lastCard(card)].sort(), ['b', 'c', 'd']);
  assert.deepEqual([...lastCard([...card, entry('t5', 3000, 'm', { src: 'mistake' })])].sort(), ['b', 'c', 'd'], '錯題補強之後的最後一筆還是那張卡');
});
