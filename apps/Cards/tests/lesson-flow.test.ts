import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { checkNotes, sha256OfBytes } from '../src/core/ai/index.ts';
import type { EmbeddedRules, LessonReplies, LessonStep } from '../src/core/ai/index.ts';
import { cardsClient, readConnection } from '../src/core/connect/index.ts';
import type { Material } from '../src/core/connect/index.ts';
import { createAiCards } from '../src/obsidian/ai-cards.ts';
import { createLesson, stepModel } from '../src/obsidian/lesson.ts';
import type { LessonRun } from '../src/obsidian/lesson.ts';
import { createState } from '../src/state/index.ts';
import { startFakeAi } from '../tools/fake-ai.ts';
import { machine } from './helpers/ai-direct.ts';
import { CARRIED_DECK, REPLIES, SAMPLE_FORM } from './helpers/lesson-samples.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';

// 用新規則製一課（tasks/english-cards-v2.md PR 5）：假 AI 伺服器（tools/fake-ai.ts，真的 fetch）＋執行（src/obsidian/lesson.ts）＋存草稿（ai-cards.ts）＋真的 createState。

const GOOGLE = 'https://generativelanguage.googleapis.com', NOW = Date.parse('2027-02-01T10:00:00+08:00');
const BYTES = new Uint8Array([37, 80, 68, 70, 1, 2, 3]);
const PAGES: Material = { name: '第九課.pdf', mediaType: 'application/pdf', data: BYTES, pages: 6, sha256: sha256OfBytes(BYTES) };
const DECKS = ['國二上英文 U9 單字', '國二上英文 U9 文法'].map(name => `Essence Cards/學業/國二上/英文/${name}.md`);
const subject = { subject: '英文', r3: true, core: true };

/** script 是每一步的回覆；broken 是那一步第一次送出時的錯（fake-ai 的模式）。 */
async function setup(t: TestContext, script: LessonReplies, broken: Partial<Record<LessonStep, string>> = {}) {
  const fake = await startFakeAi({ port: 0, chunkMs: 1 });
  const memory = createMemoryFiles(CARRIED_DECK), box = machine();
  const rules: EmbeddedRules = { english: [{ name: '英文', version: 'v1', text: '#', sha256: '0' }] };
  const steps: LessonStep[] = [];
  const post = (path: string, body: string): Promise<Response> => fetch(fake.url + path, { method: 'POST', body });
  const client = cardsClient(async (url, init) => {
    const step = steps.at(-1)!, mode = broken[step];
    await post('/__reply', script[step] ?? '');
    if (mode) { broken[step] = undefined; await post('/__next', JSON.stringify({ modes: [mode] })); }
    return fetch(url.replace(GOOGLE, fake.url), init as RequestInit);
  });
  const connection = readConnection({ provider: 'google', models: { google: 'gemini-3.8-flash' }, secrets: { google: 'k' } }, client.providers());
  const direct = { client, connection: () => connection, key: () => ({ ok: true as const, key: 'AIzaSy-lesson-flow-0000' }) };
  // eslint-disable-next-line prefer-const -- state 與流程互相參照
  let state: ReturnType<typeof createState>;
  const cards = createAiCards({
    rules, state: () => state, store: box.store, now: () => ({ ms: NOW, offset: 480 }), onError() {}, clipboard: () => Promise.resolve(), names: () => new Set(), named: () => [],
  });
  state = createState({ files: memory.files, device: 'PC-test', build: '0.8.0+1a2b3c4', delay: 1, fillIds: true, reserved: () => cards.reserved(), now: () => NOW, offset: () => 480 });
  t.after(async () => { await state.close(); await fake.close(); });
  await state.ready();
  let kept: string | null = null;
  const lesson = createLesson({
    cards: () => cards, direct, rules: { why: '【想通的規則】', english: '【英文規則】', words: '【單字規則】', counter: '【反例規則】' }, state: () => state,
    store: { load: () => kept === null ? null : JSON.parse(kept) as unknown, save: run => { kept = run === null ? null : JSON.stringify(run); } }, now: () => ({ ms: NOW, offset: 480 }),
  });
  return {
    fake, memory, state, lesson, steps, kept: () => kept === null ? null : JSON.parse(kept) as LessonRun,
    begin(): void { assert.ok(!('error' in lesson.begin(SAMPLE_FORM, subject, [PAGES]))); },
    go: (materials = [PAGES]) => lesson.go(materials, step => { steps.push(step); }),
  };
}
/** 做完的存成草稿：兩篇讀得到、沒有問題，做到一半的那一份清掉。 */
async function saved(made: Awaited<ReturnType<typeof setup>>, result: Awaited<ReturnType<typeof made.go>>): Promise<string[]> {
  assert.equal(result.kind, 'done', result.kind === 'stop' ? result.message : '');
  assert.ok(result.kind === 'done');
  // 8 份：fly 認、拼、過去式，look after 認、拼，文法 3 筆；沿用的算在原來那一篇。
  assert.deepEqual(await made.lesson.save(result), { kind: 'done', decks: DECKS, targets: 8 });
  assert.equal(made.kept(), null);
  return DECKS.map(path => {
    const text = made.memory.texts.get(path)!;
    assert.match(text, /^狀態: 草稿$/m);
    assert.match(text, /^格式: 2$/m);
    return text;
  });
}
const STEPS: LessonStep[] = ['copy', 'why', 'words', 'counter', 'questions', 'counter-questions'];

void test('全對：六步、教材附在要看課本的四步，存成兩篇格式 2 的草稿', async t => {
  const made = await setup(t, REPLIES);
  made.begin();
  const texts = await saved(made, await made.go());
  for (const [index, text] of texts.entries()) assert.deepEqual(checkNotes(text, made.state.preview(DECKS[index], text)), []);
  assert.deepEqual(made.steps, STEPS);
  // 寫題目接著想通的那一段對話：教材、第一則、回覆、這一則。
  assert.deepEqual(made.fake.seen.map(({ parts }) => parts.length), [2, 2, 2, 1, 4, 1]);
  // 再做一次同一課：只連以前的卡組，不連剛做好、還沒啟用的草稿。
  const before = made.state.aiKnown({ ...SAMPLE_FORM, unit: 'U10' }, subject).map(({ path }) => path);
  assert.ok(DECKS.every(path => before.includes(path)));
  made.begin();
  assert.deepEqual([...new Set(made.kept()?.known.map(({ path }) => path))], before.filter((path, at) => !DECKS.includes(path) && before.indexOf(path) === at));
});

void test('退回一次就好；退回還錯：最上面寫還沒處理好的', async t => {
  const wrong = 'W2｜推錯｜照著推會寫出 for 2020，正確是 since 2020｜沒說一段和一點';
  const again = '<<<第 2 筆>>>\n- for 還是 since，看一段還是一點\n    - 出處：p.63\n    - 為什麼：重寫過的說明。';
  const script: LessonReplies = { ...REPLIES, counter: REPLIES.counter.replace('W2｜找不到', wrong), 'why-again': again, 'counter-again': 'W1｜找不到' };
  const good = await setup(t, script);
  good.begin();
  const [, notes] = await saved(good, await good.go());
  assert.deepEqual(good.steps, ['copy', 'why', 'words', 'counter', 'why-again', 'counter-again', 'questions', 'counter-questions']);
  assert.match(notes, /重寫過的說明/);
  assert.doesNotMatch(notes, /還沒處理好的/);
  // 改兩次還錯：那一筆不寫題目，找別的答案的代號往前移。
  const bad = await setup(t, { ...script, 'counter-again': wrong.replace('W2', 'W1'), 'why-again-2': again, 'counter-again-2': wrong.replace('W2', 'W1'),
    questions: REPLIES.questions.replace(/<<<第 2 筆>>>[\s\S]*?(?=<<<第 3 筆>>>)/, ''), 'counter-questions': 'Q1｜have lived｜沒有\nQ2｜moved｜沒有\nQ3｜fly｜沒有\nQ4｜flew｜沒有\nQ5｜look after｜沒有\nQ6｜quit｜沒有' });
  bad.begin();
  const result = await bad.go();
  assert.ok(result.kind === 'done');
  assert.equal((await bad.lesson.save(result)).kind, 'done');
  assert.match(bad.memory.texts.get(DECKS[1])!, /> \[!warning\] 還沒處理好的\n> - 「for 還是 since/);
});

void test('中途斷掉：做好的留著、不重送，教材要選原本那一份；抄做不成就略過', async t => {
  const made = await setup(t, REPLIES, { words: 'cut', copy: 'e401' });
  made.begin();
  const stopped = await made.go();
  assert.deepEqual([stopped.kind, stopped.kind === 'stop' && stopped.step], ['stop', 'words']);
  assert.deepEqual([made.kept()?.replies.copy, made.kept()?.replies.why], [null, REPLIES.why]);
  const other = await made.go([{ ...PAGES, sha256: 'x' }]);
  assert.match(other.kind === 'stop' ? other.message : '', /請選原本的教材檔：第九課\.pdf/);
  const [words] = await saved(made, await made.go());
  assert.deepEqual(made.steps, ['copy', 'why', 'words', 'words', 'counter', 'questions', 'counter-questions']);
  assert.match(words, /單字有沒有漏，這一項沒有檢查/);
});

void test('用 Claude 時單字與題目用低思考、說明用高思考；想通的照設定，別家全部照設定', () => {
  const providers = cardsClient(() => Promise.reject(Error('不連線'))).providers(), of = (id: string) => providers.find(each => each.id === id)!;
  const claude = (['copy', 'make', 'words', 'counter', 'questions'] as const).map(worker => stepModel(of('anthropic'), 'claude-sonnet-5-5', worker));
  assert.deepEqual(claude.map(({ model }) => model), ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5-5']);
  assert.deepEqual(claude.slice(1).map(({ reasoning }) => reasoning), [null, 'low', 'high', 'low']);
  assert.deepEqual(stepModel(of('google'), 'gemini-3.8-flash', 'words'), { model: 'gemini-3.8-flash', reasoning: null });
});

void test('回覆讀不到要的那一段：停在那一步，再按一次重送那一步', async t => {
  const script = { ...REPLIES, why: '我先說明一下' }, made = await setup(t, script);
  made.begin();
  const stopped = await made.go();
  assert.match(stopped.kind === 'stop' ? stopped.message : '', /再按一次會重送這一步/);
  script.why = REPLIES.why;
  await saved(made, await made.go());
  assert.deepEqual(made.steps, ['copy', 'why', 'why', 'words', 'counter', 'questions', 'counter-questions']);
});
