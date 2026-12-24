import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck, relate } from '../src/core/deck/index.ts';
import { memoryColors, mergeHistory, planToday, retiredTo, selfLeft, selfRound, weakTargets } from '../src/core/study/index.ts';
import type { DeckEntry, Rating, TodayInput } from '../src/core/study/index.ts';

// 格式 2 的「自己背」（syntax.md §12-1、D-273、tasks/format-2-reader.md §5 PR 3）：看屬性，不看檔名與名稱。和舊格式排得一樣在 format2-same-schedule.test.ts。

const DAY = 86_400_000, NOW = Date.parse('2026-11-15T19:00:00.000+08:00');
const deck = (path: string, subject: string, body: string, extra = '新卡: 自己背\n'): DeckEntry => ({ path, deck: parseDeck(`---\n科目: ${subject}\n格式: 2\n${extra}---\n${body}`) });
const old = (path: string, subject: string, body: string): DeckEntry => ({ path, deck: parseDeck(`---\n科目: ${subject}\n---\n${body}`) });
const answer = (lt: string, r: Rating, second: number): string => JSON.stringify({ t: `2026-11-14T19:00:0${second}.000+08:00`, lt, r, v: '12345678' });
function inputOf(decks: readonly DeckEntry[], lines: readonly string[] = [], now = NOW): TodayInput {
  const history = mergeHistory([{ path: 'Essence Cards/紀錄/2026-11 PC-test.jsonl', text: lines.join('\n') }]);
  return { decks: relate([...decks], () => 0).decks, history, settings: { capMinutes: 60, retention: 0.8, filter: [] }, exam: null, now, offset: 480 };
}
const share = (decks: readonly DeckEntry[], lines: readonly string[] = [], now = NOW): string[] => { const today = planToday(inputOf(decks, lines, now)); return [...today.share, ...today.more].map(item => item.lt); };
const left = (decks: readonly DeckEntry[], lines: readonly string[] = []) => selfLeft(inputOf(decks, lines)).map(row => row.left);

const WORDS = '- go｜v. 去 ^aaaaaa\n    - 拼字：I ==go== home.（去）\n    - 過去式：I ==went== home.（去）\n- metro｜n. 捷運 ^bbbbbb\n';

void test('寫了「自己背」：一筆一個字，還沒會過都不排；變化等拼對才出，本身不用自己背', () => {
  const words = deck('單字.md', '英文', WORDS);
  assert.deepEqual([share([words]), left([words])], [[], [2]]);
  assert.deepEqual(selfRound(inputOf([words]), ['單字.md'], NOW).targets, ['aaaaaa.read', 'aaaaaa.spell', 'bbbbbb.read']);
  assert.deepEqual([share([words], [answer('aaaaaa.read', 'good', 1)]), left([words], [answer('aaaaaa.read', 'good', 1)])], [[], [2]]);
  const passed = [answer('aaaaaa.read', 'good', 1), answer('aaaaaa.spell', 'good', 2)];
  assert.deepEqual([share([words], passed), left([words], passed)], [['aaaaaa.past'], [1]]);
  assert.deepEqual(share([words], passed, NOW + 60 * DAY), ['aaaaaa.spell', 'aaaaaa.past'], '看英文想意思退場');
});

void test('沒寫「自己背」：單字照每天的份自動出；看英文想意思一樣在拼對之後退場，變化一樣等拼對', () => {
  const words = deck('單字.md', '英文', WORDS, '');
  assert.deepEqual([share([words]), left([words])], [['aaaaaa.read', 'bbbbbb.read'], []], '同一個字的兩個方向一天出一個');
  const passed = [answer('aaaaaa.read', 'good', 1), answer('aaaaaa.spell', 'good', 2)];
  assert.deepEqual(share([words], passed, NOW + 60 * DAY), ['aaaaaa.spell', 'aaaaaa.past', 'bbbbbb.read']);
  assert.deepEqual([...retiredTo(inputOf([words], passed))], [['aaaaaa.read', 'aaaaaa.spell']]);
});

void test('有別的意思就不退場：另一筆是同一個字，在別篇、在舊格式的卡組都算', () => {
  const passed = [answer('aaaaaa.read', 'good', 1), answer('aaaaaa.spell', 'good', 2)], words = deck('單字.md', '英文', WORDS);
  const retired = (other: DeckEntry) => [...retiredTo(inputOf([words, other], passed)).keys()];
  assert.deepEqual(retired(deck('另一篇.md', '英文', '- drive｜v. 開車 ^cccccc\n')), ['aaaaaa.read']);
  assert.deepEqual(retired(deck('另一篇.md', '英文', '- Go（圍棋）｜n. 圍棋 ^cccccc\n')), []);
  assert.deepEqual(retired(old('舊的.md', '英文', '- go（圍棋） 英翻中 ^cccccc\n    - go :: 圍棋\n')), []);
});

void test('不是單字的一篇寫了「自己背」：成語、文法一筆算一個；檔名不用是字詞；沒寫的照每天的份', () => {
  const idioms = '- 一鳴驚人 ^aaaaaa\n    - 平常不出聲，一出手就讓人吃驚 :: 一鳴驚人\n- 井底之蛙 ^bbbbbb\n    - 見識很少 :: 井底之蛙\n';
  assert.deepEqual([share([deck('故事.md', '國語', idioms)]), left([deck('故事.md', '國語', idioms)])], [[], [2]]);
  const plain = deck('L10 成語.md', '國語', idioms, '');
  assert.deepEqual([share([plain]), left([plain])], [['aaaaaa', 'bbbbbb'], []]);
  const passed = [answer('aaaaaa', 'good', 1)];
  assert.deepEqual([left([deck('故事.md', '國語', idioms)], passed), share([deck('故事.md', '國語', idioms)], passed, NOW + 60 * DAY)], [[1], ['aaaaaa']]);
});

void test('比較等組裡要自己背的字都會過；比較本身不算進還剩幾個；同一篇沒有要背的字就照常出', () => {
  const chars = '- 寨 ^aaaaaa\n    - 字形：山ㄓㄞˋ :: 寨\n- 塞 ^bbbbbb\n    - 字形：ㄙㄞ車 :: 塞\n', group = '- 寨塞 ^cccccc\n    - 比較：寨;;塞\n    - 山＿＿ :: 寨\n    - ＿＿車 :: 塞\n';
  const words = deck('L10.md', '國語', chars + group);
  assert.deepEqual([share([words]), left([words])], [[], [2]]);
  assert.deepEqual(share([words], [answer('aaaaaa.form', 'good', 1)]), []);
  assert.deepEqual(share([words], [answer('aaaaaa.form', 'good', 1), answer('bbbbbb.form', 'good', 2)]), ['cccccc:寨', 'cccccc:塞']);
  for (const extra of ['', '新卡: 自己背\n']) assert.deepEqual(share([deck('L10.md', '國語', group, extra)]), ['cccccc:寨', 'cccccc:塞']);
  // 沒寫自己背的字詞照每天的份，比較也不用等。
  assert.deepEqual(share([deck('L10.md', '國語', chars + group, '')]), ['aaaaaa.form', 'bbbbbb.form', 'cccccc:寨', 'cccccc:塞']);
});

void test('背不熟的：同一個字的另一個意思在不自己背的卡組時，看英文想意思不退場，和每天的份一樣算進去', () => {
  const word = (id: string, meaning: string) => `- light｜${meaning} ^${id}\n    - 拼字：Turn on the ==light==.（${meaning}）\n`;
  const lines = [answer('aaaaaa.read', 'good', 1), answer('aaaaaa.spell', 'good', 2)], later = NOW + 60 * DAY;
  for (const [extra, gone] of [['', false], ['新卡: 自己背\n', false]] as const) {
    const input = inputOf([deck('甲.md', '英文', word('aaaaaa', 'n. 燈')), deck('乙.md', '英文', word('bbbbbb', 'adj. 輕的'), extra)], lines, later);
    const weak = weakTargets(input, memoryColors(input)).get('甲.md')?.ids;
    assert.deepEqual([retiredTo(input).has('aaaaaa.read'), weak], [gone, ['aaaaaa.read', 'aaaaaa.spell']], extra);
  }
});

void test('原來那一篇暫停、搬到沿用那一篇：要不要自己背照原來那一篇，按沿用那一課的「背單字」背得到', () => {
  const carry = deck('B.md', '英文', '- 沿用：[[A#^aaaaaa|go]]\n    - 拼字：Let us ==go==!（走）\n', '');
  const self = [deck('A.md', '英文', WORDS, '新卡: 自己背\n狀態: 暫停\n'), carry];
  assert.deepEqual([share(self), selfRound(inputOf(self), ['B.md'], NOW).targets], [[], ['aaaaaa.spell']]);
  assert.deepEqual(share([deck('A.md', '英文', WORDS, '狀態: 暫停\n'), carry]), ['aaaaaa.spell']);
});
