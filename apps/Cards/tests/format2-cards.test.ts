import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck } from '../src/core/deck/index.ts';
import type { Prompt } from '../src/core/deck/index.ts';
import { RATE_DELAY } from '../src/review/index.ts';
import { answers, check, DECK, fill, keysOf, pick, rights, setup, stage, view } from './helpers/pick-session.ts';
import type { Harness } from './helpers/pick-session.ts';

// 格式 2 的點選卡（syntax.md §12-5、tasks/format-2-reader.md §5 PR 3）：兩個選項一次出兩題，一個目標一行紀錄。createSession 接真的 createState。

const head = (subject: string) => `---\n科目: ${subject}\n格式: 2\n---\n`;
const open = async (t: TestContext, text: string, subject: string) => {
  const h = await setup(t, { [DECK]: text }, '0.8.0+1a2b3c4');
  return { h, s: await h.open({ subject }) };
};
const asked = (prompt: Prompt): string => prompt.kind === 'qa' ? prompt.question : '';
/** 這張卡每一份出了哪幾題，照字母排。 */
const cells = (s: Parameters<typeof view>[0]): Record<string, string[]> => {
  const found: Record<string, string[]> = {};
  for (const { lt, prompt } of view(s).card.blanks) (found[lt] ??= []).push(asked(prompt));
  return Object.fromEntries(Object.entries(found).sort(([a], [b]) => a < b ? -1 : 1).map(([lt, list]) => [lt, list.sort()]));
};
const log = (h: Harness) => h.log().filter(line => 'r' in line);

const TWO = head('英文') + '- 上車 ^aaaaaa\n    - 比較：on;;in\n    - A ＿＿ the bus :: on\n    - B ＿＿ the train :: on\n    - C ＿＿ the ship :: on\n    - D ＿＿ the car :: in\n    - E ＿＿ the taxi :: in\n';

void test('比較兩個選項：第一次出就是每一份兩題；三個以上照舊，每個字鍵剛好一格時多放一題', async t => {
  const { s } = await open(t, TWO, '英文');
  assert.deepEqual(cells(s), { 'aaaaaa:in': ['D ＿＿ the car', 'E ＿＿ the taxi'], 'aaaaaa:on': ['A ＿＿ the bus', 'B ＿＿ the train'] });
  assert.deepEqual([...keysOf(s)].sort(), ['in', 'on']);
  const three = await open(t, TWO.replace('on;;in', 'on;;in;;by') + '    - F ＿＿ bike :: by\n', '英文');
  assert.deepEqual(Object.values(cells(three.s)).map(list => list.length).sort(), [1, 1, 2]);
});

void test('一份只有一題時就出一題', async t => {
  const { s } = await open(t, TWO.replace('    - E ＿＿ the taxi :: in\n', ''), '英文');
  assert.deepEqual(Object.values(cells(s)).map(list => list.length), [1, 2]);
});

void test('一題對、一題錯：一份一行，錯的在前面，對的放 also；兩題都算出過，下一次先出沒出過的', async t => {
  const { h, s } = await open(t, TWO, '英文');
  const wrongAt = view(s).card.blanks.findIndex(blank => blank.lt === 'aaaaaa:on');
  fill(h, s, (answer, at) => at === wrongAt ? null : answer);
  check(h, s);
  assert.equal(stage(s), 'result');
  const blanks = view(s).card.blanks, on = blanks.filter(blank => blank.lt === 'aaaaaa:on');
  h.clock.now += RATE_DELAY;
  assert.equal(s.commit(), true);
  await h.state.flush();
  const lines = log(h);
  assert.deepEqual(lines.map(({ lt }) => lt).sort(), ['aaaaaa:in', 'aaaaaa:on'], '一份一行');
  const written = lines.find(({ lt }) => lt === 'aaaaaa:on')!;
  const [miss, good] = [blanks[wrongAt], on.find(blank => blank !== blanks[wrongAt])!];
  assert.deepEqual([written.r, written.v, (written.also as { v: string; r: string }[]).map(({ v, r }) => [v, r])], ['miss', miss.prompt.fingerprint, [[good.prompt.fingerprint, 'good']]]);
  // 出題歷史兩題都算：再出的時候，先出還沒出過的 C。
  const { reviews } = h.state.history(), review = reviews.find(({ lt }) => lt === 'aaaaaa:on')!;
  assert.deepEqual([review.r, review.v, review.also], ['miss', miss.prompt.fingerprint, [good.prompt.fingerprint]]);
  h.clock.now += 86_400_000;
  const later = await h.open({ subject: '英文' });
  assert.ok(cells(later)['aaaaaa:on'].includes('C ＿＿ the ship'));
});

const SINGLE = head('自然') + '- 熱空氣 ^aaaaaa\n    - 選項：上升;;下降\n    - 天燈往哪裡？ :: 上升\n    - 煙往哪裡？ :: 上升\n    - 熱氣球關火？ :: 下降\n- 冷空氣 ^bbbbbb\n    - 選項：下降;;上升\n    - 冷氣的風往哪裡？ :: 下降\n    - 冰箱打開的白煙？ :: 下降\n';

void test('一般的單選兩個選項：一份兩題，一起出；同一個字鍵可以用好幾格', async t => {
  const { h, s } = await open(t, SINGLE, '自然');
  assert.deepEqual(cells(s), { aaaaaa: ['天燈往哪裡？', '煙往哪裡？'], bbbbbb: ['冰箱打開的白煙？', '冷氣的風往哪裡？'] });
  assert.deepEqual(answers(s).sort(), ['上升', '上升', '下降', '下降']);
  rights(h, s);
  assert.deepEqual(pick(s).cells.map(cell => cell.state), ['right', 'right', 'right', 'right']);
  h.clock.now += RATE_DELAY;
  assert.equal(s.rate('good'), true);
  await h.state.flush();
  assert.deepEqual(log(h).map(({ lt, r, also }) => [lt, r, (also as unknown[]).length]).sort(), [['aaaaaa', 'good', 1], ['bbbbbb', 'good', 1]]);
});

void test('舊格式的比較卡第一次照舊每個字一句，不受影響', async t => {
  const old = '---\n科目: 英文\n---\n- on（on、in） 比較 ^aaaaaa\n    - A ＿＿ the bus :: on\n    - B ＿＿ the train :: on\n- in（on、in） 比較 ^bbbbbb\n    - D ＿＿ the car :: in\n    - E ＿＿ the taxi :: in\n';
  assert.deepEqual(parseDeck(old).targets.map(target => target.kind?.id === 'group' && target.kind.group.twice), [undefined, undefined]);
  const { s } = await open(t, old, '英文');
  assert.deepEqual(Object.values(cells(s)).map(list => list.length).sort(), [1, 2]);
});
