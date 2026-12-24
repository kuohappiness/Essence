// 反例檢查的驗證指令（tasks/english-cards-v2.md §4）：樣本、提示、照代號計分；AI 用假的，不花額度。
import test from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { StepRequest } from '../tools/rule-test/adapters.ts';
import { COUNTER_SAMPLES } from '../tools/rule-test/counter-samples.ts';
import { counterPrompt, runCounter, scoreReply, shuffled } from '../tools/rule-test/counter.ts';

const RULE = readFileSync(new URL('../docs/card-rules/next/v2/counter.md', import.meta.url), 'utf8');
/** 照樣本寫一份回覆：寫錯的漏 miss 條，正確的誤殺 kill 條。 */
function replyFor(samples: typeof COUNTER_SAMPLES, miss: number, kill: number): string {
  let missed = 0, killed = 0;
  return samples.map((sample, i) => {
    const flag = sample.flaw ? missed++ >= miss : killed++ < kill;
    return `W${String(i + 1)}｜${flag ? '推錯｜照著推會寫錯｜少了條件' : '找不到'}`;
  }).join('\n');
}

void test('樣本：10 條寫錯的、10 條正確的，名稱不重複；提示裡沒有答案，也不和 counter.md 的例子重複', () => {
  assert.equal(COUNTER_SAMPLES.length, 20);
  assert.equal(COUNTER_SAMPLES.filter(sample => sample.flaw).length, 10);
  assert.equal(new Set(COUNTER_SAMPLES.map(sample => sample.name)).size, 20);
  const prompt = counterPrompt(RULE, COUNTER_SAMPLES);
  for (const { flaw } of COUNTER_SAMPLES) if (flaw) assert.ok(!prompt.includes(flaw.wrong) && !prompt.includes(flaw.right), flaw.wrong);
  const sent = COUNTER_SAMPLES.flatMap(sample => [sample.name, ...sample.lines]).join('\n');
  for (const word of ['since', 'different', '被動', 'have known']) assert.ok(!sent.includes(word), word);
});

void test('提示只送標記以下的規則；同一次的順序固定，換一次就不同', () => {
  const prompt = counterPrompt(RULE, shuffled(COUNTER_SAMPLES, '1'));
  assert.ok(prompt.startsWith('## 你要做的事'));
  assert.ok(!prompt.includes('還沒接進外掛'));
  assert.equal(prompt.match(/^W\d+　/gm)?.length, 20);
  assert.deepEqual(shuffled(COUNTER_SAMPLES, '1'), shuffled(COUNTER_SAMPLES, '1'));
  assert.notDeepEqual(shuffled(COUNTER_SAMPLES, '1'), shuffled(COUNTER_SAMPLES, '2'));
});

void test('過關的界線：抓到 8、誤殺 2 過；抓到 7 或誤殺 3 不過；「少見」「兩種都對」不算推翻', () => {
  const samples = shuffled(COUNTER_SAMPLES, '1');
  const score = (reply: string): unknown => { const got = scoreReply(reply, samples); return 'problems' in got ? got : [got.caught, got.killed, got.pass]; };
  assert.deepEqual(score(replyFor(samples, 2, 2)), [8, 2, true]);
  assert.deepEqual(score(replyFor(samples, 3, 0)), [7, 0, false]);
  assert.deepEqual(score(replyFor(samples, 0, 3)), [10, 3, false]);
  assert.deepEqual(score(replyFor(samples, 0, 10).replaceAll('推錯', '兩種都對')), [0, 0, false]);
  assert.deepEqual(score(replyFor(samples, 0, 10).replaceAll('推錯', '少見')), [0, 0, false]);
  assert.deepEqual(score(replyFor(samples, 0, 0).replaceAll('推錯', '推不出來')), [10, 0, true]);
});

void test('少一個、重複、多出來的代號、認不得的回答：整次不算', () => {
  const samples = COUNTER_SAMPLES.slice(0, 2);
  assert.deepEqual(scoreReply('W1｜找不到', samples), { problems: ['W2 沒有回答'] });
  assert.deepEqual(scoreReply('W1｜找不到\nW1｜推錯｜a\nW2｜找不到\nW3｜找不到', samples), { problems: ['W1 重複', 'W3 不是送出去的代號'] });
  assert.deepEqual(scoreReply('W1｜很好\nW2｜找不到', samples), { problems: ['W1 認不得：很好'] });
});

void test('跑一次：存提示、回覆與結果；同一個資料夾不重跑；讀不完整時留下回覆、沒有結果', async () => {
  const root = mkdtempSync(join(tmpdir(), 'counter-test-'));
  try {
    const samples = shuffled(COUNTER_SAMPLES, '1');
    const requests: StepRequest[] = [];
    const answer = (reply: string) => (request: StepRequest) => { requests.push(request); return Promise.resolve({ kind: 'ok' as const, reply, session: null, warnings: [], ms: 1000, models: [] }); };
    const folder = join(root, '一');
    assert.equal(await runCounter(folder, '1', RULE, answer(replyFor(samples, 1, 0))), true);
    assert.equal(readFileSync(join(folder, '提示.md'), 'utf8'), requests[0].text);
    const report = readFileSync(join(folder, '結果.md'), 'utf8');
    assert.match(report, /抓到 9 條.*誤殺 0 條/);
    assert.equal(report.match(/^- ✗/gm)?.length, 1);
    await assert.rejects(runCounter(folder, '1', RULE, answer('')), /已經有了/);
    assert.equal(requests.length, 1);
    await assert.rejects(runCounter(join(root, '二'), '1', RULE, answer('W1｜找不到')), /這一次不算/);
    assert.ok(existsSync(join(root, '二', '回覆.md')) && !existsSync(join(root, '二', '結果.md')));
  } finally { rmSync(root, { recursive: true, force: true }); }
});
