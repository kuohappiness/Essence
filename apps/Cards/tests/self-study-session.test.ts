import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { encodeEntry } from '../src/core/study/index.ts';
import type { Rating } from '../src/core/study/index.ts';
import { createSession, RATE_DELAY } from '../src/review/index.ts';
import type { DoneView, Session, View } from '../src/review/index.ts';
import { createState } from '../src/state/index.ts';
import type { State, StudyPick } from '../src/state/index.ts';
import { createMemoryFiles, type MemoryFiles } from './helpers/memory-files.ts';

// 背單字的一批接起來（D-273、tasks/self-study-words.md §2-3）：真正的 createState＋createSession。規則本身在 self-study.test.ts。

const DELAY = 30, SECOND = 1000, MINUTE = 60_000;
const START = Date.parse('2026-10-24T19:00:00.000+08:00');
const DECK = 'Essence Cards/L5 單字.md', PHONE = 'Essence Cards/紀錄/2026-10 iPhone-test.jsonl';
const UNIT = '["國二上","英文","l5"]';
const HEAD = '---\n年級學期: 國二上\n科目: 英文\n單元: L5\n---\n';
const LETTERS = 'abcdefghijklmnopqrstuvwxyz';
/** 第 i 個字的 ID 是 `e<i>`、`z<i>`，拼法是 `word<第 i 個字母>`。 */
const wordOf = (i: number): string => 'word' + LETTERS[i];
const pair = (i: number): string => `- ${wordOf(i)} 英翻中 ^e${String(i)}\n    - ${wordOf(i)} :: 意思\n- ${wordOf(i)} 中翻英 ^z${String(i)}\n    - 意思 ＿＿ :: ${wordOf(i)}\n`;
const words = (count: number): string => HEAD + Array.from({ length: count }, (_, i) => pair(i)).join('');

interface Harness extends MemoryFiles {
  state: State;
  clock: { now: number };
  settle: () => Promise<void>;
  /** 不給範圍就是這一課的背單字。 */
  open: (pick?: StudyPick) => Promise<Session>;
  /** 答目前這張：英翻中自評，中翻英打對或按沒印象再照打；回傳是哪個目標。 */
  answer: (session: Session, rating?: Rating) => string;
  /** 一直答對到完成畫面，回傳出過的目標。 */
  finish: (session: Session) => string[];
}
async function setup(t: TestContext, texts: Record<string, string>): Promise<Harness> {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const memory = createMemoryFiles(texts);
  const clock = { now: START };
  const state = createState({ files: memory.files, device: 'PC-test', delay: DELAY, fillIds: false, now: () => clock.now, offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  const answer = (session: Session, rating: Rating = 'good'): string => {
    const view = session.view();
    assert.equal(view.kind, 'card');
    if (view.kind !== 'card') throw Error();
    const { lt, a } = { lt: view.card.card.lt, a: wordOf(Number(view.card.card.lt.slice(1))) };
    if (view.card.typed) {
      if (rating === 'miss') { session.skip(); session.skip(); }
      session.input(a);
      session.submit();
    } else session.reveal();
    clock.now += RATE_DELAY + 1;
    assert.ok(session.rate(rating), '這次自評要算數');
    clock.now += 2 * SECOND;
    return lt;
  };
  return {
    ...memory, state, clock, answer,
    settle: async () => { t.mock.timers.tick(DELAY + 1); await new Promise<void>(resolve => setImmediate(resolve)); },
    async open(pick = { self: UNIT, since: clock.now }) {
      const session = createSession({ state, pick, now: () => clock.now });
      t.after(() => { session.close(); });
      await session.ready();
      return session;
    },
    finish(session) {
      const seen: string[] = [];
      while (session.view().kind === 'card') seen.push(answer(session));
      return seen;
    },
  };
}
function done(view: View): DoneView {
  assert.equal(view.kind, 'done');
  if (view.kind !== 'done') throw Error();
  return view.done;
}

void test('一批 10 個：先認得再拼，做完寫這 10 個都會了、還剩幾個；再 10 個是接下來的字，剩不到 10 個就寫剩下的', async t => {
  const h = await setup(t, { [DECK]: words(13) });
  const s = await h.open();
  assert.equal(s.view().top.center, '還剩 20 張', '10 個字、兩個方向');
  const seen = h.finish(s);
  assert.deepEqual([...seen].sort(), Array.from({ length: 10 }, (_, i) => [`e${String(i)}`, `z${String(i)}`]).flat().sort());
  for (let i = 0; i < 10; i++) assert.ok(seen.indexOf(`e${String(i)}`) < seen.indexOf(`z${String(i)}`), `第 ${String(i)} 個字先認得`);
  const first = done(s.view());
  assert.deepEqual([first.title, first.detail, first.score, first.buttons.map(each => [each.kind, each.label])], ['這 10 個都會了', 'L5 單字還有 3 個', undefined, [['next', '再 3 個'], ['close', '先到這裡']]]);
  h.clock.now += MINUTE;
  s.continueWith(first.buttons[0].pick!);
  assert.equal(s.view().top.center, '還剩 6 張');
  assert.deepEqual([...new Set(h.finish(s))].sort(), ['e10', 'e11', 'e12', 'z10', 'z11', 'z12']);
  const last = done(s.view());
  assert.deepEqual([last.title, last.detail, last.buttons.map(each => each.label)], ['這 3 個都會了', 'L5 單字沒有要背的了，會了的之後排進每天的複習', ['先到這裡']]);
  assert.deepEqual(h.state.selfRows(), []);
  assert.equal(h.state.progress().total, 0, '今天會過的字，今天不排');
});

void test('中途離開再進來：不問接著做或從頭；只拿還沒會過的，後面的字補進來；認得過的這次只要拼', async t => {
  const h = await setup(t, { [DECK]: words(12) });
  const s = await h.open();
  const passed = new Set<string>();
  while (![...passed].some(lt => lt.startsWith('z'))) passed.add(h.answer(s));
  s.close();
  h.clock.now += MINUTE;
  const again = await h.open();
  const view = again.view();
  assert.equal(view.kind, 'card', '不問');
  const spelled = [...passed].filter(lt => lt.startsWith('z')).length, known = [...passed].filter(lt => lt.startsWith('e')).length;
  // 補進 spelled 個新字；認得了還沒拼對的，英翻中不再問。
  assert.equal(view.top.center, `還剩 ${String(20 - (known - spelled))} 張`);
  const seen = h.finish(again);
  for (const lt of passed) assert.ok(!seen.includes(lt), lt);
  assert.equal(done(again.view()).detail, `L5 單字還有 ${String(2 - spelled)} 個`);
});

void test('拼錯的要再拼對才算完成；一批中間不換字', async t => {
  const h = await setup(t, { [DECK]: words(11) });
  const s = await h.open();
  const seen: string[] = [];
  let missed: string | null = null;
  while (s.view().kind === 'card') {
    const view = s.view();
    const lt = view.kind === 'card' ? view.card.card.lt : '';
    if (!missed && lt.startsWith('z')) { missed = lt; h.answer(s, 'miss'); } else h.answer(s);
    seen.push(lt);
    // 只剩剛答錯的那張時是等待畫面：再試就出。
    if (s.view().kind === 'done' && done(s.view()).wait) s.retryNow();
  }
  assert.equal(seen.filter(lt => lt === missed).length, 2);
  assert.ok(!seen.includes('e10') && !seen.includes('z10'), '第 11 個字沒有跑進來');
  assert.equal(done(s.view()).title, '這 10 個都會了');
});

void test('兩台裝置各背一半：別台的紀錄進來，剩的數字與下一批合起來算；全部被別台背完就是都會了', async t => {
  const h = await setup(t, { [DECK]: words(4) });
  const s = await h.open();
  const line = (lt: string, second: number): string => encodeEntry(`2026-10-24T18:59:${String(second).padStart(2, '0')}.000+08:00`, { lt, r: 'good', v: 'x' }) + '\n';
  h.write(PHONE, line('e0', 1) + line('z0', 2) + line('e1', 3) + line('z1', 4));
  await h.settle();
  assert.equal(h.state.selfRows()[0].left, 2);
  s.close();
  h.clock.now += MINUTE;
  assert.equal((await h.open()).view().top.center, '還剩 4 張');
  h.clock.now += MINUTE;
  h.write(PHONE, ['e0', 'z0', 'e1', 'z1', 'e2', 'z2', 'e3', 'z3'].map(line).join(''));
  await h.settle();
  const empty = done((await h.open()).view());
  assert.deepEqual([empty.title, empty.detail, empty.buttons.map(each => each.label)], ['都會了', 'L5 單字沒有要背的了，會了的之後排進每天的複習', ['先到這裡']]);
});

// 一批在按下去時選好（L2 R4）：別台裝置更早的紀錄晚到，不把後面的字換進來。
void test('背到一半，別台裝置更早的紀錄才同步進來：這一批還是原來那 10 個字；做完的數字算進別台會過的', async t => {
  const h = await setup(t, { [DECK]: words(11) });
  const s = await h.open();
  assert.equal(s.view().top.center, '還剩 20 張');
  const line = (lt: string, second: number): string => encodeEntry(`2026-10-24T18:59:${String(second).padStart(2, '0')}.000+08:00`, { lt, r: 'good', v: 'x' }) + '\n';
  h.write(PHONE, line('e0', 1) + line('z0', 2) + line('z10', 3));
  await h.settle();
  assert.equal(s.view().top.center, '還剩 20 張');
  const seen = h.finish(s);
  assert.deepEqual([...new Set(seen)].sort(), Array.from({ length: 10 }, (_, i) => [`e${String(i)}`, `z${String(i)}`]).flat().sort());
  assert.deepEqual([done(s.view()).title, done(s.view()).detail], ['這 10 個都會了', 'L5 單字沒有要背的了，會了的之後排進每天的複習']);
});

void test('回看把英翻中改成沒印象：拼對過的字還是會了；只要認得的字，又是還沒會過的', async t => {
  const h = await setup(t, { [DECK]: words(1) + '- hello 英翻中 ^e1\n    - hello :: 哈囉\n' });
  const s = await h.open();
  const seen = h.finish(s);
  assert.deepEqual(h.state.selfRows(), []);
  const change = (lt: string): void => {
    for (let i = seen.length; i > seen.indexOf(lt); i--) s.back();
    h.clock.now += RATE_DELAY + 1;
    assert.ok(s.rate('miss'), lt);
    s.toCurrent();
    h.clock.now += SECOND;
  };
  change('e0');
  assert.deepEqual(h.state.selfRows(), []);
  change('e1');
  assert.equal(h.state.selfRows()[0].left, 1);
});

void test('背到一半那一課暫停：這一批結束，不丟錯', async t => {
  const h = await setup(t, { [DECK]: words(2) });
  const s = await h.open();
  h.write(DECK, words(2).replace('單元: L5', '單元: L5\n狀態: 暫停'));
  await h.settle();
  h.answer(s);
  // 眼前那張可以答完；沒背完就不說都會了（L2 R5）。
  assert.deepEqual([done(s.view()).title, done(s.view()).buttons.map(each => each.label)], ['這一輪完成了！', ['結束複習']]);
  assert.equal(h.state.selfBatch(s.pick()), null);
  h.write(DECK, '# 不是卡組了\n');
  await h.settle();
  assert.equal(done(s.view()).buttons.at(-1)?.kind, 'close');
  assert.equal(h.state.selfBatch(s.pick()), null);
  h.write(DECK, words(2));
  await h.settle();
  assert.equal(h.state.selfRows()[0].left, 2, '恢復之後兩個字都還在');
  assert.equal(s.view().top.center, '還剩 3 張', '同一批接著做');
});

void test('背到一半暫停其中幾個字：這一批剩下的做完，只數真的會了的', async t => {
  const h = await setup(t, { [DECK]: words(4) });
  const s = await h.open();
  h.write(DECK, words(4).replace(/ \^([ez][23])\n/g, ' ^$1\n    - 狀態：暫停\n'));
  await h.settle();
  assert.equal(s.view().top.center, '還剩 4 張');
  h.finish(s);
  assert.deepEqual([done(s.view()).title, done(s.view()).detail], ['這 2 個都會了', 'L5 單字沒有要背的了，會了的之後排進每天的複習']);
});

// 選好的一批只留現在還要自己背的（L2 第二輪）。
void test('背到一半把字改成一般題，或把字詞篇改名成課文篇：從這一批拿掉，不補別的', async t => {
  const h = await setup(t, { [DECK]: words(3) });
  const s = await h.open();
  h.write(DECK, words(3).replace('wordb 英翻中', '能認得 wordb').replace('wordb 中翻英', '能拼出 wordb'));
  await h.settle();
  assert.equal(h.state.selfRows()[0].left, 2);
  assert.equal(s.view().top.center, '還剩 4 張');
  assert.deepEqual([...new Set(h.finish(s))].sort(), ['e0', 'e2', 'z0', 'z2']);
  assert.equal(done(s.view()).title, '這 2 個都會了');
  s.close();

  const phrases = '---\n年級學期: 國二上\n科目: 國語\n單元: L6\n---\n- 銳 字形 ^c0\n    - 題一 :: 銳\n- 悅 字形 ^c1\n    - 題二 :: 悅\n';
  const from = 'Essence Cards/L6 字詞.md';
  h.write(from, phrases);
  await h.settle();
  const pick = { self: h.state.selfRows()[0].key, since: h.clock.now };
  assert.equal(h.state.scope(pick)?.total, 2);
  h.rename(from, 'Essence Cards/L6 課文.md');
  await h.settle();
  assert.deepEqual(h.state.selfRows(), []);
  assert.deepEqual([h.state.scope(pick)?.total, h.state.next(pick).kind, h.state.selfBatch(pick)], [0, 'done', null]);
});

// 目錄的「背不熟的」（§2-5）：按下去時固定，中途不能練的拿掉（L2：以前會卡在同一張）。
void test('背不熟的：答錯的再出、都答對才完成，拼對的字算會了；中途暫停、停掉的拿掉，照樣走得完', async t => {
  const old = ['e0', 'z0', 'e1'].map(lt => encodeEntry('2026-10-24T18:00:00.000+08:00', { lt, r: 'good', v: 'x' }) + '\n').join('');
  const h = await setup(t, { [DECK]: words(4), [PHONE]: old });
  const unit = h.state.catalog()?.terms[0].subjects[0].units[0];
  assert.ok(unit);
  assert.deepEqual(unit.weak, ['z1', 'e2', 'z2', 'e3', 'z3']);
  const pick = { weak: unit.key, targets: unit.weak, since: h.clock.now };
  const s = await h.open(pick);
  assert.equal(s.view().kind, 'card', '不問接著做或從頭');
  assert.equal(s.view().top.center, '還剩 5 張');
  h.answer(s, 'miss');
  h.answer(s);
  // 第三個字暫停；第四個字的中翻英，別台寫進這一版讀不懂的紀錄，停掉。
  h.write(DECK, words(4).replace(/ \^([ez]2)\n/g, ' ^$1\n    - 狀態：暫停\n'));
  h.write(PHONE, old + JSON.stringify({ t: '2026-10-24T18:30:00.000+08:00', lt: 'z3', r: 'good', v: 'x', need: '99.0.0' }) + '\n');
  await h.settle();
  h.finish(s);
  assert.deepEqual([done(s.view()).title, h.state.scope(pick)], ['這一輪完成了！', { done: 2, total: 2 }]);
  assert.deepEqual(h.state.selfRows(), [], '練得了的都會了');
});

// 數會了幾個和首頁還剩幾個看同一份筆記（L2 第三輪）。
void test('背到一半或背完之後改了第一個字：完成畫面數的字數照現在的筆記', async t => {
  const pause = (id: string) => (text: string): string => text.replace(` ^${id}\n`, ` ^${id}\n    - 狀態：暫停\n`);
  const cases: [string, (text: string) => string, number][] = [
    ['沒改', text => text, 2],
    ['中翻英改成一般題：只要認得', text => text.replace('worda 中翻英', '能拼出 worda'), 2],
    ['英翻中改成一般題', text => text.replace('worda 英翻中', '能認得 worda'), 2],
    ['兩張都改成一般題', text => text.replace('worda 英翻中', '能認得 worda').replace('worda 中翻英', '能拼出 worda'), 1],
    ['中翻英暫停', pause('z0'), 2],
    ['英翻中暫停', pause('e0'), 2],
    ['兩張都暫停', text => pause('z0')(pause('e0')(text)), 1],
    ['名稱改寫', text => text.replace('worda 英翻中', 'wordx 英翻中').replace('worda 中翻英', 'wordx 中翻英'), 2],
  ];
  for (const [name, change, count] of cases) {
    for (const [when, expected] of [['背到一半改', count], ['背完才改', 2]] as const) {
      await t.test(`${name}（${when}）`, async t => {
        const h = await setup(t, { [DECK]: words(2) });
        const s = await h.open();
        if (when === '背完才改') h.finish(s);
        h.write(DECK, change(words(2)));
        await h.settle();
        if (when === '背到一半改') h.finish(s);
        assert.equal(done(s.view()).title, `這 ${String(expected)} 個都會了`);
        assert.deepEqual(h.state.selfRows(), []);
      });
    }
  }
});

void test('剩下的字拼字那一份的紀錄讀不懂、停掉了：認得之後沒得練了，不說都會了', async t => {
  const h = await setup(t, { [DECK]: words(1), [PHONE]: `${JSON.stringify({ t: '2026-10-23T19:00:00.000+08:00', lt: 'z0', r: 'easy', v: 'x', need: '99.0.0' })}\n` });
  const s = await h.open();
  assert.equal(s.view().top.center, '還剩 1 張');
  assert.deepEqual(h.finish(s), ['e0']);
  assert.equal(done(s.view()).title, '這一輪完成了！');
});

void test('state：不是背單字的範圍沒有這一批；清晨 4 點換日不影響剩幾個', async t => {
  const h = await setup(t, { [DECK]: words(2) });
  assert.equal(h.state.selfBatch({ unit: UNIT, since: START }), null);
  assert.equal(h.state.selfBatch({ subject: '英文' }), null);
  const s = await h.open();
  h.answer(s);
  const before = h.state.selfRows();
  assert.equal(before[0].recent !== null, true);
  h.clock.now = START + 24 * 60 * MINUTE;
  assert.deepEqual(h.state.selfRows(), before);
});
