import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { planRestore } from '../src/core/backup/index.ts';
import { assignIds, canEditSource, editSource, fixField, needsNewer, occupiedIds, parseDeck, setTargetId } from '../src/core/deck/index.ts';
import { FORMAT2_NEEDS } from '../src/core/version/index.ts';
import { createState } from '../src/state/index.ts';
import type { State } from '../src/state/index.ts';
import { createMemoryEditor } from './helpers/editor.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';
import type { MemoryFiles } from './helpers/memory-files.ts';

// 讀不讀這個格式（syntax.md §12-1、tasks/format-2-reader.md §4 第 6 點、§5 PR 1）：0.8.0 以前格式 2 還沒打開，寫了 `格式` 的一篇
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

/** 格式 2 讀得出內容（format2-read.test.ts），只是這一版還不出題、不寫：占用的 ID 看它自己的讀法，題目那一行的不算。 */
const isFormat2 = (text: string): boolean => parseDeck(text).props.format === 2;

for (const [name, text] of BLOCKED) if (!isFormat2(text)) {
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
    const inside = occupiedIds(parseDeck(text));
    assert.deepEqual(inside, isFormat2(text) ? ['aaaaaa'] : ['aaaaaa', 'aaaaab']);
    const h = await setup(t, { [NEW]: text, [P]: goal('aaaaaa') + goal('bbbbbb') + '- 新目標\n    - Q :: A\n' });
    assert.deepEqual([h.share(), h.state.blocked().decks, h.state.decks().map(deck => deck.path)], [['bbbbbb'], [NEW], [P]]);
    assert.deepEqual(h.state.deckStatus(NEW), { missing: 0, issues: [], malformed: [], needsUpdate: true });
    const editor = createMemoryEditor(h, NEW, text);
    assert.deepEqual(await h.state.save(editor), { kind: 'blocked', reason: 'needs-update' });
    assert.deepEqual(await h.state.setDeckStatus(NEW, '暫停', editor), { kind: 'blocked', reason: 'needs-update' });
    assert.equal(await h.state.fillIds(NEW), false);
    assert.deepEqual([editor.value, editor.applies, h.texts.get(NEW), h.modifies.includes(NEW)], [text, 0, text, false]);
    // 裡面的 ID 不能寫作答；配新 ID 時避開（random 固定從 aaaaaa 開始找）。
    assert.deepEqual([...inside, 'bbbbbb'].map(id => h.state.canAnswer(id)), [...inside.map(() => false), true]);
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

// L2 的 F1：讀不出格式的那一段時間看不出哪些行是目標。恢復時和「最後一次讀得出來的那一版」比，結果要和沒有經過那一段一樣。
const card = (name: string, id: string | null, answer = '答案 ' + name) => `- ${name}${id === null ? '' : ' ^' + id}\n    - 題目 ${name} :: ${answer}\n`;
const FROM = card('甲', 'bbbbbb') + card('乙', 'cccccc') + card('丙', null);
const EDITS: [string, string][] = [
  ['沒有改', FROM],
  ['甲的 ID 不見', card('甲', null) + card('乙', 'cccccc') + card('丙', null)],
  ['甲換成沒見過的 ID', card('甲', 'dddddd') + card('乙', 'cccccc') + card('丙', null)],
  ['甲換成沒見過的、乙不見', card('甲', 'dddddd') + card('乙', null) + card('丙', null)],
  ['甲、乙都不見', card('甲', null) + card('乙', null) + card('丙', null)],
  ['甲那一行多一個 ID', card('甲 ^bbbbbb', 'dddddd') + card('乙', 'cccccc') + card('丙', null)],
  ['甲刪掉、多一個沒有 ID 的丁', card('丁', null) + card('乙', 'cccccc') + card('丙', null)],
  ['甲、乙對調位置', card('乙', 'cccccc') + card('甲', 'bbbbbb') + card('丙', null)],
  ['乙多一份副本', FROM + card('乙', 'cccccc')],
  ['甲改名又不見', card('甲（改過）', null, '答案 甲') + card('乙', 'cccccc') + card('丙', null)],
  ['丙有了沒見過的 ID', card('甲', 'bbbbbb') + card('乙', 'cccccc') + card('丙', 'dddddd')],
];
/** 原本就有的待處理問題：甲弄丟了 ID、還沒選。 */
const LOST = card('甲', null) + card('乙', 'cccccc') + card('丙', null);
for (const [name, head] of [['格式 3', properties('格式: 3')], ['屬性區寫壞，原文有格式', properties('單元: "3 書信的格式')], ['屬性區沒有結束', '---\n格式: 新\n\n']]) {
  void test(`經過讀不出格式的一段（${name}）再恢復：待處理的問題、還原的選項、存檔補的 ID 都和沒有經過一樣`, async t => {
    for (const [edit, to] of EDITS) for (const lost of [false, true]) {
      const result = async (between: string[]) => {
        const h = await setup(t, { [P]: properties() + FROM });
        for (const body of [...lost ? [properties() + LOST] : [], ...between, properties() + to]) { h.write(P, body); await h.settle(); }
        const { issues, missing } = h.state.deckStatus(P);
        const share = h.share(), filled = await h.state.fillIds(P);
        return { issues, missing, share, filled, text: h.texts.get(P) };
      };
      const direct = await result([]);
      for (const between of [[head + FROM], [head + to], [head + (lost ? LOST : FROM), head + to], [head + '- 只剩一行 ^eeeeee']]) {
        assert.deepEqual(await result(between), direct, `${edit}，${lost ? '原本有弄丟的' : '原本沒有問題'}，中間 ${JSON.stringify(between)}`);
      }
    }
  });
}

void test('弄丟的 ID 還在待處理，屬性區暫時寫壞再改好：問題還在，存檔不會悄悄配新的', async t => {
  const unit = (quote: string) => properties('單元: "3 書信的格式' + quote);
  const h = await setup(t, { [P]: unit('"') + card('甲', 'bbbbbb') + card('乙', 'cccccc') });
  const body = card('甲', null) + card('乙', 'cccccc');
  h.write(P, unit('"') + body);
  await h.settle();
  const issue = h.state.deckStatus(P).issues[0];
  assert.deepEqual([issue.kind, issue.restore], ['lost', 'bbbbbb']);
  h.write(P, unit('') + body);
  await h.settle();
  assert.deepEqual([h.state.deckStatus(P).needsUpdate, h.share()], [true, []]);
  h.write(P, unit('"') + body);
  await h.settle();
  assert.deepEqual(h.state.deckStatus(P).issues, [issue]);
  assert.equal(await h.state.fillIds(P), false);
  assert.equal(h.texts.get(P), unit('"') + body);
  const editor = createMemoryEditor(h, P, unit('"') + body);
  assert.equal((await h.state.resolve(h.state.deckStatus(P).issues[0], 'restore', editor)).kind, 'done');
  assert.equal(editor.value, unit('"') + card('甲', 'bbbbbb') + card('乙', 'cccccc'));
});

void test('讀不出格式的一篇，行中的 ID 和一行兩個 ID 也都算占用', async t => {
  const text = properties('格式: 3') + '- 名稱 ^aaaaaa 多打的字\n- 兩個 ^aaaaab ^aaaaac\n- 連結 [[別篇#^zzzzzz]] 不算\n';
  assert.deepEqual(occupiedIds(parseDeck(text)), ['aaaaaa', 'aaaaac', 'aaaaab']);
  const h = await setup(t, { [NEW]: text, [P]: goal('aaaaaa') + goal('aaaaab') + goal('bbbbbb') + '- 新目標\n    - Q :: A\n' });
  assert.deepEqual(h.share(), ['bbbbbb']);
  assert.equal(await h.state.fillIds(P), true);
  assert.match(h.texts.get(P)!, /- 新目標 \^aaaaad\n/);
});

void test('屬性區讀不出來的提示：有「格式」「需要版本」的寫整篇停、要改好屬性區，沒有的照舊用預設值', () => {
  const hint = (text: string) => parseDeck(text).problems.map(problem => problem.message);
  assert.deepEqual(hint(properties('單元: [', '格式: 2') + BODY), ['屬性區塊寫法有問題，這一篇先不出題、不改它，請改好屬性區']);
  assert.deepEqual(hint('---\n格式: 2\n' + BODY), ['屬性區塊沒有結束，Obsidian 把它當成一般文字；這一篇先不出題、不改它，請改好屬性區']);
  assert.deepEqual(hint(properties('單元: [', '需要版本: 0.7.0') + BODY), ['屬性區塊寫法有問題，這一篇先不出題、不改它，請改好屬性區'], '只有「需要版本」也是整篇停');
  assert.deepEqual(hint(properties('單元: [')), ['屬性區塊寫法有問題，先使用預設值']);
});

void test('格式 2 的讀法還沒全部合併：三個檔的版號都比打開的那一版小（PR 5 升版時拿掉這一條）', () => {
  for (const file of ['package.json', 'package-lock.json', 'manifest.json']) {
    const { version } = JSON.parse(readFileSync(new URL('../' + file, import.meta.url), 'utf8')) as { version: string };
    assert.equal(needsNewer(parseDeck(properties('格式: 2')).props, version), true, file);
  }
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
