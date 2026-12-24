import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, decksInScope, editScope, newScopeText, paintCatalog, parseScope, scopeAfter, scopeLabels, scopeRows, scopeWritable, unitInScope } from '../src/core/catalog/index.ts';
import type { ScopeUnit } from '../src/core/catalog/index.ts';
import type { MemoryColor } from '../src/core/study/index.ts';
import { parseDeck, readSourceParts, relate } from '../src/core/deck/index.ts';
import { createState } from '../src/state/index.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';

// 沒有課本的單元 `主題：名稱`（syntax.md §12-10）與考試切面（tasks/format-2-reader.md §5 PR 4）。

const head = (unit: string, extra = '格式: 2\n') => `---\n年級學期: 國二上\n科目: 英文\n單元: ${JSON.stringify(unit)}\n${extra}---\n`;
const card = (id: string, name = id) => `- ${name} ^${id}\n    - ${name} 問 :: ${name} 答\n`;
const props = (unit: string, extra?: string) => parseDeck(head(unit, extra) + card('aaaaaa')).props;
const unitOf = (code: string): ScopeUnit => ({ term: '國二上', subject: '英文', code });

void test('屬性：格式 2 整串是編號，不切；沒寫名稱算沒寫單元，少了冒號提示；舊格式讀法不變', () => {
  for (const unit of ['主題：be 動詞', '主題:be 動詞', '主題：since、for', '主題：A/B', '主題：2-1 複習']) assert.deepEqual([props(unit).unit, props(unit).issues], [{ code: unit, name: '' }, []]);
  for (const unit of ['主題：', '主題： ', '主題：、/']) assert.deepEqual([props(unit).unit, props(unit).issues], [null, [{ line: 3, message: '屬性「單元」的「主題：」後面沒有名稱，先當作沒寫單元' }]]);
  assert.deepEqual([props('主題 所有格').unit, props('主題 所有格').issues], [{ code: '主題', name: '所有格' }, [{ line: 3, message: '屬性「單元」的「主題」後面少了冒號，請改成 單元: "主題：所有格"' }]]);
  assert.deepEqual(props('L4 主題：友情').unit, { code: 'L4', name: '主題：友情' });
  assert.deepEqual([props('主題 所有格', ''), props('主題：be 動詞', '')].map(({ unit, issues }) => [unit, issues]), [[{ code: '主題', name: '所有格' }, []], [{ code: '主題：be', name: '動詞' }, []]]);
});

void test('同不同一個主題：目錄與考試範圍用同一個比法', () => {
  const same = (a: string, b: string): boolean => {
    const found = buildIndex([{ path: 'a.md', deck: parseDeck(head(a) + card('aaaaaa')) }, { path: 'b.md', deck: parseDeck(head(b) + card('bbbbbb')) }]).units.length === 1;
    const inScope = unitInScope(parseScope(`- 國二上 英文 ${a}\n`), unitOf(b));
    assert.equal(inScope, found, `${a}｜${b}：目錄 ${String(found)}，範圍 ${String(inScope)}`);
    return found;
  };
  for (const [a, b] of [['主題：所有格', '主題:所有格'], ['主題：Be 動詞', '主題：be  動詞 '], ['主題：Ａ', '主題：a'], ['主題：A/', '主題：A'], ['主題：A、。/ ', '主題：A'], ['主題：so-that', '主題：so—that'], ['主題： A', '主題：A']]) assert.ok(same(a, b), `${a}｜${b}`);
  for (const [a, b] of [['主題：be 動詞', '主題：be'], ['主題：since、for', '主題：since'], ['主題：A/B', '主題：A'], ['主題：A', '主題：A-B'], ['主題：A-B', '主題：A'], ['主題：所有格', '主題：所有格的用法'], ['主題：2', '2'], ['主題：2', '主題：2-1']]) assert.ok(!same(a, b), `${a}｜${b}`);
});

void test('考試範圍：勾選主題寫成一行，讀回同一個，再存一個字不變；沒有上下層；取消只拿掉它', () => {
  const names = ['主題：所有格', '主題：be 動詞', '主題：since、for', '主題：A/B', '主題：A-B', '主題：A', '主題：國一上 L4 的字', '主題：1～3 課、7到9'];
  for (const name of names) assert.ok(scopeWritable(unitOf(name)), name);
  assert.ok(!scopeWritable(unitOf('主題：')));
  const text = newScopeText({ id: 'x7f3k2', start: '2026-10-28', add: names.map(unitOf) });
  assert.deepEqual(parseScope(text).lines.map(line => line.kind === 'unit' ? [line.term, line.subject, line.code] : line.raw), [
    ['國二上', '英文', '主題：所有格'], ['國二上', '英文', '主題：be 動詞'], ['國二上', '英文', '主題：since、for'], ['國二上', '英文', '主題：A/B'], ['國二上', '英文', '主題：A-B'], ['國二上', '英文', '主題：A'],
    ['國二上', '英文', '主題：國一上 L4 的字'], ['國二上', '英文', '主題：1~3 課、7到9'],
  ]);
  const units = names.map(unitOf), edited = (change: Parameters<typeof editScope>[1]) => { const result = editScope(text, change, units); assert.equal(result.kind, 'ok'); return result.kind === 'ok' ? result.text : ''; };
  assert.equal(edited({ add: units }), text, '已經有的不多寫');
  assert.equal(edited({ remove: [unitOf('主題：A')] }), text.replace('- 國二上 英文 主題：A\n', ''), '主題：A-B 留著');
  assert.equal(edited({ add: [unitOf('L4')] }), text + '- 國二上 英文 L4\n');
});

void test('考試範圍手寫的一行：清單符號、半形冒號、行尾標點都認；前面有編號的照舊是那一課；看不懂的不猜', () => {
  const read = (raw: string) => { const [line] = parseScope(raw + '\n').lines; return line.kind === 'unit' ? [line.term, line.subject, line.code] : line.kind; };
  for (const raw of ['- 國二上 英文 主題：be 動詞', '國二上英文 主題:be 動詞。', '* [ ] 八上 英文 主題：be 動詞、']) assert.deepEqual(read(raw), ['國二上', '英文', '主題：be 動詞'], raw);
  for (const [raw, code] of [['L4', 'L4'], ['L 4', 'L4'], ['單元4', '4'], ['單元 4', '4'], ['單元L4', 'L4'], ['第四章', '4'], ['2-1', '2-1']]) assert.deepEqual(read(`國二上 國文 ${raw} 主題：友情`), ['國二上', '國文', code], '前面已經有編號：主題是名稱');
  assert.deepEqual(read('國二上 英文 單元 主題：A'), ['國二上', '英文', '主題：A']);
  for (const raw of ['國二上 英文 主題：', '國二上 主題：be 動詞', '國二上 英文、國文 主題：A', '國二上 國文 L4、L5 主題：友情']) assert.equal(read(raw), 'unreadable', raw);
  assert.equal(read('分類：主題：A'), 'category');
});

void test('目錄：主題排在有編號的課後面；同名的好幾篇是同一個；一筆一列，顏色合起來算', () => {
  const decks = [
    ['1.md', head('主題：Ａ') + card('aaaaaa')], ['2.md', head('主題：a') + '- go｜v. 去 ^bbbbbb\n    - 拼字：I ==go== home.\n    - 過去式：I ==went== home.\n'],
    ['3.md', head('複習一') + card('cccccc')], ['4.md', head('L10') + '- 上車 ^dddddd\n    - 比較：on;;in\n    - ＿＿ the bus :: on\n    - ＿＿ the car :: in\n'], ['5.md', head('L2') + card('eeeeee')],
  ].map(([path, text]) => ({ path, deck: parseDeck(text) }));
  const index = buildIndex(decks), rows = (colors: [string, MemoryColor][] = []) => paintCatalog(index, new Map(colors), new Set()).terms[0].subjects[0].units.map(({ name, rows }) => [name, rows.map(row => `${row.name} ${row.color}`)]);
  assert.deepEqual(rows(), [['L2', ['eeeeee new']], ['L10', ['上車 new']], ['複習一', ['cccccc new']], ['主題：Ａ', ['aaaaaa new', 'go｜v. 去 new']]]);
  const go = (read: MemoryColor, spell: MemoryColor, past: MemoryColor): unknown => (rows([['bbbbbb.read', read], ['bbbbbb.spell', spell], ['bbbbbb.past', past]])[3][1] as string[])[1];
  assert.deepEqual([go('easy', 'new', 'new'), go('good', 'near', 'easy'), go('easy', 'good', 'easy'), go('easy', 'easy', 'easy')].map(each => String(each).split(' ').at(-1)), ['near', 'near', 'good', 'easy']);
});

void test('別篇的出處寫主題看不懂，要提示；主題自己的頁碼照常', () => {
  const read = (source: string, code: string) => readSourceParts([source], { term: '國二上', subject: '英文', unit: { code } }).flatMap(part => part.items).map(({ link, problem }) => [link.kind, problem]);
  assert.deepEqual(read('國二上 主題：所有格 p.15', 'L3'), [['block', 'term-only']]);
  assert.deepEqual(read('p.15', '主題：所有格'), [['block', undefined]]);
});

const LESSON = head('L4') + card('aaaaaa', '所有格'), CARRY = (id: string, extra = '') => `- 沿用：[[x#^${id}|x]]\n    - 沿用 ${id} :: 答\n${extra}`;
void test('主題沿用課本的知識點：主題的單元與考試都算，課本那一課照舊', () => {
  const { decks } = relate([{ path: 'L4.md', deck: parseDeck(LESSON) }, { path: '主題.md', deck: parseDeck(head('主題：所有格') + CARRY('aaaaaa')) }], () => 0);
  assert.deepEqual(buildIndex(decks).units.map(({ code, targets }) => [code, targets.map(({ id, from }) => [id, from])]), [['L4', [['aaaaaa', null]]], ['主題：所有格', [['aaaaaa', '國二上 L4']]]]);
});

void test('考試切面：沿用的兩邊都收，不管哪一邊暫停；沒關係的不收', () => {
  const scope = (code: string) => parseScope(`- 國二上 英文 ${code}\n`);
  const vault = (lesson: string, topic: string) => ([
    ['L4.md', head('L4', '格式: 2\n' + lesson) + card('aaaaaa')], ['主題.md', head('主題：所有格', '格式: 2\n' + topic) + CARRY('aaaaaa') + card('bbbbbb')],
    ['L9.md', head('L9') + CARRY('aaaaaa')], ['L8.md', head('L8') + card('cccccc')], ['舊.md', head('L7', '') + card('dddddd')], ['沒寫連結.md', head('L6') + '- 沿用：所有格\n    - 題 :: 答\n'],
  ] as const).map(([path, text]) => [path, parseDeck(text)] as const);
  for (const [lesson, topic] of [['', ''], ['狀態: 暫停\n', ''], ['', '狀態: 暫停\n']]) {
    const decks = vault(lesson, topic);
    assert.deepEqual(decksInScope(scope('L4'), decks), ['L4.md', '主題.md', 'L9.md']);
    assert.deepEqual(decksInScope(scope('主題：所有格'), decks), ['L4.md', '主題.md', 'L9.md'], '另一處沿用的題目也會輪到');
    assert.deepEqual(decksInScope(scope('L8'), decks), ['L8.md']);
    assert.deepEqual(decksInScope(scope('L7'), decks), ['舊.md']);
    assert.deepEqual(decksInScope(scope('L6'), decks), ['沒寫連結.md']);
  }
  // 沿用自己寫的出處指到另一課，考那一課也算。
  const written = [['L4.md', parseDeck(LESSON)], ['L9.md', parseDeck(head('L9') + CARRY('aaaaaa', '    - 出處：國二上 L5 p.3\n'))]] as const;
  assert.deepEqual(decksInScope(scope('L5'), written), ['L4.md', 'L9.md']);
  // 題目讀不成的一筆，出處照樣算（舊格式也是）：切面是留給考後查核的，看得到它當時寫錯。
  assert.deepEqual(decksInScope(scope('L5'), [['L9.md', parseDeck(head('L9') + '- 甲 ^aaaaaa\n    - 出處：國二上 L5 p.3\n    - 比較：只有一個\n    - 題 :: 答\n')]]), ['L9.md']);
});

void test('接上 state：考主題時，被它沿用的那一篇也進切面，今天的份照考試排', async (t: TestContext) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const memory = createMemoryFiles({
    'Essence Cards/英文/L4.md': LESSON + card('zzzzzz', '別的'), 'Essence Cards/英文/主題.md': head('主題：所有格') + CARRY('aaaaaa'),
    'Essence Cards/考試範圍/2026-10-28 國二上.md': '---\n識別碼: x7f3k2\n考試開始: 2026-10-28\n考試結束: 2026-10-29\n---\n- 國二上 英文 主題：所有格\n',
  });
  const state = createState({ files: memory.files, device: 'PC-test', build: '0.8.0+1a2b3c4', delay: 30, fillIds: false, now: () => Date.parse('2026-10-28T06:58:03.120+08:00'), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  t.mock.timers.tick(31);
  for (let i = 0; i < 15; i++) await new Promise<void>(resolve => setImmediate(resolve));
  const [path] = [...memory.texts.keys()].filter(each => each.startsWith('Essence Cards/紀錄/考試切面/'));
  const [header, ...decks] = memory.texts.get(path)!.trim().split('\n').map(line => JSON.parse(line) as { path?: string; units?: string[] });
  assert.deepEqual([header.units, decks.map(deck => deck.path)], [['國二上 英文 主題：所有格'], ['Essence Cards/英文/L4.md', 'Essence Cards/英文/主題.md']]);
  assert.deepEqual(state.today().share.map(({ lt, lane }) => [lt, lane]), [['aaaaaa', 'exam-new'], ['zzzzzz', 'new']]);
});

void test('考試範圍的畫面：主題自己一列，不算哪一章的；一句話不和課併成一段；沒勾的主題不提示漏了', () => {
  const units = ['L3', 'L4', '2-1', '主題：so-that', '主題：A'].map((unit, at) => ({ path: `${String(at)}.md`, deck: parseDeck(head(unit) + card('aaaaa' + String(at))) }));
  const catalog = paintCatalog(buildIndex(units), new Map(), new Set());
  const scope = (...codes: string[]) => parseScope(codes.map(code => `- 國二上 英文 ${code}\n`).join(''));
  const [{ subjects: [{ rows }] }] = scopeRows(scope('主題：A'), catalog);
  assert.deepEqual(rows.map(({ kind, label, writable, inScope, under, above }) => [kind, label, writable, inScope, under.length, above.length]), [
    ['chapter', '2 全部', true, false, 1, 0], ['unit', '2-1', true, false, 0, 1], ['unit', 'L3', true, false, 0, 0], ['unit', 'L4', true, false, 0, 0], ['unit', '主題：A', true, true, 0, 0], ['unit', '主題：so-that', true, false, 0, 0],
  ]);
  const label = (...codes: string[]) => scopeLabels(scope(...codes), catalog)[0].label;
  assert.deepEqual([label('L3', 'L4', '主題：A'), label('主題：A', '主題：so-that')], ['L3～L4、主題：A', '主題：A、主題：so-that']);
  assert.deepEqual([scopeAfter(scope('L3'), catalog), scopeAfter(scope('L4'), catalog), scopeAfter(scope('主題：A'), catalog), scopeAfter(scope('L3', '主題：A'), catalog)], ['英文 L4 不在範圍內', null, null, '英文 L4 不在範圍內']);
});
