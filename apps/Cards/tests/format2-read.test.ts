import test, { after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { assignIds, markNeed, parseDeck as parse, setTargetId } from '../src/core/deck/index.ts';
import type { Deck, Prompt, Target } from '../src/core/deck/index.ts';
import { pointOf } from '../src/core/study/index.ts';

// 卡組筆記格式 2 的讀法（syntax.md §12、tasks/format-2-reader.md §5 PR 2）。預期值照規範手寫。

/** 每一篇讀過的都登錄，最後一起檢查：鍵、補 ID、往返。 */
const cases = new Set<string>();
function parseDeck(text: string): Deck { cases.add(text); return parse(text); }

const HEAD = 4;
const head = (subject: string): string => `---\n科目: ${subject}\n格式: 2\n---\n`;
/** 一題給人看的樣子：題目 → 答案；打字題的答案照每一種寫法列。 */
const shown = (prompt: Prompt): string => prompt.kind === 'cloze' ? prompt.text : `${prompt.question} → ${prompt.typed ? prompt.typed.join(' 或 ') : prompt.answer}`;
/** 這一份出成哪一種卡；混了好幾種時一種一個。 */
function style(face: Target): string {
  if (face.variants) return face.variants.map(style).join('＋');
  if (face.kind) return face.kind.id === 'order' ? face.kind.order.style : face.kind.id === 'typing' ? face.kind.typing.style : face.kind.id === 'couplet' ? '接句' : face.kind.id;
  return face.direction ?? '翻面';
}
/** 每一份：鍵、哪一種卡、每一題。 */
const faces = (deck: Deck): Record<string, string[]> => Object.fromEntries(deck.targets.map(face => [face.id ?? '沒有 ID', [style(face), ...face.prompts.map(shown)]]));
/** 問題：從 body 的第幾行（0 開始）、哪一種。 */
const issues = (deck: Deck, from = HEAD): string[] => deck.problems.map(({ line, level, code }) => `${line - from} ${level} ${code}`);

interface Row { name: string; subject?: string; body: string; faces: Record<string, string[]>; issues?: string[] }
function table(section: string, rows: readonly Row[]): void {
  for (const row of rows) void test(`${section}：${row.name}`, () => {
    const deck = parseDeck(head(row.subject ?? '自然') + row.body);
    assert.deepEqual(faces(deck), row.faces);
    assert.deepEqual(issues(deck), row.issues ?? []);
  });
}

// ── 規範的例子 ──

const syntax = readFileSync(new URL('../docs/syntax.md', import.meta.url), 'utf8');
const examples = [...syntax.slice(syntax.indexOf('\n## 12. ')).matchAll(/^```markdown\r?\n([\s\S]*?)^```/gm)].map(match => match[1].replace(/\r\n/g, '\n'));

void test('§12 的例子：想通的一篇', () => {
  const deck = parseDeck(examples[0]);
  assert.deepEqual(faces(deck), { k7m2qa: ['翻面', '天燈會飛，鐵軌要留縫，有什麼共通的地方？ → 都是**受熱體積變大**', '冷氣為什麼裝在高的地方？ → 冷空氣**比較重**，會往下沉', '只加熱鍋底，為什麼整鍋水都會熱？ → 底下的水變輕**往上**，上面的冷水**往下**，一直循環'] });
  assert.deepEqual(deck.points.map(({ id, name, faces }) => [id, name, faces.length]), [['k7m2qa', '熱的往上、冷的往下', 1], ['r4j7bw', '海風和陸風為什麼白天晚上相反', 0]], '沿用不是新的一筆');
  assert.deepEqual(deck.problems, []);
  assert.deepEqual(deck.targets[0].fields.sources, ['p.142']);
  assert.deepEqual(deck.targets[0].shared.map(line => line.split('：')[0]), ['為什麼', '什麼時候不適用']);
});

void test('§12 的例子：要背的一篇', () => {
  const deck = parseDeck(examples[1]);
  assert.equal(deck.props.selfPaced, true);
  assert.deepEqual(deck.problems, []);
  assert.deepEqual(faces(deck), {
    'u4a2tr.read': ['en-zh', 'metro → n. 捷運'], 'u4a2tr.spell': ['zh-en', "Taking a taxi is expensive. Let's take the ＿＿. → metro"],
    'aduaep.read': ['en-zh', 'break → v. 打破'], 'aduaep.spell': ['zh-en', "Don't play ball in the house. You may ＿＿ the window. → break"], 'aduaep.past': ['inflection', 'The glass fell to the ground and ＿＿. → broke'],
    'w6n3ky.read': ['en-zh', 'light（輕的） → adj. 輕的'], 'w6n3ky.spell': ['zh-en', 'I can carry this bag. It is ＿＿. → light'],
  });
  // 兩個方向是同一個字；變化配到原形；括號的意思分得開。
  assert.deepEqual(deck.targets.map(face => face.word?.exact ?? (face.kind?.id === 'typing' ? face.kind.typing.pair : null)), ['metro', 'metro', 'break', 'break', { key: 'break', exact: false }, 'light(輕的)', 'light(輕的)']);
  assert.deepEqual(deck.targets.map(face => [face.line, face.order]), [[10, 0], [10, 1], [15, 0], [15, 1], [15, 2], [21, 0], [21, 1]]);
});

void test('§12-4 的例子：一聯詩與整首的順序', () => {
  const deck = parseDeck(head('國語') + examples[2]);
  assert.deepEqual(deck.problems, []);
  assert.deepEqual(faces(deck), {
    'f3j9mu.1': ['接句', '==白日依山盡==，黃河入海流。'], 'f3j9mu.2': ['接句', '白日依山盡，==黃河入海流==。'],
    z7d4ks: ['poem', '==白日依山盡==，==黃河入海流==。==欲窮千里目==，==更上一層樓==。'],
  });
  const [first, second, poem] = deck.targets.map(face => face.kind);
  assert.deepEqual([first, second].map(kind => kind?.id === 'couplet' ? [kind.couplet.title, kind.couplet.index, kind.couplet.lines] : null), [['登鸛雀樓', 1, ['==白日依山盡==，', '黃河入海流。']], ['登鸛雀樓', 2, ['白日依山盡，', '==黃河入海流==。']]]);
  assert.deepEqual(poem?.id === 'order' && poem.order.style === 'poem' ? [poem.order.title, poem.order.lines] : null, ['登鸛雀樓', ['白日依山盡', '黃河入海流', '欲窮千里目', '更上一層樓']]);
});

void test('§12-5 的例子：選項、比較、好幾個答案、讀音', () => {
  const deck = parseDeck(head('國語') + examples[3]);
  assert.deepEqual(deck.problems, []);
  assert.deepEqual(faces(deck), {
    m3k8rt: ['single', "Let's get ＿＿ the taxi. → in", 'Be careful when you get ＿＿ the bus. → on'],
    'x9k2mq:測': ['group', '老師用尺＿＿量桌子的長度。 → 測'], 'x9k2mq:側': ['group', '請從右＿＿的門出去。 → 側'], 'x9k2mq:廁': ['group', '下課先去上＿＿所。 → 廁'],
    t5w2kd: ['single', '端午節有哪些習俗？ → 划龍舟;;吃粽子'], 'h7d3mw.sound': ['single', '他長（＿＿）得比哥哥高。 → ㄓㄤˇ', '這條路很長（＿＿）。 → ㄔㄤˊ'],
  });
  const single = (at: number) => { const kind = deck.targets[at].kind; return kind?.id === 'single' ? [kind.single.answers, kind.single.many] : null; };
  assert.deepEqual([single(0), single(4), single(5)], [[[[1], [0]], false], [[[0, 1]], true], [[[0], [1]], false]]);
});

void test('§12-6、§12-10 的例子：一個字兩個意思，沒有課本的單元', () => {
  const words = parseDeck(head('英文') + examples[4]);
  assert.deepEqual([faces(words), words.problems], [{ 'q2v8ht.read': ['en-zh', 'light → n. 光'], 'w6n3ky.read': ['en-zh', 'light（輕的） → adj. 輕的'] }, []]);
  const topic = parseDeck(examples.find(text => text.includes('單元: "主題：所有格"'))!);
  assert.deepEqual([faces(topic), topic.problems], [{ d5r8xj: ['grammar', "This is ＿＿ bike.（Amy 的） → Amy's"] }, []]);
  assert.deepEqual(topic.points.map(point => point.id), ['d5r8xj', 'y4h9kr']);
});

void test('新的製卡規則（card-rules/next/v2）裡的例子：都讀得到，沒有標錯誤', () => {
  let points = 0;
  for (const [file, subject] of [['english.md', '英文'], ['science-examples.md', '自然']]) {
    const text = readFileSync(new URL('../docs/card-rules/next/v2/' + file, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
    for (const [, body] of text.matchAll(/^```(?:markdown)?\n([\s\S]*?)^```/gm)) {
      if (!/^- /m.test(body)) continue;
      const deck = parseDeck(head(subject) + body);
      points += deck.points.filter(point => point.faces.length).length;
      assert.deepEqual(deck.problems.filter(problem => problem.level === 'error'), [], file);
    }
  }
  assert.ok(points >= 10, String(points));
});

// ── §12-1 屬性 ──

void test('§12-1：「新卡」只認「自己背」，打錯字當作沒寫、提示；舊格式不讀', () => {
  const props = (lines: string) => { const deck = parseDeck(`---\n科目: 英文\n${lines}---\n- metro｜n. 捷運 ^aaaaaa\n`); return [deck.props.selfPaced, issues(deck, 0)]; };
  assert.deepEqual(props('格式: 2\n新卡: 自己背\n'), [true, []]);
  assert.deepEqual(props('格式: 2\n新卡: 自已背\n'), [undefined, ['3 hint unknown-property-value']]);
  assert.deepEqual(props('新卡: 自己背\n'), [undefined, []]);
});

// ── §12-2 一筆 ──

table('§12-2', [
  { name: '測（字詞）底下三題都出', subject: '國語', body: '- 測 ^aaaaaa\n    - 字形：老師用尺＿＿量 :: 測\n    - 讀音：測量（＿＿） :: ㄘㄜˋ\n    - 字義：測量是什麼意思 :: 量長度\n',
    faces: { 'aaaaaa.form': ['翻面', '老師用尺＿＿量 → 測'], 'aaaaaa.sound': ['翻面', '測量（＿＿） → ㄘㄜˋ'], 'aaaaaa.mean': ['翻面', '測量是什麼意思 → 量長度'] } },
  { name: '字詞底下沒有開頭詞的一題不出，其他照出', subject: '國語', body: '- 測 ^aaaaaa\n    - 字形：老師用尺＿＿量 :: 測\n    - 測量的「測」是哪個部首？ :: 水\n',
    faces: { 'aaaaaa.form': ['翻面', '老師用尺＿＿量 → 測'] }, issues: ['2 error question-invalid'] },
  { name: '英文單字底下的「比較」不採用', subject: '英文', body: '- borrow｜v. 借入 ^aaaaaa\n    - 比較：borrow;;lend\n    - 拼字：Can I ==borrow== it?\n',
    faces: { 'aaaaaa.read': ['en-zh', 'borrow → v. 借入'], 'aaaaaa.spell': ['zh-en', 'Can I ＿＿ it? → borrow'] }, issues: ['1 error row-ignored'] },
  { name: '英文單字只寫一行也算；沒有｜時看半形 |', subject: '英文', body: '- brochure｜n. 小冊子 ^aaaaaa\n- lend | v. 借出 ^bbbbbb\n', faces: { 'aaaaaa.read': ['en-zh', 'brochure → n. 小冊子'], 'bbbbbb.read': ['en-zh', 'lend → v. 借出'] } },
  { name: '左邊有中文、右邊沒有英文的名稱不是英文單字', subject: '英文', body: '- 長｜ㄓㄤˇ ^aaaaaa\n    - 甲？ :: 乙\n- get 的用法｜介系詞 ^bbbbbb\n    - 丙？ :: 丁\n', faces: { aaaaaa: ['翻面', '甲？ → 乙'], bbbbbb: ['翻面', '丙？ → 丁'] } },
  { name: '最上層直接寫了題目', body: '- 水幾度沸騰？ :: 100℃\n', faces: { '沒有 ID': ['翻面', '水幾度沸騰？ → 100℃'] } },
  { name: '最上層開頭是表上的詞、又有答案：少縮了一層', subject: '英文', body: '- metro｜n. 捷運 ^aaaaaa\n- 拼字：Let us take the ==metro==.\n', faces: { 'aaaaaa.read': ['en-zh', 'metro → n. 捷運'] }, issues: ['1 error entry-invalid'] },
  { name: '名稱開頭是表上的詞、沒有答案：正常的名稱', body: '- 為什麼：加熱會加快反應？\n    - 甲？ :: 乙\n', faces: { '沒有 ID': ['翻面', '甲？ → 乙'] } },
]);

void test('§12-2：沒有題目的是一般筆記；名稱後面有 ID 的照樣占用', () => {
  const deck = parseDeck(head('自然') + '- 一般筆記\n    - 說明\n- 最後一題刪掉了 ^aaaaaa\n    - 為什麼：說明還在\n');
  assert.deepEqual(deck.points.map(({ id, faces }) => [id, faces.length]), [['aaaaaa', 0]]);
  assert.deepEqual([deck.targets, deck.problems], [[], []]);
});

// ── §12-4 每一行是什麼 ──

table('§12-4', [
  { name: '表上沒有的詞當成沒有開頭詞的題目：字詞底下分不出算哪一份', subject: '英文', body: "- metro｜n. 捷運 ^aaaaaa\n    - 拼寫：Let's take the ==metro==.\n", faces: { 'aaaaaa.read': ['en-zh', 'metro → n. 捷運'] }, issues: ['1 error question-invalid'] },
  { name: '拼字沒有挖空：那一題不出', subject: '英文', body: "- metro｜n. 捷運 ^aaaaaa\n    - 拼字：Let's take the metro.\n    - 拼字：Take the ==metro==.\n", faces: { 'aaaaaa.read': ['en-zh', 'metro → n. 捷運'], 'aaaaaa.spell': ['zh-en', 'Take the ＿＿. → metro'] }, issues: ['1 error missing-answer'] },
  { name: '寫壞的選項行：整筆不出', subject: '英文', body: ['比交：on;;in', '選相：甲；；乙', '比較 on;;in', '**比較** on;;in', '比交：on;;'].map((row, i) => `- 甲 ^${'abcde'[i].repeat(6)}\n    - ${row}\n    - get ==in== it\n`).join(''),
    faces: {}, issues: [1, 4, 7, 10, 13].map(line => `${line} error entry-invalid`) },
  { name: '寫壞的選項行縮在題目底下也整筆不出', body: '- 甲 ^aaaaaa\n    - 題 ==on== 目\n        - 比交：on;;in\n', faces: {}, issues: ['2 error entry-invalid'] },
  { name: '分號在程式碼裡、冒號前不是一個詞：說明', body: '- 迴圈 ^aaaaaa\n    - C++ 的無窮迴圈可寫成 for (;;)\n    - 注意：寫成 `for (;;)`\n    - 怎麼停？ :: 用 break\n', faces: { aaaaaa: ['翻面', '怎麼停？ → 用 break'] } },
  { name: '開頭詞可能打錯：題目照出、提示', body: '- 登鸛雀樓 ^aaaaaa\n    - 接名：白日依山盡，==黃河入海流==。\n    - 單字：==甲==乙\n', faces: { aaaaaa: ['翻面', '接名：白日依山盡，==黃河入海流==。', '單字：==甲==乙'] }, issues: ['1 hint row-note', '2 hint row-note'] },
  { name: '說明行裡有 :: 不是題目、提示；有 == 照文字', body: '- 甲 ^aaaaaa\n    - 怎麼記：a :: b\n    - 例句：a ==b== c\n    - 題？ :: 答\n', faces: { aaaaaa: ['翻面', '題？ → 答'] }, issues: ['1 hint row-note'] },
  { name: '不再用的欄位提示可以刪掉', body: '- 甲 ^aaaaaa\n    - 類型：概念\n    - 重要性：高\n    - 題？ :: 答\n', faces: { aaaaaa: ['翻面', '題？ → 答'] }, issues: ['1 hint unknown-field', '2 hint unknown-field'] },
  { name: '縮太多的題目提示、不出題；連結底下的是題目', body: '- 甲 ^aaaaaa\n    - 題？ :: 答\n        - 又一題？ :: 答二\n    - 為什麼：因為\n        - 第三題？ :: 答三\n    - 要先會：[[乙#^bbbbbb|乙]]\n        - 連結題？ :: 答四\n', faces: { aaaaaa: ['翻面', '題？ → 答', '連結題？ → 答四'] }, issues: ['2 hint row-note', '4 hint row-note'] },
  { name: '打字', subject: '英文', body: '- 文法 ^aaaaaa\n    - 打字：他對科學有興趣。He is ==interested in== science.\n    - 打字：I ==got up | woke up== at six.\n    - 打字：I ＿＿ at six. :: got up\n    - 打字：起床 :: get up\n',
    faces: { aaaaaa: ['grammar', '他對科學有興趣。He is ＿＿ science. → interested in', 'I ＿＿ at six. → got up 或 woke up', 'I ＿＿ at six. → got up', '起床 → get up'] } },
  { name: '打字寫錯的三種', subject: '英文', body: '- 文法 ^aaaaaa\n    - 打字：I ==got up;;woke up== at six.\n    - 打字：She ==does== not ==like== it.\n    - 打字：＿＿ and ＿＿ :: a\n    - 打字：x ==ok== y\n', faces: { aaaaaa: ['grammar', 'x ＿＿ y → ok'] }, issues: ['1 error question-invalid', '2 error question-invalid', '3 error question-invalid'] },
  { name: '同一種開頭詞好幾行是同一份', subject: '英文', body: '- break｜v. 打破 ^aaaaaa\n    - 拼字：a ==break== b\n    - 過去式：c ==broke== d\n    - 拼字：e ==break down== f\n', faces: { 'aaaaaa.read': ['en-zh', 'break → v. 打破'], 'aaaaaa.spell': ['zh-en', 'a ＿＿ b → break', 'e ＿＿ f → break down'], 'aaaaaa.past': ['inflection', 'c ＿＿ d → broke'] } },
  { name: '接句寫成 :: 的不出；兩邊都有字、都沒有字、挖兩格的不出', subject: '國語', body: '- 一聯 ^aaaaaa\n    - 接句：白日依山盡，＿＿。 :: 黃河入海流\n- 二 ^bbbbbb\n    - 接句：白日==依山==盡，黃河入海流。\n- 三 ^cccccc\n    - 接句：==白日依山盡，黃河入海流==。\n- 四 ^dddddd\n    - 接句：==白日依山盡==，==黃河入海流==。\n', faces: {}, issues: [1, 3, 5, 7].map(line => `${line} error question-invalid`) },
  { name: '接句同一句寫兩題：多的不出；兩行不是同一聯：都不出', subject: '國語', body: '- 一 ^aaaaaa\n    - 接句：白日依山盡，==黃河入海流==。\n    - 接句：白日依山盡，==黃河入海流==！\n- 二 ^bbbbbb\n    - 接句：==白日依山盡==，黃河入海流。\n    - 接句：欲窮千里目，==更上一層樓==。\n', faces: { 'aaaaaa.2': ['接句', '白日依山盡，==黃河入海流==。'] }, issues: ['2 error question-invalid', '4 error question-invalid', '5 error question-invalid'] },
  { name: '排序與另一種排法；挖不到兩格的不出', subject: '英文', body: '- 排序 ^aaaaaa\n    - 排序：明天我們要去公園。==we will go== ==to the park== ==tomorrow==.\n        - 另一種排法：==tomorrow==, ==we will go== ==to the park==.\n    - 排序：==only one== block\n', faces: { aaaaaa: ['sentence', '明天我們要去公園。==we will go== ==to the park== ==tomorrow==.'] }, issues: ['3 error question-invalid'] },
]);

void test('§12-4：冒號全半形、前後空白、加粗的開頭詞都認；內容自己開頭的粗體不算；寫在程式碼裡的不算', () => {
  const body = '- metro｜n. 捷運 ^aaaaaa\n    - 拼字 : a ==metro== b\n    - **拼字**：c ==metro== d\n    - **拼字：** e ==metro== f\n    - `拼字：` g ==metro== h\n';
  const deck = parseDeck(head('英文') + body);
  assert.deepEqual([faces(deck)['aaaaaa.spell'], issues(deck)], [['zh-en', 'a ＿＿ b → metro', 'c ＿＿ d → metro', 'e ＿＿ f → metro'], ['4 error question-invalid']]);
  const plain = parseDeck(head('英文') + '- metro｜n. 捷運 ^aaaaaa\n    - 拼字：a ==metro== b\n');
  assert.equal(deck.targets[1].prompts[0].fingerprint, plain.targets[1].prompts[0].fingerprint, '開頭詞怎麼寫不算進指紋');
  const bold = parseDeck(head('國語') + '- 比 ^aaaaaa\n    - 比較：**測**;;側\n    - ==測==量\n    - 右==側==\n');
  assert.deepEqual(Object.keys(faces(bold)), ['aaaaaa:測', 'aaaaaa:側']);
});

void test('§12-4：說明放在哪裡：為什麼在最上面，其他照順序；記憶錨點當成怎麼記；詳解與分行的答案跟著那一題', () => {
  const deck = parseDeck(head('自然') + '- 甲 ^aaaaaa\n    - 怎麼記：先\n    - 加 the 的時候\n    - 題？ ::\n        - 第一行\n        - 第二行\n        - 詳解：因為這樣\n    - 為什麼：道理\n    - 記憶錨點：舊的\n    - 份量：完整\n    - 備註：給家長\n');
  assert.deepEqual(deck.targets[0].shared, ['為什麼：道理', '怎麼記：先', '加 the 的時候', '怎麼記：舊的']);
  assert.deepEqual(deck.targets[0].prompts.map(prompt => [shown(prompt), prompt.extras]), [['題？ → 第一行\n第二行', ['詳解：因為這樣']]]);
  assert.deepEqual([deck.problems, deck.targets[0].fields.remarks], [[], ['給家長']]);
});

// ── §12-5 選項與比較 ──

table('§12-5', [
  { name: '答案不在選項裡、寫了兩次、有兩個空格：那一題不出', subject: '社會', body: '- 甲 ^aaaaaa\n    - 選項：a;;b\n    - 一？ :: c\n    - 二？ :: a;;a\n    - ＿＿和＿＿ :: a\n    - 四？ :: b\n', faces: { aaaaaa: ['single', '四？ → b'] }, issues: ['2 error question-invalid', '3 error question-invalid', '4 error question-invalid'] },
  { name: '比較、選項重複、空的、只有一個：整筆不出', body: ['比較：測;;側;;測', '比較：US;;us', '選項：a;;', '選項：a', '比較：a;;**'].map((row, i) => `- 甲 ^${'abcde'[i].repeat(6)}\n    - ${row}\n    - ==a== 題\n`).join(''), faces: {}, issues: [1, 4, 7, 10, 13].map(line => `${line} error entry-invalid`) },
  { name: '選項有不能寫的字、換行接著寫：比較與同一層的整筆不出，題目底下的只有那一題不出', body: '- 甲 ^aaaaaa\n    - 比較：$H_2O$;;b\n    - ==b== 題\n- 乙 ^bbbbbb\n    - 選項：[[水]];;b\n    - ==b== 題\n- 丙 ^cccccc\n    - ==b== 題\n        - 選項：a_c;;b\n    - 二？ :: 答\n- 丁 ^dddddd\n    - 比較：測;;側\n      廁\n    - ==測== 量\n',
    faces: { cccccc: ['翻面', '二？ → 答'] }, issues: ['1 error entry-invalid', '4 error entry-invalid', '8 error question-invalid', '11 error entry-invalid'] },
  { name: '開頭詞與資料欄位名稱裡有看不見的字：照認', subject: '國語', body: '- 甲 ^aaaaaa\n    - 比\u200b較\u{e0100}：測;;側\n    - 用尺＿＿量 :: 測\n    - \u200b狀態：暫停\n- 乙 ^bbbbbb\n    - **\ufeff比較**：測;;側\n    - 用尺＿＿量 :: 測\n    - \u200e出處：\n        - p.3\n        - p.4\n', faces: { 'aaaaaa:測': ['group', '用尺＿＿量 → 測'], 'bbbbbb:測': ['group', '用尺＿＿量 → 測'] }, issues: [] },
  { name: '開頭詞前面有看不見的字：照認；答案裡的註解不算', subject: '國語', body: '- 甲 ^aaaaaa\n    - \u200b比較：測;;側\n    - 用尺＿＿量 :: 測%%水部%%\n    - 右＿＿ :: 側\n- 乙 ^bbbbbb\n    - \u2060比交：測;;側\n    - ==測== 量\n', faces: { 'aaaaaa:測': ['group', '用尺＿＿量 → 測%%水部%%'], 'aaaaaa:側': ['group', '右＿＿ → 側'] }, issues: ['5 error entry-invalid'] },
  { name: '同一層兩行：整筆不出', body: '- 甲 ^aaaaaa\n    - 選項：a;;b\n    - 選項：a;;c\n    - ==a== 題\n- 乙 ^bbbbbb\n    - 選項：a;;b\n    - 比較：a;;b\n    - ==a== 題\n', faces: {}, issues: ['2 error entry-invalid', '6 error entry-invalid'] },
  { name: '同一題底下兩行：只有那一題不出', body: '- 甲 ^aaaaaa\n    - ==a== 題\n        - 選項：a;;b\n        - 選項：a;;c\n    - 二？ :: 乙\n', faces: { aaaaaa: ['翻面', '二？ → 乙'] }, issues: ['3 error question-invalid'] },
  { name: '比較的答案寫兩個：那一題不出', subject: '國語', body: '- 甲 ^aaaaaa\n    - 比較：測;;側\n    - 甲＿＿ :: 測;;側\n    - 乙 :: 測\n', faces: { 'aaaaaa:測': ['group', '乙 ＿＿ → 測'] }, issues: ['2 error question-invalid'] },
  { name: '比較縮在題目、說明、連結底下：整筆不出', body: ['==測==量', '為什麼：道理', '要先會：[[乙#^zzzzzz|乙]]'].map((row, i) => `- 甲 ^${'abc'[i].repeat(6)}\n    - 題？ :: 答\n    - ${row}\n        - 比較：測;;側\n`).join(''), faces: {}, issues: [3, 7, 11].map(line => `${line} error entry-invalid`) },
  { name: '選項寫在不用選項的題目底下、和字詞的題目同一層：不採用，題目照出', subject: '英文', body: '- metro｜n. 捷運 ^aaaaaa\n    - 選項：a;;b\n    - 拼字：x ==metro== y\n        - 選項：metro;;taxi\n- 比 ^bbbbbb\n    - 比較：on;;in\n    - get ==on== it\n        - 選項：on;;at\n',
    faces: { 'aaaaaa.read': ['en-zh', 'metro → n. 捷運'], 'aaaaaa.spell': ['zh-en', 'x ＿＿ y → metro'], 'bbbbbb:on': ['group', 'get ＿＿ it → on'] }, issues: ['1 error row-ignored', '3 error row-ignored', '7 error row-ignored'] },
]);

void test('§12-5：題目底下自己的選項優先；同一組照比對值看，不看先後；分號的寫法', () => {
  const deck = parseDeck(head('英文') + '- 甲 ^aaaaaa\n    - 選項：it’s；；he’s%%註解;;%%\n    - ==It\'s== me\n    - ＿＿ me :: he\'s\n        - 選項：he\'s;;it\'s\n    - a ==into== b\n        - 選項：on;;in;;into\n');
  assert.deepEqual([faces(deck), deck.problems], [{ aaaaaa: ['single＋single', "＿＿ me → It's", "＿＿ me → he's", 'a ＿＿ b → into'] }, []]);
  assert.deepEqual(deck.targets[0].variants?.map(each => each.prompts.length), [2, 1]);
});

void test('§12-5：比較的組：成員照這一行寫的，兩筆同一組的字不會併成一張', () => {
  const deck = parseDeck(head('國語') + '- 甲 ^aaaaaa\n    - 比較：測;;側;;廁\n    - ==測==量\n    - 右==側==\n- 乙 ^bbbbbb\n    - 比較：側;;測;;廁\n    - ==測==驗\n');
  const groups = deck.targets.map(face => face.kind?.id === 'group' ? face.kind.group : null);
  assert.deepEqual(groups.map(group => [group?.word, group?.members, group?.title]), [['測', ['測', '側', '廁'], '甲'], ['側', ['測', '側', '廁'], '甲'], ['測', ['側', '測', '廁'], '乙']]);
  assert.equal(groups[0]?.key, groups[1]?.key);
  assert.notEqual(groups[0]?.key, groups[2]?.key);
});

void test('混寫的一筆：每一種題型、每一組選項各一種，整份一個鍵', () => {
  const deck = parseDeck(head('英文') + '- 混 ^aaaaaa\n    - 甲？ :: 乙\n    - 打字：a ==b== c\n    - 丙 ==x==\n        - 選項：x;;y\n    - 丁 ==y==\n        - 選項：y;;x\n    - 戊 ==y==\n        - 選項：y;;z\n    - 己？ :: 庚\n');
  assert.deepEqual(faces(deck), { aaaaaa: ['翻面＋grammar＋single＋single', '甲？ → 乙', 'a ＿＿ c → b', '丙 ＿＿ → x', '丁 ＿＿ → y', '戊 ＿＿ → y', '己？ → 庚'] });
  assert.deepEqual(deck.targets[0].variants?.map(each => [each.id, each.prompts.length]), [['aaaaaa', 2], ['aaaaaa', 1], ['aaaaaa', 2], ['aaaaaa', 1]]);
  const sound = parseDeck(head('國語') + '- 長 ^aaaaaa\n    - 讀音：長（＿＿）大 :: ㄓㄤˇ\n        - 選項：ㄓㄤˇ;;ㄔㄤˊ\n    - 讀音：很長（＿＿） :: ㄔㄤˊ\n');
  assert.deepEqual(faces(sound), { 'aaaaaa.sound': ['single＋翻面', '長（＿＿）大 → ㄓㄤˇ', '很長（＿＿） → ㄔㄤˊ'] });
});

// ── §12-6、§12-7、§12-9 ──

table('§12-6、§12-7', [
  { name: '右邊沒有中文、底下也沒有題目：一般筆記，提示', subject: '英文', body: '- brochure｜booklet\n', faces: {}, issues: ['0 hint entry-note'] },
  { name: '卡組沒寫科目英文：看英文想意思不出，拼字照出，提示補科目', subject: '', body: '- metro｜n. 捷運 ^aaaaaa\n    - 拼字：a ==metro== b（捷運）\n', faces: { 'aaaaaa.spell': ['zh-en', 'a ＿＿ b（捷運） → metro'] }, issues: ['0 hint row-note'] },
  { name: '字詞、比較、一聯詩的連結底下不放題目', subject: '英文', body: '- metro｜n. 捷運 ^aaaaaa\n    - 要先會：[[乙#^bbbbbb|乙]]\n        - 題？ :: 答\n', faces: { 'aaaaaa.read': ['en-zh', 'metro → n. 捷運'] }, issues: ['2 error question-invalid'] },
]);

void test('§12-9：以後再做底下沒有題目也是知識點，到下一個同級或更高的標題為止', () => {
  const deck = parseDeck(head('自然') + '- 一般筆記\n## 以後再做\n- 海風\n### 小標題\n- 陸風\n    - 題？ :: 答\n## 以後要做的\n- 別的\n');
  assert.deepEqual(deck.points.map(({ name, faces }) => [name, faces.length]), [['海風', 0], ['陸風', 1]]);
});

// ── §12-3 鍵與指紋 ──

void test('§12-3 選項的鍵：表上的寫法、清單外的字元、再算一次不變', () => {
  const vectors: [string, string | null][] = [
    ['測', '測'], ['**ｍａｋｅ　ｕｐ**', 'make up'], ['U.S.', 'U.S.'], ['it’s', "it's"], ['itʼs', "it's"], ['“a”', '"a"'], ['①', '①'], ['H₂O', 'H₂O'], ['㎝', '㎝'],
    ['e\u0301', 'e\u0301'], ['é', 'é'], ['  a \t\u3000 b\u00a0', 'a b'], ['a\u200bb\u00adc\ufe0f', 'abc'], ['a\u0085b', 'a\u0085b'], ['a\u180eb', 'a\u180eb'],
    ['read', 'read'], ['3:00', '3:00'], ['US', 'US'], ['us', 'us'], ['⽔', '⽔'],
    ['', null], ['\u200b', null], ['**a', null], ['==a==', null], ['%%a%%', null], ['a＝＝b', null],
    // §12-5 不能寫的字（L2 的 F1）：寫進紀錄就改不回來，整筆不出。單獨一個分號、時間與比例尺的冒號照收。
    ['`H2O`', null], ['$H_2O$', null], ['[[水]]', null], ['[[二氧化碳|CO2]]', null], ['in_front_of', null], ['＿＿', null], ['a｜b', null], ['a|b', null], ['<u>on</u>', null], ['a::b', null], ['a：：b', null],
    ['出處：p.3', null], ['**重要性**: 高', null], [';on', null], ['in；', null], ['a;**;**b', null], ['a:**:**b', null], ['a:\u200b:b', null], ['\u200b;on', null], ['出\u200b處：p.3', null], ['a;b', 'a;b'], ['1：5000', '1:5000'],
  ];
  /** 選項這樣寫、答案這樣寫，題目記在哪個鍵；讀不成的是 null。 */
  const keyOf = (option: string, answer = option): string | null => {
    const { targets } = parseDeck(head('英文') + `- 甲 ^aaaaaa\n    - 比較：另一個;;${option}\n    - 題？ :: ${answer}\n`);
    return targets.length ? targets[0].id!.slice('aaaaaa:'.length) : null;
  };
  for (const [text, key] of vectors) {
    assert.equal(keyOf(text), key, JSON.stringify(text));
    if (key !== null) assert.equal(keyOf(key), key, '再算一次：' + JSON.stringify(text));
  }
  const same: [string, string, boolean][] = [['US', 'us', true], ['é', 'e\u0301', true], ['On', 'on', true], ['it’s', "it's", true], ['⽔', '水', false], ['ΛΌΓΟΣ', 'λόγος', false], ['ΛΌΓΟΣ', 'λόγοσ', true]];
  for (const [a, b, equal] of same) assert.equal(keyOf(a, b) !== null, equal, a + ' ' + b);
});

void test('§12-5 不能寫的字進不了鍵：選項用這些片段亂數拼出來，收下的鍵都看不到（L2 的 F1、第二輪 B-1）', () => {
  const pieces = ['a', 'on', '測', '**', '\u200b', '\ufe0f', ':', '：', ';', '；', '_', '`', '$', '[[', ']]', '|', '｜', '<u>', '==', '%%', '出處', '選項', ' ', '\u3000', '.', '5'];
  let seed = 20261224;
  const next = (n: number): number => { seed = (Math.imul(seed, 1103515245) + 12345) >>> 0; return Math.floor(seed / 65536) % n; };
  let kept = 0;
  for (let i = 0; i < 6000; i++) {
    const option = Array.from({ length: 1 + next(6) }, () => pieces[next(pieces.length)]).join('');
    for (const { id } of parseDeck(head('英文') + `- 甲 ^aaaaaa\n    - 比較：另一個;;${option}\n    - 題？ :: ${option}\n    - 二？ :: 另一個\n`).targets) {
      const key = id!.slice('aaaaaa:'.length);
      if (key === '另一個') continue;
      kept++;
      assert.ok(!/[`$[\]<>_|]|==|\*\*|%%|::|;;|^;|;$|^\s|\s$|[\u200b\ufe0f！-～]/.test(key) && !/^(?:出處|選項)\s*:/.test(key) && key, JSON.stringify([option, key]));
    }
  }
  assert.ok(kept > 500, String(kept));
});

void test('§12-3：比較的鍵從「比較」那一行算，不從題目的答案算', () => {
  const deck = parseDeck(head('英文') + '- 甲 ^aaaaaa\n    - 比較：read;;U.S.;;3:00;;on\n    - ==On== x\n    - ==Read== x\n    - x ==u.s.==\n    - x :: 3：00\n');
  assert.deepEqual([Object.keys(faces(deck)), deck.problems], [['aaaaaa:on', 'aaaaaa:read', 'aaaaaa:U.S.', 'aaaaaa:3:00'], []]);
});

void test('鍵只看這一題自己：題目換先後、加題、刪掉別的題，剩下每一題的鍵不變', () => {
  const rows = ['拼字：a ==break== b', '過去式：c ==broke== d', '過去分詞：e ==broken== f', '拼字：g ==break== h', '複數：i ==breaks== j'];
  const keyOf = (kept: readonly string[]) => new Map(parseDeck(head('英文') + '- break｜v. 打破 ^aaaaaa\n' + kept.map(row => `    - ${row}\n`).join('')).targets.flatMap(face => face.prompts.map(prompt => [prompt.fingerprint, face.id] as const)));
  const all = keyOf(rows);
  for (let mask = 0; mask < 1 << rows.length; mask++) for (const order of [rows, [...rows].reverse()]) {
    for (const [print, key] of keyOf(order.filter(row => mask >> rows.indexOf(row) & 1))) assert.equal(key, all.get(print));
  }
});

void test('§12-3 指紋：選項行、資料、說明不算；連結底下的題目換一條線就變，和一般的題目不同', () => {
  const print = (body: string) => parseDeck(head('自然') + '- 甲 ^aaaaaa\n' + body).targets[0].prompts[0].fingerprint;
  const plain = print('    - 題？ :: 答\n');
  assert.equal(print('    - 出處：p.3\n    - 為什麼：x\n    - 選項：答;;乙\n    - 題？ :: 答\n'), plain);
  assert.equal(plain, parse('- 甲\n    - 題？ :: 答\n').targets[0].prompts[0].fingerprint, '和舊格式同一種算法');
  const linked = ['同一個道理：[[乙#^bbbbbb|乙]]', '要先會：[[乙#^bbbbbb|乙]]', '同一個道理：[[乙#^cccccc|乙]]', '同一個道理：乙'].map(link => print(`    - ${link}\n        - 題？ :: 答\n`));
  assert.equal(new Set([plain, ...linked]).size, 5);
  assert.equal(print('    - 同一個道理：[[改了檔名#^bbbbbb|別的字]]\n        - 題？ :: 答\n'), linked[0], '檔名和顯示的字不算');
});

// ── 補 ID ──

const fill = (text: string): string => { cases.add(text); return assignIds(text, { taken: new Set(), random: () => 0 }).text; };

void test('補 ID：一筆一個；以後再做底下的補；沿用、一般筆記、少縮一層的不補；標錯誤的照補', () => {
  const before = head('英文') + '- metro｜n. 捷運\n    - 拼字：a ==metro== b\n- 一般筆記\n    - 說明\n- 沿用：[[乙#^zzzzzz|乙]]\n    - 題？ :: 答\n- 沿用：[[乙#^zzzzzz|乙]] ^yyyyyy\n    - 題？ :: 答\n- 拼字：a ==b== c\n- 寫錯的\n    - 選項：a\n    - 題 ==a==\n- 直接寫的題目？ :: 答\n## 以後再做\n- 海風\n';
  const after = head('英文') + '- metro｜n. 捷運 ^aaaaaa\n    - 拼字：a ==metro== b\n- 一般筆記\n    - 說明\n- 沿用：[[乙#^zzzzzz|乙]]\n    - 題？ :: 答\n- 沿用：[[乙#^zzzzzz|乙]] ^yyyyyy\n    - 題？ :: 答\n- 拼字：a ==b== c\n- 寫錯的 ^aaaaab\n    - 選項：a\n    - 題 ==a==\n- 直接寫的題目？ ^aaaaac\n    - 直接寫的題目？ :: 答\n## 以後再做\n- 海風 ^aaaaad\n';
  assert.equal(fill(before), after);
  assert.equal(setTargetId(after, HEAD, null), after.replace(' ^aaaaaa', ''));
});

void test('補 ID：縮太多的一層改回來，讀到的不變', () => {
  assert.equal(fill('---\n科目: 英文\n格式: 2\n---\n- metro｜n. 捷運 ^aaaaaa\n        - 拼字：a ==metro== b\n        - 例句：c\n'), '---\n科目: 英文\n格式: 2\n---\n- metro｜n. 捷運 ^aaaaaa\n  - 拼字：a ==metro== b\n  - 例句：c\n');
});

after(() => {
  for (const text of cases) {
    const context = text.slice(0, 200), before = parse(text);
    for (const deck of [before, parse(fill(text))]) {
      assert.deepEqual(deck.points.flatMap(point => [...point.faces]), deck.targets, context + '：faces 和 targets 不是同一組');
      for (const point of deck.points) for (const face of point.faces) {
        assert.equal(face.id === null ? null : pointOf(face.id), point.id, context + '：鍵切回來不是那一筆');
        for (const each of face.variants ?? []) assert.equal(each.id, face.id, context);
        if (face.variants) assert.deepEqual(new Set(face.variants.flatMap(each => each.prompts)), new Set(face.prompts), context + '：每一題都在某一種裡');
      }
      const keys = deck.targets.flatMap(face => face.id ?? []);
      if (new Set(deck.points.map(point => point.id)).size === deck.points.length) assert.equal(new Set(keys).size, keys.length, context + '：同一個鍵出現兩次');
    }
    if (before.props.format !== 2) continue;
    const once = fill(text), filled = parse(once);
    assert.equal(fill(once), once, context + '：第二次改字');
    const content = (deck: Deck) => deck.points.map(({ name, ok, fields, prints, faces }) => ({ name, ok, fields, prints, faces: faces.map(face => [style(face), face.shared, face.prompts.map(({ line, ...rest }) => rest)]) }));
    assert.deepEqual(content(filled), content(before), context + '：補完 ID 讀到的不同');
    assert.deepEqual(filled.points.filter(point => point.id === null && !point.idCandidates && !point.noId), [], context + '：有沒補到的');
    const marked = markNeed(once, '0.8.0');
    if (marked !== null) assert.deepEqual(content(parse(marked)), content(filled), context + '：加標記之後讀到的不同');
  }
});
