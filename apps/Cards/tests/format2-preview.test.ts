import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex } from '../src/core/catalog/index.ts';
import { parseDeck, relate } from '../src/core/deck/index.ts';
import { createPreview } from '../src/review/index.ts';
import type { Session } from '../src/review/index.ts';
import { createState } from '../src/state/index.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';

// 格式 2 的預覽（tasks/format-2-reader.md §5 PR 5）：這一篇寫的每一題都看得到，`沿用` 底下的也是；別篇的題目不混進來。

const ORIGIN = 'Essence Cards/自然/2-2.md', CARRY = 'Essence Cards/自然/3-1.md', LATER = 'Essence Cards/自然/4-1.md';
const head = (status = '啟用', subject = '自然'): string => `---\n科目: ${subject}\n格式: 2\n狀態: ${status}\n---\n`;
const SOURCE = '- 溶解 ^aaaaaa\n    - 原來的？ :: 甲\n    - 排序：==加糖==、==攪拌==。\n';
const CARRIED = '- 蒸發 ^bbbbbb\n    - 自己的？ :: 丙\n- 沿用：[[2-2#^aaaaaa|溶解]]\n    - 沿用的？ :: 乙\n    - 排序：==加水==、==搖一搖==。\n- 凝結 ^cccccc\n    - 最後一題？ :: 丁\n';

async function open(t: TestContext, vault: Record<string, string>) {
  const memory = createMemoryFiles(vault);
  const state = createState({ files: memory.files, device: 'PC-2c9e', build: '0.8.0+1a2b3c4', delay: 30, fillIds: true, now: () => Date.parse('2026-10-24T19:00:00.000+08:00'), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  return { state, memory };
}
/** 每一張照順序：哪一種、題目、每一格的答案；最前面是上方的字。 */
function cards(session: Session | null): { center: string; list: unknown[] } {
  assert.ok(session);
  const { center } = session.view().top, list: unknown[] = [];
  for (let view = session.view(); view.kind === 'card'; session.forward(), view = session.view()) {
    const { prompt, blanks, target } = view.card.card;
    list.push([target.kind?.id ?? 'flip', prompt.kind === 'qa' ? prompt.question : prompt.text, ...blanks.flatMap(blank => blank.answer ?? [])]);
  }
  return { center, list };
}
const preview = (state: Awaited<ReturnType<typeof open>>['state'], path: string, text: string) => cards(createPreview({ path, deck: state.preview(path, text), reveal: false }));
const EXPECTED = [['flip', '自己的？'], ['flip', '沿用的？'], ['order', '==加水==、==搖一搖==。', '加水', '搖一搖'], ['flip', '最後一題？']];

void test('沿用底下的題目照寫的位置出，草稿也看得到；原來那一筆和別篇沿用的題目不混進來', async t => {
  const later = head() + '- 沿用：[[2-2#^aaaaaa|溶解]]\n    - 別篇的？ :: 戊\n';
  for (const [origin, mine] of [['啟用', '啟用'], ['啟用', '草稿'], ['暫停', '草稿']]) {
    const vault = { [ORIGIN]: head(origin) + SOURCE, [CARRY]: head(mine) + CARRIED, [LATER]: later };
    const h = await open(t, vault);
    assert.deepEqual(preview(h.state, CARRY, vault[CARRY]), { center: '預覽，不記錄', list: EXPECTED }, origin + mine);
    // 原來那一篇只有自己的題目；手上的卡組不變。
    assert.deepEqual(preview(h.state, ORIGIN, vault[ORIGIN]).list, [['flip', '原來的？'], ['order', '==加糖==、==攪拌==。', '加糖', '攪拌']]);
    assert.deepEqual([h.memory.texts.get(CARRY), h.state.decks().find(each => each.path === CARRY)?.deck.props.status], [vault[CARRY], mine === '草稿' ? 'draft' : 'active']);
  }
});

void test('編輯器裡剛打的字就看得到；原來那一筆還不能沿用時跳過，上方寫幾筆', async t => {
  const h = await open(t, { [ORIGIN]: head('草稿') + SOURCE, [CARRY]: head() });
  const waiting = preview(h.state, CARRY, head() + CARRIED + '- 壞的 ^dddddd\n    - 打字：==一== ==二==\n    - 好的？ :: 己\n');
  assert.deepEqual(waiting, { center: '預覽，不記錄（2 筆有寫法有問題或還不能出的題目，先跳過）', list: [EXPECTED[0], EXPECTED[3], ['flip', '好的？']] });
  assert.equal(createPreview({ path: CARRY, deck: h.state.preview(CARRY, head() + '- 沿用：[[2-2#^aaaaaa|溶解]]\n    - 沿用的？ :: 乙\n'), reveal: false }), null, '一題都不能出');
});

void test('同一篇裡的沿用、混了好幾種題型的一筆：每一種照自己的樣子各出一張', async t => {
  const text = head('草稿', '英文') + '- 介系詞 ^aaaaaa\n    - 什麼時候用 on？ :: 大型的車\n    - 打字：take ==off==\n    - 排序：我上公車。==I== ==got on== ==the bus==.\n    - get ==on== the bus\n        - 選項：on;;in\n'
    + '- 比較 ^bbbbbb\n    - 比較：much;;many\n    - ==much== water\n    - ==many== books\n- 沿用：[[3-1#^aaaaaa|介系詞]]\n    - 再一題？ :: 答\n';
  const h = await open(t, { [CARRY]: text });
  const { center, list } = preview(h.state, CARRY, text);
  assert.deepEqual([center, list], ['預覽，不記錄', [['flip', '什麼時候用 on？'], ['flip', '再一題？'], ['typing', 'take ＿＿'], ['order', '我上公車。==I== ==got on== ==the bus==.', 'I', 'got on', 'the bus'], ['single', 'get ＿＿ the bus', 'on'],
    ['group', '＿＿ water', 'much', 'many']]]);
});

void test('舊格式的預覽和直接解析一樣', async t => {
  const text = '---\n科目: 自然\n---\n- 溶解 ^aaaaaa\n    - 題？ :: 答\n';
  const h = await open(t, { [ORIGIN]: text });
  assert.deepEqual(h.state.preview(ORIGIN, text), parseDeck(text));
});

void test('目錄的「寫法有問題」：格式 2 只停寫錯的那一題，那一筆照樣算一個；沿用寫壞的也算', () => {
  const deck = parseDeck('---\n年級學期: 國二上\n科目: 自然\n單元: 2-2 溶液\n格式: 2\n---\n- 甲 ^aaaaaa\n    - 打字：==一== ==二==\n    - 題？ :: 答\n- 乙 ^bbbbbb\n    - 題？ :: 答\n- 沿用：溶解\n    - 題？ :: 答\n');
  const { decks } = relate([{ path: ORIGIN, deck }], () => 0);
  assert.deepEqual(buildIndex(decks, () => false).units.map(unit => unit.problems), [[{ kind: 'target', count: 2, path: ORIGIN, line: 6 }]]);
});
