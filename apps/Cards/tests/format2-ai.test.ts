import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { EXISTING_WHY, introBoxes, unitSiblings, WHY } from '../src/core/ai/index.ts';
import type { ItemRef } from '../src/core/ai/index.ts';
import { parseDeck } from '../src/core/deck/index.ts';
import { createState } from '../src/state/index.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';

// 格式 2 的卡組還不能從外掛加題目（tasks/format-2-reader.md §5 PR 5、§9）：不出現在給 AI 的已有目標，也不能當「加入」的目的地。

const OLD = 'Essence Cards/國二上英文 L1.md', NEW = 'Essence Cards/國二上英文 L2.md', SRC = 'Essence Cards/國二上英文 L3.md';
const head = (unit: string, more = ''): string => `---\n年級學期: 國二上\n科目: 英文\n單元: ${unit}\n狀態: 啟用\n${more}---\n`;
const OLD_TEXT = head('L1') + '- borrow 英翻中 ^aaaaaa\n    - borrow :: 借入\n';
const NEW_TEXT = head('L2', '格式: 2\n需要版本: 0.8.0\n') + '- rise（上升）｜v. 上升 ^bbbbbb\n    - 拼字：The sun ==rises== at six.\n    - 過去式：It ==rose== yesterday.\n- 介系詞 ^cccccc\n    - 什麼時候用 on？ :: 大型的車\n';

async function setup(t: TestContext, vault: Record<string, string>) {
  const memory = createMemoryFiles(vault);
  const state = createState({ files: memory.files, device: 'PC-2c9e', build: '0.8.0+1a2b3c4', delay: 1, fillIds: true, stuckAfter: 50, random: () => 0, now: () => Date.parse('2026-11-16T10:00:00.000+08:00'), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  return { memory, state };
}
const refsOf = (text: string): ItemRef[] => introBoxes(text).flatMap(box => box.items).map(({ kind, id, original }) => ({ kind, id, original }));

void test('給 AI 的已有目標與同單元的清單沒有格式 2 的；學過的字照樣列', async t => {
  const { state } = await setup(t, { [OLD]: OLD_TEXT, [NEW]: NEW_TEXT });
  assert.deepEqual(state.aiExisting('英文', '國二上').map(each => each.id), ['aaaaaa']);
  assert.deepEqual(state.aiWords('英文', '國二上'), ['borrow', 'rise']);
  assert.deepEqual([state.aiTarget('aaaaaa'), state.aiTarget('cccccc')], [{ kind: 'one', path: OLD, name: 'borrow 英翻中' }, { kind: 'unusable' }]);
  const same = NEW_TEXT.replace('單元: L2', '單元: L1');
  assert.deepEqual(unitSiblings([{ path: OLD, deck: parseDeck(OLD_TEXT) }, { path: NEW, deck: parseDeck(same) }], SRC, parseDeck(OLD_TEXT)), [{ id: 'aaaaaa', name: 'borrow 英翻中' }]);
});

void test('加進已有的：原來那一筆在格式 2 的卡組，留在框裡、說明原因，兩篇都不改', async t => {
  const text = head('L3') + '- lend 英翻中 ^dddddd\n    - lend :: 借出\n\n> [!note]- 加進已有的學習目標\n> - [[國二上英文 L2#^cccccc|介系詞]]\n>     - 什麼時候用 in？ :: 小型的車\n';
  const { memory, state } = await setup(t, { [NEW]: NEW_TEXT, [SRC]: text });
  const refs = refsOf(text);
  const result = await state.addExisting({ source: SRC, refs, editorOf: () => null, resolve: () => NEW, still: () => true });
  assert.deepEqual(result.kind === 'done' ? [result.added, result.left] : result, [[], [{ ref: refs[0], why: EXISTING_WHY.format2 }]]);
  assert.deepEqual([memory.texts.get(NEW), memory.texts.get(SRC)], [NEW_TEXT, text]);
});

void test('候選卡片：這一篇是格式 2 時一項都不搬', async t => {
  const text = NEW_TEXT + '\n> [!note]- 候選卡片\n> - lend 英翻中 ^dddddd\n>     - lend :: 借出\n';
  const { memory, state } = await setup(t, { [NEW]: text });
  const refs = refsOf(text);
  assert.deepEqual(await state.addCandidates(NEW, refs, null, () => true), { kind: 'nothing', left: [{ ref: refs[0], why: WHY.format2 }] });
  assert.equal(memory.texts.get(NEW), text);
});
