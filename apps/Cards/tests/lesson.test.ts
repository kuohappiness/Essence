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
const askOf = (asked: readonly LessonAsk[], step: LessonStep): LessonAsk => asked.find(each => each.step === step)!;
/** 停在哪一步：照 replies 算下一則，要是一個 ask。 */
function nextAsk(input: LessonInput, replies: LessonReplies): LessonAsk {
  const next = nextLesson(input, replies);
  assert.equal(next.kind, 'ask', next.kind === 'unread' ? next.message : next.kind);
  return next;
}
const WRONG = 'W2｜推錯｜照著推會寫出 for 2020，正確是 since 2020｜沒說一段和一點';
const REWRITTEN = '<<<第 2 筆>>>\n- for 還是 since，看一段還是一點\n    - 出處：p.63\n    - 為什麼：重寫過的說明。';

void test('全對：先寫說明、找反例，再寫題目；題目接在每一筆的說明後面，兩篇草稿讀得到、沒有問題', async t => {
  const input = await inputOf(t), { asked, done } = run(input, REPLIES);
  assert.deepEqual(asked.map(({ step, worker, material, optional, after }) => [step, worker, material, optional, after]), [
    ['copy', 'copy', true, true, null], ['why', 'make', true, false, null], ['words', 'words', true, false, null], ['counter', 'counter', false, true, null],
    ['questions', 'make', true, false, 'why'], ['counter-questions', 'questions', false, true, null],
  ]);
  // 寫題目接著想通的那一段對話。
  assert.deepEqual(askOf(asked, 'questions').messages.map(({ role }) => role), ['user', 'assistant', 'user']);
  assert.deepEqual(done.notices, []);
  const notes = done.pieces[1].body;
  assert.ok(notes.includes([
    '- 用 have 加過去分詞，說從以前到現在', '    - 出處：p.62', '    - 為什麼：從以前開始，到現在還是這樣。', '    - 什麼時候不適用：說的是過去的某個時候。', '    - 容易搞混：r4j7bw 過去的事用過去式',
    '    - 打字：I ==have lived== here since 2020. (live)', '        - 詳解：since 2020 是從那時到現在', '',
    '- for 還是 since，看一段還是一點', '    - 出處：p.63', '    - 為什麼：for 後面是一段時間，since 後面是開始的那一點。', '    - 選項：for;;since', '    - They stayed ==for== three days.', '    - I have been here ==since== Monday.', '',
  ].join('\n')), notes);
  assert.match(notes, /- 沿用：r4j7bw 過去的事用過去式\n {4}- 出處：p\.60\n {4}- 打字：We ==moved== here in 2015\. \(move\)\n\n## 以後再做/);
  let n = 0;
  const draft = planNotes(done.pieces, input.form, input.subject, input.known, () => 'n' + String(n++).padStart(5, '2'), new Set(), '2027-02-01', null, done.checklist);
  assert.deepEqual([draft.decks.map(({ base }) => base), draft.waiting], [['國二上英文 U9 單字', '國二上英文 U9 文法'], []]);
  for (const { path, text } of draft.decks) assert.deepEqual(checkNotes(text, input.preview(path, text)), []);
});

void test('任務資料：抄好的項目、學過的、分枝；先只要說明；反例檢查看不到答案，說明和題目分兩次送，排序不送', async t => {
  const input = await inputOf(t), { asked } = run(input, REPLIES);
  assert.match(promptOf(asked, 'why'), /### 教材列出的項目\n\n1\. p\.62｜現在完成式\n2\. p\.63｜for 和 since 的差別\n\n### 學過的知識點\n\n- r4j7bw 過去的事用過去式\n\n## 這一次分兩次交\n\n[^\n]*\*\*先不寫題目\*\*[^\n]*\n$/);
  assert.match(promptOf(asked, 'words'), /### 學過的同一個字\n\n- b7k4mc quit（停止）｜v\. 停止\n\n### 這一課的分枝\n\n- 說一件事持續多久\n- 說過去某個時候的事\n$/);
  const counter = promptOf(asked, 'counter');
  assert.match(counter, /W1　用 have 加過去分詞，說從以前到現在\n為什麼：從以前開始，到現在還是這樣。\n什麼時候不適用：/);
  assert.match(counter, /### 題目\n\n（沒有）/);
  // 寫題目：每一筆的說明照定好的列出來，以後再做的不列。
  const writing = promptOf(asked, 'questions');
  assert.match(writing, /### 第 2 筆\n\n- for 還是 since，看一段還是一點\n {4}- 出處：p\.63\n {4}- 為什麼：for 後面是一段時間/);
  assert.match(writing, /### 第 4 筆\n\n- 沿用：r4j7bw 過去的事用過去式\n {4}- 出處：p\.60\n$/);
  assert.doesNotMatch(writing, /第 5 筆|have been to/);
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

void test('題目只接題目：又寫一次的名稱與說明拿掉，選項那一行用題目那邊的，縮排照那一筆', async t => {
  const input = await inputOf(t);
  // 說明那一份先寫了選項與題目：題目那邊有寫的，用題目那邊的，不出兩次。
  const why = REPLIES.why.replace('    - 為什麼：for 後面是一段時間，since 後面是開始的那一點。\n', '$&    - 選項：since;;for\n    - 先寫的 ==for== 題目.\n        - 詳解：也不要\n');
  const questions = REPLIES.questions.replace('<<<第 2 筆>>>\n', '<<<第 2 筆>>>\n```markdown\n- for 還是 since，看一段還是一點\n    - 為什麼：偷改的說明。\n        - 底下也不要\n').replace('- I have been here ==since== Monday.', '- I have been here ==since== Monday.\n```')
    .replace('<<<第 4 筆>>>\n- 打字：We ==moved== here in 2015. (move)', '<<<第 4 筆>>>\n\t- 打字：We ==moved== here in 2015. (move)\n\t\t- 詳解：in 2015 是過去');
  const { done } = run(input, { ...REPLIES, why, questions });
  const notes = done.pieces[1].body;
  assert.ok(notes.includes('    - 為什麼：for 後面是一段時間，since 後面是開始的那一點。\n    - 選項：for;;since\n    - They stayed ==for== three days.\n    - I have been here ==since== Monday.\n\n- 時間'), notes);
  assert.doesNotMatch(notes, /偷改|底下也不要|since;;for|```|先寫的|也不要/);
  assert.match(notes, /\n {4}- 打字：We ==moved== here in 2015\. \(move\)\n {8}- 詳解：in 2015 是過去\n/);
  assert.deepEqual(done.notices, []);
});

void test('筆記裡有一筆被包進程式碼框：框拿掉，那一筆照樣讀得到', async t => {
  const input = await inputOf(t);
  const why = REPLIES.why.replace('- for 還是 since，看一段還是一點\n', '```markdown\n$&').replace('    - 為什麼：for 後面是一段時間，since 後面是開始的那一點。\n', '$&```\n');
  const { done } = run(input, { ...REPLIES, why });
  assert.deepEqual(done.notices, []);
  assert.match(done.pieces[1].body, /\n- for 還是 since，看一段還是一點\n {4}- 出處：p\.63\n[\s\S]*They stayed ==for==/);
  assert.doesNotMatch(done.pieces[1].body, /```/);
});

void test('說明退回：一則列出被推翻的與漏的，接著原來的對話；改過的再看一次，題目照改好的說明寫', async t => {
  const input = await inputOf(t);
  const script: LessonReplies = {
    ...REPLIES,
    why: REPLIES.why.replace('p.63、項目 2｜分得出 for 和 since｜for 還是 since，看一段還是一點\n', ''),
    counter: REPLIES.counter.replace('W2｜找不到', WRONG),
    'why-again': REWRITTEN + '\n<<<必學清單>>>\n' + /<<<必學清單>>>\n([\s\S]*?)\n\n<<<筆記>>>/.exec(REPLIES.why)![1],
    'counter-again': 'W1｜找不到',
  };
  const { asked, done } = run(input, script);
  assert.deepEqual(steps(asked), ['copy', 'why', 'words', 'counter', 'why-again', 'counter-again', 'questions', 'counter-questions']);
  assert.deepEqual([askOf(asked, 'why-again').after, askOf(asked, 'questions').after], ['why', 'why-again']);
  assert.deepEqual(askOf(asked, 'questions').messages.map(({ role }) => role), ['user', 'assistant', 'user', 'assistant', 'user']);
  const why = promptOf(asked, 'why-again');
  assert.match(why, /第 2 筆　for 還是 since，看一段還是一點\n- 另一位老師照著說明推：推錯；照著推會寫出 for 2020/);
  assert.match(why, /第 2 項「p\.63｜for 和 since 的差別」，必學清單裡沒有/);
  assert.doesNotMatch(why, /第 1 筆　/);
  assert.match(promptOf(asked, 'counter-again'), /^W1　for 還是 since[^\n]*\n為什麼：重寫過的說明。\n/m);
  assert.match(promptOf(asked, 'questions'), /### 第 2 筆\n\n- for 還是 since，看一段還是一點\n {4}- 出處：p\.63\n {4}- 為什麼：重寫過的說明。\n/);
  assert.deepEqual(done.notices, []);
  assert.match(done.pieces[1].body, /- 為什麼：重寫過的說明。\n {4}- 選項：for;;since\n/);
});

void test('說明最多改兩輪：第二輪只看又被推翻的；還錯的那一筆不寫題目、不出；說不確定的留著', async t => {
  const input = await inputOf(t);
  const base: LessonReplies = { ...REPLIES, counter: REPLIES.counter.replace('W2｜找不到', WRONG), 'why-again': REWRITTEN, 'counter-again': WRONG.replace('W2', 'W1') };
  const second = nextAsk(input, base);
  assert.deepEqual([second.step, second.after], ['why-again-2', 'why-again']);
  assert.match(second.messages.at(-1)!.text, /第 2 筆　for 還是 since[\s\S]*推錯/);
  const fixed = run(input, { ...base, 'why-again-2': REWRITTEN.replace('重寫過的', '第二次重寫的'), 'counter-again-2': 'W1｜找不到' });
  assert.deepEqual(steps(fixed.asked).slice(4, 9), ['why-again', 'counter-again', 'why-again-2', 'counter-again-2', 'questions']);
  assert.match(promptOf(fixed.asked, 'counter-again-2'), /^W1　for 還是 since[^\n]*\n為什麼：第二次重寫的說明。$/m);
  assert.deepEqual(fixed.done.notices, []);

  const still = { ...base, 'why-again-2': REWRITTEN, 'counter-again-2': WRONG.replace('W2', 'W1') };
  // 拿掉的那一筆沒有題目送去找別的答案，後面的代號往前移。
  const without2 = { questions: REPLIES.questions.replace(/<<<第 2 筆>>>[\s\S]*?(?=<<<第 3 筆>>>)/, ''), 'counter-questions': 'Q1｜have lived｜沒有\nQ2｜moved｜沒有\nQ3｜fly｜沒有\nQ4｜flew｜沒有\nQ5｜look after｜沒有\nQ6｜quit｜沒有' };
  const { asked, done } = run(input, { ...still, ...without2 });
  assert.doesNotMatch(promptOf(asked, 'questions'), /第 2 筆/);
  assert.doesNotMatch(promptOf(asked, 'counter-questions'), /for、since/);
  assert.doesNotMatch(done.pieces[1].body, /^- for 還是/m);
  assert.match(done.pieces[1].body, /^> \[!warning\] 還沒處理好的\n> - 「for 還是 since，看一段還是一點」這一筆拿掉了，它的說明是錯的。[^\n]*for 2020[^\n]*\n\n> \[!note\]/);
  assert.match(done.pieces[1].body, /^- 用 have 加過去分詞/m);
  const unsure = run(input, { ...still, 'counter-again-2': WRONG.replace('W2', 'W1') + '（不確定）' }).done;
  assert.match(unsure.pieces[1].body, /^- for 還是[\s\S]*They stayed ==for==/m);
  assert.match(unsure.notices[0], /說明可能有錯/);
  // 沒有重交那一筆（它說原本是對的）：不再問第二輪，一樣不出。
  const kept = { ...base, 'why-again': '<<<沒有要改的>>>' };
  assert.equal(nextAsk(input, { ...kept, questions: undefined }).step, 'questions');
  assert.doesNotMatch(run(input, { ...kept, ...without2 }).done.pieces[1].body, /^- for 還是/m);
});

void test('再看一次只看說明被推翻又重寫的與新增的；換了名稱的照代號對', async t => {
  const input = await inputOf(t);
  const first = '<<<第 1 筆>>>\n- 用 have 加過去分詞，說從以前到現在\n    - 出處：p.62\n    - 為什麼：從以前開始，到現在還是這樣，換個說法。\n';
  const second = '<<<第 2 筆>>>\n- 換了名稱的 for 和 since\n    - 出處：p.63\n    - 為什麼：重寫過的說明。\n';
  const added = '<<<新增>>>\n## 說過去某個時候的事\n- 新補的一筆\n    - 出處：p.60\n    - 為什麼：沒看過的說明。\n';
  const counter = REPLIES.counter.replace('W1｜找不到', 'W1｜少見｜還有別的用法').replace('W2｜找不到', 'W2｜推錯｜照著推會寫出 for 2020，正確是 since 2020');
  const again = nextAsk(input, { ...REPLIES, counter, 'why-again': first + second + added });
  assert.equal(again.step, 'counter-again');
  assert.deepEqual(again.messages[0].text.match(/^W\d+　.*$/gm), ['W1　換了名稱的 for 和 since', 'W2　新補的一筆']);
  // 第二輪只看第一輪還被推翻的；改好的那一筆不再看。
  const round2 = { ...REPLIES, counter, 'why-again': first + second + added, 'counter-again': 'W1｜找不到\nW2｜推錯｜照著推會寫錯', 'why-again-2': '<<<第 5 筆>>>\n- 新補的一筆\n    - 出處：p.60\n    - 為什麼：改好的說明。\n' };
  assert.deepEqual(nextAsk(input, round2).messages[0].text.match(/^W\d+　.*$/gm), ['W1　新補的一筆']);
});

void test('題目退回：只列有問題的那幾筆，重交的只換題目、說明不動；單字另外退回', async t => {
  const input = await inputOf(t);
  const script: LessonReplies = {
    ...REPLIES,
    questions: REPLIES.questions.replace('==for== three', '==during== three'),
    words: REPLIES.words.replace(/\n\nlook after[\s\S]*?(?=\n\n## )/, ''),
    // 答案不在選項裡的那一題讀不成題目，不送；單字少了 look after。
    'counter-questions': 'Q1｜have lived｜也說得通：have stayed\nQ2｜since｜沒有\nQ3｜moved｜沒有\nQ4｜fly｜沒有\nQ5｜flew｜沒有\nQ6｜quit｜沒有',
    'questions-again': '<<<第 1 筆>>>\n- 為什麼：偷改的說明。\n- 打字：I ==have lived== here since 2020, and I still live here. (live)\n<<<第 2 筆>>>\n- 選項：for;;since\n- They stayed ==for== three days.\n- I have been here ==since== Monday.',
    'words-again': '<<<新增>>>\n## 說一件事持續多久\nlook after｜phr.｜照顧\n例句：I look after my dog. 我照顧我的狗。\n拼字：我每天照顧弟弟。I ==look after== my brother every day.',
  };
  const { asked, done } = run(input, script);
  assert.deepEqual(steps(asked), ['copy', 'why', 'words', 'counter', 'questions', 'counter-questions', 'questions-again', 'words-again']);
  assert.deepEqual([askOf(asked, 'questions-again').after, askOf(asked, 'words-again').after], ['questions', 'words']);
  assert.equal(askOf(asked, 'questions-again').messages.length, 5);
  const fix = promptOf(asked, 'questions-again');
  assert.match(fix, /^第 1 筆　用 have 加過去分詞[^\n]*\n- 題目「I ＿＿ here since 2020\. \(live\)（空格 2 個字）」另一位老師寫「have lived」，還說也說得通：have stayed$/m);
  assert.match(fix, /^第 2 筆　for 還是 since[^\n]*\n- /m);
  assert.doesNotMatch(fix, /第 3 筆|第 4 筆|必學清單/);
  assert.match(promptOf(asked, 'words-again'), /另外抄的單字表有「look after｜phr\.｜照顧」，單字卡沒有/);
  assert.deepEqual(done.notices, []);
  const notes = done.pieces[1].body;
  assert.match(notes, /- 為什麼：從以前開始，到現在還是這樣。\n[\s\S]*- 打字：I ==have lived== here since 2020, and I still live here\. \(live\)\n\n- for/);
  assert.doesNotMatch(notes, /偷改|during|詳解：since 2020/);
  assert.match(done.pieces[0].body, /## 說一件事持續多久\n[\s\S]*look after｜phr\. 照顧[\s\S]*## 說過去/);
});

void test('抄或反例做不成也做得完，最上面寫這一項沒有檢查；少了要的那一段會說是哪一步', async t => {
  const input = await inputOf(t);
  const { asked, done } = run(input, { ...REPLIES, copy: null, counter: null, 'counter-questions': null });
  assert.deepEqual(steps(asked), ['copy', 'why', 'words', 'counter', 'questions', 'counter-questions']);
  assert.doesNotMatch(promptOf(asked, 'why'), /教材列出的項目/);
  assert.deepEqual(done.notices, ['文法項目有沒有漏，這一項沒有檢查', '說明有沒有反例，這一項沒有檢查', '題目有沒有別的答案，這一項沒有檢查', '單字有沒有漏，這一項沒有檢查', '題目有沒有別的答案，這一項沒有檢查']);
  const unread = nextLesson(input, { copy: null, why: '我先說明一下' });
  assert.deepEqual([unread.kind, unread.kind === 'unread' && unread.step], ['unread', 'why']);
  const noQuestions = nextLesson(input, { ...REPLIES, questions: '我先想一下' });
  assert.deepEqual([noQuestions.kind, noQuestions.kind === 'unread' && noQuestions.step], ['unread', 'questions']);
});

void test('同樣的回覆重算，一字不差：中斷在哪一步都接得回來', async t => {
  const input = await inputOf(t);
  assert.deepEqual(run(input, REPLIES), run(input, REPLIES));
  assert.deepEqual(run(input, Object.fromEntries(Object.entries(REPLIES).map(([step, text]) => [step, '```markdown\n' + text + '\n```']))).done, run(input, REPLIES).done);
});
