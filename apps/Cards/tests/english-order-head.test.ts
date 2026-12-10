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
  assert.equal(head('U.S. citizens'), 'U.S. citizens', '帶句點的縮寫');
  assert.equal(head('U.K.'), 'U.K.');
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

// L2 R2：只看卡組正文的題目與目標那幾行（屬性、標題、連結不算），兩個大寫字連著寫、連字號的名字都要認得。
void test('L2 R2 人名只從正文的目標與題目找：屬性、標題、一般段落裡的大寫字不算', () => {
  const school = '- 主詞 排序 ^head08\n    - 學校八點上課。==School== ==starts== ==at eight==.\n';
  const text = `---\n年級學期: 國二上\n科目: 英文\n單元: L1 Back to School\n材料:\n  - "[[國二上英文 L1 Back to School]]"\n---\n## L1 Back to School\n見 [[國二上英文 L1 Back to School]]，或 [Back to School](https://example.com/to School)。\n${school}`;
  assert.equal(cardFrom(text).blanks[0].answer, 'school');
});

void test('L2 R2 兩個大寫字連著寫、連字號的名字：都算人名', () => {
  const head = (block: string, extra: string): string | undefined => cardFrom(deckOf(`- 主詞 排序 ^head10\n    - 中文。==${block}== ==is== ==here==.\n${extra}`)).blanks[0].answer;
  const note = (sentence: string): string => `- 句子 英翻中 ^head11\n    - ${sentence} :: 中文\n`;
  assert.equal(head('Smith', note('I saw John Smith yesterday.')), 'Smith');
  assert.equal(head('John', note('I saw John Smith yesterday.')), 'John');
  assert.equal(head('Anne-Marie', note('I met Anne-Marie yesterday.')), 'Anne-Marie');
  assert.equal(head('Anne', note('I met Anne-Marie yesterday.')), 'anne', '只寫過連字號的全名，單獨的 Anne 不算');
  assert.equal(head('Tom', note('Listen; Tom is here.')), 'Tom', '分號後面');
  assert.equal(head('Tom', note('Listen: Tom is here.')), 'Tom', '冒號後面');
  assert.equal(head('Then', '- 句子 英翻中 ^thenxx\n    - Then I ate. :: 然後我吃了\n'), 'then', '上一行結尾是小寫字母，換行後的句首不算');
});

// L2 第二輪：人名只從解析好的目標與題目找，換行寫法、編號清單、續行都照解析器；備註、一般清單、程式碼、引言、帶 BOM 的屬性不算。
void test('L2 第二輪 人名的證據跟著解析器走：CRLF、編號清單的題目算；備註、沒有題目的清單、程式碼、引言、屬性不算', () => {
  const tom = '- 主詞 排序 ^head12\n    - 中文。==Tom== ==is== ==here==.\n';
  const note = '- 句子 英翻中 ^head13\n    - I play with Tom. :: 我和湯姆玩\n';
  assert.equal(cardFrom(deckOf(tom + note).replace(/\n/g, '\r\n')).blanks[0].answer, 'Tom', 'CRLF');
  assert.equal(cardFrom(deckOf(tom + '- 句子 英翻中 ^head14\n    1. I play with Tom. :: 我和湯姆玩\n')).blanks[0].answer, 'Tom', '編號清單的題目');
  const school = '- 主詞 排序 ^head15\n    - 學校八點上課。==School== ==starts== ==at eight==.\n';
  const head = (text: string): string | undefined => cardFrom(text).blanks[0].answer;
  assert.equal(head(`﻿---\n科目: 英文\n單元: L1 Back to School\n---\n${school}`), 'school', '帶 BOM 的屬性');
  assert.equal(head(`--- \n科目: 英文\n單元: L1 Back to School\n---\n${school}`), 'school', '開頭 --- 後面有空白');
  assert.equal(head(deckOf(`${school}- 單元 ^head16\n    - 備註：from Back to School\n`)), 'school', '沒有題目的清單');
  assert.equal(head(deckOf(`${school}    - 備註：the unit Back to School\n`)), 'school', '備註');
  assert.equal(head(deckOf(`${school}\n\`\`\`\n- go back to School\n\`\`\`\n`)), 'school', '程式碼');
  assert.equal(head(deckOf(`${school}\n> - go back to School\n`)), 'school', '引言');
});

// L2 第三輪：沒寫名稱的目標（名稱是題目接成一行）不拿名稱當證據；寫錯位置的另一種排法也不算。
void test('L2 第三輪 沒寫名稱的目標、寫錯位置的另一種排法：不當人名的證據', () => {
  const school = '- 主詞 排序 ^head17\n    - 學校八點上課。==School== ==starts== ==at eight==.\n';
  const head = (extra: string): string | undefined => cardFrom(deckOf(school + extra)).blanks[0].answer;
  assert.equal(head('- Here is ==a school==\n  School starts at eight.\n'), 'school', '沒寫名稱的填空，續行的句首');
  assert.equal(head('- Translate this word\n  School starts at eight. :: Done.\n'), 'school', '沒寫名稱的問答，續行的句首');
  assert.equal(head('    - 另一種排法：==at eight==, ==School== ==starts==.\n'), 'school', '和題目同層的另一種排法');
  assert.equal(head('- 句子 英翻中 ^head18\n    - 翻譯 :: Done.\n      另一種排法：==at eight==, ==School== ==starts==.\n'), 'school', '接在答案續行的另一種排法');
});
