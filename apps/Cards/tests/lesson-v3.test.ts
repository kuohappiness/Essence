// v3 平行製卡管線（staged 與 direct 雙策略）假 AI 全路徑單元測試（plans/lesson-v3-parallel.md §七 Step 2、Step 3）。
// 覆蓋規劃指定的 9 種場景與核心零模型名稱不變量。
import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { checkNotes, checkWords, nextLessonDirect, nextLessonStaged, planNotes, readWords, ruleText } from '../src/core/ai/index.ts';
import type { LessonV3Glue, LessonV3Input, StepTask, StrategyNext, StrategyOptions, StrategyReplies } from '../src/core/ai/index.ts';
import { parseDeck } from '../src/core/deck/index.ts';
import { createState } from '../src/state/index.ts';
import { CARRIED_DECK, KNOWN_POINTS, SAMPLE_FORM } from './helpers/lesson-samples.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';

const CARDS_ROOT = join(import.meta.dirname, '..');
const readRule = (rel: string): string => ruleText(readFileSync(join(CARDS_ROOT, 'docs', 'card-rules', 'next', rel), 'utf8'), { path: rel, marker: true });

const V2_RULES = {
  why: readRule('v2/why.md'),
  english: readRule('v2/english.md'),
  words: readRule('v2/words.md'),
  counter: readRule('v2/counter.md'),
};

const V3_GLUE: LessonV3Glue = {
  ingestIndex: readRule('v3/ingest-index.md'),
  ingestContent: readRule('v3/ingest-content.md'),
  skeleton: readRule('v3/skeleton.md'),
  counterSkeleton: readRule('v3/counter-skeleton.md'),
  fillGrammar: readRule('v3/fill-grammar.md'),
  qaGrammar: readRule('v3/qa-grammar.md'),
  direct: readRule('v3/direct.md'),
};

async function makeInput(t: TestContext, options?: StrategyOptions, pick = true): Promise<LessonV3Input> {
  const state = createState({
    files: createMemoryFiles(CARRIED_DECK).files,
    device: 'PC-2c9e',
    build: '0.8.0+1a2b3c4',
    delay: 1,
    fillIds: false,
    now: () => Date.parse('2027-02-01T10:00:00+08:00'),
    offset: () => 480,
  });
  t.after(() => state.close());
  await state.ready();
  return {
    form: { ...SAMPLE_FORM, pick },
    subject: { subject: '英文', r3: true, core: true },
    known: KNOWN_POINTS,
    rules: V2_RULES,
    glue: V3_GLUE,
    options,
    preview: (path, text) => state.preview(path, text),
  };
}

type StrategyFn = (input: LessonV3Input, replies: StrategyReplies) => StrategyNext;

function runStrategy(fn: StrategyFn, input: LessonV3Input, script: StrategyReplies): {
  batches: StepTask[][];
  asked: StepTask[];
  done: Extract<StrategyNext, { kind: 'done' }>;
} {
  const batches: StepTask[][] = [];
  const asked: StepTask[] = [];
  const replies: Record<string, string | null | undefined> = {};
  for (let guard = 0; guard < 30; guard++) {
    const next = fn(input, replies);
    if (next.kind === 'done') return { batches, asked, done: next };
    assert.equal(next.kind, 'run', next.kind === 'unread' ? `unread(${next.stepId}): ${next.message}` : '');
    batches.push(next.tasks);
    for (const task of next.tasks) {
      asked.push(task);
      assert.ok(task.id in script, `未準備步驟 ${task.id} 的回覆：\n${task.messages.at(-1)!.text}`);
      replies[task.id] = script[task.id];
    }
  }
  throw Error('策略迴圈超過上限');
}

function assertFormat2Clean(input: LessonV3Input, done: Extract<StrategyNext, { kind: 'done' }>): ReturnType<typeof planNotes> {
  let n = 0;
  const draft = planNotes(
    done.pieces,
    input.form,
    input.subject,
    input.known,
    () => 'v' + String(n++).padStart(5, '0'),
    new Set(),
    '2027-02-01',
    null,
    done.checklist,
  );
  assert.equal(draft.decks.length, 2);
  assert.deepEqual(draft.waiting, []);
  for (const { path, text } of draft.decks) {
    const parsed = parseDeck(text);
    assert.equal(parsed.props.format, 2);
    assert.deepEqual(checkNotes(text, input.preview(path, text)), []);
  }
  return draft;
}

const taskById = (asked: readonly StepTask[], id: string): StepTask => {
  const found = asked.find(each => each.id === id);
  assert.ok(found, `找不到步驟 ${id}（實際執行：${asked.map(each => each.id).join('、')}）`);
  return found;
};

const SAMPLE_SKELETON = `<<<必學清單>>>
p.62｜說得出從以前到現在的事｜用 have 加過去分詞，說從以前到現在
p.63｜分得出 for 和 since｜for 還是 since，看一段還是一點
p.60｜說過去的事｜沿用：r4j7bw 過去的事用過去式

<<<骨架>>>
> [!note] 給家長的備註
> - 可能印錯：p.63 的 two year

## 說一件事持續多久

- 用 have 加過去分詞，說從以前到現在
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 什麼時候不適用：說的是過去的某個時候。
    - 容易搞混：r4j7bw 過去的事用過去式
    - 題型：打字
    - 必考面向：肯定、否定、問句

- for 還是 since，看一段還是一點
    - 出處：p.63
    - 為什麼：for 後面是一段時間，since 後面是開始的那一點。
    - 題型：選項：for;;since
    - 必考面向：各兩題

## 說過去某個時候的事

- 沿用：r4j7bw 過去的事用過去式
    - 出處：p.60
    - 題型：打字
    - 必考面向：有明確過去時間副詞

## 以後再做

- have been to 和 have gone to`;

const SAMPLE_FILL_GRAMMAR_1 = `<<<筆記>>>
## 說一件事持續多久

- 用 have 加過去分詞，說從以前到現在
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 什麼時候不適用：說的是過去的某個時候。
    - 容易搞混：r4j7bw 過去的事用過去式
    - 打字：I ==have lived== here since 2020. (live)
        - 詳解：since 2020 是從那時到現在
    - 打字：It is too bright. Please ==turn off the light==. (turn off, the light)
        - 詳解：祈使句用原形

- for 還是 since，看一段還是一點
    - 出處：p.63
    - 為什麼：for 後面是一段時間，since 後面是開始的那一點。
    - 選項：for;;since
    - They stayed ==for== three days.
    - I have been here ==since== Monday.

- 時間可以放最前面
    - 出處：p.63
    - 排序：昨天我去了公園。==I went== ==to the park== ==yesterday==.
        - 另一種排法：==yesterday==, ==I went== ==to the park==.`;

const SAMPLE_FILL_GRAMMAR_2 = `<<<筆記>>>
## 說過去某個時候的事

- 沿用：r4j7bw 過去的事用過去式
    - 出處：p.60
    - 打字：We ==moved== here in 2015. (move)
        - 詳解：in 2015 是過去的一個時候`;

const SAMPLE_FILL_WORDS = `<<<單字>>>
## 說一件事持續多久
fly｜v.｜飛
例句：I like to fly in a plane. 我喜歡搭飛機。
拼字：Birds can ==fly== high.
過去式：The bird saw me and ==flew== away.
詳解：看到 saw，是過去的事

look after｜phr.｜照顧
例句：I look after my dog. 我照顧我的狗。
拼字：我每天照顧弟弟。I ==look after== my brother every day.

## 說過去某個時候的事
quit｜v.｜停止｜沿用 b7k4mc
例句：She quit the team last year. 她去年退隊了。
拼字：Don't ==quit== the game.

<<<以後再做>>>
flight｜n.｜班機

<<<備註>>>
無`;

const SAMPLE_QA_ALL_OK = 'Q1｜have lived｜無\nQ2｜turn off the light｜無\nQ3｜for｜無\nQ4｜since｜無\nQ5｜moved｜無';

const SAMPLE_DIRECT_REPLY = `<<<必學清單>>>
p.62｜說得出從以前到現在的事｜用 have 加過去分詞，說從以前到現在

<<<筆記>>>
## 說一件事持續多久

- 用 have 加過去分詞，說從以前到現在
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 打字：I ==have lived== here since 2020. (live)
        - 詳解：since 2020 是從那時到現在

${SAMPLE_FILL_WORDS}`;

void test('核心模組零模型名稱：src/core/ai/ v3 檔案不得寫死模型 ID 或廠商名', () => {
  const banned = /\b(?:claude|sonnet|haiku|fable|opus|gemini|gpt|codex|anthropic|openai|google|openrouter)\b/i;
  for (const name of ['strategy.ts', 'rule-sections.ts', 'lesson-v3.ts', 'lesson-direct.ts']) {
    const src = readFileSync(join(CARDS_ROOT, 'src', 'core', 'ai', name), 'utf8');
    assert.doesNotMatch(src, banned, `${name} 不得包含模型或廠商名稱`);
  }
});

void test('場景 ①：長 PDF 正常跑完（平行轉錄＋骨架＋反例＋平行填題＋文法盲解，後續不重附 PDF）', async t => {
  const input = await makeInput(t, { materialPages: 14 });
  const indexReply = [
    '<<<頁次索引>>>',
    '1｜p.158｜教學與例題｜單字表',
    '2｜p.159｜教學與例題｜課文對話',
    '3｜p.160｜純測驗題｜隨堂練習',
    '4｜p.161｜教學與例題｜現在完成式句型',
    '5｜p.162｜教學與例題｜for 與 since 比較',
    '6｜p.163｜純測驗題｜文法練習',
    '7｜p.164｜純測驗題｜閱讀測驗',
    '8｜p.165｜教學與例題｜過去式對照',
    '9｜p.166｜教學與例題｜課文解析',
    '10｜p.167｜純測驗題｜評量',
    '11｜p.168｜純測驗題｜評量',
    '12｜p.169｜純測驗題｜評量',
    '13｜p.170｜純測驗題｜解答',
    '14｜p.171｜純測驗題｜解答',
  ].join('\n');

  const content1 = `<<<教學內容>>>
=== PDF第1頁（p.158） ===
單字表：fly, look after, quit
=== PDF第2頁（p.159） ===
對話課文
=== PDF第4頁（p.161） ===
[框] 現在完成式：have / has + 過去分詞

<<<字詞清單>>>
fly｜v.｜飛
look after｜phr.｜照顧
quit｜v.｜停止`;

  const content2 = `<<<教學內容>>>
=== PDF第5頁（p.162） ===
[框] for 與 since 的差別
=== PDF第8頁（p.165） ===
過去式回顧
=== PDF第9頁（p.166） ===
課文重點解析

<<<字詞清單>>>
無`;

  const { batches, asked, done } = runStrategy(nextLessonStaged, input, {
    'ingest-index': indexReply,
    'ingest-content-1': content1,
    'ingest-content-2': content2,
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜找不到',
    'fill-words': SAMPLE_FILL_WORDS,
    'fill-grammar-1': SAMPLE_FILL_GRAMMAR_1,
    'fill-grammar-2': SAMPLE_FILL_GRAMMAR_2,
    'qa-grammar': SAMPLE_QA_ALL_OK,
  });

  // 驗證批次結構與平行執行：ingest-content 2 批平行、fill 3 任務平行。
  assert.deepEqual(batches.map(batch => batch.map(({ id }) => id)), [
    ['ingest-index'],
    ['ingest-content-1', 'ingest-content-2'],
    ['skeleton'],
    ['counter-skeleton-1'],
    ['fill-words', 'fill-grammar-1', 'fill-grammar-2'],
    ['qa-grammar'],
  ]);

  // 只有 ingest 階段附原始 PDF；skeleton 以後全程 attachMaterial = false。
  for (const task of asked) {
    assert.equal(task.attachMaterial, task.id.startsWith('ingest-'), `${task.id} attachMaterial 應為 ${String(task.id.startsWith('ingest-'))}`);
  }
  // qa-grammar 嚴格只送文法打字與點選題：不含單字題（Birds can）、不含排序題、不含「猜不猜得到」。
  const qaPrompt = taskById(asked, 'qa-grammar').messages[0].text;
  assert.match(qaPrompt, /Q1　I ＿＿ here since 2020\. \(live\)（空格 2 個字）/);
  assert.match(qaPrompt, /Q3　They stayed ＿＿ three days\.（選一個：for、since）/);
  assert.doesNotMatch(qaPrompt, /Birds can|look after|昨天我去了公園|猜不猜得到/);

  assert.deepEqual(done.notices, []);
  const draft = assertFormat2Clean(input, done);
  assert.deepEqual(draft.decks.map(({ base }) => base), ['國二上英文 U9 單字', '國二上英文 U9 文法']);
  assert.deepEqual(checkWords(readWords(SAMPLE_FILL_WORDS.split('<<<單字>>>')[1].split('<<<以後再做>>>')[0]).words), []);
});

void test('場景 ②：ingest 缺頁自動補抽並合併進轉錄內容與字詞清單', async t => {
  const input = await makeInput(t, { materialPages: 12 });
  const indexReply = [
    '<<<頁次索引>>>',
    '1｜p.170｜教學與例題｜單字表',
    '2｜p.171｜教學與例題｜文法',
    '3｜p.172｜純測驗題｜練習',
    '4｜p.173｜教學與例題｜課文解析',
    ...Array.from({ length: 8 }, (_, i) => `${String(i + 5)}｜p.${String(i + 174)}｜純測驗題｜考卷`),
  ].join('\n');

  // 故意漏掉 PDF 第 4 頁（p.173）
  const contentIncomplete = `<<<教學內容>>>
=== PDF第1頁（p.170） ===
單字表：fly, quit
=== PDF第2頁（p.171） ===
現在完成式

<<<字詞清單>>>
fly｜v.｜飛
quit｜v.｜停止`;

  const missingReply = `<<<教學內容>>>
=== PDF第4頁（p.173） ===
課文解析：look after 照顧

<<<字詞清單>>>
look after｜phr.｜照顧`;

  const { asked, done } = runStrategy(nextLessonStaged, input, {
    'ingest-index': indexReply,
    'ingest-content-1': contentIncomplete,
    'ingest-missing': missingReply,
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜找不到',
    'fill-words': SAMPLE_FILL_WORDS,
    'fill-grammar-1': SAMPLE_FILL_GRAMMAR_1,
    'fill-grammar-2': SAMPLE_FILL_GRAMMAR_2,
    'qa-grammar': SAMPLE_QA_ALL_OK,
  });

  const missingTask = taskById(asked, 'ingest-missing');
  assert.equal(missingTask.role, 'ingest');
  assert.equal(missingTask.attachMaterial, true);
  assert.match(missingTask.messages[0].text, /PDF 第 4 頁（p\.173，教學與例題）/);
  assert.match(taskById(asked, 'skeleton').messages[0].text, /課文解析：look after 照顧/);
  assert.match(taskById(asked, 'fill-words').messages[0].text, /look after｜phr\.｜照顧/);
  assert.deepEqual(done.notices, []);
  assertFormat2Clean(input, done);
});

void test('場景 ③：純文字、skipIngest 或 ≤10 頁短來源皆自動跳過階段 1', async t => {
  const baseScript: StrategyReplies = {
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜找不到',
    'fill-words': SAMPLE_FILL_WORDS,
    'fill-grammar-1': SAMPLE_FILL_GRAMMAR_1,
    'fill-grammar-2': SAMPLE_FILL_GRAMMAR_2,
    'qa-grammar': SAMPLE_QA_ALL_OK,
  };

  // 3a. 純文字 sourceText：跳過 ingest，skeleton 不附檔、文字嵌在提示中。
  const textInput = await makeInput(t, { sourceText: '純文字教材：現在完成式與 for/since' });
  const textRun = runStrategy(nextLessonStaged, textInput, baseScript);
  assert.equal(textRun.asked[0].id, 'skeleton');
  assert.equal(textRun.asked[0].attachMaterial, false);
  assert.match(textRun.asked[0].messages[0].text, /純文字教材：現在完成式與 for\/since/);
  assertFormat2Clean(textInput, textRun.done);

  // 3b. skipIngest: true（即使 36 頁）：跳過 ingest，skeleton 與 fill 附原 PDF。
  const skipInput = await makeInput(t, { skipIngest: true, materialPages: 36 });
  const skipRun = runStrategy(nextLessonStaged, skipInput, baseScript);
  assert.equal(skipRun.asked[0].id, 'skeleton');
  assert.equal(skipRun.asked[0].attachMaterial, true);
  assert.equal(taskById(skipRun.asked, 'fill-words').attachMaterial, true);

  // 3c. 短視覺來源（≤ 10 頁）：自動跳過 ingest。
  const shortInput = await makeInput(t, { materialPages: 8 });
  const shortRun = runStrategy(nextLessonStaged, shortInput, baseScript);
  assert.equal(shortRun.asked[0].id, 'skeleton');
  assert.equal(shortRun.asked[0].attachMaterial, true);
});

void test('場景 ④：骨架反例第 1 輪推翻 → 修補 → 第 2 輪只重驗被推翻筆（不重驗已通過筆）', async t => {
  const input = await makeInput(t, { sourceText: '教材純文字' });
  const fix1Reply = `<<<第 2 筆>>>
- for 還是 since，看一段還是一點
    - 出處：p.63
    - 為什麼：since 後面是開始的那一點（如 2020、last Monday），for 後面是持續多長的一段時間（如 three days）。
    - 題型：選項：for;;since
    - 必考面向：各兩題`;

  const { asked, done } = runStrategy(nextLessonStaged, input, {
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜推錯｜照著推會寫出 for 2020｜沒有點明數字年份屬於起點',
    'skeleton-fix-1': fix1Reply,
    'counter-skeleton-2': 'W1｜找不到',
    'fill-words': SAMPLE_FILL_WORDS,
    'fill-grammar-1': SAMPLE_FILL_GRAMMAR_1.replace('for 後面是一段時間，since 後面是開始的那一點。', 'since 後面是開始的那一點（如 2020、last Monday），for 後面是持續多長的一段時間（如 three days）。'),
    'fill-grammar-2': SAMPLE_FILL_GRAMMAR_2,
    'qa-grammar': SAMPLE_QA_ALL_OK,
  });

  const fixTask = taskById(asked, 'skeleton-fix-1');
  assert.equal(fixTask.role, 'core');
  assert.match(fixTask.messages[0].text, /第 2 筆　for 還是 since/);
  assert.doesNotMatch(fixTask.messages[0].text, /第 1 筆/);

  // 關鍵斷言：counter-skeleton-2 精準只驗被推翻並修補的第 2 筆，絕不重驗第 1 筆！
  const recheckPayload = taskById(asked, 'counter-skeleton-2').messages[0].text.split('## 要檢查的')[1] ?? '';
  assert.match(recheckPayload, /W1　for 還是 since/);
  assert.match(recheckPayload, /since 後面是開始的那一點（如 2020/);
  assert.doesNotMatch(recheckPayload, /用 have 加過去分詞|W2/);

  // 確認修補後的說明流進 Stage 4 鎖死骨架，且最終無警語。
  assert.match(taskById(asked, 'fill-grammar-1').messages[0].text, /如 2020、last Monday/);
  assert.deepEqual(done.notices, []);
  assertFormat2Clean(input, done);
});

void test('場景 ⑤：骨架第 2 輪仍推翻才丟棄並寫警語（且不送進填題）；不確定不退回不丟棄', async t => {
  const input = await makeInput(t, { sourceText: '教材純文字' });
  const badFix = `<<<第 2 筆>>>
- for 還是 since，看一段還是一點
    - 出處：p.63
    - 為什麼：仍舊寫錯的說明。
    - 題型：選項：for;;since
    - 必考面向：各兩題`;

  const fill1WithoutSecond = `<<<筆記>>>
## 說一件事持續多久

- 用 have 加過去分詞，說從以前到現在
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 什麼時候不適用：說的是過去的某個時候。
    - 容易搞混：r4j7bw 過去的事用過去式
    - 打字：I ==have lived== here since 2020. (live)
        - 詳解：since 2020 是從那時到現在`;

  const { asked, done } = runStrategy(nextLessonStaged, input, {
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜推錯｜照著推會寫出 for 2020｜說法太粗',
    'skeleton-fix-1': badFix,
    'counter-skeleton-2': 'W1｜推錯｜還是會寫出 for 2020｜修完仍漏條件',
    'skeleton-fix-2': badFix,
    'counter-skeleton-3': 'W1｜推錯｜第 2 輪後仍推錯｜依然錯誤',
    'fill-words': SAMPLE_FILL_WORDS,
    'fill-grammar-1': fill1WithoutSecond,
    'fill-grammar-2': SAMPLE_FILL_GRAMMAR_2,
    'qa-grammar': 'Q1｜have lived｜無\nQ2｜moved｜無',
  });

  // 經歷兩輪修補＋三次反例檢查。
  assert.ok(asked.some(({ id }) => id === 'skeleton-fix-1'));
  assert.ok(asked.some(({ id }) => id === 'skeleton-fix-2'));
  assert.ok(asked.some(({ id }) => id === 'counter-skeleton-3'));
  // 第 2 筆在 Stage 4 前就被剔除，不浪費 bulk token 填題（只看任務資料的鎖死骨架段，排除 english.md 範例）。
  const fill1Skeleton = taskById(asked, 'fill-grammar-1').messages[0].text.split('### 本批已驗證通過的鎖死骨架')[1] ?? '';
  assert.doesNotMatch(fill1Skeleton, /for 還是 since/);
  assert.doesNotMatch(done.pieces[1].body, /^- for 還是 since/m);
  assert.match(done.pieces[1].body, /^> \[!warning\] 還沒處理好的\n> - 「for 還是 since，看一段還是一點」這一筆拿掉了，經兩輪修補後說明仍被推翻。/);
  assertFormat2Clean(input, done);

  // 補充驗證：標註「不確定」不觸發修補、不丟棄，只記頂端提醒。
  const unsureRun = runStrategy(nextLessonStaged, input, {
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜推錯｜不太確定是不是例外｜說法較簡略（不確定）',
    'fill-words': SAMPLE_FILL_WORDS,
    'fill-grammar-1': SAMPLE_FILL_GRAMMAR_1,
    'fill-grammar-2': SAMPLE_FILL_GRAMMAR_2,
    'qa-grammar': SAMPLE_QA_ALL_OK,
  });
  assert.ok(!unsureRun.asked.some(({ id }) => id === 'skeleton-fix-1'));
  assert.match(unsureRun.done.pieces[1].body, /^- for 還是 since/m);
  assert.ok(unsureRun.done.notices.some(line => line.includes('不確定')));
});

void test('場景 ⑥：單字漏字只補漏字（不重做整篇單字表）', async t => {
  const input = await makeInput(t, { materialPages: 12 });
  const indexReply = [
    '<<<頁次索引>>>',
    '1｜p.158｜教學與例題｜單字表',
    ...Array.from({ length: 11 }, (_, i) => `${String(i + 2)}｜p.${String(i + 159)}｜純測驗題｜考卷`),
  ].join('\n');
  const contentReply = `<<<教學內容>>>
=== PDF第1頁（p.158） ===
單字：fly, look after, quit

<<<字詞清單>>>
fly｜v.｜飛
look after｜phr.｜照顧
quit｜v.｜停止`;

  // Stage 4 fill-words 故意漏掉 look after
  const wordsMissingOne = SAMPLE_FILL_WORDS.replace(/\n\nlook after[\s\S]*?(?=\n\n## )/, '');
  const wordsPatchReply = `<<<新增>>>
## 說一件事持續多久
look after｜phr.｜照顧
例句：I look after my dog. 我照顧我的狗。
拼字：我每天照顧弟弟。I ==look after== my brother every day.`;

  const { asked, done } = runStrategy(nextLessonStaged, input, {
    'ingest-index': indexReply,
    'ingest-content-1': contentReply,
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜找不到',
    'fill-words': wordsMissingOne,
    'fill-grammar-1': SAMPLE_FILL_GRAMMAR_1,
    'fill-grammar-2': SAMPLE_FILL_GRAMMAR_2,
    'fill-words-patch': wordsPatchReply,
    'qa-grammar': SAMPLE_QA_ALL_OK,
  });

  const patchTask = taskById(asked, 'fill-words-patch');
  assert.equal(patchTask.role, 'bulk');
  assert.match(patchTask.messages[0].text, /look after｜phr\.｜照顧/);
  assert.doesNotMatch(patchTask.messages[0].text, /fly｜v\.｜飛/);
  assert.deepEqual(done.notices, []);
  assert.match(done.pieces[0].body, /## 說一件事持續多久\n[\s\S]*look after｜phr\. 照顧[\s\S]*## 說過去/);
  assertFormat2Clean(input, done);
});

void test('場景 ⑦：文法 Q「同目標並收」由程式直接補 ==原答案 | 另一答案==，不呼叫 AI 重寫', async t => {
  const input = await makeInput(t, { sourceText: '教材純文字' });
  const { asked, done } = runStrategy(nextLessonStaged, input, {
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜找不到',
    'fill-words': SAMPLE_FILL_WORDS,
    'fill-grammar-1': SAMPLE_FILL_GRAMMAR_1,
    'fill-grammar-2': SAMPLE_FILL_GRAMMAR_2,
    'qa-grammar': [
      'Q1｜have lived｜無',
      'Q2｜turn off the light｜同目標並收：turn the light off',
      'Q3｜for｜無',
      'Q4｜since｜無',
      'Q5｜moved｜無',
    ].join('\n'),
  });

  // 不應觸發 qa-grammar-patch！
  assert.ok(!asked.some(({ id }) => id === 'qa-grammar-patch'));
  assert.match(done.pieces[1].body, /Please ==turn off the light \| turn the light off==\. \(turn off, the light\)/);
  assert.deepEqual(done.notices, []);
  assertFormat2Clean(input, done);
});

void test('場景 ⑧：文法 Q「漏線索」只外科修補單題，不重寫整筆其他題目、不重吐必學清單', async t => {
  const input = await makeInput(t, { sourceText: '教材純文字' });
  const fill1Loose = SAMPLE_FILL_GRAMMAR_1.replace(
    'I ==have lived== here since 2020. (live)',
    'I ==have lived== here. (live)',
  );
  const patchReply = `<<<Q1>>>
- 打字：I ==have lived== here since 2020. (live)
    - 詳解：since 2020 鎖定從過去持續到現在，用現在完成式`;

  const { asked, done } = runStrategy(nextLessonStaged, input, {
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜找不到',
    'fill-words': SAMPLE_FILL_WORDS,
    'fill-grammar-1': fill1Loose,
    'fill-grammar-2': SAMPLE_FILL_GRAMMAR_2,
    'qa-grammar': [
      'Q1｜lived｜漏線索：lived 與 live 都通，句子少了從過去到現在的時間線索',
      'Q2｜turn off the light｜無',
      'Q3｜for｜無',
      'Q4｜since｜無',
      'Q5｜moved｜無',
    ].join('\n'),
    'qa-grammar-patch': patchReply,
  });

  const patchTask = taskById(asked, 'qa-grammar-patch');
  assert.equal(patchTask.role, 'bulk');
  assert.match(patchTask.messages[0].text, /### Q1（所屬知識點：用 have 加過去分詞/);
  assert.doesNotMatch(patchTask.messages[0].text, /Q2|turn off the light|<<<必學清單>>>/);

  // 驗證只換掉 Q1 與其詳解，同筆的 Q2 原封不動。
  assert.match(done.pieces[1].body, /I ==have lived== here since 2020\. \(live\)\n {8}- 詳解：since 2020 鎖定從過去持續到現在/);
  assert.match(done.pieces[1].body, /It is too bright\. Please ==turn off the light==\. \(turn off, the light\)/);
  assert.deepEqual(done.notices, []);
  assertFormat2Clean(input, done);
});

void test('場景 ⑨：direct 策略 2 步直出＋單筆修補，以及 staged／direct 中途斷點精準續接', async t => {
  // 9a. direct 策略：direct-make → counter-w → direct-fix → counter-w-2
  const directInput = await makeInput(t, { sourceText: '純文字教材' });
  const directRun = runStrategy(nextLessonDirect, directInput, {
    'direct-make': SAMPLE_DIRECT_REPLY,
    'counter-w': 'W1｜推錯｜照著推會誤用過去式｜未寫明例外',
    'direct-fix': `<<<第 1 筆>>>
- 用 have 加過去分詞，說從以前到現在
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 什麼時候不適用：明確過去時間用過去式。
    - 打字：I ==have lived== here since 2020. (live)
        - 詳解：since 2020 是從那時到現在`,
    'counter-w-2': 'W1｜找不到',
  });
  assert.deepEqual(directRun.asked.map(({ id, role }) => [id, role]), [
    ['direct-make', 'core'],
    ['counter-w', 'counter'],
    ['direct-fix', 'core'],
    ['counter-w-2', 'counter'],
  ]);
  assert.match(directRun.done.pieces[1].body, /什麼時候不適用：明確過去時間用過去式/);
  assert.deepEqual(directRun.done.notices, []);
  assertFormat2Clean(directInput, directRun.done);

  // 9b. 中途斷點續接：階段 4 平行三任務已完成其中兩件，重跑只補送缺的那一件，結果與一次跑完一字不差。
  const stagedInput = await makeInput(t, { sourceText: '教材純文字' });
  const fullScript: StrategyReplies = {
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜找不到',
    'fill-words': SAMPLE_FILL_WORDS,
    'fill-grammar-1': SAMPLE_FILL_GRAMMAR_1,
    'fill-grammar-2': SAMPLE_FILL_GRAMMAR_2,
    'qa-grammar': SAMPLE_QA_ALL_OK,
  };
  const oneShot = runStrategy(nextLessonStaged, stagedInput, fullScript).done;

  const partialReplies: Record<string, string | null | undefined> = {
    skeleton: SAMPLE_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜找不到',
    'fill-words': SAMPLE_FILL_WORDS,
    'fill-grammar-1': SAMPLE_FILL_GRAMMAR_1,
  };
  const resumed = nextLessonStaged(stagedInput, partialReplies);
  assert.equal(resumed.kind, 'run');
  assert.deepEqual(resumed.tasks.map(({ id }) => id), ['fill-grammar-2']);

  partialReplies['fill-grammar-2'] = SAMPLE_FILL_GRAMMAR_2;
  const afterFill = nextLessonStaged(stagedInput, partialReplies);
  assert.equal(afterFill.kind, 'run');
  assert.deepEqual(afterFill.tasks.map(({ id }) => id), ['qa-grammar']);

  partialReplies['qa-grammar'] = SAMPLE_QA_ALL_OK;
  const finished = nextLessonStaged(stagedInput, partialReplies);
  assert.deepEqual(finished, oneShot);

  // 9c. 回覆缺必要段落時明確回傳 unread 與 stepId。
  const badReply = nextLessonStaged(stagedInput, { skeleton: '沒有標記的亂寫' });
  assert.deepEqual([badReply.kind, badReply.kind === 'unread' ? badReply.stepId : null], ['unread', 'skeleton']);
});
