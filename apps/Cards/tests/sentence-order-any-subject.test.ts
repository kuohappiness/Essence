import test from 'node:test';
import assert from 'node:assert/strict';
import { needsOf, parseDeck } from '../src/core/deck/index.ts';
import { questionType } from '../src/core/study/index.ts';
import { RATE_DELAY } from '../src/review/index.ts';
import { check, setup, tap, view } from './helpers/pick-session.ts';
import { kindPoem, kindSentence } from './helpers/kinds.ts';

// 好幾題的排序各科都能點（D-243，題型模組任務說明 §2）：非英文的卡組、名稱結尾「排序」、沒寫「全詩」、好幾題、每一題都讀得成句子的目標，
// 從翻面變成句子排序；畫面是中文（句首不轉大寫、第一格前不換行、不念）。預期值照任務說明 §2-2～2-4 與格式查核的例子手寫。

const deckOf = (subject: string | null, body: string) => parseDeck((subject === null ? '' : `---\n科目: ${subject}\n---\n`) + body);
const SOCIAL = `- 開港前後的事件 排序 ^soc001
    - ==清廷戰敗==，==簽訂條約==，==開港通商==。
    - 牡丹社事件後，==沈葆楨來臺==，==增設府縣==，==開山撫番==。
`;

void test('社會卡組好幾題的排序：句子排序，中文的畫面，句首一律不標，沒有提示', () => {
  const deck = deckOf('社會', SOCIAL);
  const target = deck.targets[0];
  assert.equal(kindPoem(target), undefined);
  assert.deepEqual(kindSentence(target), {
    title: '開港前後的事件',
    lang: 'zh-Hant',
    prompts: [
      { head: '', words: ['清廷戰敗', '簽訂條約', '開港通商'], tails: ['，', '，', '。'], starts: [false, false, false] },
      { head: '牡丹社事件後，', words: ['沈葆楨來臺', '增設府縣', '開山撫番'], tails: ['，', '，', '。'], starts: [false, false, false] },
    ],
  });
  assert.deepEqual(deck.problems, []);
  assert.deepEqual(needsOf(deck), [], '不加需要版本：舊版照翻面出，紀錄讀得懂（格式查核 A5）');
});

void test('中文的長詞塊、八格、單位與化學式：照樣是句子排序，句首不轉大寫（Fable F2）', () => {
  const long = deckOf('自然', `- 配製溶液的步驟 排序
    - ==先用天平秤取藥品==，==倒進乾淨的燒杯裡==，==加入少量的蒸餾水==，==用玻璃棒攪拌溶解==，==倒入容量瓶中定量==，==蓋上瓶塞上下搖勻==，==貼上標籤寫明濃度==，==放進櫃子妥善保存==。
    - ==先量取== ==5== ==mL== 的水。
    - ==pH== ==小於 7== 是酸性。
`).targets[0];
  const sentence = kindSentence(long);
  assert.equal(sentence?.lang, 'zh-Hant');
  assert.equal(sentence?.prompts[0].words.length, 8);
  assert.deepEqual(sentence?.prompts.map(each => each.starts), [Array<boolean>(8).fill(false), [false, false, false], [false, false]]);
  assert.deepEqual(sentence?.prompts[2].words, ['pH', '小於 7'], '字鍵照原文，不改大小寫');
});

void test('英文的卡組照舊：沒有 lang 這一欄，句首照 starts', () => {
  const target = deckOf('英文', `- 間接問句 排序
    - 我不知道。==where== ==he== ==lives==.
    - 你知道嗎？Do you know ==where== ==it== ==is==?
`).targets[0];
  const sentence = kindSentence(target);
  assert.equal(sentence !== undefined && 'lang' in sentence, false);
  assert.deepEqual(sentence?.prompts.map(each => each.starts), [[true, false, false], [false, false, false]]);
});

void test('沒寫科目、科目不是剛好「英文」的好幾題英文排序：照非英文，是中文的畫面（格式查核 F5）', () => {
  const body = `- 間接問句 排序
    - 我不知道。==where== ==he== ==lives==.
    - 你知道嗎？Do you know ==where== ==it== ==is==?
`;
  for (const subject of [null, '英語']) {
    const sentence = kindSentence(deckOf(subject, body).targets[0]);
    assert.equal(sentence?.lang, 'zh-Hant', String(subject));
    assert.deepEqual(sentence?.prompts.map(each => each.starts), [[false, false, false], [false, false, false]], String(subject));
  }
});

void test('非英文不認另一種排法（格式查核 F1 甲）：照背面補充、提示照舊、不算對的順序', () => {
  const deck = deckOf('社會', `- 開港的原因 排序
    - 課本說：==因為清廷戰敗==，==所以開港通商==。
        - 另一種排法：==所以開港通商==，==因為清廷戰敗==。
    - ==沈葆楨來臺==，==增設府縣==，==開山撫番==。
`);
  const target = deck.targets[0];
  const sentence = kindSentence(target);
  assert.equal(sentence?.lang, 'zh-Hant');
  assert.equal(sentence?.prompts[0].others, undefined);
  assert.deepEqual(target.prompts[0].extras, ['另一種排法：==所以開港通商==，==因為清廷戰敗==。']);
  assert.deepEqual(deck.problems.map(problem => [problem.code, problem.level, problem.line]), [['order-alt-invalid', 'hint', 4]]);
});

void test('全形的句末標點包進格裡不拿，留在字鍵上；半形的照舊拿（格式查核 F6）', () => {
  const sentence = kindSentence(deckOf('社會', `- 條約 排序
    - ==清廷戰敗，== ==簽訂條約。==
    - ==先簽約== ==再開港.==
`).targets[0]);
  assert.deepEqual(sentence?.prompts.map(each => [each.words, each.tails]), [[['清廷戰敗，', '簽訂條約。'], [' ', '']], [['先簽約', '再開港'], [' ', '.']]]);
});

void test('有一題讀不成句子，整個目標照翻面、不提示（格式查核 F4）', () => {
  const cells = ['==100== ==℃==', '==5~10 分鐘== ==煮沸==', '==>7== ==鹼性==', '==x_1== ==x_2==', '==$H_2O$== ==水==', '==[[清廷]]== ==戰敗==', '==A&amp;B== ==C==', '==清廷戰敗== 以後'];
  for (const cell of cells) {
    const deck = deckOf('自然', `- 步驟 排序\n    - ==先加熱==，==再攪拌==。\n    - ${cell}\n`);
    assert.equal(deck.targets[0].kind, undefined, cell);
    assert.deepEqual(deck.problems, [], cell);
  }
});

void test('釘住現狀：一題的照舊是全詩，詞塊有粗體、連結、公式也一樣；寫了全詩的好幾題照舊翻面', () => {
  assert.equal(kindPoem(deckOf('國語', '- 步驟 排序\n    - ==**加熱**==，==[[攪拌]]==。\n').targets[0])?.title, '步驟');
  assert.equal(kindPoem(deckOf('數學', '- 公式 排序\n    - ==$a$==＋==$b$==\n').targets[0])?.title, '公式');
  assert.equal(deckOf('社會', '- 開港 全詩 排序\n    - ==清廷戰敗==，==開港通商==。\n    - ==沈葆楨來臺==，==增設府縣==。\n').targets[0].kind, undefined);
});

void test('名稱只是剛好以單獨一段「排序」結尾的好幾題填空，也是句子排序（格式查核 F7，記成限制）', () => {
  const sentence = kindSentence(deckOf('資訊', `- 能說明氣泡 排序
    - 氣泡排序每一輪把==最大==的數移到==最後==。
    - 每一輪比較==相鄰==的兩個數，==順序不對==就交換。
`).targets[0]);
  assert.deepEqual(sentence?.prompts.map(each => each.words), [['最大', '最後'], ['相鄰', '順序不對']]);
});

const P = 'Essence Cards/社會/L2 開港.md';

void test('複習：社會的句子排序是點選，不算英文；紀錄和英文的句子排序同一種形狀，pick 是字鍵上的中文、cell 從 1 算', async t => {
  const h = await setup(t, { [P]: '---\n科目: 社會\n---\n' + SOCIAL });
  const s = await h.open({ subject: '社會' });
  const { card } = view(s);
  assert.equal(questionType(card), 'order');
  assert.equal(view(s).english, false);
  assert.deepEqual(card.group?.order, { head: '', tails: ['，', '，', '。'], starts: [false, false, false] });
  for (const key of ['清廷戰敗', '簽訂條約', '開港通商']) tap(h, s, key);
  check(h, s);
  const v = card.prompt.fingerprint;
  h.clock.now += RATE_DELAY;
  assert.equal(s.rate('good'), true);
  await h.state.flush();
  assert.deepEqual(h.log().map(({ t: _, ...line }) => line), [{
    lt: 'soc001', r: 'good', v, cell: 1, pick: '清廷戰敗',
    also: [{ v, r: 'good', cell: 2, pick: '簽訂條約' }, { v, r: 'good', cell: 3, pick: '開港通商' }],
  }]);
});
