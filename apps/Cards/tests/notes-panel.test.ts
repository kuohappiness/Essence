import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { notesView } from '../src/core/ai/index.ts';
import { createState } from '../src/state/index.ts';
import { CARRIED_DECK } from './helpers/lesson-samples.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';
import { all, sleep, texts } from './helpers/modal-dom.ts';
import type { El } from './helpers/modal-dom.ts';
import { createObsidianStub } from './helpers/obsidian.ts';

// 檢視卡組（tasks/english-cards-v2.md PR 6）：資料由 core/ai 的 notesView 算，側欄只畫。替身不是 Obsidian 實機，樣子另外拍畫面看。

const NOTE = 'Essence Cards/學業/國二上/英文/國二上英文 U9.md', OLD = 'Essence Cards/舊.md';
const TEXT = `---
年級學期: 國二上
科目: 英文
單元: U9 Time
格式: 2
新卡: 自己背
需要版本: 0.8.0
---

- lonely｜adj. 孤單的 ^aaaaa2

## 說一件事持續多久

- fly｜v. 飛 ^aaaaa3
    - 拼字：Birds can ==fly== high.
    - 過去式：It ==flew== away.
- for 還是 since ^aaaaa4
    - 份量：標準
    - 比較：for;;since
    - They stayed ==for== three days.
    - Here ==since== Monday.
    - 容易搞混：r4j7bw 沒連好的
- 還沒寫題目 ^aaaaa5

## 說過去某個時候的事

- 沿用：[[國二上英文 U1 文法#^r4j7bw|過去的事用過去式]]
    - 打字：We ==moved== here in 2015. (move)

## 以後再做

- flight（n. 班機） ^aaaaa6
`;
async function load(t: TestContext) {
  const memory = createMemoryFiles({ ...CARRIED_DECK, [NOTE]: TEXT, [OLD]: '- 目標 ^bbbbb2\n    - 問 :: 答\n' });
  const state = createState({ files: memory.files, device: 'PC-test', build: '0.8.0+1a2b3c4', delay: 1, fillIds: false, now: () => Date.parse('2027-02-01T10:00:00+08:00'), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  return state;
}
const lineOf = (text: string): number => TEXT.split('\n').findIndex(line => line.includes(text));

void test('照 ## 列每一筆：題數、分開記的幾份、份量、沿用；「以後再做」不算進總數；不出題的排最上面', async t => {
  const state = await load(t), view = notesView(TEXT, state.preview(NOTE, TEXT), new Set(['r4j7bw']));
  assert.deepEqual(view.groups.map(({ title, later, rows }) => [title, later, rows.map(({ line, name, questions, parts, scope, carried, issues }) => [line, name, questions, parts.join(), scope, carried, issues])]), [
    [null, false, [[lineOf('aaaaa2'), 'lonely｜adj. 孤單的', 1, '', '必學', false, 0]]],
    ['說一件事持續多久', false, [
      [lineOf('aaaaa3'), 'fly｜v. 飛', 3, '認字,拼字,過去式', '必學', false, 0],
      [lineOf('aaaaa4'), 'for 還是 since', 2, 'for,since', '標準', false, 1],
      [lineOf('aaaaa5'), '還沒寫題目', 0, '', '必學', false, 1],
    ]],
    ['說過去某個時候的事', false, [[lineOf('r4j7bw|'), '過去的事用過去式', 1, '', '必學', true, 0]]],
    ['以後再做', true, [[lineOf('aaaaa6'), 'flight（n. 班機）', 0, '', '必學', false, 0]]],
  ]);
  assert.deepEqual(view.total, { entries: 5, questions: 7 });
  assert.deepEqual(view.issues.map(({ line, wrong }) => [line, wrong]), [[lineOf('aaaaa5'), true], [lineOf('沒連好的'), false]]);
});

const root = fileURLToPath(new URL('../', import.meta.url));
const code = (await build({
  absWorkingDir: root, stdin: { contents: "export { wireNotesPanel } from './src/obsidian/notes-panel.ts';", resolveDir: root, loader: 'ts' },
  bundle: true, format: 'cjs', platform: 'browser', target: 'es2022', write: false, external: ['obsidian'],
})).outputFiles[0].text;

void test('側欄：跟著正在看的那一篇，打字就變；點一列跳到那一行；舊格式與別的筆記不列', async t => {
  const state = await load(t), stub = createObsidianStub({ desktop: true });
  const leaves: { type: string; view: unknown }[] = [], handlers = new Map<string, () => void>(), opened: unknown[] = [];
  let active: unknown = null, create: (leaf: unknown) => { contentEl: El; onOpen(): Promise<void> } = () => { throw Error('還沒註冊'); };
  const app = { ...stub.app, workspace: {
    getLeavesOfType: (type: string) => leaves.filter(leaf => leaf.type === type), getActiveViewOfType: () => active, on: (name: string, callback: () => void) => { handlers.set(name, callback); }, setActiveLeaf() {}, revealLeaf: () => Promise.resolve(),
    getRightLeaf: () => ({ async setViewState({ type }: { type: string }) { const view = create(this); leaves.push({ type, view }); await view.onOpen(); } }),
  } };
  const { wireNotesPanel } = stub.load<{ wireNotesPanel: (host: unknown) => { can(path: string): boolean; open(): void } }>(code);
  const panel = wireNotesPanel({ plugin: { app, registerView(_type: string, make: typeof create) { create = make; }, registerEvent() {}, register() {} }, state: () => state, openNote: (path: string, line: number) => { opened.push([path, line]); } });
  assert.deepEqual([NOTE, OLD, 'Essence Cards/沒有.md'].map(path => panel.can(path)), [true, false, false]);
  const show = (path: string, value: string): { value: string; place: unknown } => { const view = stub.leaf(path).view as { value: string; place: unknown }; view.value = value; leaves.push({ type: 'markdown', view }); active = view; return view; };
  const note = show(NOTE, TEXT);
  panel.open();
  await sleep(5);
  const el = (leaves.find(({ type }) => type !== 'markdown')!.view as { contentEl: El }).contentEl;
  assert.ok(texts(el).includes('5 筆，7 題') && texts(el).includes('要看一下的 2 個') && texts(el).includes('2 題｜for、since｜份量：標準') && texts(el).includes('1 題｜沿用以前的'), texts(el).join('\n'));
  all(el).find(each => each.tag === 'button' && texts(each).includes('fly｜v. 飛'))!.click();
  assert.deepEqual(note.place, { line: lineOf('aaaaa3') });
  note.value = TEXT.replace('- 還沒寫題目 ^aaaaa5\n', '');
  handlers.get('editor-change')!();
  await sleep(550);
  assert.ok(texts(el).includes('4 筆，7 題'));
  // 使用中的換成側欄：留著上一篇；換成舊格式的卡組：說明。
  active = null;
  handlers.get('active-leaf-change')!();
  assert.ok(texts(el).includes('4 筆，7 題'));
  show(OLD, '- 目標 ^bbbbb2\n    - 問 :: 答\n');
  handlers.get('active-leaf-change')!();
  assert.deepEqual(texts(el).length, 1);
  // 那一篇已經關掉：另外開。
  active = note;
  handlers.get('active-leaf-change')!();
  leaves.splice(leaves.findIndex(({ view }) => view === note), 1);
  all(el).find(each => each.tag === 'button' && texts(each).includes('fly｜v. 飛'))!.click();
  assert.deepEqual(opened, [[NOTE, lineOf('aaaaa3')]]);
});
