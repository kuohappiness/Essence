import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck } from '../src/core/deck/index.ts';
import { cardOf } from '../src/core/study/index.ts';
import { RATE_DELAY } from '../src/review/index.ts';
import { check, setup, tap, texts, view } from './helpers/pick-session.ts';

// 英文排序句首那塊寫成大寫時，出卡照小寫出（D-266 第 4 點）。預期值照決定手寫。

const PATH = 'Essence Cards/英文/L3 排序.md';
const deckOf = (body: string, subject = '英文'): string => `---\n科目: ${subject}\n---\n${body}`;
const cardFrom = (text: string, at = 0) => {
  const target = parseDeck(text).targets[at];
  return cardOf({ lt: target.id ?? 'lt', deck: PATH, target, prompt: target.prompts[0], isNew: false, early: false });
};
const MOTHER = '- 主詞 排序 ^head01\n    - 我媽媽在煮晚餐。==My mother== ==is cooking== ==dinner==.\n';

void test('句首那塊開頭大寫：字鍵、答案、組員都換成小寫；題目的指紋不變', () => {
  const card = cardFrom(deckOf(MOTHER));
  assert.deepEqual(card.blanks.map(blank => blank.answer), ['my mother', 'is cooking', 'dinner']);
  assert.deepEqual([...(card.group?.keys ?? [])].sort(), ['dinner', 'is cooking', 'my mother']);
  assert.deepEqual(card.group?.members, ['my mother', 'is cooking', 'dinner']);
  const raw = parseDeck(deckOf(MOTHER)).targets[0];
  assert.equal(card.prompt.fingerprint, raw.prompts[0].fingerprint);
  assert.equal(raw.kind?.id === 'order' && raw.kind.order.style === 'sentence' ? raw.kind.order.prompts[0].words[0] : null, 'My mother', '卡組讀出來的詞塊照原文');
});

void test('保留大寫：I、全大寫、星期與月份、稱謂、卡組裡句中也大寫的字；別科不換', () => {
  const head = (block: string, extra = ''): string | undefined => cardFrom(deckOf(`- 主詞 排序 ^head02\n    - 中文。==${block}== ==is== ==here==.\n${extra}`)).blanks[0].answer;
  assert.equal(head("I'm"), "I'm");
  assert.equal(head('I'), 'I');
  assert.equal(head('TV'), 'TV');
  assert.equal(head('A boy'), 'a boy', '一個字母的 A 不算全大寫');
  assert.equal(head('Monday'), 'Monday');
  assert.equal(head('Mr. Lin'), 'Mr. Lin');
  assert.equal(head('Tom'), 'tom', '整份卡組沒在句中寫過');
  assert.equal(head('Tom', '- 朋友 英翻中 ^head03\n    - I play with ==Tom== every day. :: 我每天和湯姆玩\n'), 'Tom', '卡組裡句中寫過大寫');
  assert.equal(cardFrom(deckOf('- 先後 排序 ^head04\n    - 順序。==Alpha== ==beta==。\n    - 順序。==gamma== ==delta==。\n', '自然')).blanks[0].answer, 'Alpha', '別科不換');
});

void test('另一種排法裡同一塊也換', () => {
  const text = deckOf('- 合併 排序 ^head05\n    - 合成一句。==My mother== ==cooks== ==because== ==she is hungry==.\n        - 另一種排法：==because== ==she is hungry==, ==My mother== ==cooks==.\n');
  const card = cardFrom(text);
  assert.deepEqual(card.group?.order?.others?.map(other => other.words), [['because', 'she is hungry', 'my mother', 'cooks']]);
});

void test('人名的找法：句中前面是小寫字母或逗號加空白才算；句首、中文後面的不算；所有格照名字比', () => {
  const head = (block: string, extra: string): string | undefined => cardFrom(deckOf(`- 主詞 排序 ^head06\n    - 中文。==${block}== ==is== ==here==.\n${extra}`)).blanks[0].answer;
  const note = (sentence: string): string => `- 句子 英翻中 ^head07\n    - ${sentence} :: 中文\n`;
  assert.equal(head('Amy', note('I met Tom and, Amy.')), 'Amy', '逗號後面');
  assert.equal(head('Bob', note('Then Bob said hi.')), 'Bob', '小寫字母後面');
  assert.equal(head('Then', note('I was hungry. Then I ate.')), 'then', '句首不算');
  assert.equal(head('Ken', note('我和 Ken 去公園。')), 'ken', '中文後面不算');
  assert.equal(head("Tom's bag", note('I play with Tom.')), "Tom's bag", '所有格照名字比');
});

void test('複習畫面：字鍵是小寫，放進第一格顯示大寫、判對，紀錄的 pick 是字鍵上的字', async t => {
  const h = await setup(t, { [PATH]: deckOf(MOTHER) });
  const s = await h.open({ subject: '英文' });
  assert.deepEqual([...(view(s).card.group?.keys ?? [])].sort(), ['dinner', 'is cooking', 'my mother']);
  for (const word of ['my mother', 'is cooking', 'dinner']) tap(h, s, word);
  check(h, s);
  assert.deepEqual(view(s).pick?.cells.map(cell => cell.state), ['right', 'right', 'right']);
  assert.deepEqual(texts(s), ['my mother', 'is cooking', 'dinner'], '大寫是畫面（OrderCard）照 starts 轉的');
  h.clock.now += RATE_DELAY;
  assert.equal(s.rate('good'), true);
  await h.state.flush();
  assert.equal(h.log()[0].pick, 'my mother');
});
