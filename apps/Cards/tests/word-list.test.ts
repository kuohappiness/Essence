import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { checkNotes, nextWordList, readPasted, topicUnit } from '../src/core/ai/index.ts';
import type { EmbeddedRules, LessonAsk, LessonReplies, LessonStep } from '../src/core/ai/index.ts';
import { cardsClient, readConnection } from '../src/core/connect/index.ts';
import { createAiCards } from '../src/obsidian/ai-cards.ts';
import { createLesson } from '../src/obsidian/lesson.ts';
import type { LessonRun } from '../src/obsidian/lesson.ts';
import { createState } from '../src/state/index.ts';
import { startFakeAi } from '../tools/fake-ai.ts';
import { machine } from './helpers/ai-direct.ts';
import { CARRIED_DECK } from './helpers/lesson-samples.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';

// 貼上一串單字（tasks/paste-words.md）：讀貼上的字，和假 AI 伺服器＋真的 createState 從貼上做到草稿。

/** 26 個普通的字與中文。 */
const PLAIN = 'apple 蘋果,banana 香蕉,camera 相機,dentist 牙醫,engine 引擎,forest 森林,guitar 吉他,hammer 鐵鎚,island 島嶼,jacket 夾克,kitchen 廚房,ladder 梯子,market 市場,needle 針,orange 柳橙,pencil 鉛筆,rabbit 兔子,salad 沙拉,ticket 票,uncle 叔叔,village 村莊,window 窗戶,yogurt 優格,zebra 斑馬,bridge 橋,castle 城堡'
  .split(',').map(each => each.split(' '));
const card = ([word, meaning]: string[], i: number, mark = ''): string => `${word}｜n.｜${meaning}${mark}\n例句：Number ${String(i)} is a ${word}. 第 ${String(i)} 個是${meaning}。\n拼字：Box ${String(i)} has a big ==${word}==.`;
/** 30 個字：26 個普通的、quit（新格式學過）、borrow（新格式學過，沒附中文）、market（舊格式學過，在 26 個裡）、recieve（拼錯）、desert（對不上）。 */
const PASTED = `老師 12/30 的單字\n\n${PLAIN.map(([word, meaning], i) => `${String(i + 1)}. ${word}${i % 3 ? ` ${meaning}` : i % 2 ? ` n. ${meaning}` : ''}`).join('\n')}\n\n\nquit v. 停止\nborrow\nrecieve 收到\ndesert（甜點）\nApple 蘋果\n  \nbanana\n`;
const REPLY = `<<<單字>>>
${PLAIN.map((each, i) => card(each, i)).join('\n\n')}

quit｜v.｜停止｜沿用 b7k4mc
例句：She quit the team last year. 她去年退隊了。
拼字：Don't ==quit== the game.

borrow｜v.｜借入｜沿用 cccccc
例句：He borrowed my pen. 他借了我的筆。
拼字：You can ==borrow== my book.

receive｜v.｜收到
例句：Did you receive my letter? 你收到我的信了嗎？
拼字：I ==receive== many cards every year.

<<<以後再做>>>
無

<<<備註>>>
- 拼錯：recieve，卡片用 receive
- 對不上：desert 貼的是「甜點」；desert 是沙漠，甜點是 dessert`;
/** 國一的舊格式卡組：market 學過。 */
const OLD_DECK = { 'Essence Cards/學業/國一上/英文/國一上英文 L2 單字.md': '---\n年級學期: 國一上\n科目: 英文\n單元: L2\n狀態: 啟用\n---\n\n- market 英翻中 ^dddddd\n    - market :: 市場\n' };

void test('讀貼上的：空行、編號、詞性、有沒有中文；重複的只留一個，中文不同是兩個意思', () => {
  assert.deepEqual(readPasted('1. apple\n\n(2) look after 照顧\r\n- fly v. 飛\n4\tinterested (in)（有興趣的）\nfly｜v.｜飛\n第三課\napple n. 蘋果\nplay 玩\nplay (n.) 戲劇\nplease (使)高興\nI\'m - 我是'), {
    words: [
      { word: 'apple', pos: 'n.', meaning: '蘋果' }, { word: 'look after', pos: '', meaning: '照顧' }, { word: 'fly', pos: 'v.', meaning: '飛' }, { word: 'interested (in)', pos: '', meaning: '有興趣的' },
      { word: 'play', pos: '', meaning: '玩' }, { word: 'play', pos: 'n.', meaning: '戲劇' }, { word: 'please', pos: '', meaning: '(使)高興' }, { word: "I'm", pos: '', meaning: '我是' },
    ], repeated: ['fly', 'apple'], unread: ['第三課'],
  });
  assert.deepEqual([topicUnit(' 老師 12/30 '), topicUnit('主題: be 動詞'), topicUnit(' '), topicUnit('主題：')], ['主題：老師 12/30', '主題：be 動詞', null, null]);
});

async function setup(t: TestContext, script: LessonReplies) {
  const NOW = Date.parse('2027-02-01T10:00:00+08:00'), fake = await startFakeAi({ port: 0, chunkMs: 1 }), memory = createMemoryFiles({ ...CARRIED_DECK, ...OLD_DECK }), box = machine();
  const rules: EmbeddedRules = { english: [{ name: '英文', version: 'v1', text: '#', sha256: '0' }] }, steps: LessonStep[] = [];
  const client = cardsClient(async (url, init) => {
    await fetch(fake.url + '/__reply', { method: 'POST', body: script[steps.at(-1)!] ?? '' });
    return fetch(url.replace('https://generativelanguage.googleapis.com', fake.url), init as RequestInit);
  });
  const connection = readConnection({ provider: 'google', models: { google: 'gemini-3.8-flash' }, secrets: { google: 'k' } }, client.providers());
  // eslint-disable-next-line prefer-const -- state 與流程互相參照
  let state: ReturnType<typeof createState>;
  const cards = createAiCards({ rules, state: () => state, store: box.store, now: () => ({ ms: NOW, offset: 480 }), onError() {}, clipboard: () => Promise.resolve(), names: () => new Set(), named: () => [] });
  state = createState({ files: memory.files, device: 'PC-test', build: '0.8.0+1a2b3c4', delay: 1, fillIds: true, reserved: () => cards.reserved(), now: () => NOW, offset: () => 480 });
  t.after(async () => { await state.close(); await fake.close(); });
  await state.ready();
  let kept: LessonRun | null = null;
  const lesson = createLesson({
    cards: () => cards, direct: { client, connection: () => connection, key: () => ({ ok: true as const, key: 'AIzaSy-word-list-0000' }) }, rules: { why: '【想通的規則】', english: '【英文規則】', words: '【單字規則】', counter: '【反例規則】' },
    state: () => state, store: { load: () => kept, save: run => { kept = run; } }, now: () => ({ ms: NOW, offset: 480 }),
  });
  const begin = (unit: string, pasted: string) => lesson.begin({ subject: 'english', term: '國二上', unit, purpose: '準備段考', supplement: true, adjust: '', material: '' }, { subject: '英文', r3: true, core: true }, [], pasted);
  return { fake, memory, state, lesson, steps, begin, go: () => lesson.go([], step => { steps.push(step); }) };
}

void test('30 個字：不附教材，兩步做成一篇；重複、空行略過，學過的沿用，拼錯與對不上的寫在最上面', async t => {
  const made = await setup(t, { words: REPLY, counter: '' });
  assert.ok('error' in made.begin('主題：老師 12/30', '\n第三課\n'));
  assert.equal(readPasted(PASTED).words.length, 30);
  assert.ok(!('error' in made.begin('主題：老師 12/30', PASTED)));
  const result = await made.go();
  assert.ok(result.kind === 'done', result.kind === 'stop' ? result.message : '');
  assert.deepEqual(made.steps, ['words', 'counter']);
  assert.deepEqual(made.fake.seen.map(({ parts }) => parts.length), [1, 1]);
  const path = 'Essence Cards/學業/國二上/英文/國二上英文 主題：老師 12／30 單字.md', saved = await made.lesson.save(result);
  assert.deepEqual([saved.kind, saved.kind === 'done' && saved.decks], ['done', [path]]);
  const text = made.memory.texts.get(path)!, deck = made.state.preview(path, text);
  assert.match(text, /^單元: "主題：老師 12\/30"$/m);
  assert.deepEqual([deck.props.unit, deck.props.status, deck.props.selfPaced], [{ code: '主題：老師 12/30', name: '' }, 'draft', true]);
  // 29 個字：30 個裡 desert 沒做；沿用的兩個接著原來的進度。
  assert.equal(deck.points.length, 29);
  assert.deepEqual(checkNotes(text, deck), []);
  assert.match(text, /\n- 沿用：\[\[國二上英文 U1 單字#\^cccccc\|borrow｜v\. 借入\]\]\n/);
  assert.match(text, /> - 這幾個字舊的卡組已經有了，[^\n]*：market\n/);
  assert.match(text, /給家長的備註\n> - 拼錯：recieve，卡片用 receive\n> - 對不上：desert 貼的是「甜點」/);
  // 說明過的不再列成漏掉或拼法不同。
  assert.doesNotMatch(text, /貼上的單字/);
});

function run(pasted: string, script: LessonReplies, preview: Parameters<typeof nextWordList>[0]['preview']) {
  const asked: LessonAsk[] = [];
  let replies: LessonReplies = {};
  for (;;) {
    const next = nextWordList({
      form: { subject: 'english', term: '國二上', unit: '主題：小考', purpose: '準備段考', supplement: true, adjust: '', material: '' }, subject: { subject: '英文', r3: true, core: true },
      rules: { why: '', english: '', words: '【單字規則】', counter: '【反例規則】' }, known: [{ id: 'b7k4mc', name: 'quit（停止）｜v. 停止', word: 'quit（停止）', path: 'a.md' }, { id: 'eeeeee', name: 'fly｜v. 飛', word: 'fly', path: 'a.md' }], preview, pasted, learned: [],
    }, replies);
    if (next.kind !== 'ask') return { asked, next };
    asked.push(next);
    assert.ok(next.step in script, next.messages.at(-1)!.text);
    replies = { ...replies, [next.step]: script[next.step] };
  }
}

void test('任務資料：貼上的單字與學過的同一個字；和貼上的不同的退回一次，還在的寫在最上面', async t => {
  const { state } = await setup(t, {}), preview = (path: string, text: string) => state.preview(path, text);
  const words = (list: string[]): string => `<<<單字>>>\n${list.join('\n\n')}`;
  const wrong = words([card(['apple', '香蕉'], 1), card(['tiger', '老虎'], 2)]), { asked, next } = run('apple 蘋果\nquit\nlion n. 獅子', { words: wrong, counter: '', 'words-again': `<<<第 1 筆>>>\n${card(['apple', '蘋果'], 1)}\n<<<第 2 筆>>>\n刪掉` }, preview);
  assert.deepEqual(asked.map(({ step, material, optional }) => [step, material, optional]), [['words', false, false], ['counter', false, true], ['words-again', false, true]]);
  const prompt = asked[0].messages[0].text;
  assert.match(prompt, /^【單字規則】\n\n## 這一次的任務\n[\s\S]*- 單元：主題：小考\n[\s\S]*- 教材：沒有\n\n### 這一次沒有教材\n/);
  assert.match(prompt, /### 貼上的單字\n\n- apple｜蘋果\n- quit\n- lion｜n\.｜獅子\n\n### 學過的同一個字\n\n- b7k4mc quit（停止）｜v\. 停止\n$/);
  const again = asked[2].messages[2].text;
  for (const line of ['貼上的單字有「quit」，單字卡沒有', '貼上的單字有「lion｜n.｜獅子」，單字卡沒有', '貼上的單字沒有這幾個字：tiger', '「apple」單字卡寫「香蕉」，貼上的單字寫「蘋果」']) assert.ok(again.includes(line), line);
  assert.doesNotMatch(again, /教材/);
  assert.ok(next.kind === 'done');
  assert.match(next.pieces[0].body, /^> \[!warning\] 還沒處理好的\n(?:> - [^\n]*\n)*> - 貼上的單字有「quit」，單字卡沒有\n/);
  assert.doesNotMatch(next.pieces[0].body, /tiger|香蕉/);
  const unread = run('apple', { words: '好的，我來做' }, preview).next;
  assert.deepEqual([unread.kind, unread.kind === 'unread' && unread.step], ['unread', 'words']);
});
