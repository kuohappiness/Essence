import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createSession, RATE_DELAY } from '../src/review/index.ts';
import type { Session } from '../src/review/index.ts';
import type { Prompt } from '../src/core/deck/index.ts';
import { createState } from '../src/state/index.ts';
import type { State } from '../src/state/index.ts';
import { createMemoryEditor, resolveText } from './helpers/editor.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';
import type { MemoryFiles } from './helpers/memory-files.ts';

// 兩台裝置（tasks/format-2-reader.md §6）：電腦和手機各有一份檔案、各接一個 state，sync 才把一篇從這台送到那台。
// 四個情境各跑兩種固定的送達先後。改不回來的是紀錄：每一行都要記在孩子當時看到的那一題的鍵上，改了筆記之後不能接到別份。

const P = 'Essence Cards/英文/P.md', FOLDER = 'Essence Cards/紀錄/', PC_LOG = FOLDER + '2026-10 PC-2c9e.jsonl', PHONE_LOG = FOLDER + '2026-10 iPhone-7f3a.jsonl';
const HEAD = '---\n科目: 英文\n格式: 2\n---\n';
const RIDE = '- 上車 ^aaaaaa\n    - 比較：on;;in\n    - A ＿＿ the bus :: on\n    - B ＿＿ the train :: on\n    - D ＿＿ the car :: in\n    - E ＿＿ the taxi :: in\n';
const WORD = '- go｜v. 去 ^bbbbbb\n    - 拼字：I ==go== home.（去）\n    - 過去式：I ==went== home.（去）\n';

interface Answered { on: Device; question: string; lt: string }
interface Device { memory: MemoryFiles; state: State; open(...lts: string[]): Promise<Session>; edit(text: string): Promise<void> }
interface Pair { pc: Device; phone: Device; answered: Answered[]; sync(path: string, from: Device, to: Device, as?: string): Promise<void>; rate(on: Device, session: Session): Promise<string[]> }

/** 一題認得出來的字：問答是題目，單字卡是正面，拼字是整句。 */
const asked = (prompt: Prompt): string => prompt.kind === 'qa' ? prompt.question : prompt.text;

async function pair(t: TestContext, texts: Record<string, string>): Promise<Pair> {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const clock = { now: Date.parse('2026-10-24T19:00:00.000+08:00') };
  const settle = async () => { t.mock.timers.tick(31); for (let i = 0; i < 6; i++) await new Promise<void>(resolve => setImmediate(resolve)); };
  async function device(name: string, fillIds: boolean): Promise<Device> {
    const memory = createMemoryFiles(texts);
    const state = createState({ files: memory.files, device: name, build: '0.8.0+1a2b3c4', delay: 30, fillIds, random: () => 0, now: () => clock.now, offset: () => 480 });
    t.after(() => state.close());
    await state.ready();
    return {
      memory, state,
      async open(...lts) {
        clock.now += 1000;
        const session = createSession({ state, pick: { targets: lts, since: clock.now }, now: () => clock.now });
        t.after(() => { session.close(); });
        await session.ready();
        return session;
      },
      async edit(after) {
        const editor = createMemoryEditor(memory, P, after);
        await state.save(editor);
        memory.write(P, editor.value);
        await settle();
      },
    };
  }
  const answered: Answered[] = [], pc = await device('PC-2c9e', true), phone = await device('iPhone-7f3a', false);
  return {
    pc, phone, answered,
    async sync(path, from, to, as = path) { to.memory.write(as, from.memory.texts.get(path)!); await settle(); },
    /** 把畫面上這張卡答完（都答對），回傳記到哪幾個鍵。 */
    async rate(on, session) {
      const shown = session.view();
      assert.ok(shown.kind === 'card', '沒有卡');
      const { card } = shown.card, before = on.state.history().reviews.length;
      const press = (action: Parameters<Session['act']>[0]) => { clock.now += 400; session.act(action); };
      if (card.group) { for (const blank of card.blanks) press({ kind: 'key', key: blank.answer! }); press({ kind: 'check' }); }
      else if (card.typed && card.prompt.kind === 'qa') { press({ kind: 'input', text: card.prompt.answer }); press({ kind: 'submit' }); }
      else press({ kind: 'reveal' });
      clock.now += RATE_DELAY;
      assert.equal(session.rate('good'), true);
      await on.state.flush();
      await settle();
      const written = on.state.history().reviews.slice(before).map(({ lt }) => lt);
      for (const lt of written) for (const blank of card.blanks) if (blank.lt === lt) answered.push({ on, question: asked(blank.prompt), lt });
      return written.sort();
    },
  };
}

const share = (on: Device): string[] => { const today = on.state.today(); return [...today.share, ...today.more].map(({ lt }) => lt); };
/** 這台把這幾份停下來、請家長處理的理由。 */
const stopped = (on: Device): string[] => on.state.deckStatus(P).issues.map(({ kind, name }) => `${kind} ${name}`);

/** 兩台都送到之後：紀錄一行不多不少；答過的每一題照最後的文字是同一個鍵、停出，或是還沒有紀錄的新鍵；兩台今天的份一樣。 */
function settled({ pc, phone, answered }: Pair, lines: number): void {
  assert.equal(pc.memory.texts.get(P), phone.memory.texts.get(P));
  for (const on of [pc, phone]) {
    const { reviews } = on.state.history(), used = new Set(reviews.map(({ lt }) => lt));
    assert.equal(reviews.length, lines);
    for (const { question, lt } of answered) {
      for (const { deck } of on.state.decks()) for (const target of deck.targets) if (target.id !== null && target.prompts.some(prompt => asked(prompt) === question)) {
        assert.ok(target.id === lt || !on.state.canAnswer(target.id) || !used.has(target.id), `${question}：${lt} 記到 ${target.id}`);
      }
    }
  }
  assert.deepEqual(share(pc), share(phone));
}

for (const first of ['筆記先到手機', '手機先答完'] as const) {
  void test(`一台加題、改選項、刪題，另一台正在複習那一筆：${first}`, async t => {
    const h = await pair(t, { [P]: HEAD + RIDE + WORD }), { pc, phone } = h;
    const ride = await phone.open('aaaaaa:on', 'aaaaaa:in'), spell = await phone.open('bbbbbb.spell');
    await pc.edit(HEAD + RIDE.replace('    - A ＿＿ the bus :: on\n', '').replaceAll('in\n', 'into\n') + '    - C ＿＿ the ship :: on\n' + WORD.replace('    - 拼字：I ==go== home.（去）\n', ''));
    if (first === '筆記先到手機') await h.sync(P, pc, phone);
    // 手機上這張卡還是舊的：記在當時看到的鍵上，刪掉的題目、改掉的選項也一樣。
    assert.deepEqual(await h.rate(phone, ride), ['aaaaaa:in', 'aaaaaa:on']);
    assert.deepEqual(await h.rate(phone, spell), ['bbbbbb.spell']);
    if (first === '手機先答完') await h.sync(P, pc, phone);
    await h.sync(PHONE_LOG, phone, pc);
    settled(h, 3);
    assert.deepEqual([share(pc), stopped(pc), pc.state.history().reviews.some(({ lt }) => lt === 'aaaaaa:into')], [['aaaaaa:on', 'aaaaaa:into', 'bbbbbb.read'], [], false], '改了字的選項從頭開始');
  });
}

for (const first of ['電腦的紀錄先送', '手機的紀錄先送'] as const) {
  void test(`兩台各答同一筆的不同一份、同一份，衝突副本合起來：${first}`, async t => {
    const h = await pair(t, { [P]: HEAD + RIDE + WORD }), { pc, phone } = h;
    const read = await pc.open('bbbbbb.read'), ridePc = await pc.open('aaaaaa:on', 'aaaaaa:in'), spell = await phone.open('bbbbbb.spell'), ridePhone = await phone.open('aaaaaa:on', 'aaaaaa:in');
    assert.deepEqual([await h.rate(pc, read), await h.rate(phone, spell)], [['bbbbbb.read'], ['bbbbbb.spell']]);
    await h.sync(PHONE_LOG, phone, pc);
    assert.deepEqual([await h.rate(phone, ridePhone), await h.rate(pc, ridePc)], [['aaaaaa:in', 'aaaaaa:on'], ['aaaaaa:in', 'aaaaaa:on']]);
    // 手機後來寫的那一份在電腦上變成衝突副本：前面幾行和原本那一份重複，只能算一次。
    const copy = PHONE_LOG.replace('.jsonl', ' 2.jsonl');
    const steps = [() => h.sync(PC_LOG, pc, phone), () => h.sync(PHONE_LOG, phone, pc, copy)];
    for (const step of first === '電腦的紀錄先送' ? steps : steps.reverse()) await step();
    await h.sync(copy, pc, phone);
    settled(h, 6);
    assert.deepEqual(pc.state.history().reviews.map(({ lt }) => lt).sort(), ['aaaaaa:in', 'aaaaaa:in', 'aaaaaa:on', 'aaaaaa:on', 'bbbbbb.read', 'bbbbbb.spell']);
    assert.deepEqual([stopped(pc), stopped(phone)], [[], []]);
  });
}

const NEW = WORD.replace(' ^bbbbbb', '');
void test('電腦補 ID 時，手機還拿著沒有 ID 的舊文字：手機先答別筆，補好的筆記才到', async t => {
  const h = await pair(t, { [P]: HEAD + NEW + RIDE }), { pc, phone } = h;
  const ride = await phone.open('aaaaaa:on', 'aaaaaa:in');
  await pc.edit(pc.memory.texts.get(P)!);
  assert.deepEqual([share(pc), share(phone)], [['aaaaab.read', 'aaaaaa:on', 'aaaaaa:in'], ['aaaaaa:on', 'aaaaaa:in']], '沒有 ID 的手機不出');
  assert.deepEqual([await h.rate(phone, ride), await h.rate(pc, await pc.open('aaaaab.read'))], [['aaaaaa:in', 'aaaaaa:on'], ['aaaaab.read']]);
  await h.sync(PC_LOG, pc, phone);
  await h.sync(P, pc, phone);
  assert.deepEqual(await h.rate(phone, await phone.open('aaaaab.spell')), ['aaaaab.spell']);
  await h.sync(PHONE_LOG, phone, pc);
  settled(h, 4);
});

void test('電腦補 ID 時，手機還拿著沒有 ID 的舊文字：手機在舊的上面改，存的時候蓋掉補好的', async t => {
  const h = await pair(t, { [P]: HEAD + NEW + RIDE }), { pc, phone } = h;
  await pc.edit(pc.memory.texts.get(P)!);
  assert.deepEqual(await h.rate(pc, await pc.open('aaaaab.read')), ['aaaaab.read']);
  await phone.edit(phone.memory.texts.get(P)!.replace(NEW, NEW + '    - 三單：He ==goes== home.（去）\n'));
  await h.sync(P, phone, pc);
  await h.sync(PC_LOG, pc, phone);
  // 電腦記得這一筆的 ID：停下來問家長，不自己換一個新的；再存一次也一樣。
  await pc.edit(pc.memory.texts.get(P)!);
  await h.sync(P, pc, phone);
  assert.deepEqual([share(pc), stopped(pc)], [['aaaaaa:on', 'aaaaaa:in'], ['lost go｜v. 去']]);
  settled(h, 1);
  const restored = await resolveText(pc.state, pc.memory, pc.state.deckStatus(P).issues[0], 'restore', pc.memory.texts.get(P)!);
  assert.ok(restored!.includes(NEW.replace('去\n', '去 ^aaaaab\n') + '    - 三單：'), '還原成原來的 ID，手機加的那一題留著');
  await pc.edit(restored!);
  await h.sync(P, pc, phone);
  settled(h, 1);
});

for (const first of ['筆記先到手機', '手機的紀錄先到電腦'] as const) {
  void test(`一台把比較改成一般，另一台分開記的作答晚到，晚到之後停：${first}`, async t => {
    const h = await pair(t, { [P]: HEAD + RIDE + WORD }), { pc, phone } = h;
    const ride = await phone.open('aaaaaa:on', 'aaaaaa:in');
    await pc.edit(HEAD + RIDE.replace('比較：', '選項：') + WORD);
    assert.deepEqual([await h.rate(pc, await pc.open('aaaaaa')), share(pc)], [['aaaaaa'], ['aaaaaa', 'bbbbbb.read']], '還沒收到分開記的，照常出、照常記');
    if (first === '筆記先到手機') await h.sync(P, pc, phone);
    assert.deepEqual(await h.rate(phone, ride), ['aaaaaa:in', 'aaaaaa:on']);
    if (first === '手機的紀錄先到電腦') await h.sync(PHONE_LOG, phone, pc);
    await h.sync(P, pc, phone);
    await h.sync(PC_LOG, pc, phone);
    await h.sync(PHONE_LOG, phone, pc);
    settled(h, 3);
    for (const on of [pc, phone]) assert.deepEqual([share(on), stopped(on), on.state.canAnswer('aaaaaa')], [['bbbbbb.read'], ['split 上車'], false]);
  });
}

const ORIGIN = 'Essence Cards/英文/原來.md';
for (const first of ['筆記先到手機', '手機先答完'] as const) {
  void test(`一台把「沿用」那一行刪掉，另一台正在答沿用裡的題目：${first}`, async t => {
    const carry = '- 沿用：[[原來#^cccccc|一般]]\n    - 沿用的？ :: 乙\n';
    const h = await pair(t, { [ORIGIN]: HEAD + '- 一般 ^cccccc\n    - 原來的？ :: 甲\n', [P]: HEAD + carry + WORD }), { pc, phone } = h;
    // 先答原來那一題，下一次就輪到沿用裡的。
    assert.deepEqual(await h.rate(phone, await phone.open('cccccc')), ['cccccc']);
    const session = await phone.open('cccccc');
    await pc.edit(HEAD + WORD);
    if (first === '筆記先到手機') await h.sync(P, pc, phone);
    assert.deepEqual(await h.rate(phone, session), ['cccccc']);
    if (first === '手機先答完') await h.sync(P, pc, phone);
    await h.sync(PHONE_LOG, phone, pc);
    assert.deepEqual(h.answered.map(({ question }) => question), ['原來的？', '沿用的？']);
    settled(h, 2);
    assert.deepEqual(share(pc), ['bbbbbb.read', 'cccccc']);
  });
}
