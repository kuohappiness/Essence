import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { addToNotes, canDeepen, carriedIds, knownPoints, nextDeepenNotes, notesView } from '../src/core/ai/index.ts';
import type { DeepenNotesDone, DeepenNotesInput, LessonAsk, LessonReplies, LessonStep } from '../src/core/ai/index.ts';
import { parseDeck, previewDeck } from '../src/core/deck/index.ts';

// 新格式的加深流程（tasks/deepen-format-2.md〈6〉）：吃回覆、吐下一步；全對的、退回一次就好的、退回還錯的、單字那一篇。

const rule = (name: string): string => readFileSync(new URL(`../docs/card-rules/next/v2/${name}.md`, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const rules = { why: 'WHY', english: 'ENGLISH', words: 'WORDS', counter: 'COUNTER', deepen: 'DEEPEN' };
const PATH = 'Essence Cards/學業/國二上/英文/國二上英文 U5 文法.md', WORDS_PATH = PATH.replace('文法', '單字');
const head = (more = ''): string => `---\n年級學期: 國二上\n科目: 英文\n單元: U5\n狀態: 啟用\n格式: 2\n${more}需要版本: 0.8.0\n---\n\n`;
const NOTES = `${head()}## 說一件事持續多久

- 從以前到現在都這樣，用 have 加過去分詞 ^k5t2rb
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 打字：I ==have lived== here since 2020. (live)

- for 還是 since，看是一段還是一點 ^w8n3fd
    - 出處：p.63
    - 為什麼：for 後面是一段時間，since 後面是開始的那一點。
    - 選項：for;;since
    - They stayed ==for== three days.
    - I have been here ==since== Monday.

## 以後再做

- have been to 和 have gone to 差在人回來了沒有 ^c4h7mz
`;
const WORD_NOTES = `${head('新卡: 自己背\n')}- fly｜v. 飛 ^b7k4mc
    - 動詞變化：fly / flew / flown
    - 例句：Birds fly south in winter. 鳥兒冬天飛往南方。
    - 拼字：Penguins can't ==fly==.

## 以後再做

- flight（n. 班機） ^cccccc
- light（adj. 輕的） ^dddddd
`;
const GOOD = `<<<加深>>>${/<<<加深>>>([\s\S]*?)<<<備註>>>/.exec(rule('deepen').split('<!-- 以下送給 AI -->')[1])![1]}<<<備註>>>\n無`;
const FINE = 'W1｜找不到\nQ1｜since｜沒有\nQ2｜for｜沒有\nQ3｜gone｜沒有\nQ4｜been｜沒有\nQ5｜gone｜沒有\nQ6｜been｜沒有\nL1｜通';

function setup(text = NOTES, path = PATH, mastery: DeepenNotesInput['mastery'] = { k5t2rb: 'stable', w8n3fd: 'weak' }, adjust = ''): DeepenNotesInput {
  const vault = [{ path: PATH, deck: parseDeck(NOTES) }, { path: WORDS_PATH, deck: parseDeck(WORD_NOTES) }].map(each => each.path === path ? { path, deck: parseDeck(text) } : each);
  return {
    form: { subject: 'english', term: '國二上', unit: 'U5', purpose: '平常複習', supplement: true, adjust, material: '' }, subject: { key: 'english', label: '英文', subject: '英文' } as unknown as DeepenNotesInput['subject'],
    rules, known: knownPoints(vault), preview: (at, draft) => previewDeck(at, parseDeck(draft), vault, () => 0), path, text, mastery, carried: [],
  };
}
/** 照 script 一步一步回，直到做好；asks 是問過的。 */
function play(input: DeepenNotesInput, script: LessonReplies): { done: DeepenNotesDone; asks: LessonAsk[] } {
  const asks: LessonAsk[] = [], replies: Partial<Record<LessonStep, string | null>> = {};
  for (;;) {
    const next = nextDeepenNotes(input, replies);
    if (next.kind === 'done') return { done: next, asks };
    assert.ok(next.kind === 'ask', JSON.stringify(next));
    assert.ok(next.step in script, `沒有準備 ${next.step}：${next.messages.at(-1)!.text}`);
    asks.push(next);
    replies[next.step] = script[next.step];
  }
}
function written(input: DeepenNotesInput, done: DeepenNotesDone): string {
  const result = addToNotes(input.text, done.additions);
  assert.equal(result.kind, 'ready', JSON.stringify(result));
  return (result as { text: string }).text;
}

void test('規則裡的例子：交回來就讀得到、檢查得過、寫得進去', () => {
  const input = setup(), { done, asks } = play(input, { why: GOOD, counter: FINE });
  assert.deepEqual(asks.map(({ step, worker, material, optional }) => [step, worker, material, optional]), [['why', 'make', false, false], ['counter', 'counter', false, true]]);
  assert.deepEqual([done.notices, done.remarks], [[], []]);
  assert.deepEqual(done.additions.map(({ id, status, lines }) => [id, status, lines.length]), [['w8n3fd', '常錯', 4], ['c4h7mz', '以後再做', 12]]);
  const text = written(input, done);
  assert.deepEqual(parseDeck(text).targets.map(({ id, prompts, kind }) => [id, prompts.length, kind?.id]), [['k5t2rb', 1, 'typing'], ['w8n3fd', 4, 'single'], ['c4h7mz', 4, 'single']]);
  assert.ok(text.includes('    - 要先會：[[國二上英文 U5 文法#^k5t2rb|從以前到現在都這樣，用 have 加過去分詞]]\n'));

  // 加深過的雖然還在「以後再做」底下，有題目就算進總數。
  assert.deepEqual([NOTES, text].map(each => notesView(each, input.preview(PATH, each), new Set()).total), [{ entries: 2, questions: 3 }, { entries: 3, questions: 9 }]);

  // 送出去的：規則、狀況、整篇筆記；反例只看要加的那幾行。
  const prompt = asks[0].messages[0].text;
  assert.ok(prompt.startsWith('WHY\n\nENGLISH\n\nDEEPEN\n\n## 這一次的任務'));
  for (const line of ['- k5t2rb 從以前到現在都這樣，用 have 加過去分詞　記穩了', '- w8n3fd for 還是 since，看是一段還是一點　常錯', '- c4h7mz have been to 和 have gone to 差在人回來了沒有　以後再做', '- 教材：沒有，看下面的筆記', '    - They stayed ==for== three days.']) assert.ok(prompt.includes(`\n${line}\n`), line);
  assert.ok(!prompt.includes('格式: 2'));
  const counter = asks[1].messages[0].text;
  assert.ok(counter.includes('last weekend') && counter.includes('Where is Tom?') && !counter.includes('They stayed') && !counter.includes('for 後面是一段時間'));
});

void test('寫錯的退回一次，改好就加；連結寫錯、選項重寫、不該做的都說得出來', () => {
  const input = setup();
  const bad = GOOD.replace('    - My brother', '    - 選項：for;;since\n    - My brother').replace('要先會：k5t2rb 從以前到現在都這樣，用 have 加過去分詞', '要先會：過去式').replace('\n<<<備註>>>', '\n- k5t2rb 從以前到現在都這樣，用 have 加過去分詞\n    - 打字：I ==have known== him for years. (know)\n\n<<<備註>>>');
  const again = `<<<第 1 筆>>>\n- w8n3fd for 還是 since，看是一段還是一點\n    - He has been sick ==since== last night.\n    - We have talked ==for== an hour.\n<<<第 2 筆>>>\n${/- c4h7mz[\s\S]*?(?=\n\n<<<備註)/.exec(GOOD)![0]}\n<<<第 3 筆>>>\n刪掉`;
  const { done, asks } = play(input, { why: bad, counter: FINE, 'why-again': again });
  assert.deepEqual(asks.map(({ step }) => step), ['why', 'counter', 'why-again']);
  const back = asks[2].messages[2].text;
  assert.match(back, /第 1 筆　for 還是 since[^]*只能加題目[^]*第 2 筆　have been to[^]*找不到「過去式」這一筆[^]*第 3 筆　從以前到現在[^]*記穩了，這次不用加/);
  assert.deepEqual([done.additions.map(({ id }) => id), done.notices], [['w8n3fd', 'c4h7mz'], []]);
  assert.ok(written(input, done).includes('He has been sick'));
});

void test('和原來一樣的題目要換一句', () => {
  const { asks, done } = play(setup(), { why: GOOD.replace('They have lived here ==for== half a year.', 'They stayed ==for== three days.'), counter: FINE, 'why-again': '<<<沒有要改的>>>' });
  assert.match(asks[2].messages[2].text, /第 1 筆[^]*和原來的題目一樣/);
  assert.deepEqual(done.additions.map(({ id }) => id), ['c4h7mz']);
});

void test('退回還是錯的那一筆不加，其他照加；代號認不得、沒有回覆都說清楚', () => {
  const input = setup(), bad = GOOD.replace('==since== last weekend', '==in== last weekend').replace('<<<備註>>>\n無', '- zzzzzz 倒裝句\n    - 甲？ :: 乙\n\n<<<備註>>>\n- p.63 的說明少了一句');
  const { done } = play(input, { why: bad, counter: null, 'why-again': '<<<沒有要改的>>>' });
  assert.deepEqual([done.additions.map(({ id }) => id), done.remarks], [['c4h7mz'], ['p.63 的說明少了一句']]);
  assert.match(done.notices.join('\n'), /「for 還是 since，看是一段還是一點」沒有加：「- My brother/);
  assert.match(done.notices.join('\n'), /「zzzzzz 倒裝句」沒有加：任務資料沒有這一筆/);
  assert.match(done.notices.join('\n'), /反例，這一項沒有檢查/);
  written(input, done);
  assert.deepEqual(nextDeepenNotes(input, { why: '我看完了' }), { kind: 'unread', step: 'why', message: '回覆少了「加深」那一段' });
  const none = play(input, { why: '<<<加深>>>\n無\n<<<備註>>>\n無' });
  assert.deepEqual([none.done.additions, none.done.notices, none.asks.length], [[], [], 1]);
});

void test('說明被推翻：重寫的再看一次，還是錯就不加；說不確定的只提醒', () => {
  const input = setup(), wrong = FINE.replace('W1｜找不到', 'W1｜推錯｜照這樣推，He has been to Japan 是人還在日本'), entry = /- c4h7mz[\s\S]*?(?=\n\n<<<備註)/.exec(GOOD)![0];
  const again = `<<<第 2 筆>>>\n${entry.replace('人還在那裡', '人還沒回來')}`;
  const fixed = play(input, { why: GOOD, counter: wrong, 'why-again': again, 'counter-again': 'W1｜找不到' });
  assert.deepEqual([fixed.asks.map(({ step }) => step), fixed.done.additions.length, fixed.done.notices], [['why', 'counter', 'why-again', 'counter-again'], 2, []]);
  assert.ok(!fixed.asks[3].messages[0].text.includes('Where is Tom'));
  assert.ok(written(input, fixed.done).includes('人還沒回來'));
  for (const [script, count, said] of [
    [{ why: GOOD, counter: wrong, 'why-again': again, 'counter-again': 'W1｜推錯｜還是不通' }, 1, /沒有加：另一位老師/], [{ why: GOOD, counter: wrong, 'why-again': '<<<沒有要改的>>>' }, 1, /沒有加：另一位老師/],
    [{ why: GOOD, counter: wrong.replace('推錯｜', '推錯｜不確定，'), 'why-again': '<<<沒有要改的>>>' }, 2, /說明可能有錯/],
  ] as const) {
    const { done } = play(input, script);
    assert.equal(done.additions.length, count);
    assert.match(done.notices.join('\n'), said);
  }
});

void test('單字那一篇：以後再做的變成完整的一筆，常錯的加句子；同一個字有別的意思就寫進括號', () => {
  const known = setup(WORD_NOTES, WORDS_PATH, { 'b7k4mc.read': 'stable', 'b7k4mc.spell': 'weak' });
  const input = { ...known, known: [...known.known, { id: 'eeeeee', name: 'light｜n. 光', word: 'light', path: 'x.md' }] };
  const reply = `<<<單字>>>
fly｜v.｜飛｜沿用 b7k4mc
例句：Can you fly a kite? 你會放風箏嗎？
拼字：I want to ==fly== to Japan.

flight｜n.｜班機｜沿用 cccccc
例句：My flight is late. 我的班機誤點了。
拼字：Our ==flight== leaves at ten.

light｜adj.｜輕的｜沿用 dddddd
例句：This bag is light. 這個袋子很輕。
拼字：The box is empty, so it is ==light==.
<<<備註>>>
無`;
  const { done, asks } = play(input, { words: reply, counter: 'Q1｜fly｜沒有\nQ2｜flight｜沒有\nQ3｜light｜沒有' });
  assert.deepEqual([asks.map(({ step, worker }) => [step, worker]), done.notices], [[['words', 'words'], ['counter', 'questions']], []]);
  assert.ok(asks[0].messages[0].text.startsWith('WORDS\n\n## 這一次的任務') && asks[0].messages[0].text.includes('- cccccc flight（n. 班機）　以後再做'));
  const text = written(input, done);
  assert.deepEqual(text.match(/^- .*$/gm), ['- fly｜v. 飛 ^b7k4mc', '- flight｜n. 班機 ^cccccc', '- light（輕的）｜adj. 輕的 ^dddddd']);
  assert.deepEqual(parseDeck(text).targets.map(({ id, prompts }) => [id, prompts.length]), [['b7k4mc.read', 1], ['b7k4mc.spell', 2], ['cccccc.read', 1], ['cccccc.spell', 1], ['dddddd.read', 1], ['dddddd.spell', 1]]);
  // 少一句、忘了代號：退回；改好的照樣加。
  const lazy = reply.replace('拼字：Our ==flight== leaves at ten.\n', '').replace('｜沿用 dddddd', '');
  const again = play(input, { words: lazy, counter: null, 'words-again': '<<<第 2 筆>>>\nflight｜n.｜班機｜沿用 cccccc\n例句：My flight is late. 我的班機誤點了。\n拼字：Our ==flight== leaves at ten.' });
  assert.match(again.asks.at(-1)!.messages[2].text, /第 2 筆　flight（n\. 班機）\n- 少了「拼字」/);
  assert.equal(written(input, again.done), text);
});

void test('沒有要做的不用送；家長指定的，記穩了的也做', () => {
  const plain = setup(NOTES.slice(0, NOTES.indexOf('## 以後再做')), PATH, { k5t2rb: 'stable', w8n3fd: 'unstable' });
  assert.deepEqual([canDeepen(plain, ''), canDeepen(plain, '多一點打字'), canDeepen(setup(), '')], [false, true, true]);
  // 做過的「以後再做」有題目了，照複習紀錄算。
  const deep = setup(written(setup(), play(setup(), { why: GOOD, counter: FINE }).done), PATH, {});
  assert.equal(canDeepen(deep, ''), false);
  const asked = setup(NOTES, PATH, { k5t2rb: 'stable' }, '多練 have 加過去分詞');
  const { done, asks } = play(asked, { why: '<<<加深>>>\n- k5t2rb 從以前到現在都這樣，用 have 加過去分詞\n    - 打字：She ==has worked== here since 2019. (work)\n<<<備註>>>\n無', counter: 'Q1｜has worked｜沒有' });
  assert.ok(asks[0].messages[0].text.includes('- 家長調整：多練 have 加過去分詞'));
  assert.deepEqual([done.additions.map(({ id }) => id), done.notices], [['k5t2rb'], []]);
});

void test('別篇已經用「沿用」在出題的不做：不然原來的進度鍵會換掉', () => {
  const next = `${head()}- 沿用：[[國二上英文 U5 文法#^c4h7mz|have been to 和 have gone to 差在人回來了沒有]]\n    - 「去過」日本兩次，用哪一個？ :: have been to\n`;
  const carried = carriedIds([{ path: PATH, deck: parseDeck(NOTES) }, { path: PATH.replace('U5', 'U6'), deck: parseDeck(next) }], PATH);
  assert.deepEqual([carried, carriedIds([{ path: PATH, deck: parseDeck(next) }], PATH)], [['c4h7mz'], []]);
  // 只有名稱、沒有題目的沿用不算。
  assert.deepEqual(carriedIds([{ path: 'x.md', deck: parseDeck(next.replace(/\n {4}- .*/, '')) }], PATH), []);
  const input = { ...setup(), carried }, { done, asks } = play(input, { why: GOOD, counter: FINE, 'why-again': '<<<沒有要改的>>>' });
  assert.ok(asks[0].messages[0].text.includes('- c4h7mz have been to 和 have gone to 差在人回來了沒有　別篇已經在出題'));
  assert.deepEqual(done.additions.map(({ id }) => id), ['w8n3fd']);
  assert.match(done.notices.join('\n'), /「have been to 和 have gone to 差在人回來了沒有」別篇已經用「沿用」在出題/);
  const only = { ...input, mastery: { k5t2rb: 'stable', w8n3fd: 'stable' } } as const;
  assert.equal(canDeepen(only, ''), false);
});

void test('代號抄成別筆的：退回，還是對不上就不加；只寫名稱、自己取的代號照樣認得', () => {
  const swapped = GOOD.replace('- c4h7mz have been to', '- k5t2rb have been to');
  const wrong = play(setup(), { why: swapped, counter: FINE, 'why-again': '<<<沒有要改的>>>' });
  assert.match(wrong.asks.at(-1)!.messages[2].text, /代號 k5t2rb 是「從以前到現在都這樣，用 have 加過去分詞」，這裡寫的是「have been to/);
  assert.deepEqual(wrong.done.additions.map(({ id }) => id), ['w8n3fd']);
  assert.match(wrong.done.notices.join('\n'), /沒有加：代號 k5t2rb/);

  // 名稱的第一個詞剛好像代號；家長自己取的代號。
  const own = NOTES.replace('- have been to 和 have gone to 差在人回來了沒有 ^c4h7mz', '- should 和 must 差在哪裡 ^my-topic');
  for (const first of ['should 和 must 差在哪裡', 'my-topic should 和 must 差在哪裡', '^my-topic should 和 must 差在哪裡', 'should 和 must 差在哪裡 ^my-topic', 'my-topic']) {
    const { done } = play(setup(own), { why: `<<<加深>>>\n- ${first}\n    - 選項：should;;must\n    - You ==should== rest.\n    - You ==must== stop at a red light.\n<<<備註>>>\n無`, counter: null, 'why-again': '<<<沒有要改的>>>' });
    assert.deepEqual(done.additions.map(({ id }) => id), ['my-topic'], `${first}：${done.notices.join('；')}`);
  }

  // 名稱讀不成比對值的兩筆，不會當成同名。
  const odd = NOTES.replace('## 以後再做', '- 註解 %%給家長%% 的名稱 ^r3r3r3\n    - 甲？ :: 乙\n\n## 以後再做');
  const stray = play(setup(odd, PATH, {}, '多一點'), { why: '<<<加深>>>\n- She has ==gone== home.\n    - 丙？ :: 丁\n<<<備註>>>\n無', counter: null, 'why-again': '<<<沒有要改的>>>' });
  assert.deepEqual([stray.done.additions, stray.done.notices.length], [[], 1]);
  // 連狀況一起抄的照樣認得，不用退回。
  assert.deepEqual(play(setup(), { why: GOOD.replace('一段還是一點\n', '一段還是一點　常錯\n'), counter: FINE }).done.additions.map(({ id }) => id), ['w8n3fd', 'c4h7mz']);

  const word = (line: string): string => `<<<單字>>>\n${line}\n例句：My flight is late. 我的班機誤點了。\n拼字：Our ==flight== leaves at ten.\n<<<備註>>>\n無`;
  const words = setup(WORD_NOTES, WORDS_PATH, { 'b7k4mc.read': 'stable', 'b7k4mc.spell': 'weak' });
  for (const id of ['dddddd', 'b7k4mc']) {
    const { done, asks } = play(words, { words: word(`flight｜n.｜班機｜沿用 ${id}`), counter: null, 'words-again': '<<<沒有要改的>>>' });
    assert.match(asks.at(-1)!.messages[2].text, new RegExp(`代號 ${id} 是「(light|fly)[^]*這裡寫的是「flight`));
    assert.deepEqual([done.additions, done.notices.some(each => each.includes('沒有加：代號'))], [[], true]);
  }
  // 同一個字兩個意思，代號對調：看意思。
  const two = setup(WORD_NOTES.replace('- flight（n. 班機） ^cccccc', '- light（n. 光） ^cccccc'), WORDS_PATH);
  const light = (id: string): string => `<<<單字>>>\nlight｜adj.｜輕的｜沿用 ${id}\n例句：This bag is light. 這個袋子很輕。\n拼字：The box is empty, so it is ==light==.\n<<<備註>>>\n無`;
  assert.deepEqual(['cccccc', 'dddddd'].map(id => play(two, { words: light(id), counter: null, 'words-again': '<<<沒有要改的>>>' }).done.additions.map(each => each.id)), [[], ['dddddd']]);
});

void test('讀不到的不會當成「沒有要加的」', () => {
  const inner = /<<<加深>>>\n([^]*?)\n+<<<備註>>>/.exec(GOOD)![1], reply = (body: string): string => `<<<加深>>>\n${body}\n<<<備註>>>\n無`;
  // 又包一層程式碼區塊：照讀。
  assert.deepEqual(play(setup(), { why: reply('```markdown\n' + inner + '\n```'), counter: FINE }).done.additions.map(({ id }) => id), ['w8n3fd', 'c4h7mz']);
  // 第一行少了「- 」：退回；沒改好的說清楚，其他照加。
  const { done, asks } = play(setup(), { why: reply(inner.replace('- w8n3fd', 'w8n3fd')), counter: null, 'why-again': '<<<沒有要改的>>>' });
  assert.match(asks.at(-1)!.messages[2].text, /w8n3fd for 還是 since[^]*行不在任何一筆底下/);
  assert.deepEqual(done.additions.map(({ id }) => id), ['c4h7mz']);
  assert.match(done.notices.join('\n'), /行不在任何一筆底下，沒有用到/);
  assert.match(play(setup(), { why: reply('我看完了，都很好。'), 'why-again': null }).done.notices.join('\n'), /有 1 行不在任何一筆底下/);
  assert.deepEqual(play(setup(), { why: reply('無。') }).done.notices, []);
  assert.deepEqual(nextDeepenNotes(setup(), { why: reply('無') + '\n' + GOOD }), { kind: 'unread', step: 'why', message: '回覆有兩段「加深」' });
});

void test('已經有題目的只能加題目：數量剛好也不行', () => {
  const reply = `<<<加深>>>\n- w8n3fd for 還是 since，看是一段還是一點\n    - 要先會：k5t2rb 從以前到現在都這樣，用 have 加過去分詞\n        - He has been sick ==since== last night.\n        - We have talked ==for== an hour.\n    - 怎麼記：since 是起點\n<<<備註>>>\n無`;
  const { done, asks } = play(setup(), { why: reply, counter: null, 'why-again': '<<<沒有要改的>>>' });
  assert.match(asks.at(-1)!.messages[2].text, /只能加題目/);
  assert.deepEqual(done.additions, []);
});
