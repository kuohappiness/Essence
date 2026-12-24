import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck } from '../src/core/deck/index.ts';
import { cardOf } from '../src/core/study/index.ts';

// 格式 2 的排序：另一種排法的詞塊可以只差大小寫，字鍵的大小寫看每一行一起決定（syntax.md §12-4）。預期值照規範手寫。

const NOTE = '---\n科目: 英文\n格式: 2\n---\n';
const body = (question: string, ...others: string[]): string =>
  `- 語順 ^aaaaaa\n    - 排序：${question}\n` + others.map(other => `        - 另一種排法：${other}\n`).join('');

/** 出成卡之後的詞塊：題目那一行、每一種另一種排法；有哪些提示。 */
function read(text: string, note = NOTE) {
  const deck = parseDeck(note + text), target = deck.targets.at(0);
  const card = target?.ok && target.prompts.length ? cardOf({ lt: 'aaaaaa', deck: 'x.md', target, prompt: target.prompts[0], isNew: false, early: false }) : null;
  return { members: card?.group?.members ?? null, keys: [...card?.group?.keys ?? []].sort(), others: (card?.group?.order?.others ?? []).map(other => other.words), problems: deck.problems.map(({ line, level, code }) => [line, level, code]) };
}

void test('一行大寫、一行小寫：認得，字鍵用小寫；大寫在哪一行都一樣', () => {
  const lower = ['because', 'I was tired', 'I went to bed early'];
  const first = read(body('==Because== ==I was tired==, ==I went to bed early==.', '==I went to bed early== ==because== ==I was tired==.'));
  assert.deepEqual(first, { members: lower, keys: [...lower].sort(), others: [[lower[2], lower[0], lower[1]]], problems: [] });
  const second = read(body('==I went to bed early== ==because== ==I was tired==.', '==Because== ==I was tired==, ==I went to bed early==.'));
  assert.deepEqual([second.members, second.others, second.problems], [[lower[2], lower[0], lower[1]], [lower], []]);
});

void test('每一行都大寫：有一行不在句首的是名字，照留；都在句首的照原來的規則改小寫', () => {
  const name = read(body('==Kevin== ==went to the park== ==yesterday==.', '==Yesterday== ==Kevin== ==went to the park==.'));
  assert.deepEqual([name.members, name.others, name.problems], [['Kevin', 'went to the park', 'yesterday'], [['yesterday', 'Kevin', 'went to the park']], []]);
  const head = read(body('==Birds== ==sing== ==here== ==every day==.', '==Birds== ==sing== ==every day== ==here==.'));
  assert.deepEqual([head.members, head.others], [['birds', 'sing', 'here', 'every day'], [['birds', 'sing', 'every day', 'here']]]);
  const always = read(body('==On Monday== ==I== ==swim==.', '==I== ==swim== ==on Monday==.'));
  assert.deepEqual([always.members, always.others], [['on Monday', 'I', 'swim'], [['I', 'swim', 'on Monday']]]);
});

void test('先配一字不差的，剩下的要配得到唯一的一塊；US 和 us 是兩個字鍵', () => {
  const both = read(body('==US== ==helped== ==us== ==again==.', '==Again== ==US== ==helped== ==us==.'));
  assert.deepEqual([both.members, both.others, both.problems], [['US', 'helped', 'us', 'again'], [['again', 'US', 'helped', 'us']], []]);
  const unsure = read(body('==US== ==helped== ==us== ==again==.', '==Us== ==helped== ==uS== ==again==.'));
  assert.deepEqual([unsure.others, unsure.problems], [[], [[5, 'hint', 'order-alt-invalid']]]);
  const other = read(body('==He== ==runs== ==here==.', '==Here== ==he== ==walks==.'));
  assert.deepEqual([other.others, other.problems], [[], [[5, 'hint', 'order-alt-invalid']]]);
});

void test('只差大小寫、順序相同的不算另一種；兩種另一種排法只差大小寫也不重複算', () => {
  const same = read(body('==He== ==runs== ==here==.', '==he== ==runs== ==here==.'));
  assert.deepEqual([same.members, same.others, same.problems], [['he', 'runs', 'here'], [], [[5, 'hint', 'order-alt-invalid']]]);
  const twice = read(body('==Now== ==he== ==runs== ==here==.', '==He== ==runs== ==here== ==now==.', '==he== ==runs== ==here== ==now==.'));
  assert.deepEqual([twice.members, twice.others, twice.problems], [['now', 'he', 'runs', 'here'], [['he', 'runs', 'here', 'now']], [[5, 'hint', 'order-alt-invalid']]]);
});

void test('詞塊自己帶引號：兩種排法都認，引號裡的大寫照留', () => {
  const said = read(body('=="I am tired"==, ==she said== ==sadly==.', '==She said== ==sadly==, =="I am tired"==.'));
  assert.deepEqual([said.members, said.others, said.problems], [['"I am tired"', 'she said', 'sadly'], [['she said', 'sadly', '"I am tired"']], []]);
});

void test('第一個空格前面是開頭的引號、括號：沒寫另一種排法照出；寫了這一題不出，錯誤標在題目那一行', () => {
  const quoted = 'He said, "==we will go== ==tomorrow==."';
  assert.deepEqual(read(body(quoted)).members, ['we will go', 'tomorrow']);
  for (const head of ['He said, "', '(', '&ldquo;']) {
    const broken = read(body(`${head}==We will go== ==tomorrow==.`, '==Tomorrow== ==we will go==.'));
    assert.deepEqual([broken.members, broken.problems.filter(([, level]) => level === 'error')], [null, [[5, 'error', 'question-invalid']]], head);
  }
});

void test('舊格式不變：兩行只差大小寫的整行不認，開頭的引號只提示', () => {
  const old = '---\n科目: 英文\n---\n';
  const text = (question: string, other: string): string => `- 語順 排序 ^aaaaaa\n    - ${question}\n        - 另一種排法：${other}\n`;
  const loose = read(text('==Because== ==I was tired==, ==I went to bed early==.', '==I went to bed early== ==because== ==I was tired==.'), old);
  assert.deepEqual([loose.members, loose.others, loose.problems], [['because', 'I was tired', 'I went to bed early'], [], [[4, 'hint', 'order-alt-invalid']]]);
  const quoted = read(text('He said, "==we will go== ==tomorrow==."', '==tomorrow== ==we will go==.'), old);
  assert.deepEqual([quoted.members, quoted.problems], [['we will go', 'tomorrow'], [[4, 'hint', 'order-alt-invalid']]]);
});
