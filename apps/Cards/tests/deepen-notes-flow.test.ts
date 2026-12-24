import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import type { LessonReplies, LessonStep } from '../src/core/ai/index.ts';
import { cardsClient, readConnection } from '../src/core/connect/index.ts';
import { encodeEntry } from '../src/core/study/index.ts';
import { readiness } from '../src/obsidian/deepen.ts';
import { createDeepenNotes } from '../src/obsidian/deepen-notes.ts';
import type { DeepenRun } from '../src/obsidian/deepen-notes.ts';
import { createState } from '../src/state/index.ts';
import { startFakeAi } from '../tools/fake-ai.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';
import { all, button, sleep, texts } from './helpers/modal-dom.ts';
import type { El } from './helpers/modal-dom.ts';
import { createObsidianStub } from './helpers/obsidian.ts';

// 新格式的加深從頭到尾（tasks/deepen-format-2.md〈6〉）：假 AI 伺服器＋真的 createState，從按下去到寫進筆記、存好快照；複習紀錄照原來的鍵接著算。

const PATH = 'Essence Cards/學業/國二上/英文/國二上英文 U5 文法.md';
const NOTES = `---\n年級學期: 國二上\n科目: 英文\n單元: U5\n狀態: 啟用\n格式: 2\n需要版本: 0.8.0\n---\n
- 從以前到現在都這樣，用 have 加過去分詞 ^k5t2rb
    - 為什麼：從以前開始，到現在還是這樣。
    - 打字：I ==have lived== here since 2020. (live)

- for 還是 since，看是一段還是一點 ^w8n3fd
    - 選項：for;;since
    - They stayed ==for== three days.
    - I have been here ==since== Monday.

## 以後再做

- have been to 和 have gone to 差在人回來了沒有 ^c4h7mz
`;
const GOOD = /```\n(<<<加深>>>[\s\S]*?)\n```/.exec(readFileSync(new URL('../docs/card-rules/next/v2/deepen.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n'))![1];
const FINE = 'W1｜找不到\nQ1｜since｜沒有｜猜不到\nQ2｜for｜沒有｜猜不到\nQ3｜gone｜沒有｜猜不到\nQ4｜been｜沒有｜猜不到\nQ5｜gone｜沒有｜猜不到\nQ6｜been｜沒有｜猜不到\nL1｜通';
/** w8n3fd 答錯三天：常錯。 */
const LOG = { 'Essence Cards/紀錄/2027-01 PC-test.jsonl': [20, 25, 30].map(day => encodeEntry(`2027-01-${String(day)}T18:00:00.000+08:00`, { lt: 'w8n3fd', r: 'miss', v: '12345678' })).join('\n') + '\n' };
const settle = (): Promise<void> => new Promise(resolve => { setTimeout(resolve, 20); });

async function setup(t: TestContext, script: LessonReplies, files: Record<string, string> = {}) {
  const NOW = Date.parse('2027-02-01T10:00:00+08:00'), fake = await startFakeAi({ port: 0, chunkMs: 1 }), memory = createMemoryFiles({ [PATH]: NOTES, ...files }), steps: LessonStep[] = [];
  const client = cardsClient(async (url, init) => {
    await fetch(fake.url + '/__reply', { method: 'POST', body: script[steps.at(-1)!] ?? '' });
    return fetch(url.replace('https://generativelanguage.googleapis.com', fake.url), init as RequestInit);
  });
  const connection = readConnection({ provider: 'google', models: { google: 'gemini-3.8-flash' }, secrets: { google: 'k' } }, client.providers());
  const state = createState({ files: memory.files, device: 'PC-test', build: '0.8.0+1a2b3c4', delay: 1, fillIds: true, now: () => NOW, offset: () => 480 });
  t.after(async () => { await state.close(); await fake.close(); });
  await state.ready();
  const box: { kept: DeepenRun | null; unsaved: boolean } = { kept: null, unsaved: false };
  const make = () => createDeepenNotes({
    direct: { client, connection: () => connection, key: () => ({ ok: true as const, key: 'AIzaSy-deepen-0000' }) }, rules: { why: '【想通】', english: '【英文】', words: '【單字】', counter: '【反例】', deepen: '【加深】' },
    state: () => state, store: { load: () => box.kept === null ? null : JSON.parse(JSON.stringify(box.kept)) as unknown, save: run => { box.kept = run; } }, now: () => ({ ms: NOW, offset: 480 }),
    editor: () => null, unsaved: () => Promise.resolve(box.unsaved), names: () => new Set(),
  });
  const deepen = make();
  const snapshots = (): string[] => [...memory.texts.keys()].filter(path => /AI 輸出\/[^/]+ 加深\.md$/.test(path));
  return { memory, state, deepen, make, box, steps, snapshots, begin: (direction = '') => deepen.begin(PATH, { subject: '英文', r3: true, core: true }, direction, []), go: () => deepen.go([], step => { steps.push(step); }) };
}

void test('從按下去到寫進筆記：常錯的看複習紀錄；原文與快照存好；再按一次不會多寫', async t => {
  const made = await setup(t, { why: GOOD, counter: FINE }, LOG);
  const run = await made.begin();
  assert.ok(!('error' in run), JSON.stringify(run));
  assert.deepEqual([made.memory.texts.get(PATH), run.mastery.w8n3fd], [NOTES, 'weak']);
  const result = await made.go();
  assert.ok(result.kind === 'done', result.kind === 'stop' ? result.message : '');
  assert.deepEqual([made.steps, result.done.notices, made.memory.texts.get(PATH)], [['why', 'counter'], [], NOTES]);

  assert.deepEqual(await made.deepen.save(result.done, result.done.additions), { kind: 'done' });
  const text = made.memory.texts.get(PATH)!;
  assert.equal(text.split('\n').filter(line => !NOTES.split('\n').includes(line)).length, 16);
  assert.deepEqual(made.state.decks()[0].deck.targets.map(({ id, prompts }) => [id, prompts.length]), [['k5t2rb', 1], ['w8n3fd', 4], ['c4h7mz', 4]]);
  // 原來的進度照鍵接著算。
  const after = readiness(made.state, PATH, 2);
  assert.ok(after.ok);
  assert.deepEqual([made.state.history().reviews.length, after.mastery.get('w8n3fd'), after.mastery.get('c4h7mz')], [3, 'weak', 'unstable']);
  assert.equal(made.box.kept, null);
  const [snapshot] = made.snapshots();
  assert.match(made.memory.texts.get(snapshot)!, /工作: 加深\n[^]*規則版本: 格式 2 的加深規則 v2\.0\n[^]*# 加進筆記的\n\n- w8n3fd for 還是 since[^]*- c4h7mz have been to/);
  assert.equal([...made.memory.texts.keys()].filter(path => path.includes('/原文/')).length, 3);

  // 寫好筆記、還沒存快照就關掉：重開再按，不會多寫一次。
  made.box.kept = run;
  const again = made.make();
  assert.deepEqual(await again.save(result.done, result.done.additions), { kind: 'done' });
  assert.equal(made.memory.texts.get(PATH), text);
});

void test('不留的那一筆不寫；沒存的字、這段時間改過、不是啟用的卡組都不寫', async t => {
  const made = await setup(t, { why: GOOD, counter: FINE }, LOG);
  assert.ok(!('error' in await made.begin()));
  const result = await made.go();
  assert.ok(result.kind === 'done');
  const all = result.done.additions, message = async (chosen = all): Promise<string> => { const saved = await made.deepen.save(result.done, chosen); return saved.kind === 'stop' ? saved.message : saved.kind; };
  made.box.unsaved = true;
  assert.match(await message(), /還沒存進去的字/);
  made.box.unsaved = false;
  made.memory.write(PATH, NOTES.replace('three days.', 'two weeks.'));
  await settle();
  assert.match(await message(), /改過了，沒有寫：「for 還是 since/);
  made.memory.write(PATH, NOTES.replace('three days.', 'two weeks.').replace('狀態: 啟用', '狀態: 草稿'));
  await settle();
  assert.match(await message(), /草稿/);
  assert.deepEqual([made.snapshots(), made.box.kept !== null], [[], true]);
  // 只留另一筆：改過的那一筆不影響。
  const edited = NOTES.replace('three days.', 'two weeks.');
  made.memory.write(PATH, edited);
  await settle();
  assert.equal(await message(all.slice(1)), 'done');
  assert.ok(made.memory.texts.get(PATH)!.startsWith(edited));
});

void test('別篇已經用「沿用」在出題的：開始時就不做；看的時候才開始沿用的，按下去也不寫', async t => {
  const U6 = PATH.replace('U5', 'U6'), carry = `${NOTES.slice(0, NOTES.indexOf('- 從以前')).replace('單元: U5', '單元: U6')}- 沿用：[[國二上英文 U5 文法#^c4h7mz|have been to 和 have gone to 差在人回來了沒有]]\n    - 「去過」日本兩次，用哪一個？ :: have been to\n`;
  const there = await setup(t, {}, { ...LOG, [U6]: carry }), run = await there.begin();
  assert.ok(!('error' in run));
  assert.deepEqual(run.carried, ['c4h7mz']);
  there.box.kept = { ...run, replies: { why: GOOD, counter: FINE, 'why-again': '<<<沒有要改的>>>' } };
  const result = await there.go();
  assert.ok(result.kind === 'done');
  assert.deepEqual([result.done.additions.map(({ id }) => id), await there.deepen.save(result.done, result.done.additions)], [['w8n3fd'], { kind: 'done' }]);
  assert.ok(there.state.decks().flatMap(({ deck }) => deck.targets.map(({ id }) => id)).every(id => id === null || !id.startsWith('c4h7mz:')));

  const late = await setup(t, { why: GOOD, counter: FINE }, LOG);
  assert.ok(!('error' in await late.begin()));
  const made = await late.go();
  assert.ok(made.kind === 'done' && made.done.additions.length === 2);
  late.memory.write(U6, carry);
  await settle();
  const refused = await late.deepen.save(made.done, made.done.additions);
  assert.ok(refused.kind === 'stop' && /別篇已經用「沿用」在出題，沒有寫：「have been to/.test(refused.message), JSON.stringify(refused));
  assert.equal(late.memory.texts.get(PATH), NOTES);
  assert.deepEqual(await late.deepen.save(made.done, made.done.additions.slice(0, 1)), { kind: 'done' });
});

void test('中途關掉再接：收到的不重送；沒有要做的、舊格式的不送', async t => {
  const made = await setup(t, { why: GOOD }, LOG);
  assert.ok(!('error' in await made.begin()));
  made.box.kept = { ...made.box.kept!, replies: { why: GOOD, counter: FINE } };
  const result = await made.go();
  assert.deepEqual([result.kind, made.steps], ['done', []]);
  made.deepen.drop();
  made.memory.write(PATH, NOTES.slice(0, NOTES.indexOf('## 以後再做')).replace(/- for 還是[^]*/, ''));
  await settle();
  const none = await made.begin();
  assert.ok('error' in none && none.error.includes('沒有要加深的'));
  assert.ok(!('error' in await made.begin('多練一點打字')));
  made.memory.write(PATH, NOTES.replace('格式: 2\n', ''));
  await settle();
  const old = await made.begin();
  assert.ok('error' in old && old.error.includes('新格式'), JSON.stringify(old));
});

void test('開發版的視窗：列出要加的每一行，取消打勾的不寫，按了才寫', async t => {
  const made = await setup(t, {}, LOG);
  assert.ok(!('error' in await made.begin()));
  made.box.kept = { ...made.box.kept!, replies: { why: GOOD, counter: FINE } };
  const code = (await build({
    absWorkingDir: fileURLToPath(new URL('../', import.meta.url)), stdin: { contents: "export { openDeepenNotes } from './src/obsidian/dev-deepen.ts';", resolveDir: fileURLToPath(new URL('../', import.meta.url)), loader: 'ts' },
    bundle: true, format: 'cjs', platform: 'browser', target: 'es2022', write: false, external: ['obsidian'], define: { LESSON_RULES: JSON.stringify('{"why":"","english":"","words":"","counter":"","deepen":""}') },
  })).outputFiles[0].text;
  const stub = createObsidianStub({ desktop: true, texts: { [PATH]: NOTES } });
  const app = stub.app as unknown as { workspace: Record<string, unknown>; saveLocalStorage(key: string, value: unknown): void; loadLocalStorage(key: string): unknown };
  app.workspace.getActiveFile = () => null;
  app.saveLocalStorage('essence-cards-dev-deepen', made.box.kept);
  let checked = 0;
  stub.load<{ openDeepenNotes(host: unknown): unknown }>(code).openDeepenNotes({ app, ai: null, state: made.state, live: {}, onFailure() {}, openNote() {}, check() { checked++; } });
  const modal = stub.modals.at(-1) as unknown as { contentEl: El };
  assert.ok(texts(modal.contentEl).includes(PATH));
  button(modal.contentEl, '接著做')!.click();
  await sleep(50);
  const shown = texts(modal.contentEl).join('\n');
  assert.ok(shown.includes('for 還是 since，看是一段還是一點（常錯）') && shown.includes('- My brother has been sick ==since== last weekend.'), shown);
  assert.equal(made.memory.texts.get(PATH), NOTES);
  const first = all(modal.contentEl).find(({ type }) => type === 'checkbox')!;
  first.checked = false;
  first.fire('change');
  button(modal.contentEl, '寫進筆記')!.click();
  await sleep(80);
  assert.match(texts(modal.contentEl).join('\n'), /^寫進筆記了：have been to/);
  const text = made.memory.texts.get(PATH)!;
  assert.deepEqual([text.includes('My brother'), text.includes('Where is Tom?'), checked, app.loadLocalStorage('essence-cards-dev-deepen')], [false, true, 1, null]);
});
