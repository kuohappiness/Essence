// 新舊兩版各做一課（tasks/english-compare.md）：真的流程與真的小 vault，AI 用假的，不花額度。
import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import type { Adapter, StepRequest } from '../tools/rule-test/adapters.ts';
import { runLesson } from '../tools/rule-test/lesson.ts';
import { REPLIES, SAMPLE_FORM } from './helpers/lesson-samples.ts';

const NOW = Date.parse('2027-02-01T10:00:00+08:00');
function setup(t: TestContext, replies: string[]) {
  const folder = mkdtempSync(join(tmpdir(), 'rule-test-lesson-')), pdf = join(folder, '教材.pdf'), sent: StepRequest[] = [];
  t.after(() => { rmSync(folder, { recursive: true, force: true }); });
  writeFileSync(pdf, '%PDF-1.4 假的');
  const adapter: Adapter = request => {
    sent.push(request);
    request.record('', '');
    const reply = replies.shift();
    return Promise.resolve(reply === undefined
      ? { kind: 'quota', message: '額度用完' }
      : { kind: 'ok', reply, session: `s${String(sent.length)}`, warnings: [], ms: 1000, models: [request.model], costUsd: request.resume === null ? 0.1 : 0.4, usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 7 } });
  };
  const run = (version: 'new' | 'old', unit = 'U9 Time'): Promise<string[]> => runLesson({ folder, version, form: { ...SAMPLE_FORM, unit, pick: true }, pdf, adapter, log() {}, now: () => NOW });
  return { folder, sent, replies, run, read: (path: string): string => readFileSync(join(folder, path), 'utf8') };
}
// 樣本的 沿用 指的是以前的卡組；這裡從空的 vault 開始，改成沒有沿用。
const WHY = REPLIES.why.replace(/p\.60｜.*\n/, '').replace(/ {4}- 容易搞混：.*\n/, '').replace(/## 說過去某個時候的事[\s\S]*?(?=## 以後再做)/, '');
const WORDS = REPLIES.words, QUESTIONS = REPLIES.questions.replace(/<<<第 4 筆>>>[\s\S]*$/, '');

void test('新版：停在哪一步就從哪一步接、不重送；退回的接著原來的對話；做好的下一課看得到', async t => {
  const made = setup(t, [REPLIES.copy, WHY]);
  await assert.rejects(made.run('new'), /words 沒有跑完（quota）/);
  assert.deepEqual(made.sent.map(({ model, pdf }) => [model, pdf !== null]), [['claude-haiku-5-5', true], ['claude-sonnet-5-5', true], ['claude-sonnet-5-5', true]]);
  made.replies.push(WORDS, REPLIES.counter, QUESTIONS, REPLIES['counter-questions'], ...Array.from({ length: 2 }, () => '<<<沒有要改的>>>'));
  const decks = await made.run('new');
  assert.equal(decks.length, 2);
  // 寫題目與退回的都接著原來的對話，只送最後一則、不再附教材。
  const again = made.sent.filter(({ resume }) => resume !== null);
  assert.deepEqual(again.map(({ resume, pdf, text }) => [resume, pdf, text.slice(0, 6)]), [['s2', null, '說明檢查過了'], ['s4', null, '有幾個地方要']]);
  assert.equal(made.sent.filter(({ text }) => text.includes('把附件的教材抄成兩份清單')).length, 1);
  for (const path of decks) assert.match(made.read(join('new', 'vault', path)), /^狀態: 啟用$[\s\S]*^格式: 2$/m);
  const result = JSON.parse(made.read('new/U9/結果.json')) as { 用量: { step: string; input: number; output: number; costUsd: number }[]; 卡組: { 進度: number; 題目: number }[] };
  assert.deepEqual([result.用量[0].input, result.用量[0].output], [15, 7]);
  // 接著原來對話的那一步，CLI 報的是累計：只記這一步的。
  for (const { step, costUsd } of result.用量) assert.equal(costUsd.toFixed(2), /^(questions|questions-again|words-again)$/.test(step) ? '0.30' : '0.10');
  assert.ok(result.卡組.every(each => each.進度 > 0 && each.題目 >= each.進度));
  await assert.rejects(made.run('new'), /已經做好了/);
  made.replies.splice(0, made.replies.length, REPLIES.copy);
  await assert.rejects(made.run('new', 'U10 Next'), /why 沒有跑完/);
  assert.match(made.sent.at(-1)!.text, /### 學過的知識點\n\n- [a-z0-9]{6} /);
});

void test('舊版：送外掛現在的英文提示，存進自己的 vault；格式有錯就停下、回覆留著', async t => {
  const made = setup(t, ['<<<全貌>>>\n全貌\n<<<架構>>>\n架構\n<<<卡組>>>\n國二上英文 U9 單字\n- borrow 英翻中\n    - borrow :: 借入\n<<<完>>>\n']);
  const [deck] = await made.run('old');
  assert.match(made.read(join('old', 'vault', deck)), /^狀態: 啟用$[\s\S]*borrow 英翻中/m);
  assert.equal(made.sent.length, 1);
  assert.match(made.sent[0].text, /- 學生已有的學習目標：無/);
  assert.match(made.sent[0].text, /- 點選填空：要|點選/);
  made.replies.push('亂寫');
  await assert.rejects(made.run('old', 'U10 Next'), /舊版的回覆存不了/);
  assert.equal(made.read('old/U10/步驟/old.md'), '亂寫');
});
