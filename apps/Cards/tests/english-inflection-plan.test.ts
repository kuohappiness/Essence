import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck } from '../src/core/deck/index.ts';
import { mergeHistory, planToday } from '../src/core/study/index.ts';
import type { DeckEntry } from '../src/core/study/index.ts';

// 變化目標的開始條件（D-273 第 3 點、tasks/self-study-words.md §2-2）：同一篇配對得上的字會過一次才出。預期值照任務說明的規則手寫。
// 要自己背的字本身還沒會過時也不出，所以這裡的今天常常是空的。

const NOW = '2026-11-15T19:00:00.000+08:00';
const PATH = 'Essence Cards/英文/L3 單字.md';
const deckOf = (body: string, path = PATH): DeckEntry => ({ path, deck: parseDeck(`---\n科目: 英文\n---\n${body}`) });
const line = (lt: string, r: string, t = '2026-11-14T19:00:00.000+08:00', extra: object = {}): string => JSON.stringify({ t, lt, r, v: '12345678', ...extra });
function share(decks: readonly DeckEntry[], lines: readonly string[] = [], filter: readonly string[] = []): string[] {
  const history = mergeHistory([{ path: 'Essence Cards/紀錄/2026-11 PC-test.jsonl', text: lines.join('\n') }]);
  const today = planToday({ decks, history, settings: { capMinutes: 60, retention: 0.9, filter }, exam: null, now: Date.parse(NOW), offset: 480 });
  return [...today.share, ...today.more].map(item => item.lt);
}
/** 昨天之前的那一天：同一個目標要兩筆時用。 */
const EARLIER = '2026-11-10T19:00:00.000+08:00';

const GO = `- go 英翻中 ^goenzh
    - go :: 去
- go 中翻英 ^gozhen
    - I ＿＿ to school.（去） :: go
- go 過去式 ^gopast
    - Yesterday I ＿＿ to school.（去） :: went
`;
const READ_ONLY = GO.replace(/- go 中翻英[^]*?:: go\n/, '');

void test('這個字還沒背過：變化今天不出', () => {
  assert.deepEqual(share([deckOf(GO)]), []);
});

void test('只認得、還沒拼對：變化不出', () => {
  assert.deepEqual(share([deckOf(GO)], [line('goenzh', 'easy'), line('gozhen', 'miss')]), []);
});

void test('拼對過：變化出；之後拼錯也照常（拼字自己重學）', () => {
  assert.deepEqual(share([deckOf(GO)], [line('gozhen', 'easy')]), ['gopast']);
  assert.deepEqual(share([deckOf(GO)], [line('gozhen', 'easy', EARLIER), line('gozhen', 'miss')]), ['gozhen', 'gopast']);
});

void test('只要認得的字（沒有中翻英）：認得一次，變化就出', () => {
  assert.deepEqual(share([deckOf(READ_ONLY)]), []);
  assert.deepEqual(share([deckOf(READ_ONLY)], [line('goenzh', 'easy')]), ['gopast']);
});

void test('這個字的兩個方向都暫停：沒有配對，變化照常出', () => {
  const paused = GO.replace('    - go :: 去', '    - 狀態：暫停\n    - go :: 去').replace('    - I ＿＿', '    - 狀態：暫停\n    - I ＿＿');
  assert.deepEqual(share([deckOf(paused)]), ['gopast']);
});

void test('只暫停中翻英：照只要認得的字算', () => {
  const paused = GO.replace('    - I ＿＿', '    - 狀態：暫停\n    - I ＿＿');
  assert.deepEqual(share([deckOf(paused)]), []);
  assert.deepEqual(share([deckOf(paused)], [line('goenzh', 'easy')]), ['gopast']);
});

void test('這個字在另一篇：這一篇沒有配對，變化照常出', () => {
  const other = deckOf('- go 英翻中 ^goenzh\n    - go :: 去\n', 'Essence Cards/英文/L1 單字.md');
  const here = deckOf('- go 過去式 ^gopast\n    - Yesterday I ＿＿ to school.（去） :: went\n');
  assert.deepEqual(share([other, here]), ['gopast']);
});

void test('已經開始的變化不再等', () => {
  assert.deepEqual(share([deckOf(GO)], [line('gopast', 'miss')]), ['gopast']);
});

const MEANINGS = `- go（走） 英翻中 ^gowalk
    - go :: 走
- go 過去式 ^gopast
    - Yesterday I ＿＿ to school.（去） :: went
- go（走） 過去式 ^gowpst
    - He ＿＿ home.（走） :: went
- go（去） 過去式 ^gogpst
    - She ＿＿ there.（去） :: went
`;

void test('沒有括號的變化配這個字任一個意思；有括號的只配同一個意思，找不到配對照常出', () => {
  assert.deepEqual(share([deckOf(MEANINGS)]), ['gogpst']);
  assert.deepEqual(share([deckOf(MEANINGS)], [line('gowalk', 'easy')]), ['gopast', 'gowpst', 'gogpst']);
});

void test('配對不分大小寫、全半形括號一樣', () => {
  const deck = deckOf('- Light(輕的) 英翻中 ^ltenzh\n    - light :: 輕的\n- light（輕的） 比較級 ^ltcomp\n    - This bag is ＿＿ than that one.（輕的） :: lighter\n');
  assert.deepEqual(share([deck]), []);
  assert.deepEqual(share([deck], [line('ltenzh', 'easy')]), ['ltcomp']);
});

/** 比這台新的一行：讀不懂，那個目標停掉。 */
const unreadable = (lt: string): string => JSON.stringify({ t: '2026-11-14T19:00:00.000+08:00', lt, r: 'easy', v: '12345678', need: ['不認得的功能'] });

void test('紀錄讀不懂、暫時停掉：讀得懂的裡面沒有會過，變化等它恢復；讀得懂的有就照常', () => {
  assert.deepEqual(share([deckOf(GO)], [unreadable('gozhen')]), []);
  assert.deepEqual(share([deckOf(GO)], [line('gozhen', 'easy', EARLIER), unreadable('gozhen')]), ['gopast']);
});

void test('開始條件在一天開始時決定：今天才拼對，變化明天才出', () => {
  assert.deepEqual(share([deckOf(GO)], [line('gozhen', 'easy', '2026-11-15T08:00:00.000+08:00')]), []);
});

void test('變化只在英文的卡組認：別科的同一種名稱照原題型，不等', () => {
  const math: DeckEntry = { path: 'Essence Cards/數學/L1.md', deck: parseDeck('---\n科目: 數學\n---\n- go 英翻中 ^goenzh\n    - go :: 去\n- go 過去式 ^gopast\n    - ＿＿ :: went\n') };
  assert.deepEqual(share([math]), ['gopast']);
});

void test('濾網篩掉的字不算配對，紀錄讀不讀得懂都一樣（L2 R3）', () => {
  const high = GO.replace('    - go :: 去', '    - 重要性：高\n    - go :: 去').replace('    - I ＿＿', '    - 重要性：高\n    - I ＿＿');
  const filter = ['重要性：高'];
  assert.deepEqual(share([deckOf(high)], [], filter), ['gopast']);
  assert.deepEqual(share([deckOf(high)], [unreadable('gozhen')], filter), ['gopast']);
  assert.deepEqual(share([deckOf(high)], [unreadable('gozhen')]), []);
});

void test('名稱整段粗體、空白與括號寫法不同，配對照樣成立（L2 R7）', () => {
  for (const name of ['light（輕的）', '**light**（輕的）', '**light（輕的）**', '**Light　(輕的)**']) {
    const deck = deckOf(`- ${name} 英翻中 ^ltenzh\n    - light :: 輕的\n- light 比較級 ^ltcmp1\n    - This bag is ＿＿.（輕的） :: lighter\n- light（輕的） 比較級 ^ltcmp2\n    - That box is ＿＿.（輕的） :: lighter\n`);
    assert.deepEqual(share([deck]), [], name);
    assert.deepEqual(share([deck], [line('ltenzh', 'easy')]), ['ltcmp1', 'ltcmp2'], name);
  }
});
