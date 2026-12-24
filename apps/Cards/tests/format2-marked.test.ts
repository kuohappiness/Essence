import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { FORMAT2_NEEDS } from '../src/core/version/index.ts';
import { createState } from '../src/state/index.ts';
import { createMemoryEditor } from './helpers/editor.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';
import { oldRun } from './helpers/old-version.ts';

// `需要版本` 和 ID 同一次寫入（syntax.md §12-1），與上一版讀到格式 2 時做什麼（§12-12）：舊版用真的 v0.7.1 標籤的程式。
const P = 'Essence Cards/英文/U5.md', OTHER = 'Essence Cards/自然/1-1.md';
const PLAIN = '- 能說明 A ^bbb222\n    - Q :: A\n';
const BODY = '- metro｜n. 捷運\n    - 拼字：take the ==metro==\n- 上車\n    - 比較：on;;in\n    - get ==on== the bus\n    - get ==in== the taxi\n- 熱的往上\n    - 為什麼？ :: 變輕\n';
const deckOf = (...props: string[]): string => ['---', '科目: 英文', '格式: 2', ...props, '---', BODY].join('\n');

async function open(t: TestContext, text: string, build = FORMAT2_NEEDS) {
  const memory = createMemoryFiles({ [P]: text });
  let turn = 0;
  const state = createState({ files: memory.files, device: 'PC-2c9e', build: build + '+1a2b3c4', delay: 1, fillIds: true, random: () => (turn++ % 30) / 30, now: () => Date.parse('2026-10-24T19:00:00.000+08:00'), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  const editor = createMemoryEditor(memory, P, text);
  return { memory, state, editor, save: async () => (await state.save(editor)).kind, text: () => memory.texts.get(P)! };
}
const withoutIds = (text: string): string => text.replace(/ \^[a-z0-9]{6}$/gm, '');

void test('手寫的格式 2 沒有標記：照樣讀；存檔一次就有 ID 和標記，只寫一次，再存一次不變；比較舊的標記換掉、比較新的不動', async t => {
  for (const [props, want] of [[[], ['需要版本: 0.8.0']], [['需要版本: 0.4.0 # 比較卡'], ['需要版本: 0.8.0 # 比較卡']], [['需要版本: 0.8.0'], ['需要版本: 0.8.0']]]) {
    const h = await open(t, deckOf(...props));
    assert.equal(h.state.decks()[0].deck.points.length, 3);
    assert.equal(h.state.deckStatus(P).mark, props.length === 1 && props[0].endsWith('0.8.0') ? undefined : 'missing');
    assert.equal(await h.save(), 'done');
    assert.equal(withoutIds(h.text()), deckOf(...want));
    assert.equal(h.text().match(/ \^[a-z0-9]{6}$/gm)?.length, 3);
    assert.deepEqual([h.editor.applies, h.state.deckStatus(P).mark], [1, undefined]);
    const once = h.text();
    assert.equal(await h.save(), 'unchanged');
    assert.equal(h.text(), once);
    assert.deepEqual(h.state.today().share.map(item => item.lt.replace(/^[a-z0-9]{6}/, '')).sort(), ['', '.read', ':in', ':on']);
  }
});

void test('標記加不上（屬性寫成一行的對照表）：ID 也不補，一個字都不改', async t => {
  const text = '---\n{科目: 英文, 格式: 2}\n---\n' + BODY;
  const h = await open(t, text);
  assert.equal(h.state.deckStatus(P).mark, 'refused');
  await h.save();
  assert.equal(await h.state.fillIds(P), false);
  assert.equal(h.text(), text);
});

void test('啟用草稿、暫停、恢復：只改狀態那一行，標記一起寫上，學習目標不變', async t => {
  const h = await open(t, deckOf('狀態: 草稿'));
  assert.deepEqual(h.state.today().share, []);
  assert.equal((await h.state.activateDraft(P, null, h.text())).kind, 'done');
  assert.equal(withoutIds(h.text()), deckOf('狀態: 啟用', '需要版本: 0.8.0'));
  await h.state.save(createMemoryEditor(h.memory, P, h.text()));
  const on = h.text();
  for (const value of ['暫停', '啟用'] as const) {
    assert.equal((await h.state.setDeckStatus(P, value, null)).kind, 'done');
    assert.equal(h.text(), on.replace('狀態: 啟用', '狀態: ' + value));
    assert.equal(h.state.today().share.length, value === '啟用' ? 4 : 0);
  }
});

/** 在 v0.7.1 裡打開、補 ID、存檔：今天出什麼、寫了什麼。 */
const SCRIPT = `
import { createState } from './src/state/index.ts';
import { createMemoryFiles } from './tests/helpers/memory-files.ts';
import { createMemoryEditor } from './tests/helpers/editor.ts';
const [vault, path] = JSON.parse(process.argv[1]);
const memory = createMemoryFiles(vault);
const state = createState({ files: memory.files, device: 'PC-0000', build: '0.7.1+0000000', delay: 1, fillIds: true, random: () => 0, now: () => Date.parse('2026-10-24T19:00:00.000+08:00'), offset: () => 480 });
await state.ready();
const today = state.today().share.map(item => item.lt), decks = state.decks().map(deck => deck.path), blocked = state.blocked();
const fill = await state.fillIds(path), save = await state.save(createMemoryEditor(memory, path, vault[path]));
await state.close();
console.log(JSON.stringify({ today, decks, blocked, fill, save, texts: Object.fromEntries([...memory.texts].filter(([path]) => path in vault)) }));
`;
void test('v0.7.1 讀寫好標記的格式 2：整篇擋住、不出題、不寫檔；別篇照常', async t => {
  const h = await open(t, deckOf());
  await h.save();
  const vault = { [P]: h.text(), [OTHER]: PLAIN };
  assert.deepEqual(await oldRun(t, 'v0.7.1', [vault, P], SCRIPT), {
    today: ['bbb222'], decks: [OTHER], blocked: { decks: [P], targets: [], all: false }, fill: false, save: { kind: 'blocked', reason: 'needs-update' }, texts: vault,
  });
});
