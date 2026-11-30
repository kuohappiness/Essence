import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { encodeEntry, parseLine } from '../src/core/study/index.ts';
import type { NewEntry } from '../src/core/study/index.ts';
import { RATE_DELAY } from '../src/review/index.ts';
import type { Session } from '../src/review/index.ts';
import { setup } from './helpers/pick-session.ts';

// 打字卡第 1 步拼錯時存孩子打的原字（tasks/typed-wrong-input.md §2、§4，D-256）。預期值照任務說明手寫。

const P = 'Essence Cards/英文/L3 文法.md';
const GRAMMAR = `---
科目: 英文
---
- 現在完成式（從過去持續到現在） 文法 ^grammr
    - I ＿＿ Tom since I was six. (know) :: have known | 've known
`;
const T = '2026-12-02T20:15:03.250+08:00';

function type(s: Session, text: string): void {
  s.act({ kind: 'input', text });
  s.act({ kind: 'submit' });
}
/** 走完一張文法打字卡、自評、寫進紀錄。 */
async function answer(t: TestContext, steps: (s: Session) => void, rating: 'near' | 'miss' | 'good' = 'near') {
  const h = await setup(t, { [P]: GRAMMAR });
  const s = await h.open({ subject: '英文' });
  steps(s);
  h.clock.now += RATE_DELAY;
  assert.equal(s.rate(rating), true);
  await h.state.flush();
  return { h, s };
}

void test('驗收 1：第 1 步拼錯，那一行有 input，是送出的原字（前後空白、全形字母都留著），在 typed 後、retry 前', async t => {
  const { h } = await answer(t, s => { type(s, ' ｋnew  '); type(s, 'have known'); });
  const [line] = h.log();
  assert.equal(line.input, ' ｋnew  ');
  assert.deepEqual(Object.keys(line), ['t', 'lt', 'r', 'v', 'typed', 'input', 'retry']);
  assert.deepEqual([line.typed, line.retry], ['wrong', 'right']);
});

void test('驗收 2：第 1 步拼對沒有 input', async t => {
  const { h } = await answer(t, s => type(s, 'have known'), 'good');
  assert.equal('input' in h.log()[0], false);
});

void test('驗收 2：框裡打了字再按「沒印象」，沒有 input', async t => {
  const { h } = await answer(t, s => {
    s.act({ kind: 'input', text: 'knew' });
    s.act({ kind: 'skip' });
    type(s, 'have known');
  }, 'miss');
  assert.equal(h.log()[0].typed, 'skip');
  assert.equal('input' in h.log()[0], false);
});

void test('驗收 3：第 2 步再打別的字、第 3 步照打，input 仍是第 1 步的字', async t => {
  const { h } = await answer(t, s => { type(s, 'knew'); type(s, 'has know'); type(s, 'have known'); }, 'miss');
  assert.deepEqual([h.log()[0].input, h.log()[0].retry], ['knew', 'wrong']);
});

void test('驗收 4：超過 100 個字元只留前 100 個 code point，不切開兩個單位的字', async t => {
  const long = 'a'.repeat(99) + '😀' + 'bbb';
  const { h } = await answer(t, s => { type(s, long); type(s, 'have known'); });
  assert.equal(h.log()[0].input, 'a'.repeat(99) + '😀');
});

void test('驗收 5：回看改評分，undo 之後的新行帶同一個 input', async t => {
  const { h, s } = await answer(t, s => { type(s, 'knew'); type(s, 'have known'); });
  s.back();
  s.rate('miss');
  await h.state.flush();
  const raw = h.log();
  assert.deepEqual(raw.map(line => line.r ?? 'undo'), ['near', 'undo', 'miss']);
  assert.deepEqual([raw[0].input, raw[2].input], ['knew', 'knew']);
});

void test('驗收 6：parseLine 讀有 input 的行，和沒有 input 的同一行相同', () => {
  const base: NewEntry = { lt: 'grammr', r: 'near', v: 'a1b2c3d4', typed: 'wrong', retry: 'right' };
  const plain = encodeEntry(T, base);
  const withInput = encodeEntry(T, { ...base, input: 'recieve ' });
  assert.equal(withInput, '{"t":"2026-12-02T20:15:03.250+08:00","lt":"grammr","r":"near","v":"a1b2c3d4","typed":"wrong","input":"recieve ","retry":"right"}');
  assert.deepEqual(parseLine(withInput), parseLine(plain));
});

void test('驗收 7：寫入前擋下不合契約的 input，檔案不多一行', async t => {
  const h = await setup(t, { [P]: GRAMMAR });
  const base = { lt: 'grammr', r: 'near', v: 'a1b2c3d4' } as const;
    const bad: NewEntry[] = [
    { ...base, r: 'good', typed: 'right', input: 'knew' },
    { ...base, r: 'miss', typed: 'skip', input: 'knew', retry: 'skip' },
    { ...base, input: 'knew' },
    { ...base, typed: 'wrong', input: '', retry: 'right' },
    { ...base, typed: 'wrong', input: 'x'.repeat(101), retry: 'right' },
    { ...base, typed: 'wrong', input: 3 as unknown as string, retry: 'right' },
  ];
  for (const entry of bad) assert.throws(() => h.state.answer(entry), /這筆紀錄不能寫（input/, JSON.stringify(entry));
  await h.state.flush();
  assert.deepEqual(h.log(), []);
  h.state.answer({ ...base, typed: 'wrong', input: 'x'.repeat(100), retry: 'right' });
  await h.state.flush();
  assert.equal(h.log()[0].input, 'x'.repeat(100));
});
