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
import { view } from './helpers/pick-session.ts';
import { renderReview } from './helpers/review-ui.ts';
import type { ReviewUi } from './helpers/review-ui.ts';

// 格式 2 的複習畫面（syntax.md §12-6、§12-8）：沿用底下的題目，出處與錯誤回報看寫題目的那一篇；同一個字有好幾個意思時正面是例句。

const ORIGIN = 'Essence Cards/自然/2-2.md', CARRY = 'Essence Cards/自然/3-1.md';
const HEAD = (material: string) => `---\n科目: 自然\n格式: 2\n材料:\n  - "[[${material}]]"\n---\n`;

async function open(t: TestContext, texts: Record<string, string>, targets: string[], props: Partial<ReviewProps> = {}) {
  const clock = { now: Date.parse('2026-10-24T19:00:00.000+08:00') }, now = () => clock.now;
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
  return { ui, session, clock, spoken, reveal: () => { ui.key(' '); } };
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
    assert.deepEqual(shown(o.ui).map(([text]) => text), [front, ...texts === cases[0].texts ? ['light（燈）'] : [], 'n. 燈', 'Turn on the **light**, please.', '請開燈。']);
  }
});

/** 畫面由上往下的字：卡片的標題、題目、答案（`＝`）、補充（名稱｜內容）；選項是字鍵，不列。 */
function page(ui: ReviewUi): string[] {
  const lines: string[] = [];
  const texts = (node: Element): string => all(node).filter(each => each.type === 'markdown').map(each => String(each.props.text)).join(' ');
  const visit = (node: Element): void => {
    if (typeof node === 'string') return;
    const { className } = node.props, classes = typeof className === 'string' ? className.split(' ') : [];
    if (classes.includes('ec-pick-title') || classes.includes('ec-couplet-title')) lines.push('標題 ' + ui.text(node));
    else if (classes.includes('ec-ex-item')) lines.push(ui.text(all(node).find(each => each.props.className === 'ec-ex-label') ?? '') + '｜' + texts(node));
    else if (classes.includes('ec-a')) lines.push('＝' + texts(node));
    else if (node.type === 'markdown') lines.push(String(node.props.text).replace(/\p{Co}+/gu, '＿＿'));
    else node.children.forEach(visit);
  };
  visit(ui.root());
  return lines;
}
/** 點選與排序：每一格放對的字，再對答案。 */
function solve({ session, ui, clock }: Awaited<ReturnType<typeof open>>): Promise<void> {
  const { blanks, group } = view(session).card;
  assert.ok(group);
  blanks.forEach((blank, index) => {
    session.act({ kind: 'row', index });
    for (const key of blank.answers ?? [blank.answer ?? group.members[index]]) session.act({ kind: 'key', key, at: group.keys.indexOf(key) });
  });
  clock.now += 1000;
  session.act({ kind: 'check' });
  return ui.settle();
}

void test('每一種題型：正面沒有名稱、答案與說明；背面先是這一題的詳解，再是整筆的說明，為什麼放最上面', async t => {
  const word = '- metro｜n. 捷運 ^aaaaaa\n    - 動詞變化：a - b - c\n    - 為什麼：理由\n';
  const notes = '    - 什麼時候不適用：例外\n    - 怎麼分辨：分法\n    - 為什麼：理由\n', back = ['為什麼：｜理由', '什麼時候不適用：｜例外', '怎麼分辨：｜分法'];
  const detail = '        - 詳解：這一題\n';
  const cases: { kind: string; subject?: string; text: string; lt?: string; front: string[]; after: string[] }[] = [
    { kind: '一問一答', text: '- 道理在這裡 ^aaaaaa\n' + notes + '    - 甲是什麼？ :: 乙\n' + detail, front: ['甲是什麼？'], after: ['甲是什麼？', '＝乙', '詳解：｜這一題', ...back] },
    { kind: '挖空', text: '- 道理在這裡 ^aaaaaa\n' + notes + '    - 甲是==乙==\n' + detail, front: ['甲是==乙=='], after: ['甲是==乙==', '詳解：｜這一題', ...back] },
    { kind: '看英文想意思', subject: '英文', lt: 'aaaaaa.read', text: word, front: ['metro'], after: ['metro', '＝n. 捷運', '為什麼：｜理由', '動詞變化：｜a - b - c'] },
    { kind: '拼字，沒有中文的接上意思', subject: '英文', lt: 'aaaaaa.spell', text: word + "    - 拼字：Let's take the ==metro==.\n" + detail, front: ["Let's take the ＿＿.（捷運）"], after: ["Let's take the ＿＿.（捷運）", '詳解：｜這一題', '為什麼：｜理由', '動詞變化：｜a - b - c'] },
    { kind: '拼字，有中文的照寫', subject: '英文', lt: 'aaaaaa.spell', text: word + '    - 拼字：我們搭捷運。Take the ==metro==.\n', front: ['我們搭捷運。Take the ＿＿.'], after: ['我們搭捷運。Take the ＿＿.', '為什麼：｜理由', '動詞變化：｜a - b - c'] },
    { kind: '意思裡就有答案的不接', subject: '英文', lt: 'aaaaaa.past', text: '- go｜v. 去 (go-went-gone) ^aaaaaa\n    - 過去式：I ==went== home.\n', front: ['I ＿＿ home.'], after: ['I ＿＿ home.'] },
    { kind: '變化', subject: '英文', lt: 'aaaaaa.past', text: '- break｜v./n. 打破；adj. 破的 ^aaaaaa\n    - 過去式：The glass ==broke==.\n', front: ['The glass ＿＿.（打破；破的）'], after: ['The glass ＿＿.（打破；破的）'] },
    { kind: '打字', subject: '英文', text: '- 道理在這裡 ^aaaaaa\n' + notes + '    - 打字：他昨天去。He ==went== yesterday.\n' + detail, front: ['他昨天去。He ＿＿ yesterday.'], after: ['他昨天去。He ＿＿ yesterday.', '詳解：｜這一題', ...back] },
    { kind: '選項', text: '- 道理在這裡 ^aaaaaa\n' + notes + '    - 選項：甲;;乙;;丙\n    - 哪一個？ :: 乙\n' + detail, front: ['哪一個？＿＿'], after: ['哪一個？＿＿', '詳解：｜這一題', ...back] },
    { kind: '選項，好幾個答案', text: '- 道理在這裡 ^aaaaaa\n' + notes + '    - 選項：甲;;乙;;丙\n    - 哪幾個？ :: 乙;;甲\n' + detail, front: ['哪幾個？＿＿'], after: ['哪幾個？＿＿', '詳解：｜這一題', ...back] },
    { kind: '兩個選項出兩題，說明只寫一次', text: '- 道理在這裡 ^aaaaaa\n' + notes + '    - 選項：甲;;乙\n    - 第一題？ :: 乙\n' + detail + '    - 第二題？ :: 甲\n', front: ['第二題？＿＿', '第一題？＿＿'], after: ['第二題？＿＿', '第一題？＿＿', '詳解：｜這一題', ...back] },
    { kind: '比較', lt: 'aaaaaa:甲', text: '- 道理在這裡 ^aaaaaa\n' + notes + '    - 比較：甲;;乙;;丙\n    - 第一題==甲==\n' + detail + '    - 第二題==乙==\n', front: ['標題 甲、乙、丙', '第一題＿＿'], after: ['標題 甲、乙、丙', '第一題＿＿', '詳解：｜這一題', ...back] },
    { kind: '排序', subject: '英文', text: '- 道理在這裡 ^aaaaaa\n' + notes + '    - 排序：累了去睡。==I was tired==, ==so== ==I slept==.\n' + detail, front: ['累了去睡。＿＿, ＿＿ ＿＿.'], after: ['累了去睡。＿＿, ＿＿ ＿＿.', '詳解：｜這一題', ...back] },
    { kind: '全詩', subject: '國語', text: '## 詩名\n- 整首的順序 ^aaaaaa\n' + notes + '    - 全詩：==白日依山盡==，==黃河入海流==。\n' + detail, front: ['標題 詩名', '＿＿，', '＿＿。'], after: ['標題 詩名', '＿＿，', '＿＿。', '詳解：｜這一題', ...back] },
    { kind: '接句', subject: '國語', lt: 'aaaaaa.2', text: '## 詩名\n- 第一聯 ^aaaaaa\n' + notes + '    - 接句：白日依山盡，==黃河入海流==。\n' + detail, front: ['標題 詩名', '白日依山盡，', '==黃河入海流==。'], after: ['標題 詩名', '白日依山盡，', '==黃河入海流==。', '詳解：｜這一題', ...back] },
    { kind: '讀音有選項', subject: '國語', lt: 'aaaaaa.sound', text: '- 長｜ㄓㄤˇ、ㄔㄤˊ ^aaaaaa\n    - 怎麼記：說明\n    - 讀音：他長（＿＿）高。 :: ㄓㄤˇ\n        - 選項：ㄓㄤˇ;;ㄔㄤˊ;;ㄓㄤ\n', front: ['他長（＿＿）高。'], after: ['他長（＿＿）高。', '怎麼記：｜說明'] },
  ];
  for (const { kind, subject = '自然', text, lt = 'aaaaaa', front, after } of cases) await t.test(kind, async t => {
    const o = await open(t, { [ORIGIN]: `---\n科目: ${subject}\n格式: 2\n---\n` + text }, [lt]);
    assert.deepEqual(page(o.ui), front);
    const { card } = view(o.session);
    if (card.group) await solve(o);
    else if (card.typed) { o.session.input('zzz'); o.session.submit(); o.session.skip(); o.session.skip(); await o.ui.settle(); }
    else o.reveal();
    assert.deepEqual(page(o.ui), after);
  });
});
