import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { planRestore } from '../src/core/backup/index.ts';
import { assignIds, canEditSource, editSource, fixField, needsNewer, occupiedIds, parseDeck, setTargetId } from '../src/core/deck/index.ts';
import { FORMAT2_NEEDS } from '../src/core/version/index.ts';
import { createState } from '../src/state/index.ts';
import type { State } from '../src/state/index.ts';
import { createMemoryEditor } from './helpers/editor.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';
import type { MemoryFiles } from './helpers/memory-files.ts';

// 讀不讀這個格式（syntax.md §12-1、tasks/format-2-reader.md §4 第 6 點、§5 PR 1）：這一版還沒有格式 2 的讀法，寫了 `格式` 的一篇
// 整篇擋住：不出題、不寫檔、不寫紀錄，裡面的 ID 照樣占用。

const OLD = '0.7.1', HERE = OLD + '+1a2b3c4';
const NEW = 'Essence Cards/新格式（卡片）.md', P = 'Essence Cards/P（卡片）.md';
const goal = (id: string) => `- 能說明 ${id} ^${id}\n    - 題目 ${id} :: 答案 ${id}\n`;
/** 有兩個 ID：最上層一個、題目那一行一個。中間那一筆還沒有 ID，讀得懂的話會被補。 */
const BODY = '- on 和 in 怎麼選 ^aaaaaa\n    - 比較：on;;in\n    - The cat is ==on== the mat. ^aaaaab\n- 還沒有 ID 的一筆\n    - Q :: A\n';
const properties = (...lines: string[]) => ['---', '科目: 英文', ...lines, '---', ''].join('\n');

const BLOCKED: [string, string][] = [
  ['格式 2', properties('格式: 2') + BODY],
  ['格式 2，有引號', properties('格式: "2"') + BODY],
  ['格式 3', properties('格式: 3') + BODY],
  ['認不得的字', properties('格式: 新') + BODY],
  ['空的', properties('格式:') + BODY],
  ['屬性區寫壞，原文有格式', properties('單元: [', '格式: 2') + BODY],
  ['格式寫了兩行', properties('格式: 2', '格式: 2') + BODY],
  ['屬性區沒有結束', '---\n格式: 2\n\n' + BODY],
];

void test('§12-1 屬性「格式」的值：2 的各種寫法是 2，其他有寫的都是讀不懂，沒寫是舊格式', () => {
  const format = (...lines: string[]) => parseDeck(properties(...lines) + BODY).props.format;
  for (const value of ['2', '"2"', "'2'", '２', '" 2 "', '"　２　"', '2.0', '02']) assert.equal(format('格式: ' + value), 2, value);
  for (const value of ['3', '1', '新', '"02"', '"2.0"', '[2]', '{a: 2}', '', '~', 'true', '²', '22']) assert.equal(format('格式: ' + value), false, value);
  assert.equal(format('"格式": 2'), 2);
  assert.equal(format(), 1);
  assert.equal(parseDeck(BODY).props.format, 1, '沒有屬性區');
  // 屬性區讀不出來：原文（含跳脫的寫法）有「格式」就算有寫但讀不懂，沒有就照舊用預設值。
  assert.equal(format('單元: [', '格式: 2'), false);
  assert.equal(format('單元: [', '"\\u683c\\u5f0f": 2'), false);
  assert.equal(format('單元: ['), 1);
  assert.equal(format('格式: 2', '格式: 2'), false, '寫了兩行，YAML 讀不出來');
  assert.equal(parseDeck('---\n格式: 2\n' + BODY).props.format, false, '沒有結束');
  assert.equal(parseDeck('---\n科目: 英文\n' + BODY).props.format, 1);
});

void test('§12-1 內文出現「格式」、屬性區正常的舊卡組照舊讀', () => {
  const text = properties('單元: "3"') + '- 能說出檔案的格式 ^aaaaaa\n    - 格式: 2 是什麼？ :: 一種寫法\n';
  const { props, targets, problems } = parseDeck(text);
  assert.deepEqual([props.format, targets.map(target => target.id), problems], [1, ['aaaaaa'], []]);
  assert.equal(needsNewer(props, OLD), false);
});

void test('needsNewer：格式讀不懂的每一版都不讀；格式 2 要到讀得懂的那一版；「需要版本」照舊', () => {
  const props = (...lines: string[]) => parseDeck(properties(...lines)).props;
  const cases: [string[], string | null, boolean][] = [
    [[], OLD, false], [[], null, false],
    [['格式: 2'], OLD, true], [['格式: 2'], '0.7.99', true], [['格式: 2'], FORMAT2_NEEDS, false], [['格式: 2'], '0.10.0', false], [['格式: 2'], null, true],
    [['格式: 3'], OLD, true], [['格式: 3'], '99.0.0', true],
    [['需要版本: 0.7.1'], OLD, false], [['需要版本: 0.7.2'], OLD, true], [['需要版本: 0.7.1'], null, true],
    [['格式: 2', '需要版本: 0.4.0'], OLD, true], [['格式: 2', '需要版本: 9.0.0'], FORMAT2_NEEDS, true], [['格式: 2', '需要版本: 0.8.0'], FORMAT2_NEEDS, false],
  ];
  for (const [lines, version, want] of cases) assert.equal(needsNewer(props(...lines), version), want, `${lines.join('、')}，${String(version)}`);
});

for (const [name, text] of BLOCKED) {
  void test(`這一版不讀的格式（${name}）：沒有題目可出，行尾的 ID 都算占用，補 ID、換 ID、縮排都不動它`, () => {
    // 縮太多的題目、寫在中間的 ID：讀得懂的話存檔會改。
    const messy = text + '- 名稱 ^aaaaac 後面還有字 ^aaaaac\n          - 縮太多 :: 答案\n';
    const deck = parseDeck(messy);
    assert.deepEqual([deck.targets, deck.points.flatMap(point => point.faces)], [[], []]);
    assert.deepEqual(occupiedIds(deck), ['aaaaaa', 'aaaaab', 'aaaaac']);
    assert.deepEqual(assignIds(messy, { taken: new Set() }), { text: messy, assigned: [] });
    for (const { line } of deck.points) assert.equal(setTargetId(messy, line, 'zzzzzz'), null);
  });
}

const timed = new WeakSet<TestContext>();
interface Harness extends MemoryFiles { state: State; settle: () => Promise<void>; modifies: string[]; share: () => string[]; log: () => { lt?: string; deck?: string }[] }
async function setup(t: TestContext, vault: Record<string, string>): Promise<Harness> {
  if (!timed.has(t)) { t.mock.timers.enable({ apis: ['setTimeout'] }); timed.add(t); }
  const memory = createMemoryFiles(vault);
  const modifies: string[] = [];
  const files = { ...memory.files, modify: (path: string, edit: (text: string, exists: boolean) => string) => { modifies.push(path); return memory.files.modify(path, edit); } };
  const state = createState({ files, device: 'Windows-2c9e', build: HERE, delay: 30, fillIds: true, random: () => 0,
    now: () => Date.parse('2026-10-24T19:00:00.000+08:00'), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  return { ...memory, state, modifies,
    settle: async () => { t.mock.timers.tick(31); await new Promise<void>(resolve => setImmediate(resolve)); },
    share: () => state.today().share.map(item => item.lt).sort(),
    log: () => (memory.texts.get('Essence Cards/紀錄/2026-10 Windows-2c9e.jsonl') ?? '').split('\n').filter(Boolean).map(line => JSON.parse(line) as { lt?: string; deck?: string }) };
}

for (const [name, text] of BLOCKED) {
  void test(`這一版不讀的格式（${name}）：不出題、存檔不改一個字、不寫紀錄；別篇同一個 ID 也停，新的 ID 避開它`, async t => {
    const h = await setup(t, { [NEW]: text, [P]: goal('aaaaaa') + goal('bbbbbb') + '- 新目標\n    - Q :: A\n' });
    assert.deepEqual([h.share(), h.state.blocked().decks, h.state.decks().map(deck => deck.path)], [['bbbbbb'], [NEW], [P]]);
    assert.deepEqual(h.state.deckStatus(NEW), { missing: 0, issues: [], malformed: [], needsUpdate: true });
    const editor = createMemoryEditor(h, NEW, text);
    assert.deepEqual(await h.state.save(editor), { kind: 'blocked', reason: 'needs-update' });
    assert.deepEqual(await h.state.setDeckStatus(NEW, '暫停', editor), { kind: 'blocked', reason: 'needs-update' });
    assert.equal(await h.state.fillIds(NEW), false);
    assert.deepEqual([editor.value, editor.applies, h.texts.get(NEW), h.modifies.includes(NEW)], [text, 0, text, false]);
    // 裡面的 ID 不能寫作答；配新 ID 時避開（random 固定從 aaaaaa 開始找）。
    assert.deepEqual(['aaaaaa', 'aaaaab', 'bbbbbb'].map(id => h.state.canAnswer(id)), [false, false, true]);
    assert.equal(h.state.answer({ lt: 'aaaaaa', r: 'good', v: '12345678' }), null);
    assert.equal(await h.state.fillIds(P), true);
    assert.match(h.texts.get(P)!, /- 新目標 \^aaaaac\n/);
    await h.state.flush();
    assert.deepEqual(h.log().filter(line => line.deck === NEW || line.lt === 'aaaaaa' || line.lt === 'aaaaab'), []);
  });

  void test(`這一版不讀的格式（${name}）：剛打上、還沒讀到的那一次存檔也不寫`, async t => {
    const before = properties() + BODY;
    const h = await setup(t, { [NEW]: before });
    const editor = createMemoryEditor(h, NEW, text);
    assert.deepEqual(await h.state.save(editor), { kind: 'blocked', reason: 'needs-update' });
    assert.deepEqual([editor.value, editor.applies, editor.persists], [text, 0, 0]);
    // 離開筆記：檔案已經是新的寫法，通知還沒處理。
    h.texts.set(NEW, text);
    assert.equal(await h.state.fillIds(NEW), false);
    assert.equal(h.texts.get(NEW), text);
    assert.deepEqual([h.share(), h.state.blocked().decks], [[], [NEW]]);
  });
}

void test('拿掉「格式」：照舊格式恢復出題，原本的 ID 不變、不算弄丟', async t => {
  const text = goal('aaaaaa') + goal('bbbbbb');
  const h = await setup(t, { [NEW]: properties() + text });
  h.write(NEW, properties('格式: 2') + text);
  await h.settle();
  assert.deepEqual([h.share(), h.state.blocked().decks], [[], [NEW]]);
  h.write(NEW, properties() + text);
  await h.settle();
  assert.deepEqual([h.share(), h.state.blocked().decks, h.state.deckStatus(NEW).issues], [['aaaaaa', 'bbbbbb'], [], []]);
});

void test('還原：備份那份或現在那份是這一版不讀的格式，都不寫', () => {
  const encode = (text: string) => new TextEncoder().encode(text);
  const old = properties() + goal('aaaaaa'), changed = properties() + goal('aaaaaa') + goal('bbbbbb');
  const blocked = (backup: string, current: string, version: string) => planRestore({
    manifest: { vault: { config: '.obsidian' } } as Parameters<typeof planRestore>[0]['manifest'],
    backup: new Map([[NEW, encode(backup)]]), current: new Map([[NEW, encode(current)]]), config: '.obsidian', sameFile: path => path,
    selection: new Set([NEW]), needsUpdate: deck => needsNewer(deck.props, version),
  }).files.map(file => file.action);
  for (const [name, text] of BLOCKED) {
    assert.deepEqual([blocked(text, old, OLD), blocked(old, text, OLD)], [['blocked'], ['blocked']], name);
  }
  assert.deepEqual(blocked(old, changed, OLD), ['restore']);
});

void test('填出處、改欄位的寫法：這一版不讀的格式都不寫', () => {
  const body = '- 目標 ^aaaaaa\n    - Q :: A\n    - 類型:定義\n';
  for (const [name, head] of [['格式 2', properties('格式: 2')], ['格式 3', properties('格式: 3')], ['寫壞', properties('單元: [', '格式: 2')]]) {
    const text = head + body, target = text.split('\n').findIndex(line => line.startsWith('- 目標'));
    const reason = '這篇需要新版的外掛才能改';
    assert.equal(canEditSource(text, target, null, OLD), reason, name);
    assert.deepEqual(editSource({ text, target, action: { kind: 'add', text: 'p.45', own: true }, version: OLD }), { ok: false, reason, failure: null }, name);
    assert.deepEqual(fixField({ text, fix: { kind: 'colon' }, version: OLD }), { ok: false, reason, failure: null }, name);
  }
});
