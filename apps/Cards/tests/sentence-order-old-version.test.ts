import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { symlink } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gitEnv, pluginRoot } from '../tools/git.ts';
import { snapshot } from '../tools/compare/adapter.ts';
import { diffSnapshots } from '../tools/compare/snapshot.ts';
import { parseDeck } from '../src/core/deck/index.ts';
import { encodeEntry } from '../src/core/study/index.ts';
import { tempFolder } from './helpers/vault.ts';

// 好幾題的排序各科都能點，給舊版讀（題型模組任務說明 §2-4〈舊版相容與紀錄〉、格式查核 A1～A5、F3）：用真的 v0.6.0 標籤的程式。
// 舊版照翻面出這種目標；新版照句子排序出。兩版讀同一份筆記與紀錄（含混在一起的翻面自評與點選判定），指紋、到期、今天出哪一題都要相同，
// 只差卡型與題型；卡組不加需要版本，兩版都讀得到。
const root = fileURLToPath(new URL('../', import.meta.url));
const env = gitEnv();
const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim();
async function deployed(t: TestContext, tag: string): Promise<string> {
  const dir = await tempFolder(t, 'essence-v060-');
  git(root, 'clone', '-q', '--no-checkout', git(root, 'rev-parse', '--show-toplevel'), dir);
  git(dir, 'checkout', '-q', tag);
  const cards = join(dir, pluginRoot(dir, tag));
  await symlink(join(root, 'node_modules'), join(cards, 'node_modules'), 'junction');
  return cards;
}

const DECK = 'Essence Cards/社會/L2 開港.md';
const LOG = 'Essence Cards/紀錄/2026-11 iPhone-7f3a.jsonl';
const TEXT = `---
科目: 社會
---
- 開港前後的事件 排序 ^soc001
    - ==清廷戰敗==，==簽訂條約==，==開港通商==。
    - 牡丹社事件後，==沈葆楨來臺==，==增設府縣==，==開山撫番==。
`;
// 2026-11-30 20:00 +08:00
const NOW = Date.UTC(2026, 10, 30, 12);
const DAY = 86_400_000;
const [first, second] = parseDeck(TEXT).targets[0].prompts.map(prompt => prompt.fingerprint);
/** 舊版的翻面自評。 */
const flip = (t: string, r: string, v: string): string => JSON.stringify({ t, lt: 'soc001', r, v });
/** 新版的句子排序：一張卡一行，每一格同一個 v（格式查核 A2 那一行的形狀）。 */
const near = (t: string, v: string): string => encodeEntry(t, { lt: 'soc001', r: 'near', v, cell: 2, pick: '增設府縣', retry: 'right', also: [{ v, r: 'good', cell: 1, pick: '沈葆楨來臺' }, { v, r: 'near', cell: 3, pick: '開山撫番', retry: 'right' }] });
const good = (t: string, v: string): string => encodeEntry(t, { lt: 'soc001', r: 'good', v, cell: 1, pick: '清廷戰敗', also: [{ v, r: 'good', cell: 2, pick: '簽訂條約' }, { v, r: 'good', cell: 3, pick: '開港通商' }] });

const input = (now: number, lines: readonly string[]) => ({ now, offset: 480, files: { [DECK]: TEXT, [LOG]: lines.join('\n') + '\n' } });
async function both(old: string, now: number, lines: readonly string[]) {
  return { before: await snapshot(old, input(now, lines)), after: await snapshot(root, input(now, lines)) };
}

void test('v0.6.0 讀社會好幾題的排序：照翻面、沒有提示，指紋和新版相同；新版是句子排序，卡組不擋', async t => {
  const { before, after } = await both(await deployed(t, 'v0.6.0'), NOW, [flip('2026-11-20T20:00:00.000+08:00', 'good', first)]);
  for (const snap of [before, after]) {
    assert.deepEqual(snap.gates.decks, []);
    assert.deepEqual(snap.gates.held, []);
    assert.equal(snap.gates.incomplete, false);
    assert.deepEqual(snap.decks[0].problems, []);
    assert.deepEqual(snap.decks[0].targets[0].fingerprints, [first, second]);
  }
  assert.equal(before.decks[0].targets[0].kind, null);
  assert.deepEqual(after.decks[0].targets[0].kind, {
    id: 'order', style: 'sentence', items: [['清廷戰敗', '簽訂條約', '開港通商'], ['沈葆楨來臺', '增設府縣', '開山撫番']], marks: [[false, false, false], [false, false, false]],
  });
  // 只有舊版翻面的紀錄：新版接得上（不是新卡、到期同一刻、出同一題），只差題型與格數。
  assert.deepEqual(after.due, before.due);
  assert.notEqual(after.due.soc001, null);
  const pickOf = (snap: typeof before) => snap.today.map(item => [item.lt, item.lane, item.prompt]);
  assert.deepEqual(pickOf(after), pickOf(before));
  assert.deepEqual(pickOf(after), [['soc001', 'due', second]], '答對過基本題，換進階題');
  assert.deepEqual([before.today[0].type, after.today[0].type, after.today[0].cells], ['flip', 'order', 3]);
  // compare-versions 的報告列得出會變的目標（D-243 第 3 點合併前的清單）。
  assert.ok(diffSnapshots(before, after, ms => new Date(ms).toISOString()).includes(
    `${DECK} 的 soc001 的 kind：null → {"id":"order","style":"sentence","items":[["清廷戰敗","簽訂條約","開港通商"],["沈葆楨來臺","增設府縣","開山撫番"]],"marks":[[false,false,false],[false,false,false]]}`));
});

void test('兩台版本不同、紀錄混在一起：舊版讀得懂新版的一行，到期、今天出哪一題兩版都相同', async t => {
  const lines = [
    flip('2026-11-10T20:00:00.000+08:00', 'good', first),
    near('2026-11-14T20:00:00.000+08:00', second),
    flip('2026-11-18T20:00:00.000+08:00', 'good', second),
    good('2026-11-24T20:00:00.000+08:00', first),
  ];
  const old = await deployed(t, 'v0.6.0');
  for (let count = 1; count <= lines.length; count++) {
    const log = lines.slice(0, count);
    // 每一步都在新版算的到期之後看，今天的份才比得到出哪一題（B 的 L2 第一輪 R2：原本第 3、4 步還沒到期，比的是兩個空清單）。
    const due = (await snapshot(root, input(NOW, log))).due.soc001;
    assert.equal(typeof due, 'number', String(count));
    const { before, after } = await both(old, Math.max(NOW, Number(due) + DAY), log);
    for (const snap of [before, after]) {
      assert.deepEqual([snap.gates.decks, snap.gates.held, snap.gates.incomplete], [[], [], false], String(count));
    }
    assert.deepEqual(after.due, before.due, String(count));
    assert.deepEqual(after.days, before.days, String(count));
    const pickOf = (snap: typeof before) => snap.today.map(item => [item.lt, item.lane, item.prompt]);
    assert.deepEqual(pickOf(after), pickOf(before), String(count));
    assert.deepEqual(after.today.map(item => item.lt), ['soc001'], String(count));
    assert.deepEqual([before.today[0].type, after.today[0].type], ['flip', 'order'], String(count));
  }
});
