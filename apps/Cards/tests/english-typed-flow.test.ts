import test from 'node:test';
import assert from 'node:assert/strict';
import { questionType } from '../src/core/study/index.ts';
import { RATE_DELAY } from '../src/review/index.ts';
import type { Session } from '../src/review/index.ts';
import { setup, view } from './helpers/pick-session.ts';

// 文法與變化的打字卡（tasks/english-typed-order.md §2、§6-3）：createSession 接真的 createState。預期值照 D-121 與任務說明手寫。

const P = 'Essence Cards/英文/L3 文法.md';
const deck = (body: string): string => `---\n科目: 英文\n---\n${body}`;
const GRAMMAR = deck(`- 現在完成式（從過去持續到現在） 文法 ^grammr
    - I ＿＿ Tom since I was six. (know) :: have known | 've known
`);
const GIVEN = deck(`- 現在完成式（從過去持續到現在） 文法 ^grammr
    - （現在完成式）I ＿＿ Tom since I was six. (know) :: have known
`);
const INFLECTION = deck(`- lie（躺） 過去式 ^liepst
    - He ＿＿ on the bed last night.（躺） :: lay
`);
const typedOf = (s: Session) => {
  const typed = view(s).typed;
  assert.ok(typed, '不是打字卡');
  return typed;
};
function type(s: Session, text: string): void {
  s.act({ kind: 'input', text });
  s.act({ kind: 'submit' });
}

void test('文法是打字卡；拼錯進第 2 步，提示文法點；朗讀先念答案再念句子', async t => {
  const h = await setup(t, { [P]: GRAMMAR });
  const s = await h.open({ subject: '英文' });
  assert.equal(questionType(view(s).card), 'typed');
  assert.equal(view(s).english, true);
  type(s, 'knew');
  assert.deepEqual([typedOf(s).step, typedOf(s).hint], [2, '現在完成式']);
  type(s, 'have known');
  assert.equal(typedOf(s).finished, true);
  assert.deepEqual(view(s).autoRead, ['have known', 'I have known Tom since I was six.']);
  assert.equal(view(s).speakable, true);
});

void test('打縮寫的全寫也算對：結果那一行寫對中的答案；兩種都列時寫學生打的那一種', async t => {
  const deckWith = (answers: string): string => deck(`- 助動詞的否定 文法 ^doesnt\n    - I ＿＿ like it. (do) :: ${answers}\n`);
  for (const [answers, shown] of [["don't", "don't"], ["don't | do not", 'do not']]) {
    const h = await setup(t, { [P]: deckWith(answers) });
    const s = await h.open({ subject: '英文' });
    type(s, 'do not');
    assert.deepEqual([typedOf(s).finished, typedOf(s).first, typedOf(s).answer], [true, 'right', shown]);
  }
});

void test('題目已經寫了文法點：第 2 步跳過，紀錄的 retry 是 not-needed', async t => {
  const h = await setup(t, { [P]: GIVEN });
  const s = await h.open({ subject: '英文' });
  type(s, 'knew');
  assert.deepEqual([typedOf(s).step, typedOf(s).second], [3, 'not-needed']);
  type(s, 'have known');
  h.clock.now += RATE_DELAY;
  assert.equal(s.rate('near'), true);
  await h.state.flush();
  assert.deepEqual(h.log().map(({ lt, r, typed, retry }) => ({ lt, r, typed, retry })), [{ lt: 'grammr', r: 'near', typed: 'wrong', retry: 'not-needed' }]);
});

void test('變化的第 2 步提示原形（去掉意思的括號）', async t => {
  const h = await setup(t, { [P]: INFLECTION });
  const s = await h.open({ subject: '英文' });
  assert.equal(questionType(view(s).card), 'typed');
  type(s, 'lied');
  assert.deepEqual([typedOf(s).step, typedOf(s).hint], [2, 'lie']);
});

void test('朗讀的句子（L2 R4）：題目開頭的英文標籤、結尾的原形不念，句子中間的括號照念', async t => {
  const read = async (prompt: string, answer: string): Promise<readonly string[] | null> => {
    const h = await setup(t, { [P]: deck(`- 被動語態 文法 ^grammr\n    - ${prompt}\n`) });
    const s = await h.open({ subject: '英文' });
    type(s, 'xyz');
    type(s, answer);
    return view(s).autoRead;
  };
  assert.deepEqual(await read('(Passive Voice) I ＿＿ every day. (clean) :: am cleaned', 'am cleaned'), ['am cleaned', 'I am cleaned every day.']);
  assert.deepEqual(await read('I ＿＿ the keys (but not the phone) yesterday. (lose) :: lost', 'lost'), ['lost', 'I lost the keys (but not the phone) yesterday.']);
  assert.deepEqual(await read('**（Passive）** The window ＿＿ yesterday.（break） :: was broken', 'was broken'), ['was broken', 'The window was broken yesterday.']);
});

void test('朗讀的句子和第 2 步認標籤的寫法相同（L2 第二輪）：螢光筆的標籤、提示也拿掉；括號裡有 ＿＿ 的是句子本身', async t => {
  const read = async (prompt: string, answer: string): Promise<readonly string[] | null> => {
    const h = await setup(t, { [P]: deck(`- 被動語態 文法 ^grammr\n    - ${prompt}\n`) });
    const s = await h.open({ subject: '英文' });
    type(s, 'xyz');
    type(s, answer);
    return view(s).autoRead;
  };
  assert.deepEqual(await read('==(Passive Voice)== I ＿＿ every day. (clean) :: am cleaned', 'am cleaned'), ['am cleaned', 'I am cleaned every day.']);
  assert.deepEqual(await read('I ＿＿ every day. ==(clean)== :: am cleaned', 'am cleaned'), ['am cleaned', 'I am cleaned every day.']);
  const inner = await read('(On days when it ＿＿) I stay inside. :: rains', 'rains');
  assert.equal(inner?.length, 2);
  assert.match(inner?.[1] ?? '', /^On days when it rains\)? I stay inside\.$/u);
});
