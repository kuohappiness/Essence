import test from 'node:test';
import assert from 'node:assert/strict';
import { occupiedIds, parseDeck, withoutPoints } from '../src/core/deck/index.ts';
import type { Deck, Point, Target } from '../src/core/deck/index.ts';
import { appendLine, encodeEntry, findDuplicateIds, mergeHistory, planToday, pointOf, stoppedBy } from '../src/core/study/index.ts';
import type { DeckEntry, NewEntry } from '../src/core/study/index.ts';
import { createSession } from '../src/review/index.ts';
import { createState } from '../src/state/index.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';

// 知識點（tasks/format-2-reader.md §3、§5 PR 1）：一筆一個 ID，底下可以有好幾份進度。舊格式一筆剛好一份。

const T = (n: number) => `2026-10-20T19:00:0${n}.000+08:00`;
const LOG = 'Essence Cards/紀錄/2026-10 iPhone-7f3a.jsonl';
const line = (n: number, entry: NewEntry) => encodeEntry(T(n), entry);
const good = (lt: string): NewEntry => ({ lt, r: 'good', v: '12345678' });
/** 每一篇的 faces 和 targets 是同一組，順序也相同。 */
const paired = (deck: Deck) => { assert.deepEqual(deck.points.flatMap(point => [...point.faces]), deck.targets); };

/** 一筆好幾份進度：還沒有會寫出它的讀法，用舊格式的目標拼出來。suffixes 是空的那一筆只占用 ID。 */
function entryOf(path: string, ...rows: [id: string, ...suffixes: string[]][]): DeckEntry {
  const read = parseDeck(rows.map(([id]) => `- 目標 ${id} ^${id}\n    - 題目 ${id} :: 答案\n`).join(''));
  const points = read.points.map((point, i): Point => ({ ...point, faces: rows[i].slice(1).map((suffix): Target => ({ ...read.targets[i], id: rows[i][0] + suffix })) }));
  return { path, deck: { ...read, points, targets: points.flatMap(point => [...point.faces]) } };
}
const share = (decks: DeckEntry[], held: string[] = []) => planToday({ decks, history: { ...mergeHistory([]), held }, settings: { capMinutes: 60, retention: 0.8, filter: [] }, exam: null,
  now: Date.parse(T(0)), offset: 480 }).share.map(item => item.lt).sort();

void test('pointOf：切在第一個 . 或 :，後面的照留；舊的 ID 不變', () => {
  const cases = { k7m2qa: 'k7m2qa', 'mine-1': 'mine-1', 'u4a2tr.spell': 'u4a2tr', 'x9k2mq:測': 'x9k2mq', 'x9k2mq:U.S.': 'x9k2mq', 'x9k2mq:3:00': 'x9k2mq', 'f3j9mu.1': 'f3j9mu' };
  for (const [lt, id] of Object.entries(cases)) assert.equal(pointOf(lt), id, lt);
});

void test('舊格式：一個目標一個知識點，不出題的（寫錯、暫停、兩個 ID）也有', () => {
  const deck = parseDeck('- 甲 ^aaaaaa\n    - Q :: A\n    - 狀態：暫停\n- 乙 ^bbbbbb ^cccccc\n    - Q :: A\n- 丙\n    - Q ::\n- Q :: 隱含\n- 只有名稱 ^dddddd\n');
  paired(deck);
  assert.deepEqual(deck.points.map(({ id, idCandidates, name, line, implicit, ok, fields }) => [id, idCandidates, name, line, implicit, ok, fields.paused]), [
    ['aaaaaa', undefined, '甲', 0, false, true, true], [null, ['bbbbbb', 'cccccc'], '乙', 3, false, false, false],
    [null, undefined, '丙', 5, false, false, false], [null, undefined, 'Q', 7, true, true, false],
  ]);
  assert.deepEqual(deck.points[0].prints, deck.targets[0].prompts.map(prompt => prompt.fingerprint));
  assert.deepEqual(occupiedIds(deck), ['aaaaaa', 'bbbbbb', 'cccccc']);
});

void test('withoutPoints：points 與 targets 一起裁，整筆的每一份都拿掉；沒有要拿的回傳同一個物件', () => {
  const { deck } = entryOf('a.md', ['aaaaaa', '.read', '.spell'], ['bbbbbb', ''], ['cccccc']);
  const cut = withoutPoints(deck, point => point.id === 'aaaaaa');
  paired(cut);
  assert.deepEqual(cut.points.map(point => [point.id, point.faces.map(face => face.id)]), [['bbbbbb', ['bbbbbb']], ['cccccc', []]]);
  assert.deepEqual(deck.targets.map(target => target.id), ['aaaaaa.read', 'aaaaaa.spell', 'bbbbbb'], '原本的不動');
  assert.equal(withoutPoints(deck, () => false), deck);
});

void test('重複看那一筆的 ID：兩篇各有同一筆時，每一份都不出；沒有題目、只占用 ID 的也算', () => {
  const a = entryOf('Essence Cards/a.md', ['aaaaaa', '.read', '.spell'], ['bbbbbb', '']);
  assert.deepEqual(share([a]), ['aaaaaa.read', 'aaaaaa.spell', 'bbbbbb'], '同一筆的兩份不是重複');
  assert.deepEqual(share([a, entryOf('Essence Cards/b.md', ['aaaaaa', '.past'])]), ['bbbbbb']);
  const empty = entryOf('Essence Cards/b.md', ['bbbbbb']);
  assert.deepEqual(share([a, empty]), ['aaaaaa.read', 'aaaaaa.spell']);
  assert.deepEqual(findDuplicateIds([a, empty]).map(each => [each.id, each.targets.map(({ path }) => path)]), [['bbbbbb', ['Essence Cards/a.md', 'Essence Cards/b.md']]]);
});

void test('同一份進度出現兩次：兩個都不出，同一筆的別份照出', () => {
  assert.deepEqual(share([entryOf('Essence Cards/a.md', ['aaaaaa', '.read', '.read', '.spell'])]), ['aaaaaa.spell']);
});

void test('讀不懂的紀錄行：有後面那一段的只停那一份，是整筆的 ID 時每一份都停', () => {
  const decks = [entryOf('Essence Cards/a.md', ['aaaaaa', '.read', '.spell'], ['bbbbbb', ''])];
  assert.deepEqual(share(decks, ['aaaaaa.spell']), ['aaaaaa.read', 'bbbbbb']);
  assert.deepEqual(share(decks, ['aaaaaa']), ['bbbbbb']);
  const stopped = stoppedBy({ held: ['aaaaaa.spell', 'bbbbbb'], split: [], incomplete: false });
  assert.deepEqual(['aaaaaa', 'aaaaaa.read', 'aaaaaa.spell', 'bbbbbb', 'bbbbbb:on', 'cccccc'].map(stopped), [false, false, true, true, true, false]);
  assert.equal(stoppedBy({ held: [], split: [], incomplete: true })('cccccc'), true);
});

void test('紀錄裡出現過的（配新 ID 要避開的）記的是那一筆：讀得懂的、壞掉的、讀不懂的、取消行都一樣，一行一行加也相同', () => {
  const lines = [line(1, good('aaaaaa.read')), line(2, good('bbbbbb:U.S.')), line(3, { set: 'status', lt: 'cccccc', val: '暫停' }), line(4, { undo: T(1) })];
  const text = lines.join('\n') + '\n';
  assert.deepEqual(mergeHistory([{ path: LOG, text }]).seen, ['aaaaaa', 'bbbbbb', 'cccccc']);
  assert.deepEqual(lines.reduce(appendLine, mergeHistory([])), mergeHistory([{ path: LOG, text }]));
  const broken = ['{"t":"' + T(5) + '","lt":"dddddd.pp","r":"go', JSON.stringify({ t: T(6), need: '99.0.0', lt: 'eeeeee:on', r: 'good', v: '12345678' })].join('\n');
  const history = mergeHistory([{ path: LOG, text: broken }], '0.7.1');
  assert.deepEqual([history.seen, history.held], [['dddddd', 'eeeeee'], ['eeeeee:on']], '停掉的照原文，才知道是哪一份');
});

void test('state：交給排程與目錄的每一篇，faces 和 targets 是同一組；重複、需要新版的同一個 ID 裁掉之後也是', async t => {
  const goal = (id: string) => `- 目標 ${id} ^${id}\n    - 題目 ${id} :: 答案\n`;
  const { files } = createMemoryFiles({
    'Essence Cards/a.md': goal('aaaaaa') + goal('bbbbbb') + goal('cccccc') + goal('dddddd'), 'Essence Cards/b.md': goal('bbbbbb'),
    'Essence Cards/c.md': '---\n需要版本: 99.0.0\n---\n' + goal('cccccc'), [LOG]: line(1, good('dddddd')) + '\n',
  });
  const state = createState({ files, device: 'Windows-2c9e', build: '0.7.1+1a2b3c4', fillIds: false, now: () => Date.parse(T(0)), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  const { decks } = state.input();
  assert.deepEqual(decks.map(entry => entry.deck.targets.map(target => target.id)), [['aaaaaa', 'dddddd'], []]);
  for (const entry of [...decks, ...state.decks()]) paired(entry.deck);
});

void test('複習中 ID 變成重複的：衝突記的是那一筆，目前這張是它的其中一份也要換掉；別筆的不換', async t => {
  const { files } = createMemoryFiles({ 'Essence Cards/a.md': '- 目標 ^aaaaaa\n    - 題目 :: 答案\n' });
  const real = createState({ files, device: 'Windows-2c9e', build: '0.7.1+1a2b3c4', fillIds: false, now: () => Date.parse(T(0)), offset: () => 480 });
  t.after(() => real.close());
  await real.ready();
  const next = real.next({ deck: 'Essence Cards/a.md' });
  assert.ok(next.kind === 'card');
  // 還沒有會寫出「一筆好幾份」的讀法：把真的那張卡的 lt 換成其中一份，衝突由這裡決定。
  const card = { ...next.card, blanks: next.card.blanks.map(blank => ({ ...blank, lt: 'aaaaaa.spell' })) };
  let conflicts: ReturnType<typeof real.conflicts> = [], changed = (): void => {}, asked = 0;
  const state = { ...real, next: () => { asked++; return { ...next, card }; }, conflicts: () => conflicts, onChange: (listener: () => void) => { changed = listener; return () => {}; } };
  const session = createSession({ state, pick: { deck: 'Essence Cards/a.md' }, now: () => Date.parse(T(0)) });
  t.after(() => { session.close(); });
  await real.ready();
  assert.equal(asked, 1);
  conflicts = [{ id: 'bbbbbb', targets: [] }];
  changed();
  assert.equal(asked, 1, '別筆的衝突不換');
  conflicts = [{ id: 'aaaaaa', targets: [] }];
  changed();
  assert.equal(asked, 2, '這一筆的衝突：重新取卡');
});
