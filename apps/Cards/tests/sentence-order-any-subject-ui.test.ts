import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { App } from 'obsidian';
import type { Session } from '../src/review/index.ts';
import { setup } from './helpers/pick-session.ts';
import { renderReview, type ReviewUi } from './helpers/review-ui.ts';

// 別科的句子排序的畫面（題型模組任務說明 §2-2〈呈現〉、§2-4）：用 hook 替身跑真的 Review，守住 SentenceBody 決定中文畫面的那幾個值（B 的 L2 第一輪 R1）。
// 英文的畫面在 english-order-ui.test.ts；第一格前換不換行由 Markdown 收到的 english 決定，渲染器那一層在 sentence-order-any-subject-render.test.ts。
const NO_OWNER = { term: null, subject: null, unit: null };
async function show(t: TestContext, session: Session): Promise<ReviewUi> {
  const ui = await renderReview({
    app: {} as App, session, close: () => {}, openLink: () => {}, materials: () => [], owner: () => NO_OWNER, units: () => [],
    speech: { say: () => {}, stop: () => {} }, autoRead: { get: () => false, set: () => {} }, pickedAt: performance.now(),
  });
  t.after(() => { ui.unmount(); });
  await ui.settle();
  return ui;
}
const P = 'Essence Cards/自然/L3 酸鹼.md';
const DECK = `---
科目: 自然
---
- 酸鹼的判斷 排序 ^sci001
    - ==pH== ==小於 7== 是酸性。
    - ==石蕊試紙==，==變紅色==。
`;
const keyTexts = (ui: ReviewUi): string[] => ui.find('ec-pick-key').map(key => ui.text(key));
const slotTexts = (ui: ReviewUi): string[] => ui.find('ec-pick-slot').map(slot => ui.text(slot));

void test('自然卡組的句子排序：中文的畫面（lang="zh-Hant"、不加 is-english、Markdown 不照英文），沒有自動朗讀，第一格的 pH 不轉大寫', async t => {
  const h = await setup(t, { [P]: DECK });
  const s = await h.open({ subject: '自然' });
  const ui = await show(t, s);
  const card = ui.find('ec-pick')[0];
  assert.equal(card.props.className, 'ec-card ec-pick is-sentence');
  assert.equal(card.props.lang, 'zh-Hant');
  const markdown = ui.find('ec-pick-text')[0].children[0];
  assert.ok(typeof markdown !== 'string');
  assert.deepEqual([markdown.props.english, markdown.props.breakFirst], [false, false]);
  assert.equal(ui.find('ec-auto').length, 0, '中文的不念');
  assert.deepEqual([...keyTexts(ui)].sort(), ['pH', '小於 7']);
  for (const word of ['pH', '小於 7']) { h.clock.now += 400; ui.click(ui.find('ec-pick-key')[keyTexts(ui).indexOf(word)]); }
  assert.deepEqual(slotTexts(ui), ['pH', '小於 7']);
  h.clock.now += 400;
  ui.click(ui.find('ec-pick-check')[0]);
  assert.equal(ui.text(ui.find('ec-pick-mark')[0]), '✓');
});
