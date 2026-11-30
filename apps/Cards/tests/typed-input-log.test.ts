import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { missingLogLines } from '../src/core/backup/index.ts';
import { encodeEntry, mergeHistory, parseLine } from '../src/core/study/index.ts';
import type { NewEntry } from '../src/core/study/index.ts';
import { AWAY_LIMIT, RATE_DELAY } from '../src/review/index.ts';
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

// 查核 F2：彎引號與不換行空白是 typedKey 會換掉的（D-158），存的要是換之前的。
void test('驗收 1：第 1 步拼錯，那一行有 input，是送出的原字（前後空白、彎引號、不換行空白、全形字母都留著），在 typed 後、retry 前', async t => {
  const { h } = await answer(t, s => { type(s, ' ｋnew\u00a0I’ve  '); type(s, 'have known'); });
  const [line] = h.log();
  assert.equal(line.input, ' ｋnew\u00a0I’ve  ');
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

const LOG = 'Essence Cards/紀錄/2026-12 iPhone-test.jsonl';
const BASE: NewEntry = { lt: 'grammr', r: 'near', v: 'a1b2c3d4', typed: 'wrong', retry: 'right' };
const NEXT = encodeEntry('2026-12-02T20:16:00.000+08:00', { lt: 'other0', r: 'good', v: '0badf00d' });
const FORGED = encodeEntry('2026-12-02T20:15:04.000+08:00', { lt: 'evil00', r: 'easy', v: 'deadbeef' });
const FORGED_UNDO = encodeEntry('2026-12-02T20:15:05.000+08:00', { undo: '2026-12-01T00:00:00.000+08:00' });
const withoutInput = encodeEntry(T, BASE);

// 查核 F3 第 1 點：輸入框可能送進來的字都寫成一行、讀回逐字相同，重播和沒有 input 的同一行一樣。
void test('驗收 9：內容邊界寫成一行、讀回相同，mergeHistory 和沒有 input 的一樣', () => {
  const plain = mergeHistory([{ path: LOG, text: withoutInput + '\n' + NEXT + '\n' }]);
  for (const input of ['say "hi"', 'back\\slash\\', 'a\nb', 'a\r\nb', 'a\u0000b', 'a\u2028b', '😀👨‍👩‍👧', '\ud800x', 'x\udc00', FORGED, FORGED_UNDO]) {
    const line = encodeEntry(T, { ...BASE, input });
    assert.equal(line.includes('\n') || line.includes('\r') || line.includes('\u0000'), false, JSON.stringify(input));
    assert.equal((JSON.parse(line) as { input: string }).input, input);
    assert.deepEqual(mergeHistory([{ path: LOG, text: line + '\n' + NEXT + '\n' }]), plain, JSON.stringify(input));
  }
});

// 查核 F3 第 2 點（syntax §5-2）：寫到 input 中間斷掉、黏上下一行，不救出 input 裡偽造的作答與取消。
void test('驗收 10：在 input 中間截斷再黏上下一行，不多出作答與取消，下一行救得回來', () => {
  const line = encodeEntry(T, { ...BASE, input: FORGED + FORGED_UNDO });
  const start = line.indexOf('"input"');
  for (let cut = start; cut < line.length - 1; cut++) {
    const history = mergeHistory([{ path: LOG, text: line.slice(0, cut) + NEXT + '\n' }]);
    assert.deepEqual(history.reviews.map(e => e.lt), ['other0'], 'cut ' + String(cut));
    assert.deepEqual(history.cancelled, [], 'cut ' + String(cut));
  }
});

void test('驗收 11：衝突副本裡同一個 t、只差 input 的兩行併成一筆', () => {
  const a = encodeEntry(T, { ...BASE, input: 'knew' });
  const b = encodeEntry(T, { ...BASE, input: 'knows' });
  const history = mergeHistory([{ path: LOG, text: a + '\n' }, { path: LOG.replace('.jsonl', ' 2.jsonl'), text: b + '\n' + withoutInput + '\n' }]);
  assert.equal(history.reviews.length, 1);
  assert.deepEqual(history.problems, []);
});

void test('驗收 12：還原照抄備份有、現在沒有的那一行，input 逐字留著', () => {
  const line = encodeEntry(T, { ...BASE, input: ' I’ve\u00a0"knew" ' });
  assert.deepEqual(missingLogLines([{ path: LOG, text: NEXT + '\n' + line + '\n' }], [{ path: LOG, text: NEXT + '\n' }]),
    [{ source: '2026-12 iPhone-test', lines: [line] }]);
  assert.deepEqual(missingLogLines([{ path: LOG, text: line + '\n' }], [{ path: LOG, text: line + '\n' }]), []);
});

void test('驗收 13：第 1 步按「沒印象」、第 2 步拼錯，沒有 input', async t => {
  const { h } = await answer(t, s => { s.act({ kind: 'skip' }); type(s, 'has know'); type(s, 'have known'); }, 'miss');
  assert.deepEqual([h.log()[0].typed, h.log()[0].retry, 'input' in h.log()[0]], ['skip', 'wrong', false]);
});

void test('驗收 14：拼錯後切走超過 60 秒重來，拼對時那一行沒有殘留的 input', async t => {
  const h = await setup(t, { [P]: GRAMMAR });
  const s = await h.open({ subject: '英文' });
  type(s, 'knew');
  s.pause(); h.clock.now += AWAY_LIMIT + 1;
  assert.equal(s.resume(), true);
  type(s, 'have known');
  h.clock.now += RATE_DELAY;
  assert.equal(s.rate('good'), true);
  await h.state.flush();
  assert.deepEqual([h.log()[0].typed, 'input' in h.log()[0]], ['right', false]);
});
