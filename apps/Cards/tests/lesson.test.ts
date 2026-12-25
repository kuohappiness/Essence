import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { checkNotes, nextLesson, planNotes } from '../src/core/ai/index.ts';
import type { LessonAsk, LessonDone, LessonInput, LessonReplies, LessonStep } from '../src/core/ai/index.ts';
import { createState } from '../src/state/index.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';
import { CARRIED_DECK, KNOWN_POINTS, REPLIES, SAMPLE_FORM } from './helpers/lesson-samples.ts';

// 用新規則製卡的流程（tasks/english-cards-v2.md §2、PR 5）：回覆都是自編的，照規則的寫法。

async function inputOf(t: TestContext, pick = true): Promise<LessonInput> {
  const state = createState({ files: createMemoryFiles(CARRIED_DECK).files, device: 'PC-2c9e', build: '0.8.0+1a2b3c4', delay: 1, fillIds: false, now: () => Date.parse('2027-02-01T10:00:00+08:00'), offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  return {
    form: { ...SAMPLE_FORM, pick }, subject: { subject: '英文', r3: true, core: true }, known: KNOWN_POINTS,
    rules: { why: '【想通的規則】', english: '【英文規則】', words: '【單字規則】', counter: '【反例規則】' }, preview: (path, text) => state.preview(path, text),
  };
}
/** 照 script 回覆跑到底；asked 是問過的每一則。 */
function run(input: LessonInput, script: LessonReplies): { asked: LessonAsk[]; done: LessonDone } {
  const asked: LessonAsk[] = [];
  let replies: LessonReplies = {};
  for (;;) {
    const next = nextLesson(input, replies);
    if (next.kind === 'done') return { asked, done: next };
    assert.equal(next.kind, 'ask', next.kind === 'unread' ? next.message : '');
    asked.push(next);
    assert.ok(next.step in script, `沒有準備 ${next.step} 的回覆：\n${next.messages.at(-1)!.text}`);
    replies = { ...replies, [next.step]: script[next.step] };
  }
}
const steps = (asked: readonly LessonAsk[]): LessonStep[] => asked.map(({ step }) => step);
const promptOf = (asked: readonly LessonAsk[], step: LessonStep): string => asked.find(each => each.step === step)!.messages.at(-1)!.text;

void test('全對：五步就好，兩篇草稿讀得到、沒有問題', async t => {
  const input = await inputOf(t), { asked, done } = run(input, REPLIES);
  assert.deepEqual(asked.map(({ step, worker, material, optional }) => [step, worker, material, optional]), [
    ['copy', 'copy', true, true], ['why', 'make', true, false], ['words', 'words', true, false], ['counter', 'counter', false, true], ['counter-questions', 'questions', false, true],
  ]);
  assert.deepEqual(done.notices, []);
  let n = 0;
  const draft = planNotes(done.pieces, input.form, input.subject, input.known, () => 'n' + String(n++).padStart(5, '2'), new Set(), '2027-02-01', null, done.checklist);
  assert.deepEqual([draft.decks.map(({ base }) => base), draft.waiting], [['國二上英文 U9 單字', '國二上英文 U9 文法'], []]);
  for (const { path, text } of draft.decks) assert.deepEqual(checkNotes(text, input.preview(path, text)), []);
});

void test('任務資料：抄好的項目、學過的、分枝；反例檢查看不到答案，打字題寫明幾個字，排序不送', async t => {
  const input = await inputOf(t), { asked } = run(input, REPLIES);
  assert.match(promptOf(asked, 'why'), /### 教材列出的項目\n\n1\. p\.62｜現在完成式\n2\. p\.63｜for 和 since 的差別\n\n### 學過的知識點\n\n- r4j7bw 過去的事用過去式\n$/);
  assert.match(promptOf(asked, 'words'), /### 學過的同一個字\n\n- b7k4mc quit（停止）｜v\. 停止\n\n### 這一課的分枝\n\n- 說一件事持續多久\n- 說過去某個時候的事\n$/);
  const counter = promptOf(asked, 'counter');
  assert.match(counter, /W1　用 have 加過去分詞，說從以前到現在\n為什麼：從以前開始，到現在還是這樣。\n什麼時候不適用：/);
  assert.doesNotMatch(counter, /^Q\d/m);
  const questions = promptOf(asked, 'counter-questions');
  assert.doesNotMatch(questions, /^[WL]\d/m);
  assert.match(questions, /Q1　I ＿＿ here since 2020\. \(live\)（空格 2 個字）/);
  assert.match(questions, /They stayed ＿＿ three days\.（選一個：for、since）/);
  assert.match(questions, /Birds can ＿＿ high\.（v\. 飛）（空格 1 個字）/);
  assert.doesNotMatch(counter + questions, /have lived|Yesterday I|排序/i);
});

void test('沒勾點選填空：多送一句，勾了就不送', async t => {
  const line = '- 不寫 `選項`、`比較`、`排序`，改成一般的題目。';
  assert.ok(promptOf(run(await inputOf(t, false), REPLIES).asked, 'why').includes(line));
  assert.ok(!promptOf(run(await inputOf(t), REPLIES).asked, 'why').includes(line));
});

void test('退回一次就好：一份一則，只列有問題的；重交的換進去、補的放進那一枝', async t => {
  const input = await inputOf(t);
  const script: LessonReplies = {
    ...REPLIES,
    why: REPLIES.why.replace('p.63、項目 2｜分得出 for 和 since｜for 還是 since，看一段還是一點\n', '').replace('==for== three', '==during== three'),
    words: REPLIES.words.replace(/\n\nlook after[\s\S]*?(?=\n\n## )/, ''),
    counter: REPLIES.counter.replace('W2｜找不到', 'W2｜推錯｜照著推會寫出 for 2020，正確是 since 2020｜沒說一段和一點'),
    'why-again': '<<<第 2 筆>>>\n- for 還是 since，看一段還是一點\n    - 出處：p.63\n    - 為什麼：重寫過的說明。\n    - 選項：for;;since\n    - They stayed ==for== three days.\n    - I have been here ==since== Monday.\n<<<必學清單>>>\n' + /<<<必學清單>>>\n([\s\S]*?)\n\n<<<筆記>>>/.exec(REPLIES.why)![1],
    'words-again': '<<<新增>>>\n## 說一件事持續多久\nlook after｜phr.｜照顧\n例句：I look after my dog. 我照顧我的狗。\n拼字：我每天照顧弟弟。I ==look after== my brother every day.',
    'counter-again': 'W1｜找不到',
  };
  const { asked, done } = run(input, script);
  assert.deepEqual(steps(asked), ['copy', 'why', 'words', 'counter', 'counter-questions', 'why-again', 'words-again', 'counter-again']);
  assert.deepEqual(asked[5].messages.map(({ role }) => role), ['user', 'assistant', 'user']);
  const why = promptOf(asked, 'why-again');
  assert.match(why, /第 2 筆　for 還是 since，看一段還是一點\n- [^\n]*They stayed ==during== three days/);
  assert.match(why, /推錯；照著推會寫出 for 2020/);
  assert.match(why, /第 2 項「p\.63｜for 和 since 的差別」，必學清單裡沒有/);
  assert.doesNotMatch(why, /第 1 筆　/);
  assert.match(promptOf(asked, 'words-again'), /另外抄的單字表有「look after｜phr\.｜照顧」，單字卡沒有/);
  assert.match(promptOf(asked, 'counter-again'), /W1　for 還是 since[^\n]*\n為什麼：重寫過的說明。\n/);
  assert.deepEqual(done.notices, []);
  assert.match(done.pieces[1].body, /重寫過的說明/);
  assert.match(done.pieces[0].body, /## 說一件事持續多久\n[\s\S]*look after｜phr\. 照顧[\s\S]*## 說過去/);
});

void test('退回還錯的：說明又被推翻的那一筆不出，其他照留，寫在草稿最上面；說不確定的留著', async t => {
  const input = await inputOf(t);
  const wrong = 'W2｜推錯｜照著推會寫出 for 2020，正確是 since 2020｜沒說一段和一點';
  const again = '<<<第 2 筆>>>\n- for 還是 since，看一段還是一點\n    - 出處：p.63\n    - 為什麼：還是錯的說明。\n    - 選項：for;;since\n    - They stayed ==for== three days.\n    - I have been here ==since== Monday.';
  const base = { ...REPLIES, counter: REPLIES.counter.replace('W2｜找不到', wrong), 'why-again': again };
  const { done } = run(input, { ...base, 'counter-again': wrong.replace('W2', 'W1') });
  assert.doesNotMatch(done.pieces[1].body, /^- for 還是/m);
  assert.match(done.pieces[1].body, /^> \[!warning\] 還沒處理好的\n> - 「for 還是 since，看一段還是一點」這一筆拿掉了，它的說明是錯的。[^\n]*for 2020[^\n]*\n\n> \[!note\]/);
  assert.match(done.pieces[1].body, /^- 用 have 加過去分詞/m);
  const unsure = run(input, { ...base, 'counter-again': wrong.replace('W2', 'W1') + '（不確定）' }).done;
  assert.match(unsure.pieces[1].body, /^- for 還是/m);
  assert.match(unsure.notices[0], /說明可能有錯/);
  // 沒有重交那一筆：第一次就被推翻的一樣不出。
  assert.doesNotMatch(run(input, { ...base, 'why-again': '<<<沒有要改的>>>' }).done.pieces[1].body, /^- for 還是/m);
});

void test('反例：題目標不確定的不退回；第二次只看說明被推翻的與新增的，只改題目的不再看', async t => {
  const input = await inputOf(t), questions = (to: string): string => REPLIES['counter-questions'].replace('Q1｜have lived｜沒有', to);
  const unsure = run(input, { ...REPLIES, 'counter-questions': questions('Q1｜have lived｜也說得通：am living（不確定）') });
  assert.deepEqual([steps(unsure.asked), unsure.done.notices], [['copy', 'why', 'words', 'counter', 'counter-questions'], []]);
  // 不確定的只放過「別的答案」；它自己寫出來的答案不一樣，照樣退回。
  const other = nextLesson(input, { ...REPLIES, 'counter-questions': questions('Q1｜live｜沒有｜不確定') });
  assert.equal(other.kind === 'ask' && other.step, 'why-again');

  const first = '<<<第 1 筆>>>\n- 用 have 加過去分詞，說從以前到現在\n    - 出處：p.62\n    - 為什麼：從以前開始，到現在還是這樣。\n    - 打字：I ==have lived== here for ten years. (live)\n';
  const second = '<<<第 2 筆>>>\n- 換了名稱的 for 和 since\n    - 出處：p.63\n    - 為什麼：重寫過的說明。\n    - 選項：for;;since\n    - They stayed ==for== three days.\n    - I have been here ==since== Monday.\n';
  const added = '<<<新增>>>\n## 說過去某個時候的事\n- 新補的一筆\n    - 出處：p.60\n    - 為什麼：沒看過的說明。\n    - 打字：We ==went== home last night. (go)\n';
  const counter = REPLIES.counter.replace('W2｜找不到', 'W2｜推錯｜照著推會寫出 for 2020，正確是 since 2020');
  const { asked } = run(input, { ...REPLIES, counter, 'counter-questions': questions('Q1｜have lived｜也說得通：have stayed'), 'why-again': first + second + added, 'counter-again': 'W1｜找不到\nW2｜找不到' });
  const again = promptOf(asked, 'counter-again');
  assert.deepEqual(again.match(/^W\d+　.*$/gm), ['W1　換了名稱的 for 和 since', 'W2　新補的一筆']);
});

void test('抄或反例做不成也做得完，最上面寫這一項沒有檢查；少了要的那一段會說是哪一步', async t => {
  const input = await inputOf(t);
  const { asked, done } = run(input, { ...REPLIES, copy: null, counter: null, 'counter-questions': null });
  assert.deepEqual(steps(asked), ['copy', 'why', 'words', 'counter', 'counter-questions']);
  assert.doesNotMatch(promptOf(asked, 'why'), /教材列出的項目/);
  assert.deepEqual(done.notices, ['文法項目有沒有漏，這一項沒有檢查', '說明有沒有反例，這一項沒有檢查', '題目有沒有別的答案，這一項沒有檢查', '單字有沒有漏，這一項沒有檢查', '題目有沒有別的答案，這一項沒有檢查']);
  const unread = nextLesson(input, { copy: null, why: '我先說明一下' });
  assert.deepEqual([unread.kind, unread.kind === 'unread' && unread.step], ['unread', 'why']);
});

void test('同樣的回覆重算，一字不差：中斷在哪一步都接得回來', async t => {
  const input = await inputOf(t);
  assert.deepEqual(run(input, REPLIES), run(input, REPLIES));
  assert.deepEqual(run(input, Object.fromEntries(Object.entries(REPLIES).map(([step, text]) => [step, '```markdown\n' + text + '\n```']))).done, run(input, REPLIES).done);
});
