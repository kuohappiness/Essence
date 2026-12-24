import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import type { App } from 'obsidian';
import { parseDeck } from '../src/core/deck/index.ts';
import { encodeEntry } from '../src/core/study/index.ts';
import { createSession } from '../src/review/index.ts';
import type { ReviewProps } from '../src/ui/Review.tsx';
import { createState } from '../src/state/index.ts';
import { createMemoryFiles } from './helpers/memory-files.ts';
import { renderReview } from './helpers/review-ui.ts';
import type { ReviewUi } from './helpers/review-ui.ts';

// 格式 2 的複習畫面（syntax.md §12-6、§12-8）：沿用底下的題目，出處與錯誤回報看寫題目的那一篇；同一個字有好幾個意思時正面是例句。

const ORIGIN = 'Essence Cards/自然/2-2.md', CARRY = 'Essence Cards/自然/3-1.md';
const HEAD = (material: string) => `---\n科目: 自然\n格式: 2\n材料:\n  - "[[${material}]]"\n---\n`;

async function open(t: TestContext, texts: Record<string, string>, targets: string[], props: Partial<ReviewProps> = {}) {
  const now = () => Date.parse('2026-10-24T19:00:00.000+08:00');
  const state = createState({ files: createMemoryFiles(texts).files, device: 'PC-test', build: '0.8.0+1a2b3c4', delay: 30, fillIds: false, now, offset: () => 480 });
  t.after(() => state.close());
  await state.ready();
  const session = createSession({ state, pick: { targets, since: now() }, now });
  await session.ready();
  const spoken: string[] = [];
  // 每份材料都有 ^fig2-3：連到哪一份，就是照哪一篇的材料找的。
  const app = { metadataCache: { getFirstLinkpathDest: (link: string) => ({ path: link + '.md' }), getFileCache: () => ({ blocks: { 'fig2-3': {} } }) } } as unknown as App;
  const materials = (path: string): readonly string[] => state.decks().find(entry => entry.path === path)?.deck.props.materials ?? [];
  const ui = await renderReview({
    app, session, close: () => {}, openLink: () => {}, materials, owner: () => ({ term: null, subject: null, unit: null }), units: () => [],
    speech: { say: list => { spoken.push(...list); }, stop: () => {} }, autoRead: { get: () => true, set: () => {} }, pickedAt: performance.now(), ...props,
  });
  t.after(() => { ui.unmount(); session.close(); });
  return { ui, spoken, reveal: () => { ui.key(' '); } };
}
type Element = Parameters<ReviewUi['text']>[0];
const all = (node: Element): Exclude<Element, string>[] => typeof node === 'string' ? [] : [node, ...node.children.flatMap(all)];
/** 畫面上每一段 Markdown：文字與它裡面的連結照哪一篇解析。 */
const shown = (ui: ReviewUi): unknown[][] => all(ui.root()).filter(node => node.type === 'markdown').map(node => [node.props.text, node.props.sourcePath]);

void test('沿用底下的題目：出處用那一篇寫的，連到那一篇的材料；回報問題也是那一篇；原來的題目照舊', async t => {
  const origin = HEAD('課本二') + '- 溶解 ^aaaaaa\n    - 原來的？ :: 甲\n    - 出處：圖 2-3\n', carry = HEAD('課本三') + '- 沿用：[[2-2#^aaaaaa|溶解]]\n    - 沿用的？ :: 乙\n    - 出處：圖 2-3；第 40 頁\n';
  // 昨天答過原來那一題，今天就輪到沿用的。
  const yesterday = encodeEntry('2026-10-23T19:00:00.000+08:00', { lt: 'aaaaaa', r: 'good', v: parseDeck(origin).targets[0].prompts[0].fingerprint }) + '\n';
  const cases = [
    { log: '', from: ORIGIN, texts: ['原來的？', '甲'], tips: ['圖 2-3 ↗'], link: '課本二.md#^fig2-3' },
    { log: yesterday, from: CARRY, texts: ['沿用的？', '乙'], tips: ['圖 2-3 ↗', '第 40 頁 ↗'], link: '課本三.md#^fig2-3' },
  ];
  for (const { log, from, texts, tips, link } of cases) {
    const links: string[][] = [], reported: unknown[] = [];
    const o = await open(t, { [ORIGIN]: origin, [CARRY]: carry, 'Essence Cards/紀錄/2026-10 PC-test.jsonl': log }, ['aaaaaa'], { openLink: (to, path) => { links.push([to, path]); }, onReport: (kind, card) => { reported.push([kind, card.deck, card.lt]); } });
    o.reveal();
    assert.deepEqual(shown(o.ui), texts.map(text => [text, from]));
    o.ui.click(o.ui.find('ec-tools').flatMap(all).find(node => node.type === 'button')!);
    assert.deepEqual(o.ui.find('ec-tip').map(o.ui.text), tips);
    o.ui.click(o.ui.find('ec-tip')[0]);
    assert.deepEqual(links, [[link, from]]);
    o.ui.click(o.ui.find('ec-flag')[0]);
    o.ui.click(o.ui.find('ec-report-item')[0]);
    assert.deepEqual(reported, [['content', from, 'aaaaaa']]);
  }
});

void test('同一個字有好幾個意思：正面是例句，喇叭與自動朗讀也念例句，背面照舊；只有一個意思時正面是字', async t => {
  const head = '---\n科目: 英文\n格式: 2\n---\n', light = '- light（燈）｜n. 燈 ^aaaaaa\n    - 例句：Turn on the **light**, please. 請開燈。\n';
  const other = { 'Essence Cards/英文/b.md': head + '- light（輕的）｜adj. 輕的 ^bbbbbb\n    - 例句：This box is **light**. 這個箱子很輕。\n' };
  const cases = [
    { texts: { 'Essence Cards/英文/a.md': head + light, ...other }, front: 'Turn on the **light**, please.', say: 'Turn on the light, please.' },
    { texts: { 'Essence Cards/英文/a.md': head + light.replace('（燈）', '') }, front: 'light', say: 'light' },
  ];
  for (const { texts, front, say } of cases) {
    const o = await open(t, texts, ['aaaaaa.read']);
    assert.deepEqual([shown(o.ui).map(([text]) => text), o.spoken, o.ui.find('ec-say').map(each => each.props['aria-label'])], [[front], [say], ['朗讀 ' + say]]);
    o.reveal();
    assert.deepEqual(shown(o.ui).map(([text]) => text), [front, 'n. 燈', 'Turn on the **light**, please.', '請開燈。']);
  }
});
