import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, compareCode, compareTerm } from '../src/core/catalog/index.ts';
import { parseDeck, relate } from '../src/core/deck/index.ts';
import type { Deck, Prompt, Target } from '../src/core/deck/index.ts';
import { mergeHistory, planToday } from '../src/core/study/index.ts';
import { createState } from '../src/state/index.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';
import { seeded } from './helpers/seeded.ts';

// 要看整個 vault 才知道的（syntax.md §12-6、§12-8、tasks/format-2-reader.md §5 PR 3）：沿用、同一個字有好幾個意思時的正面。

const NOW = '2026-10-24T19:00:00.000+08:00';
const ORIGIN = 'Essence Cards/自然 1-3.md', CARRIER = 'Essence Cards/自然 5-3.md', THIRD = 'Essence Cards/自然 6-1.md';
const head = (code: string, extra = '', subject = '自然') => `---\n年級學期: 國二上\n科目: ${subject}\n單元: "${code}"\n格式: 2\n${extra}---\n`;
const DENSITY = '- 密度 ^p5t9xc\n    - 出處：p.40\n    - 密度怎麼算？ :: 質量除以體積\n';
const CARRY = '- 沿用：[[自然 1-3#^p5t9xc|密度]]\n    - 出處：p.143\n    - 熱氣球為什麼要一直燒火？ :: 裡面的空氣要比外面輕\n    - 為什麼：熱的空氣比較鬆\n';
const order = ({ props: a }: Deck, { props: b }: Deck): number => compareTerm(a.term ?? '', b.term ?? '') || compareCode(a.unit?.code ?? '', b.unit?.code ?? '');
const related = (vault: Record<string, string>) => {
  const result = relate(Object.entries(vault).sort(([a], [b]) => a < b ? -1 : 1).map(([path, text]) => ({ path, deck: parseDeck(text) })), order);
  const faces = result.decks.flatMap(({ path, deck }) => deck.targets.map(target => ({ path, target })));
  return { ...result, faces, find: (id: string) => faces.find(({ target }) => target.id === id) ?? null, messages: (path: string) => (result.problems.get(path) ?? []).map(({ line, level, code, message }) => [line, level, code, message.split(/[；：，]/)[0]]) };
};
const asked = (prompt: Prompt): string => prompt.kind === 'qa' ? prompt.question : prompt.text;
const texts = (target: Pick<Target, 'prompts'> | undefined): string[] => target?.prompts.map(asked) ?? [];

const EXAM = (...codes: string[]) => ({ 'Essence Cards/考試範圍/2026-10-28 國二上.md': `---\n識別碼: x7f3k2\n考試開始: 2026-10-28\n考試結束: 2026-10-29\n---\n${codes.map(code => `- 國二上 自然 ${code}\n`).join('')}` });
async function open(t: TestContext, vault: Record<string, string>) {
  const memory = createMemoryFiles(vault);
  const state = createState({ files: memory.files, device: 'PC-2c9e', build: '0.8.0+1a2b3c4', delay: 0, fillIds: true, random: () => 0, now: () => Date.parse(NOW), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  return state;
}
/** 密度這一份：今天出不出、出哪幾題、在哪一篇底下；考 1-3、考 5-3 算不算；單篇全部卡有沒有它。 */
async function density(t: TestContext, vault: Record<string, string>) {
  const inExam = async (code: string) => {
    const state = await open(t, { ...vault, ...EXAM(code) });
    return state.today().share.find(item => item.lt === 'p5t9xc')?.lane === 'exam-new';
  };
  const state = await open(t, vault), item = state.today().share.find(each => each.lt === 'p5t9xc');
  const index = buildIndex(state.input().decks);
  const inUnit = (code: string) => state.catalog().terms.flatMap(term => term.subjects.flatMap(subject => subject.units)).find(unit => unit.code === code)?.targets.some(target => target.id === 'p5t9xc') ?? false;
  for (const [path, code] of [[ORIGIN, '1-3'], [CARRIER, '5-3']]) assert.equal(state.deckTargets(path).includes('p5t9xc'), inUnit(code), '單篇和單元一樣');
  assert.ok(index.members.filter(member => member.id === 'p5t9xc').length <= 1);
  return { 今天: item ? item.deck : null, 題目: item ? texts(state.today().slots.get('p5t9xc')?.target) : [], 考: [await inExam('1-3') && '1-3', await inExam('5-3') && '5-3'].filter(Boolean), 單篇: [inUnit('1-3') && '1-3', inUnit('5-3') && '5-3'].filter(Boolean) };
}
const OWN = '密度怎麼算？', NEW = '熱氣球為什麼要一直燒火？';

void test('§12-8 範圍：兩篇都啟用，考哪一篇、練哪一篇都出，兩篇的題目都輪流', async t => {
  assert.deepEqual(await density(t, { [ORIGIN]: head('1-3') + DENSITY, [CARRIER]: head('5-3') + CARRY }), { 今天: ORIGIN, 題目: [OWN, NEW], 考: ['1-3', '5-3'], 單篇: ['1-3', '5-3'] });
});
void test('§12-8 範圍：1-3 暫停，搬到 5-3，只出 5-3 自己寫的那幾題', async t => {
  assert.deepEqual(await density(t, { [ORIGIN]: head('1-3', '狀態: 暫停\n') + DENSITY, [CARRIER]: head('5-3') + CARRY }), { 今天: CARRIER, 題目: [NEW], 考: ['5-3'], 單篇: ['5-3'] });
});
void test('§12-8 範圍：1-3 還是草稿，5-3 的也先不出，標待確認', async t => {
  const vault = { [ORIGIN]: head('1-3', '狀態: 草稿\n') + DENSITY, [CARRIER]: head('5-3') + CARRY };
  assert.deepEqual(await density(t, vault), { 今天: null, 題目: [], 考: [], 單篇: [] });
  const state = await open(t, vault);
  assert.deepEqual(state.deckStatus(CARRIER).malformed.map(({ line, name, code, reason }) => [line, name, code, reason]), [[6, '沿用：密度', 'carry-waiting', '原來那一篇還是草稿；底下的題目先不出，好了會自動恢復']]);
  assert.deepEqual(state.deckStatus(ORIGIN).malformed, []);
});
void test('§12-8 範圍：5-3 暫停，只有 1-3 的題目，考 5-3 不因為這裡算進去', async t => {
  for (const status of ['暫停', '草稿']) assert.deepEqual(await density(t, { [ORIGIN]: head('1-3') + DENSITY, [CARRIER]: head('5-3', `狀態: ${status}\n`) + CARRY }), { 今天: ORIGIN, 題目: [OWN], 考: ['1-3'], 單篇: ['1-3'] }, status);
});
void test('§12-8 範圍：那一筆自己暫停，或整筆先停（ID 重複、以前分開記的），都不出', async t => {
  const none = { 今天: null, 題目: [], 考: [], 單篇: [] }, carrier = { [CARRIER]: head('5-3') + CARRY };
  for (const status of ['', '狀態: 暫停\n']) {
    assert.deepEqual(await density(t, { [ORIGIN]: head('1-3', status) + DENSITY + '    - 狀態：暫停\n', ...carrier }), none);
    assert.deepEqual(await density(t, { [ORIGIN]: head('1-3', status) + DENSITY, [THIRD]: head('6-1') + '- 別筆 ^p5t9xc\n    - 題？ :: 答\n', ...carrier }), none);
    assert.deepEqual(await density(t, { [ORIGIN]: head('1-3', status) + DENSITY, ...carrier, 'Essence Cards/紀錄/2026-10 iPhone-7f3a.jsonl': '{"t":"2026-10-20T19:00:01.000+08:00","lt":"p5t9xc:測","r":"good","v":"12345678"}\n' }), none);
  }
});
void test('§12-8 範圍：在 1-3 寫的是課外，考 1-3 不出，考 5-3 出，兩篇的題目都輪流；單篇練習兩邊都有', async t => {
  assert.deepEqual(await density(t, { [ORIGIN]: head('1-3') + DENSITY.replace('出處：p.40', '出處：課外：高中課本'), [CARRIER]: head('5-3') + CARRY }), { 今天: ORIGIN, 題目: [OWN, NEW], 考: ['5-3'], 單篇: ['1-3', '5-3'] });
});

void test('沿用的題目：帶自己那一篇、那一行與出處，說明只跟著它；原來的說明兩邊都有；原來的題目不變', () => {
  const vault = { [ORIGIN]: head('1-3') + DENSITY + '    - 怎麼記：同樣大小比重量\n', [CARRIER]: head('5-3') + CARRY };
  const { find } = related(vault), { target } = find('p5t9xc')!;
  assert.deepEqual(target.shared, ['怎麼記：同樣大小比重量']);
  assert.deepEqual(target.prompts[0], parseDeck(vault[ORIGIN]).targets[0].prompts[0]);
  const added = target.prompts[1];
  assert.deepEqual([added.line, added.extras, added.from], [8, ['為什麼：熱的空氣比較鬆'], { path: CARRIER, line: 6, sources: ['p.143'] }]);
  assert.deepEqual(target.homes, [{ path: CARRIER, line: 6, sources: ['p.143'] }]);
});

void test('沿用好幾處：照單元先後（不照路徑）；原來那篇暫停時搬到第一個啟用的，其他處的題目標明在哪一篇', () => {
  const second = '- 沿用：[[自然 1-3#^p5t9xc|密度]]\n    - 船為什麼會浮？ :: 整艘船比水輕\n';
  const vault = { [ORIGIN]: head('1-3') + DENSITY, 'Essence Cards/A.md': head('6-1') + second, [CARRIER]: head('5-3') + CARRY };
  const active = related(vault).find('p5t9xc')!;
  assert.deepEqual([active.path, texts(active.target), active.target.homes!.map(home => home.path)], [ORIGIN, [OWN, NEW, '船為什麼會浮？'], [CARRIER, 'Essence Cards/A.md']]);
  const paused = related({ ...vault, [ORIGIN]: head('1-3', '狀態: 暫停\n') + DENSITY });
  const moved = paused.find('p5t9xc')!;
  assert.deepEqual([moved.path, moved.target.line, moved.target.fields.sources, texts(moved.target), moved.target.prompts.map(prompt => prompt.from?.path)], [CARRIER, 6, ['p.143'], [NEW, '船為什麼會浮？'], [undefined, 'Essence Cards/A.md']]);
  assert.deepEqual(paused.decks.find(({ path }) => path === ORIGIN)!.deck.points, [], '原來那篇不再有這一筆，不然會當成重複');
  // 沿用那一篇也暫停時換下一個；都沒有題目時照舊停著。
  assert.equal(related({ ...vault, [ORIGIN]: head('1-3', '狀態: 暫停\n') + DENSITY, [CARRIER]: head('5-3', '狀態: 暫停\n') + CARRY }).find('p5t9xc')!.path, 'Essence Cards/A.md');
  assert.equal(related({ [ORIGIN]: head('1-3', '狀態: 暫停\n') + DENSITY, [CARRIER]: head('5-3') + '- 沿用：[[自然 1-3#^p5t9xc|密度]]\n    - 例句：油浮在水上\n' }).find('p5t9xc')!.path, ORIGIN);
});

const WORDS = 'Essence Cards/英文 U2.md', LESSON = 'Essence Cards/英文 U5.md';
const word = (body: string, extra = '') => ({ [WORDS]: head('U2', extra, '英文') + '- quit｜v. 戒掉 ^b7k4mc\n    - 例句：He quit smoking. 他戒菸了。\n    - 拼字：My dad ==quit== his job.（辭掉）\n', [LESSON]: head('U5', '', '英文') + body });
const quit = '- 沿用：[[英文 U2#^b7k4mc|quit]]\n';

void test('沿用照原來那一筆的種類：字詞的題目算那一份，原來沒有的份可以加；暫停時只搬有題目的那幾份，自己背照原來那一篇', () => {
  const body = quit + '    - 拼字：She ==quit== last year.（辭職）\n    - 過去式：He ==quit== yesterday.（戒掉）\n';
  const ids = (vault: Record<string, string>) => related(vault).faces.map(({ path, target }) => [path, target.id, target.prompts.length, target.self ?? false]);
  assert.deepEqual(ids(word(body)), [[WORDS, 'b7k4mc.read', 1, false], [WORDS, 'b7k4mc.spell', 2, false], [WORDS, 'b7k4mc.past', 1, false]]);
  assert.deepEqual(ids(word(body, '狀態: 暫停\n新卡: 自己背\n')), [[LESSON, 'b7k4mc.spell', 1, true], [LESSON, 'b7k4mc.past', 1, false]]);
});

void test('沿用比較與選項：答案要在原來那一筆的選項裡', () => {
  const group = (rows: string, carried: string) => ({ [WORDS]: head('U2', '', '英文') + `- 上車 ^aaaaaa\n${rows}`, [LESSON]: head('U5', '', '英文') + '- 沿用：[[英文 U2#^aaaaaa|上車]]\n' + carried });
  const compare = related(group('    - 比較：on;;in\n    - get ==on== the bus\n', '    - get ==in== the car\n    - get ==off== the bus\n    - get ==on== the train\n'));
  assert.deepEqual(compare.faces.map(({ target }) => [target.id, texts(target)]), [['aaaaaa:on', ['get ＿＿ the bus', 'get ＿＿ the train']], ['aaaaaa:in', ['get ＿＿ the car']]]);
  assert.deepEqual(compare.messages(LESSON), [[8, 'error', 'question-invalid', '比較的題目答案「off」不在選項裡']]);
  const single = related(group('    - 選項：on;;in;;by\n    - get ==on== the bus\n', '    - go ==by== train\n    - go ==to== bed\n'));
  assert.deepEqual(single.faces.map(({ target }) => [target.kind?.id, target.kind?.id === 'single' && target.kind.single.answers]), [['single', [[0], [2]]]]);
  assert.deepEqual(single.messages(LESSON).map(([line, , code]) => [line, code]), [[8, 'question-invalid']]);
});

void test('§12-8 寫法：待確認、別科、課外、種類不合，各標在寫「沿用」的那一篇，底下的題目不出', () => {
  const cases: [string, Record<string, string>, [number, string, string, string][]][] = [
    ['ID 找不到', word(quit.replace('b7k4mc', 'zzzzzz') + '    - 拼字：a ==quit== b（戒掉）\n'), [[6, 'error', 'carry-waiting', '找不到原來那一筆']]],
    ['沒有連結', word('- 沿用：quit\n    - 拼字：a ==quit== b（戒掉）\n'), [[6, 'error', 'carry-waiting', '「沿用」要連到原來那一筆']]],
    ['舊格式', { ...word(quit + '    - 拼字：a ==quit== b（戒掉）\n'), [WORDS]: '---\n科目: 英文\n---\n- quit ^b7k4mc\n    - quit :: 戒掉\n' }, [[6, 'error', 'carry-waiting', '原來那一筆在舊格式的卡組']]],
    ['原來那一筆寫錯', { ...word(quit + '    - 拼字：a ==quit== b（戒掉）\n'), [WORDS]: head('U2', '', '英文') + '- quit｜v. 戒掉 ^b7k4mc\n    - 比較：a\n        - 比較：b;;c\n' }, [[6, 'error', 'carry-waiting', '原來那一筆寫法有問題']]],
    ['別科', { ...word(quit + '    - 拼字：a ==quit== b（戒掉）\n'), [LESSON]: head('U5', '', '自然') + quit + '    - 拼字：a ==quit== b（戒掉）\n' }, [[6, 'error', 'entry-invalid', '原來那一筆是別科的']]],
    ['沒有開頭詞', word(quit + '    - a ==quit== b\n'), [[7, 'error', 'question-invalid', '看不出這一題算哪一份']]],
    ['一般的題目', word(quit + '    - 排序：==He== ==quit==\n'), [[7, 'error', 'question-invalid', '「排序」的題目不放在字詞這一筆']]],
  ];
  for (const [name, vault, expected] of cases) {
    const { messages, faces } = related(vault);
    assert.deepEqual(messages(LESSON), expected, name);
    assert.deepEqual(faces.flatMap(({ target }) => target.prompts.filter(prompt => prompt.from)), [], name);
  }
  // 一般的一筆：字詞與接句的題目看不出算哪一份；一聯詩整個不能沿用。
  const general = related({ [ORIGIN]: head('1-3') + DENSITY, [CARRIER]: head('5-3') + '- 沿用：[[自然 1-3#^p5t9xc|密度]]\n    - 字形：==密==度\n    - 接句：甲，==乙==。\n    - 打字：密度的單位 :: g\n' });
  assert.deepEqual([general.messages(CARRIER).map(([line, , code]) => [line, code]), texts(general.find('p5t9xc')?.target)], [[[7, 'question-invalid'], [8, 'question-invalid']], [OWN, '密度的單位']]);
  const couplet = related({ [ORIGIN]: head('1-3', '', '國語') + '- 白日依山盡 ^aaaaaa\n    - 接句：白日依山盡，==黃河入海流==。\n', [CARRIER]: head('5-3', '', '國語') + '- 沿用：[[甲#^aaaaaa|詩]]\n    - 接句：==白日依山盡==，黃河入海流。\n' });
  assert.deepEqual([couplet.messages(CARRIER).map(([line, , code]) => [line, code]), couplet.faces.map(({ target }) => target.id)], [[[7, 'question-invalid']], ['aaaaaa.2']]);
});

void test('「沿用」後面是 :: 的是題目，不是沿用；寫在沿用那一層的「另一種排法」不算對的順序', () => {
  const read = parseDeck(head('5-3') + '- 沿用 :: 接著用\n- 沿用:: 接著用\n- 沿\u200b用：[[甲#^aaaaaa|甲]]\n    - 題？ :: 答\n');
  assert.deepEqual([read.targets.map(({ prompts }) => prompts.map(asked)), read.carries?.map(({ id }) => id)], [[['沿用'], ['沿用']], ['aaaaaa']]);
  const others = (row: string) => {
    const kind = related({ [ORIGIN]: head('1-3', '', '英文') + '- 句子 ^aaaaaa\n    - 排序：==we== ==like== ==it==.\n', [CARRIER]: head('5-3', '', '英文') + `- 沿用：[[甲#^aaaaaa|句子]]\n    - 排序：==before noon== ==I ate== ==at home==.\n${row}` }).find('aaaaaa')!.target.kind;
    return kind?.id === 'order' && kind.order.style === 'sentence' ? kind.order.prompts.map(cells => cells.others?.length ?? 0) : null;
  };
  const row = '    - 另一種排法：==I ate== ==at home== ==before noon==.\n';
  assert.deepEqual([others('    ' + row), others(row)], [[0, 1], [0, 0]]);
});

void test('句首大小寫照併好的題目重新算：沿用帶進來的題目裡是名字的，這一篇原來的句子也照大寫', () => {
  const song = head('1-3', '狀態: 暫停\n', '英文') + '- 朋友 ^aaaaaa\n    - 打字：I ==like== it.\n';
  const own = '- 句子 ^bbbbbb\n    - 排序：==May== ==is my== ==friend==.\n';
  const lower = (carried: string) => {
    const kind = related({ [ORIGIN]: song, [CARRIER]: head('5-3', '', '英文') + own + '- 沿用：[[甲#^aaaaaa|朋友]]\n' + carried }).find('bbbbbb')!.target.kind;
    return kind?.id === 'order' && kind.order.style === 'sentence' ? kind.order.prompts.map(cells => cells.lower ?? false) : null;
  };
  assert.deepEqual([lower('    - 我喜歡她 :: I like her\n'), lower('    - 我喜歡小美 :: I like May\n')], [[true], [false]]);
});

void test('§12-8 寫法：沿用底下的課外整項不出；連結、選項、比較、狀態不採用；讀音那一題的選項可以', () => {
  const problems = (text: string) => parseDeck(text).problems.map(({ line, level, code }) => [line, level, code]);
  assert.deepEqual(problems(head('5-3') + CARRY.replace('出處：p.143', '出處：課外：高中課本')), [[6, 'error', 'entry-invalid']]);
  const outside = related({ [ORIGIN]: head('1-3') + DENSITY, [CARRIER]: head('5-3') + CARRY.replace('出處：p.143', '出處：課外：高中課本') });
  assert.deepEqual([texts(outside.find('p5t9xc')?.target), outside.find('p5t9xc')?.target.homes], [[OWN], undefined]);
  const ignored = head('5-3') + '- 沿用：[[自然 1-3#^p5t9xc|密度]]\n    - 狀態：暫停\n    - 選項：重;;輕\n    - 要先會：[[甲#^aaaaaa]]\n        - 這一題？ :: 不採用\n    - 鐵在水裡？ :: 沉\n        - 選項：沉;;浮\n';
  assert.deepEqual(problems(ignored), [[6, 'hint', 'row-note'], [8, 'error', 'row-ignored'], [9, 'error', 'row-ignored'], [12, 'error', 'row-ignored']]);
  const kept = related({ [ORIGIN]: head('1-3') + DENSITY, [CARRIER]: ignored }).find('p5t9xc')!.target;
  assert.deepEqual([texts(kept), kept.kind], [[OWN, '鐵在水裡？'], undefined]);
  const sound = related({ [ORIGIN]: head('1-3', '', '國語') + '- 測 ^aaaaaa\n    - 字形：==測==量\n', [CARRIER]: head('5-3', '', '國語') + '- 沿用：[[甲#^aaaaaa|測]]\n    - 讀音：測量的測 :: ㄘㄜˋ\n        - 選項：ㄘㄜˋ;;ㄔㄜˋ\n' });
  assert.deepEqual([sound.faces.map(({ target }) => [target.id, target.kind?.id]), sound.messages(CARRIER)], [[['aaaaaa.form', undefined], ['aaaaaa.sound', 'single']], []]);
});

void test('沿用的「存檔」：待確認的列進寫法有問題；原來那一筆出現之後自動恢復，不補 ID', async t => {
  const memory = createMemoryFiles({ [CARRIER]: head('5-3') + CARRY });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const state = createState({ files: memory.files, device: 'PC-2c9e', build: '0.8.0+1a2b3c4', delay: 30, fillIds: true, random: () => 0, now: () => Date.parse(NOW), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  assert.deepEqual([state.deckStatus(CARRIER).malformed.map(({ code }) => code), state.deckStatus(CARRIER).missing, state.today().share.length], [['carry-waiting'], 0, 0]);
  memory.write(ORIGIN, head('1-3') + DENSITY);
  t.mock.timers.tick(31);
  for (let i = 0; i < 5; i++) await new Promise<void>(resolve => setImmediate(resolve));
  assert.deepEqual([state.deckStatus(CARRIER).malformed, state.today().share.map(item => item.lt)], [[], ['p5t9xc']]);
});

void test('relate：沒有格式 2 的卡組時回傳同一個陣列；交進來的卡組不動，拿掉沿用之後和沒沿用過一樣', () => {
  const old = [{ path: 'a.md', deck: parseDeck('- a ^aaaaaa\n    - 題？ :: 答\n') }];
  assert.equal(relate(old, order).decks, old);
  // 併進來的題目讓整組變成「一列可以放好幾個」：只改複製的。
  const text = head('1-3') + '- 甲 ^aaaaaa\n    - 選項：a;;b;;c\n    - 題一 :: a\n- 乙 ^bbbbbb\n    - 選項：a;;b;;c\n    - 題二 :: b\n';
  const deck = parseDeck(text), carrier = parseDeck(head('5-3') + '- 沿用：[[甲#^aaaaaa]]\n    - 題三 :: a;;c\n');
  const many = (each: Deck) => each.targets.map(target => target.kind?.id === 'single' && target.kind.single.many);
  const { decks } = relate([{ path: 'a.md', deck }, { path: 'b.md', deck: carrier }], order);
  assert.deepEqual([many(decks[0].deck), many(deck)], [[true, true], [false, false]]);
  assert.deepEqual(deck, parseDeck(text));
  for (const point of decks[0].deck.points) for (const face of point.faces) assert.ok(decks[0].deck.targets.includes(face), 'points 與 targets 是同一組');
});

void test('§12-6 正面：名稱有括號，或別的一筆是同一個字時放第一行例句的英文、把字標出來；括號與中文不出現', () => {
  const one = head('U1', '', '英文') + '- light｜n. 光 ^aaaaaa\n    - 例句：Turn on the **light**, please. 請開燈。\n    - 例句：A light rain. 小雨。\n';
  const other = head('U2', '狀態: 草稿\n', '英文') + '- light（輕的）｜adj. 輕的 ^bbbbbb\n    - 例句：This box is Light（這個箱子很輕）\n';
  const front = (vault: Record<string, string>, id: string) => { const prompt = related(vault).find(id)!.target.prompts[0]; return prompt.kind === 'qa' ? prompt.front : null; };
  assert.equal(front({ 'a.md': one }, 'aaaaaa.read'), undefined, '只有一個意思，正面放字');
  assert.equal(front({ 'a.md': one, 'b.md': other }, 'aaaaaa.read'), 'Turn on the **light**, please.', '草稿裡的也算');
  assert.equal(front({ 'b.md': other }, 'bbbbbb.read'), 'This box is **Light**');
  const read = (line: string) => related({ 'a.md': head('U1', '', '英文') + `- take off（脫下）｜v. 脫下 ^aaaaaa\n${line}` });
  const shown = (line: string) => { const { find, messages } = read(line), prompt = find('aaaaaa.read')!.target.prompts[0]; return [prompt.kind === 'qa' && prompt.front, messages('a.md').map(([at, level, code]) => [at, level, code])]; };
  assert.deepEqual(shown('    - 例句：He took off his coat. 他脫下外套。\n'), ['He took off his coat.', []], '找不到一樣的字就不標');
  assert.deepEqual(shown('    - 例句：Please **take off（脫下）** it.\n'), ['Please **take off**', []], '粗體裡有中文：不留下落單的 **');
  assert.deepEqual(shown('    - 例句：Take  off your hat, or take offers.\n'), ['**Take  off** your hat, or take offers.', []], '整個字，不分大小寫');
  for (const line of ['', '    - 例句：請脫鞋\n']) assert.deepEqual(shown(line), ['take off', [[6, 'hint', 'row-note']]], '沒有例句只放字，提示');
  const print = (line: string) => read(line).find('aaaaaa.read')!.target.prompts[0].fingerprint;
  assert.equal(print(''), print('    - 例句：Take off your hat.\n'), '例句不算進指紋');
});

void test('任意組合的暫停、草稿、兩處沿用：交給排程的每一份只出現一次，points 與 targets 是同一組，排得出今天', () => {
  const history = mergeHistory([]);
  let shared = 0, moved = 0;
  for (let seed = 1; seed <= 500; seed++) {
    const random = seeded(seed), pick = <T>(items: readonly T[]): T => items[Math.floor(random() * items.length)];
    const status = () => pick(['', '', '狀態: 暫停\n', '狀態: 草稿\n']);
    const own = ['aaaaaa', 'bbbbbb', 'cccccc'];
    const entry = (id: string) => pick([`- 詞${id} ^${id}\n    - 題 ${id}？ :: 答\n`, `- w${id}｜n. 捷運 ^${id}\n    - 拼字：take the ==metro==（捷運）\n`, `- 組 ^${id}\n    - 比較：on;;in\n    - get ==on== it\n    - get ==in== it\n`, `- 空的 ^${id}\n`]) + pick(['', '', '', '    - 狀態：暫停\n']);
    const carry = () => `- 沿用：[[x#^${pick([...own, 'zzzzzz'])}|y]]\n` + pick(['    - 新題？ :: 答\n', '    - 拼字：the ==metro== a（捷運）\n    - 複數：two ==metros==（捷運）\n', '    - put ==on== it\n', '    - 例句：a\n', '    - 出處：課外：書\n    - 新題？ :: 答\n']);
    const vault: Record<string, string> = {};
    for (const [at, path] of ['a.md', 'b.md', 'c.md', 'd.md'].entries()) vault[path] = head(String(4 - at), status(), '英文') + (own[at] ? entry(own[at]) : '') + Array.from({ length: Math.floor(random() * 3) }, carry).join('');
    const raw = Object.entries(vault).map(([path, text]) => ({ path, deck: parseDeck(text) }));
    const { decks, faces } = related(vault);
    const ids = faces.map(({ target }) => target.id);
    assert.equal(new Set(ids).size, ids.length, `種子 ${seed}`);
    for (const { deck } of decks) assert.deepEqual(deck.points.flatMap(point => point.faces), deck.targets, `種子 ${seed}`);
    // 每一份原來的題目：啟用的一題不少；暫停的留在原處不變，或整筆搬走、一題都不帶；草稿的完全不變。
    for (const { path, deck } of raw) for (const target of deck.targets) {
      const found = faces.find(each => each.target.id === target.id), kept = found?.target.prompts.filter(prompt => !prompt.from) ?? [];
      if (deck.props.status === 'active' || found?.path === path) {
        assert.deepEqual([found?.path, kept], [path, target.prompts], `種子 ${seed}`);
        if (deck.props.status !== 'active') assert.deepEqual([found!.target.prompts, found!.target.homes], [target.prompts, undefined], `種子 ${seed}`);
        continue;
      }
      moved++;
      assert.equal(deck.props.status, 'paused', `種子 ${seed}`);
      assert.deepEqual(kept.filter(prompt => target.prompts.some(own => own.fingerprint === prompt.fingerprint)), [], `種子 ${seed}`);
    }
    shared += faces.filter(({ target }) => target.homes).length;
    const today = planToday({ decks, history, settings: { capMinutes: 60, retention: 0.8, filter: [] }, exam: null, now: Date.parse(NOW), offset: 480 });
    const share = [...today.share, ...today.more].map(item => item.lt);
    assert.equal(new Set(share).size, share.length, `種子 ${seed}`);
  }
  assert.ok(shared > 100 && moved > 20, `樣本要碰得到兩種：${shared}、${moved}`);
});
