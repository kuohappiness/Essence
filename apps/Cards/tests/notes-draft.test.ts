import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { beginSave, checkNotes, knownPoints, planNotes, publish } from '../src/core/ai/index.ts';
import type { CardForm, CardJob, NotesDraft, NotesPiece, PublishIo } from '../src/core/ai/index.ts';
import { parseDeck } from '../src/core/deck/index.ts';
import { createState } from '../src/state/index.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';

// 格式 2 的草稿（syntax.md §12-11、tasks/english-cards-v2.md PR 3）：AI 交回的筆記變成兩篇草稿。英文句子與名稱都是自編的。

const FORM: CardForm = { subject: 'english', term: '國二上', unit: 'U9 Time', purpose: '準備段考', supplement: false, adjust: '', material: '' };
const SUBJECT = { subject: '英文', r3: true, core: true };
const FOLDER = 'Essence Cards/學業/國二上/英文/', OLD = FOLDER + '國二上英文 U1 文法.md', WORDS = FOLDER + '國二上英文 U1 單字.md';
const head = (more = ''): string => `---\n年級學期: 國二上\n科目: 英文\n單元: U1\n狀態: 啟用\n格式: 2\n${more}需要版本: 0.8.0\n---\n\n`;
const VAULT: Record<string, string> = {
  [OLD]: head() + '- 過去的事用過去式 ^r4j7bw\n    - 打字：We ==met== last year. (meet)\n\n- 名稱一樣 ^aaaaaa\n    - 甲？ :: 乙\n\n- 名稱一樣 ^bbbbbb\n    - 丙？ :: 丁\n',
  [WORDS]: head('新卡: 自己背\n') + '- quit（停止）｜v. 停止 ^b7k4mc\n    - 拼字：You must ==quit== now.\n\n- borrow｜v. 借入 ^cccccc\n',
};
const KNOWN = knownPoints(Object.entries(VAULT).map(([path, text]) => ({ path, deck: parseDeck(text) })));
const counter = (): () => string => { let n = 0; return () => 'n' + String(n++).padStart(5, '2'); };
const plan = (pieces: readonly NotesPiece[], taken = new Set<string>()): NotesDraft => planNotes(pieces, FORM, SUBJECT, KNOWN, counter(), taken, '2027-02-01', null, 'p.1｜判斷｜甲');
const grammar = (body: string): NotesPiece => ({ title: '文法', body, selfPaced: false });
/** 一篇的內文，不含屬性區。 */
const bodyOf = (draft: NotesDraft, at = 0): string => draft.decks[at].text.replace(/^---\n[\s\S]*?\n---\n\n/, '');
const waits = (draft: NotesDraft): [number, string][] => draft.waiting.map(({ line, message }) => [line, message]);

void test('存成兩篇：屬性由程式寫，每一筆配一個 ID；其他的字照 AI 寫的', () => {
  const draft = plan([
    { title: '單字', body: '## 枝\n\n- fly｜v. 飛\n    - 例句：Birds fly. 鳥會飛。\n    - 拼字：I can ==fly==.', selfPaced: true },
    grammar('\n> [!note] 給家長的備註\n> - 可能印錯\n\n- 甲\n    - 問？ :: 答  \n\n\n- 沿用：r4j7bw 過去的事用過去式\n    - 打字：It ==rained==. (rain)\n\n## 以後再做\n\n- 之後\n\n'),
  ]);
  assert.deepEqual(draft.decks.map(({ path, ids }) => [path, ids]), [[FOLDER + '國二上英文 U9 單字.md', ['n22220']], [FOLDER + '國二上英文 U9 文法.md', ['n22221', 'n22222']]]);
  assert.equal(draft.decks[0].text, '---\n年級學期: 國二上\n科目: 英文\n單元: U9 Time\n狀態: 草稿\n格式: 2\n新卡: 自己背\n需要版本: 0.8.0\n---\n\n## 枝\n\n- fly｜v. 飛 ^n22220\n    - 例句：Birds fly. 鳥會飛。\n    - 拼字：I can ==fly==.\n');
  assert.equal(bodyOf(draft, 1), '> [!note] 給家長的備註\n> - 可能印錯\n\n- 甲 ^n22221\n    - 問？ :: 答  \n\n\n- 沿用：[[國二上英文 U1 文法#^r4j7bw|過去的事用過去式]]\n    - 打字：It ==rained==. (rain)\n\n## 以後再做\n\n- 之後 ^n22222\n');
  assert.deepEqual([draft.waiting, draft.edits], [[], []]);
  assert.equal(draft.snapshotPath, 'Essence Cards/紀錄/AI 輸出/2027-02-01 國二上英文 U9 Time.md');
  assert.match(draft.snapshotBody, /^# 必學清單\n\np\.1｜判斷｜甲\n\n# 國二上英文 U9 單字\n\n## 枝\n[\s\S]*\n\n# 國二上英文 U9 文法\n\n> /);
});

void test('AI 寫的屬性區與 ID 拿掉，記進程式改動', () => {
  const draft = plan([grammar('---\n格式: 2\n需要版本: 9.9.9\n---\n\n- 甲 ^abc234\n    - 問？ :: 答\n\n- 乙 ^k7m2qa 的用法\n    - 問？ :: 答 ^2\n')]);
  assert.equal(bodyOf(draft), '- 甲 ^n22220\n    - 問？ :: 答\n\n- 乙 的用法 ^n22221\n    - 問？ :: 答 ^2\n');
  assert.deepEqual(draft.edits, ['文法 第 1 行 拿掉 ^abc234', '文法 第 4 行 拿掉 ^k7m2qa']);
  assert.equal(parseDeck(draft.decks[0].text).props.need, '0.8.0');
});

void test('名稱換成 ID：這次新寫的、以前的、代號加名稱、單字用｜左邊比；全形半形與大小寫不分', () => {
  const draft = plan([
    { title: '單字', body: '- lend｜v. 借出\n    - 容易搞混：Borrow\n', selfPaced: true },
    grammar('- 甲（A）\n    - 要先會：過去的事用過去式\n    - 同一個道理：b7k4mc quit\n    - 容易搞混：lend\n        - 問？ :: 答\n    - 甲？ :: 乙\n\n- 丙\n    - **同一個道理：** 甲(a)\n    - 丙？ :: 丁\n    - 要先會：[[隨便寫的檔名#^r4j7bw|過去的事用過去式]]\n'),
  ]);
  assert.match(bodyOf(draft), /容易搞混：\[\[國二上英文 U1 單字#\^cccccc\|borrow｜v\. 借入\]\]/);
  assert.equal(bodyOf(draft, 1), '- 甲（A） ^n22221\n    - 要先會：[[國二上英文 U1 文法#^r4j7bw|過去的事用過去式]]\n    - 同一個道理：[[國二上英文 U1 單字#^b7k4mc|quit（停止）｜v. 停止]]\n    - 容易搞混：[[國二上英文 U9 單字#^n22220|lend｜v. 借出]]\n        - 問？ :: 答\n    - 甲？ :: 乙\n\n- 丙 ^n22222\n    - **同一個道理：** [[國二上英文 U9 文法#^n22221|甲（A）]]\n    - 丙？ :: 丁\n    - 要先會：[[國二上英文 U1 文法#^r4j7bw|過去的事用過去式]]\n');
  assert.deepEqual(waits(draft), []);
});

void test('對不到、兩筆同名、連到自己的照原文留著，標待確認；代號和名稱不同的照代號、標待確認', () => {
  const body = '- 甲\n    - 要先會：沒有這一筆\n    - 同一個道理：名稱一樣\n    - 容易搞混：甲\n    - 要先會：zzzzzz 過去式\n    - 甲？ :: 乙\n\n- 沿用：甲\n    - 丙？ :: 丁\n\n- 沿用：[[檔#^zzzzzz|戊]]\n    - 己？ :: 庚\n';
  const draft = plan([grammar(body + '\n- 沿用：r4j7bw 現在完成式\n    - 打字：It ==rained==. (rain)\n')]);
  assert.equal(bodyOf(draft), body.replace('- 甲\n', '- 甲 ^n22220\n') + '\n- 沿用：[[國二上英文 U1 文法#^r4j7bw|過去的事用過去式]]\n    - 打字：It ==rained==. (rain)\n');
  const from = draft.decks[0].text.split('\n').indexOf('- 甲 ^n22220');
  assert.deepEqual(waits(draft).map(([line, message]) => [line - from, message]), [
    [1, '找不到「沒有這一筆」這一筆'], [2, '「名稱一樣」有 2 筆同名的，不知道是哪一筆'], [3, '「甲」連到自己'], [4, '找不到「zzzzzz 過去式」這一筆'],
    [7, '找不到「甲」這一筆'], [10, '找不到「[[檔#^zzzzzz|戊]]」這一筆'], [13, '代號 r4j7bw 是「過去的事用過去式」，AI 寫的是「現在完成式」'],
  ]);
  // 換好的連結看不出來，所以存進程式改動，接著存、重開都還在；AI 自己寫成連結的一樣核對。
  assert.deepEqual(draft.edits, ['文法 第 14 行 代號 r4j7bw 是「過去的事用過去式」，AI 寫的是「現在完成式」']);
  const linked = plan([grammar('- 沿用：[[單字#^cccccc|quit]]\n    - 拼字：He ==quit== it.\n\n- 沿用：[[單字#^cccccc|borrow]]\n    - 拼字：May I ==borrow== it?\n\n- 沿用：[[單字#^cccccc]]\n    - 拼字：I ==borrow== it.\n')]);
  assert.deepEqual(linked.edits, ['文法 第 1 行 代號 cccccc 是「borrow｜v. 借入」，AI 寫的是「quit」']);
  assert.equal(linked.waiting.length, 1);
});

void test('長得像代號的英文字：先比名稱', () => {
  const known = [{ id: 'borrow', name: '別的', word: null, path: OLD }, ...KNOWN];
  const draft = planNotes([grammar('- 甲\n    - 容易搞混：borrow\n    - 甲？ :: 乙\n')], FORM, SUBJECT, known, counter(), new Set(), '2027-02-01');
  assert.match(bodyOf(draft), /#\^cccccc\|/);
});

void test('knownPoints：只有格式 2 的；重複的 ID 不給', () => {
  const decks = [{ path: 'a.md', deck: parseDeck(VAULT[OLD]) }, { path: 'b.md', deck: parseDeck('---\n科目: 英文\n---\n- 舊的 ^dddddd\n    - 甲？ :: 乙\n') }];
  assert.deepEqual(knownPoints(decks, new Set(['aaaaaa'])).map(({ id, word }) => [id, word]), [['r4j7bw', null], ['bbbbbb', null]]);
});

void test('做兩次一字不差；檔名被用掉就往後加號碼', () => {
  const pieces = [grammar('- 甲\n    - 甲？ :: 乙\n')];
  assert.deepEqual(plan(pieces), plan(pieces));
  assert.equal(plan(pieces, new Set(['國二上英文 u9 文法'])).decks[0].path, FOLDER + '國二上英文 U9 文法 2.md');
});

void test('規則的例子〈一課的樣子〉：存成草稿之後讀得到，檢查沒有問題', async t => {
  const rule = readFileSync(new URL('../docs/card-rules/next/v2/english.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
  const notes = /<<<筆記>>>\n([\s\S]*?)\n```/.exec(rule)![1];
  const draft = plan([grammar(notes)]);
  assert.deepEqual([draft.decks[0].ids.length, draft.waiting], [3, []]);
  const { state } = await setup(t);
  const text = draft.decks[0].text, deck = state.preview(draft.decks[0].path, text);
  assert.deepEqual(deck.targets.map(({ id, prompts }) => [id, prompts.length]), [['n22220', 4], ['n22221', 4], ['r4j7bw', 1]]);
  assert.deepEqual(checkNotes(text, deck), []);
});

void test('檢查：寫錯的題目、沒有題目的、不在任何一筆底下的、沿用寫錯的', async t => {
  const { state } = await setup(t);
  const issues = (body: string): unknown[] => {
    const draft = plan([grammar(body)]), { text, path } = draft.decks[0], from = text.split('\n').length - 1 - body.split('\n').length + (body.endsWith('\n') ? 1 : 0);
    return checkNotes(text, state.preview(path, text)).map(({ line, entry, wrong, message }) => [line - from, entry, wrong, message]);
  };
  assert.deepEqual(issues('- 甲\n    - 打字：沒有答案\n    - 問？ :: 答\n\n- 乙\n    - 為什麼：只有說明\n\n縮排跑掉的一行\n\n> [!note] 給家長的備註\n> - 這裡不算\n\n```\n這裡也不算\n```\n'), [
    [1, '甲', true, '「打字」這一行沒有答案：寫成 ==答案==，或「題目 :: 答案」'], [4, '乙', true, '這一筆沒有題目'], [7, null, true, '這一行不在任何一筆底下，不會出題'],
  ]);
  assert.deepEqual(issues('- 沿用：b7k4mc quit\n    - 沒有開頭詞 ==quit==.\n'), [[1, '沿用：quit（停止）｜v. 停止', true, '看不出這一題算哪一份，前面要寫「拼字：」「字形：」這類開頭詞']]);
  assert.deepEqual(issues('- 沿用：找不到的\n    - 問？ :: 答\n').map(each => (each as unknown[]).slice(0, 3)), [[0, '沿用：找不到的', true]]);
  assert.deepEqual(issues('- 甲\n    - 为什么？ :: 看視頻\n    - ![[圖.png]]\n').map(each => (each as unknown[]).slice(2)), [[false, '有簡體字'], [false, '有中國用語：視頻'], [false, '附件沒有圖檔，這張圖不會顯示']]);
  assert.deepEqual(issues('（無）\n'), [[-1, null, true, '這一篇沒有任何一筆'], [0, null, true, '這一行不在任何一筆底下，不會出題']]);
});

void test('存到一半中斷，接著存：不會多一份，內容相同；再存一次不改任何檔', async t => {
  const { memory, state } = await setup(t);
  const draft = plan([{ title: '單字', body: '- fly｜v. 飛\n', selfPaced: true }, grammar('- 甲\n    - 甲？ :: 乙\n')]);
  const job: CardJob = { id: 'abcdef', copiedAt: '2027-02-01T10:00:00+08:00', copiedMs: 0, form: FORM, subject: { key: 'english', label: '國中英文', ...SUBJECT }, parts: [{ name: '任務段', version: 'v1', text: '', sha256: '' }], promptSha: '', existing: [], save: null };
  let latest: CardJob = beginSave(job, '原文', null, draft, '2027-02-01T10:00:00+08:00'), broken = true;
  const names = (): Set<string> => new Set([...memory.texts.keys()].map(path => path.slice(path.lastIndexOf('/') + 1).replace(/\.md$/, '').toLowerCase()));
  const io: PublishIo = {
    store(next) { latest = next; }, remove() {}, read: path => state.aiRead(path), displaced: () => false, create: (path, text) => state.aiCreate(path, text, true),
    // 第一次寫完第一篇就斷線。
    createDeck: async (path, text, ids) => { const done = await state.aiCreateDeck(path, text, ids, () => !names().has(path.slice(path.lastIndexOf('/') + 1, -3).toLowerCase()), true); if (broken) throw Error('中斷'); return done; },
    createSnapshot: (path, text, decks) => state.aiCreateSnapshot(path, text, decks, () => true, true),
    where: ids => state.aiWhere(ids), names, named: () => [], now: () => ({ ms: Date.parse('2027-02-01T10:00:00+08:00'), offset: 480 }),
  };
  await assert.rejects(publish(latest, io), /中斷/);
  assert.equal([...memory.texts.keys()].filter(path => path.includes('U9') && path.startsWith(FOLDER)).length, 1);
  broken = false;
  assert.equal((await publish(latest, io)).kind, 'done');
  const saved = Object.fromEntries([...memory.texts].filter(([path]) => path.startsWith(FOLDER) && path.includes('U9')));
  assert.deepEqual(saved, Object.fromEntries(draft.decks.map(({ path, text }) => [path, text])));
  const before = new Map(memory.texts);
  assert.equal((await publish(latest, io)).kind, 'done');
  assert.deepEqual(new Map(memory.texts), before);
});

async function setup(t: TestContext) {
  const memory = createMemoryFiles(VAULT);
  const state = createState({ files: memory.files, device: 'PC-2c9e', build: '0.8.0+1a2b3c4', delay: 1, fillIds: true, stuckAfter: 50, random: () => 0, now: () => Date.parse('2027-02-01T10:00:00.000+08:00'), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  return { memory, state };
}
