import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck } from '../src/core/deck/index.ts';
import { appendLine, encodeEntry, mergeHistory, nextCard, planToday } from '../src/core/study/index.ts';
import type { History, NewEntry, TodayInput } from '../src/core/study/index.ts';
import { createState } from '../src/state/index.ts';
import { createMemoryEditor, fillText, resolveText } from './helpers/editor.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';

// 格式 2 接上紀錄之後（syntax.md §12-2、§12-3、tasks/format-2-reader.md §4〈誰負責擋〉）：以前分開記的先停、少縮一層的不補 ID、一份混好幾種題型。

const P = 'Essence Cards/P.md', LOG = 'Essence Cards/紀錄/2026-10 iPhone-7f3a.jsonl';
const NOW = '2026-10-24T19:00:00.000+08:00';
const T = (n: number) => `2026-10-20T19:00:0${n}.000+08:00`;
const HEAD = '---\n科目: 英文\n格式: 2\n需要版本: 0.8.0\n---\n';
const row = (n: number, entry: NewEntry) => encodeEntry(T(n), entry) + '\n';
const print = (text: string, key: string, at = 0) => parseDeck(text).targets.find(face => face.id === key)!.prompts[at].fingerprint;

async function setup(t: TestContext, vault: Record<string, string>, unread: string[] = []) {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const memory = createMemoryFiles(vault);
  for (const path of unread) memory.failing.add(path);
  const state = createState({ files: memory.files, device: 'PC-2c9e', build: '0.8.0+1a2b3c4', delay: 30, fillIds: true, random: () => 0, now: () => Date.parse(NOW), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  const settle = async () => { t.mock.timers.tick(31); for (let i = 0; i < 5; i++) await new Promise<void>(resolve => setImmediate(resolve)); };
  return { memory, state, settle, write: async (path: string, text: string) => { memory.write(path, text); await settle(); }, share: () => state.today().share.map(item => item.lt),
    /** 按存檔之後的全文。 */
    save: (text: string) => fillText(state, memory, P, text), issues: () => state.deckStatus(P).issues.map(({ kind, line, name }) => [kind, line, name]) };
}

const ENTRY = '- 上車 ^aaaaaa\n    - 比較：on;;in\n    - get ==on== the bus\n    - get ==in== the taxi\n';
const GENERAL = ENTRY.replace('比較：', '選項：');
const OTHER = '- 別筆 ^bbbbbb\n    - 題？ :: 答\n';

void test('以前分開記的先停：別台的紀錄晚到，卡組沒變也馬上拿掉；作答不寫，取消與暫停照舊；取消掉唯一一筆之後恢復', async t => {
  const h = await setup(t, { [P]: HEAD + GENERAL + OTHER });
  assert.deepEqual([h.share(), h.issues()], [['aaaaaa', 'bbbbbb'], []]);
  await h.write(LOG, row(1, { lt: 'aaaaaa:on', r: 'good', v: '12345678' }));
  assert.deepEqual([h.share(), h.issues(), h.state.canAnswer('aaaaaa')], [['bbbbbb'], [['split', 5, '上車']], false]);
  assert.equal(h.state.answer({ lt: 'aaaaaa', r: 'good', v: '12345678' }), null);
  assert.equal(h.state.permits({ set: 'status', lt: 'aaaaaa', val: '暫停' }), true);
  assert.ok(h.state.answer({ undo: T(1) }));
  assert.deepEqual([h.share(), h.issues(), h.state.canAnswer('aaaaaa')], [['aaaaaa', 'bbbbbb'], [], true]);
});

void test('以前分開記的先停：比較改成選項、比較那一行刪掉、開頭詞改壞、刪掉「格式: 2」都停；改回來就接上原來的', async t => {
  const word = '- metro｜n. 捷運 ^cccccc\n    - 拼字：take the ==metro==\n', deck = HEAD + ENTRY + word;
  const h = await setup(t, { [P]: deck, [LOG]: row(1, { lt: 'aaaaaa:on', r: 'miss', v: '12345678' }) + row(2, { lt: 'cccccc.spell', r: 'miss', src: 'mistake' }) });
  const before = h.share();
  assert.deepEqual(before.filter(lt => lt.startsWith('aaaaaa')), ['aaaaaa:on', 'aaaaaa:in']);
  for (const text of [HEAD + GENERAL + word, deck.replace('    - 比較：on;;in\n', '')]) {
    await h.write(P, text);
    assert.deepEqual([h.share().filter(lt => lt.startsWith('aaaaaa')), h.issues()], [[], [['split', 5, '上車']]], text);
  }
  await h.write(P, deck.replace('metro｜n. 捷運', '捷運').replace('拼字：', '打字：'));
  assert.deepEqual([h.share().filter(lt => lt.startsWith('cccccc')), h.issues().map(([kind]) => kind)], [[], ['split']]);
  await h.write(P, deck.replace('格式: 2\n', ''));
  assert.deepEqual([h.share(), h.issues().map(([kind, , name]) => [kind, name])], [[], [['split', '上車'], ['split', 'metro｜n. 捷運']]], '舊格式也一樣擋');
  await h.write(P, deck);
  assert.deepEqual([h.share(), h.issues()], [before, []]);
});

void test('以前分開記的先停：家長選當成新的，換新 ID、照常出題，不會接到原來的', async t => {
  const h = await setup(t, { [P]: HEAD + GENERAL, [LOG]: row(1, { lt: 'aaaaaa:on', r: 'good', v: '12345678' }) });
  const [issue] = h.state.deckStatus(P).issues;
  assert.equal(await resolveText(h.state, h.memory, issue, 'restore', HEAD + GENERAL), null, '沒有可以還原的');
  const next = await resolveText(h.state, h.memory, issue, 'new', HEAD + GENERAL);
  assert.equal(next, HEAD + GENERAL.replace('^aaaaaa', '^aaaaab'));
  assert.deepEqual([h.share(), h.issues()], [['aaaaab'], []]);
});

void test('紀錄的 split：一行一行加、取消，和整批重算一樣；讀不懂的行有後面那一段的也算，被取消的不算', () => {
  const lines = [row(1, { lt: 'aaaaaa.read', r: 'good', v: '12345678' }), row(2, { lt: 'bbbbbb', r: 'good', v: '12345678' }), row(3, { lt: 'cccccc:U.S.', r: 'miss', v: '12345678' }), row(4, { undo: T(1) }), row(5, { lt: 'cccccc:on', r: 'good', v: '12345678' }), row(6, { undo: T(3) })];
  const merged = (count: number) => mergeHistory([{ path: LOG, text: lines.slice(0, count).join('') }]);
  let history: History = mergeHistory([]);
  lines.forEach((line, i) => { history = appendLine(history, line.trimEnd()); assert.deepEqual(history, merged(i + 1), String(i)); });
  assert.deepEqual([1, 2, 3, 4, 5, 6].map(count => merged(count).split), [['aaaaaa'], ['aaaaaa'], ['aaaaaa', 'cccccc'], ['cccccc'], ['cccccc'], ['cccccc']]);
  assert.deepEqual(mergeHistory([{ path: LOG, text: JSON.stringify({ t: T(1), need: '99.0.0', lt: 'dddddd.read', r: 'good', v: '12345678' }) }], '0.8.0').split, ['dddddd']);
});

const NESTED = '少縮了一層？要拆出來自成一筆，就在上面寫一行名稱';
void test('少縮了一層：以前在同一篇的別一筆底下答過的題目，存檔之前就判斷得到，不補名稱與 ID；上面寫一行名稱就照補', async t => {
  const deck = HEAD + '- 甲 ^aaaaaa\n    - 題一？ :: 答一\n    - 題二？ :: 答二\n';
  const h = await setup(t, { [P]: deck, [LOG]: row(1, { lt: 'aaaaaa', r: 'miss', v: print(deck, 'aaaaaa', 1) }) });
  const outdented = HEAD + '- 甲 ^aaaaaa\n    - 題一？ :: 答一\n- 題二？ :: 答二\n';
  assert.equal(await h.save(outdented), outdented);
  assert.deepEqual(h.state.deckStatus(P), { missing: 0, issues: [], malformed: [{ line: 7, at: 7, name: '題二？', code: 'entry-invalid', reason: NESTED }] });
  const named = outdented.replace('- 題二', '- 乙\n    - 題二');
  assert.equal(await h.save(named), named.replace('- 乙\n', '- 乙 ^aaaaab\n'));
  assert.deepEqual([h.state.deckStatus(P).malformed, h.share()], [[], ['aaaaaa', 'aaaaab']]);
});

void test('少縮了一層：「為什麼」退了一層、把答過的題目帶走也一樣；底下都沒答過時是正常的名稱', async t => {
  const deck = HEAD + '- 甲 ^aaaaaa\n    - 為什麼：道理\n    - 題一？ :: 答一\n';
  const outdented = HEAD + '- 甲 ^aaaaaa\n- 為什麼：道理\n    - 題一？ :: 答一\n';
  const h = await setup(t, { [P]: deck, [LOG]: row(1, { lt: 'aaaaaa', r: 'miss', v: '12345678', pick: null, also: [{ v: print(deck, 'aaaaaa'), r: 'good', pick: 'x' }] }) });
  assert.equal(await h.save(outdented), outdented);
  assert.deepEqual(h.state.deckStatus(P).malformed.map(({ line, reason }) => [line, reason]), [[6, NESTED]]);
  const fresh = outdented.replace('題一', '沒答過的題');
  assert.equal(await h.save(fresh), fresh.replace('- 為什麼：道理\n', '- 為什麼：道理 ^aaaaab\n'));
});

void test('少縮了一層：紀錄晚到也馬上算；還有讀不到的紀錄時，可能是少縮一層的先不補，讀到之後照結果', async t => {
  const deck = HEAD + '- 甲 ^aaaaaa\n    - 題一？ :: 答一\n- 題二？ :: 答二\n- 乙\n    - 題三？ :: 答三\n';
  const h = await setup(t, { [P]: deck, [LOG]: '' }, [LOG]);
  assert.equal(h.state.deckStatus(P).missing, 1, '有名稱的照算，直接寫的題目先不算');
  h.memory.failing.delete(LOG);
  await h.write(LOG, row(1, { lt: 'aaaaaa', r: 'good', v: parseDeck(deck).points[1].prints[0] }));
  const status = h.state.deckStatus(P);
  assert.deepEqual([status.missing, status.malformed.map(each => each.line)], [1, [7]]);
});

void test('存檔的提示：「以後再做」底下沒有題目的補 ID，不算加入複習', async t => {
  const h = await setup(t, {});
  const text = HEAD + '- 甲\n    - 題？ :: 答\n\n## 以後再做\n\n- 海風\n';
  h.memory.texts.set(P, text);
  await h.write(P, text);
  const editor = createMemoryEditor(h.memory, P, text);
  const result = await h.state.save(editor);
  assert.deepEqual([result.kind === 'done' ? result.added : result, editor.value], [1, text.replace('- 甲', '- 甲 ^aaaaaa').replace('- 海風', '- 海風 ^aaaaab')]);
});

void test('不認得的短碼：不排、不刪、不影響別份；拼字那一行刪掉再加回來，接著算', async t => {
  const deck = HEAD + '- metro｜n. 捷運 ^cccccc\n    - 拼字：take the ==metro==\n';
  const log = [row(1, { lt: 'cccccc.zz', r: 'good', v: '12345678' }), ...(['good', 'miss'] as const).flatMap((r, i) => ['read', 'spell'].map((part, j) => row(2 + i * 2 + j, { lt: 'cccccc.' + part, r, v: '12345678' })))].join('');
  const h = await setup(t, { [P]: deck, [LOG]: log });
  assert.deepEqual([h.share(), h.issues()], [['cccccc.spell'], []]);
  await h.write(P, HEAD + '- metro｜n. 捷運 ^cccccc\n');
  assert.deepEqual(h.share(), ['cccccc.read']);
  await h.write(P, deck);
  assert.deepEqual([h.share(), h.memory.texts.get(LOG)], [['cccccc.spell'], log]);
});

// ── 一份混了好幾種題型 ──

const settings = { capMinutes: 60, retention: 0.8, filter: [] };
/** 每天答一次，跑 days 天：每天出的那一張的題型。第一次記住了，到期再出；之後都答錯，每天都出。 */
function simulate(text: string, days: number): { shown: string[]; keys: Set<string> } {
  const deck = parseDeck(text), shown: string[] = [], keys = new Set<string>();
  let history = mergeHistory([]);
  for (let day = 0; day < days; day++) {
    const now = Date.parse(NOW) + day * 86_400_000;
    const input: TodayInput = { decks: [{ path: P, deck }], history, settings, exam: null, now, offset: 480 };
    const today = planToday(input);
    if (today.share.length) {
      const next = nextCard(today, input, { deck: P });
      if (next.kind === 'card') {
        const { card } = next;
        shown.push(card.group ? '點選' : card.typed ? '打字' : '翻面');
        keys.add(card.lt);
        for (const blank of card.blanks) history = appendLine(history, encodeEntry(new Date(now + 28_800_000).toISOString().replace('Z', '+08:00'), { lt: blank.lt, r: day ? 'miss' : 'good', v: blank.prompt.fingerprint }));
        assert.equal(new Set(card.blanks.map(blank => blank.prompt)).size, card.blanks.length);
        const again = planToday({ ...input, history });
        assert.deepEqual(again.slots.get(card.lt)?.target, today.slots.get(card.lt)?.target, '同一天不換成另一種');
      }
    }
  }
  return { shown, keys };
}

void test('混了好幾種題型的一筆：每一種都輪得到，整份只有一個鍵', () => {
  const { shown, keys } = simulate(HEAD + '- 混 ^aaaaaa\n    - 甲？ :: 乙\n    - 打字：a ==b== c\n    - 丙 ==x==\n        - 選項：x;;y;;z\n    - 己？ :: 庚\n', 16);
  assert.deepEqual([...keys], ['aaaaaa']);
  assert.deepEqual(shown, ['翻面', '翻面', '打字', '點選', '翻面', '打字', '點選', '翻面', '打字']);
});

void test('一聯詩兩份隔開：照同一筆的上句、下句配成一對，不看詩名與第幾句', () => {
  const verse = (id: string, a: string, b: string) => `- 一聯 ^${id}\n    - 接句：==${a}==，${b}。\n    - 接句：${a}，==${b}==。\n`;
  const deck = parseDeck('---\n科目: 國語\n格式: 2\n---\n## 登鸛雀樓\n' + verse('aaaaaa', '白日依山盡', '黃河入海流') + verse('bbbbbb', '欲窮千里目', '更上一層樓'));
  let history = mergeHistory([]);
  const order: string[] = [];
  for (let i = 0; i < 4; i++) {
    const input: TodayInput = { decks: [{ path: P, deck }], history, settings, exam: null, now: Date.parse(NOW) + i * 1000, offset: 480 };
    const next = nextCard(planToday(input), input, { deck: P });
    assert.ok(next.kind === 'card');
    order.push(next.card.lt);
    history = appendLine(history, encodeEntry(`2026-10-24T19:00:0${i}.000+08:00`, { lt: next.card.lt, r: 'good', v: next.card.prompt.fingerprint }));
  }
  assert.deepEqual(order, ['aaaaaa.1', 'bbbbbb.1', 'aaaaaa.2', 'bbbbbb.2']);
});
