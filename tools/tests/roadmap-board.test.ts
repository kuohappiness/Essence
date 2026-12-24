import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { access, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { RELEASE_ROADMAP, ROADMAP, RoadmapError, findPrivate, headline, isYours, mergeDone, parseDone, parsePluginWorks, parseTopWorks, parseVault, renderBoard, type Roadmap } from '../roadmap-board.ts';

/** 一份 roadmap 自己做成白板的資料（命令列是把每份合起來）。 */
const parseRoadmap = (source: string, file = ROADMAP): Roadmap => ({ works: parseTopWorks(source, file), done: parseDone(source, file), vault: parseVault(source) });

const SAMPLE = `# 標題

更新：2026-11-16

## 現在在哪裡

說明段落。

| 工作 | 狀態 | 下一步 | 等誰 | 入口 |
|---|---|---|---|---|
| 甲 \\| 乙 | 用 \`a\\|b\` 也行 | 看[任務](../tasks/x.md)、[討論](<../Claude Codex Discussion/y.md>) | 使用者 | [D-1](decisions.md#d-1-標題) |
| 更新與相容 | 正式使用的 vault 現在是 \`0.5.0\`（2026-11-14，見已完成） | [本頁](#已完成) | 下一版 | |
| 丙 | 狀態 | 下一步 | 等觸發點 | |
| 丁 | 狀態 | 下一步 | 觸發點 | |

## 已完成

| 日期 | 工作 |
|---|---|
| 2026-11-16 | 接句卡合併進 \`main\`：細節 |
| 2026-11-15 | 只是決定：沒有合併 |
| 2026-11-14 | 升正式版 \`0.5.0\`（tag \`v0.5.0\`）裝到正式 vault |
| 2026-11-13 | 設定合併進 \`main\`，已在 0.5.0 |
`;

void test('最上層的入口讀得出來；Cards 的 roadmap 讀得出已完成與正式 vault 的版本', () => {
  const read = (file: string) => readFileSync(new URL('../../' + file, import.meta.url), 'utf8');
  // 最上層可以暫時沒有跨外掛的工作：空的狀態板合法，讀得出來就好（L2 R1）。
  assert.doesNotThrow(() => parseTopWorks(read(ROADMAP)));
  assert.ok(parseDone(read(RELEASE_ROADMAP), RELEASE_ROADMAP).length >= 1);
  assert.match(parseVault(read(RELEASE_ROADMAP))?.version ?? '', /^\d+\.\d+\.\d+/);
  assert.ok(parsePluginWorks(read(RELEASE_ROADMAP), RELEASE_ROADMAP).every(work => work.name.text.startsWith('Cards｜')));
});

void test('最上層的入口不需要「已完成」：沒有那一節時已完成是空的', () => {
  const top = SAMPLE.slice(0, SAMPLE.indexOf('## 已完成'));
  assert.equal(parseTopWorks(top).length, 4);
  assert.deepEqual(parseDone(top, ROADMAP), []);
});

void test('正式 vault 只看〈現在在哪裡〉段落裡「正式使用的…vault 現在是 `x`（日期」那一句：中間可以有量詞，版本可以帶 +commit；沒寫是 null', () => {
  const section = (line: string) => `# R\n\n## 現在在哪裡\n\n${line}\n`;
  assert.deepEqual(parseVault(section('正式使用的 vault 現在是 `0.5.0`（2026-11-14，見已完成）')), { version: '0.5.0', date: '2026-11-14' });
  assert.deepEqual(parseVault(section('正式使用的兩個 vault 現在是 `0.7.1`（2026-12-20，[清單](x.md)）')), { version: '0.7.1', date: '2026-12-20' });
  assert.deepEqual(parseVault(section('正式使用的 vault 現在是 `v0.7.0+88c9ec8b`（2026-12-16）')), { version: '0.7.0+88c9ec8b', date: '2026-12-16' });
  // 已完成裡的「升正式版」與狀態板表格裡的那句都不算：版本只寫在那一句（D-274，不再從已完成猜）。
  assert.equal(parseVault(SAMPLE), null);
  // 只看〈現在在哪裡〉的一般段落：程式碼區塊、表格與〈已完成〉裡的舊句不算，前面有舊例子也不會蓋掉現行那一句（L2 R2）。
  const now = '正式使用的兩個 vault 現在是 `0.7.1`（2026-12-20）';
  const old = '正式使用的兩個 vault 現在是 `0.6.0`（2026-11-20）';
  assert.deepEqual(parseVault(['# R', '', '```', old, '```', '', '## 現在在哪裡', '', '```', old, '```', '', now, ''].join('\n')), { version: '0.7.1', date: '2026-12-20' });
  assert.equal(parseVault(['# R', '', '## 現在在哪裡', '', '| 工作 |', '|---|', `| ${old} |`, '', '## 已完成', '', old, ''].join('\n')), null);
  // 引用框、清單、段落中間與 HTML 註解裡的舊句不算；引用框裡的小標不會結束這一節（L2 第二輪）。
  const nested = ['# R', '', '## 現在在哪裡', '', `> ${old}`, '', `- ${old}`, '', `說明：\`${old}\``, '', `<!-- ${old} -->`, '', '> ## 引用的小標', '', now, ''].join('\n');
  assert.deepEqual(parseVault(nested), { version: '0.7.1', date: '2026-12-20' });
  // 多行 HTML 註解裡有空行與 ## 也不算；新的頂層 # 結束這一節（L2 第三輪）。
  assert.deepEqual(parseVault(['# R', '', '## 現在在哪裡', '', '<!--', '', old, '', '## 已完成', '', '-->', '', now, ''].join('\n')), { version: '0.7.1', date: '2026-12-20' });
  assert.equal(parseVault(['# R', '', '## 現在在哪裡', '', '說明。', '', '# 附錄', '', old, ''].join('\n')), null);
});

void test('格子裡跳脫的 \| 留在同一格，反引號裡的也是', () => {
  const [first] = parseRoadmap(SAMPLE).works;
  assert.equal(first.name.text, '甲 | 乙');
  assert.equal(first.status.html, '用 <code>a|b</code> 也行');
  assert.equal(first.waiting.text, '使用者');
});

void test('反引號裡沒跳脫的 | 會切格（GFM），整列錯位前就報出行號', () => {
  const source = SAMPLE.replace('`a\\|b`', '`a|b`');
  assert.throws(() => parseRoadmap(source), (error: unknown) => error instanceof RoadmapError && error.line === 11 && error.message.includes('\|'));
});

void test('連結改成 GitHub 上的網址：相對 docs/ 的、上一層的、有空白的、roadmap 內的錨點', () => {
  const [first, second] = parseRoadmap(SAMPLE).works;
  assert.match(first.next.html, /href="https:\/\/github\.com\/kuohappiness\/Essence\/blob\/main\/tasks\/x\.md"/);
  assert.match(first.next.html, /href="https:\/\/github\.com\/kuohappiness\/Essence\/blob\/main\/Claude%20Codex%20Discussion\/y\.md"/);
  assert.match(first.entry.html, /href="https:\/\/github\.com\/kuohappiness\/Essence\/blob\/main\/docs\/decisions\.md#d-1-/);
  assert.match(second.next.html, /href="https:\/\/github\.com\/kuohappiness\/Essence\/blob\/main\/docs\/roadmap\.md#/);
  assert.match(second.status.html, /<code>0\.5\.0<\/code>/);
});

void test('file: 與本機路徑的連結只留文字', () => {
  const source = SAMPLE.replace('[D-1](decisions.md#d-1-標題)', '[本機](file:///C:/x.md) [根](/abs.md)');
  const entry = parseRoadmap(source).works[0].entry;
  assert.doesNotMatch(entry.html, /href/);
  assert.match(entry.html, /根$/);
});

void test('最近完成合併每份 roadmap 的〈已完成〉：照日期新到舊，同一天照 roadmap 的順序與原本的順序；沒有表的那份是空的', () => {
  const table = (rows: string[]) => `# R\n\n## 現在在哪裡\n\n## 等觸發點\n\n## 已完成\n\n| 日期 | 工作 |\n|---|---|\n${rows.join('\n')}\n`;
  const top = parseDone(table(['| 2026-11-22 | 頂甲 |', '| 2026-11-20 | 頂乙 |']), ROADMAP);
  const cards = parseDone(table(['| 2026-11-22 | 卡甲 |', '| 2026-11-21 | 卡乙 |', '| 2026-11-20 | 卡丙 |']), RELEASE_ROADMAP);
  const empty = parseDone('# R\n\n## 現在在哪裡\n\n## 等觸發點\n\n## 已完成\n\n還沒有。\n', 'apps/Mindboard/docs/roadmap.md');
  assert.deepEqual(empty, []);
  assert.deepEqual(mergeDone([top, cards, empty]).map(d => d.work.text), ['頂甲', '卡甲', '卡乙', '頂乙', '卡丙']);
  const html = renderBoard({ ...parseRoadmap(SAMPLE), done: mergeDone([top, cards]) }, '2026/11/22 10:00');
  assert.ok(html.indexOf('頂甲') < html.indexOf('卡丙'));
});

void test('欄的順序換了照樣讀；少了必要的欄報出行號與欄名', () => {
  const swapped = SAMPLE.replace('| 工作 | 狀態 | 下一步 | 等誰 | 入口 |', '| 工作 | 狀態 | 下一步 | 入口 | 等誰 |');
  assert.equal(parseRoadmap(swapped).works[0].waiting.text, 'D-1');
  const missing = SAMPLE.replace('| 工作 | 狀態 | 下一步 | 等誰 | 入口 |', '| 工作 | 狀態 | 下一步 | 卡在 | 入口 |');
  assert.throws(() => parseRoadmap(missing), (error: unknown) => error instanceof RoadmapError && error.line === 9 && error.message.includes('等誰'));
});

void test('已完成的摘要取到第一個冒號或逗號，太長截斷', () => {
  assert.equal(headline('接句卡合併進 main：細節'), '接句卡合併進 main');
  assert.equal([...headline('一'.repeat(50))].length, 36);
});

void test('等你：等誰寫到「使用者」的排最前、不另標等誰；其餘在「進行中」標出等誰；頁面有版本、不帶出本機路徑與信箱', () => {
  const roadmap = parseRoadmap(SAMPLE);
  assert.deepEqual(roadmap.works.map(isYours), [true, false, false, false]);
  const html = renderBoard(roadmap, '2026/11/16 10:00');
  assert.ok(html.indexOf('等你') < html.indexOf('甲 | 乙') && html.indexOf('甲 | 乙') < html.indexOf('進行中') && html.indexOf('進行中') < html.indexOf('更新與相容'));
  assert.match(html, /更新與相容<span class="who">下一版<\/span>/);
  assert.match(html, /<code>0\.5\.0<\/code>/);
  assert.equal(findPrivate(html), null);
  assert.match(renderBoard({ works: [], done: [], vault: null }, 'x'), /現在沒有要你決定或動手的事/);
  assert.match(findPrivate('寫到 C:\\Users\\someone\\x') ?? '', /本機路徑/);
  assert.match(findPrivate('聯絡 someone@example.com') ?? '', /電子郵件/);
  assert.equal(findPrivate('12345+bot@users.noreply.github.com'), null);
  // 行內格式切開的信箱：原始碼看不出來，畫面上連在一起（L2 R1）。信箱是自編的，拆開寫本檔才不會被掃到。
  assert.match(findPrivate('<p>聯絡 <strong>learner</strong>' + '@' + 'example.test</p>') ?? '', /電子郵件/);
  assert.match(findPrivate('<p>寫到 <code>C:</code>\\Users\\x</p>') ?? '', /本機路徑/);
  // 相鄰兩段各自的字不會接成信箱（L2 第二輪 R1）。
  assert.equal(findPrivate('<p>alpha</p><p><a href="https://x.invalid/#sdk">@scope.package</a></p>'), null);
  assert.equal(findPrivate('<h3>發版 0.7.1<span class="who">@release.test</span></h3>'), null);
});

// D-208 第一步 §8：外掛的 roadmap（自編的，放在暫存資料夾）。
const PLUGIN_SAMPLE = `# Mindboard 路線圖

## 現在在哪裡

| 工作 | 狀態 | 下一步 | 等誰 |
|---|---|---|---|
| 畫布 | 規畫中 | 看[任務](../tasks/canvas.md)、[本頁](#現在在哪裡) | 使用者 |
`;
const MINDBOARD = 'apps/Mindboard/docs/roadmap.md';

void test('§8 外掛的 roadmap：只讀現在在哪裡，名稱前加外掛名，連結以它自己的資料夾為準', () => {
  const [work] = parsePluginWorks(PLUGIN_SAMPLE, MINDBOARD);
  assert.equal(work.name.text, 'Mindboard｜畫布');
  assert.match(work.next.html, /href="https:\/\/github\.com\/kuohappiness\/Essence\/blob\/main\/apps\/Mindboard\/tasks\/canvas\.md"/);
  assert.match(work.next.html, /href="https:\/\/github\.com\/kuohappiness\/Essence\/blob\/main\/apps\/Mindboard\/docs\/roadmap\.md#/);
  // 同樣的寫法在最上層指回最上層的位置。
  const [top] = parseRoadmap(SAMPLE.replace('../tasks/x.md', '../tasks/canvas.md')).works;
  assert.match(top.next.html, /href="https:\/\/github\.com\/kuohappiness\/Essence\/blob\/main\/tasks\/canvas\.md"/);
  // 外掛的 roadmap 少了必要的欄照樣報出行號。
  assert.throws(() => parsePluginWorks(PLUGIN_SAMPLE.replace('| 等誰 |', '|').replace('|---|---|---|---|', '|---|---|---|').replace(' | 使用者 |', ' |'), MINDBOARD),
    (error: unknown) => error instanceof RoadmapError && error.line === 5 && error.message.includes('等誰'));
});

void test('§8 命令列：白板帶上外掛的列與來源；--check 只解析、不產生網頁，寫壞的外掛 roadmap 報檔案與行號；--staged 讀暫存區；私人資訊也擋', async t => {
  const root = await mkdtemp(join(tmpdir(), 'essence-roadmap-board-'));
  t.after(() => rm(root, { recursive: true, force: true }));
  const script = fileURLToPath(new URL('../roadmap-board.ts', import.meta.url));
  const env = { ...process.env };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  const put = async (path: string, text: string) => {
    await mkdir(dirname(join(root, path)), { recursive: true });
    await writeFile(join(root, path), text);
  };
  const board = (...args: string[]) => execFileSync(process.execPath, [script, '--root', root, ...args], { encoding: 'utf8', stdio: 'pipe', env });
  await put(ROADMAP, SAMPLE.slice(0, SAMPLE.indexOf('## 已完成')));
  await put(MINDBOARD, PLUGIN_SAMPLE);
  await put('apps/Capture/docs/backlog.md', '# 沒有 roadmap 的外掛不讀\n');
  await put('docs/progress-map.md', '## 製卡\n\n說明。\n\n### 手寫\n\n| | 功能 | 現況 |\n|:-:|---|---|\n|  | 卡片 | [a](../apps/Cards/docs/tasks/a.md) |\n');
  await put('apps/Cards/docs/tasks/a.md', '# A\n\n狀態：實作中｜下一步：寫｜等誰：Claude\n');
  // 沒有 Cards 的 roadmap：正式 vault 讀不到，報出那份檔。
  assert.throws(() => board('--check'), (error: { status: number; stderr: string }) => error.status === 1 && error.stderr.includes(`${RELEASE_ROADMAP}  找不到這份檔`));
  await put(RELEASE_ROADMAP, SAMPLE.replace('| 甲 \\| 乙 |', '| 卡片 |'));
  assert.match(board('--check'), /進度白板讀得出來：docs\/roadmap\.md、apps\/Cards\/docs\/roadmap\.md、apps\/Mindboard\/docs\/roadmap\.md、docs\/progress-map\.md/);
  await assert.rejects(access(join(root, '_site')), { code: 'ENOENT' });
  board('--out', 'out/board.html');
  const html = await readFile(join(root, 'out/board.html'), 'utf8');
  assert.match(html, /<h3>Mindboard｜畫布/);
  assert.match(html, /<h3>Cards｜卡片/);
  assert.match(html, /<code>0\.5\.0<\/code>/);
  assert.match(html, /來源：<a href="https:\/\/github\.com\/kuohappiness\/Essence\/blob\/main\/docs\/roadmap\.md"[^>]*>docs\/roadmap\.md<\/a>、<a href="[^"]*apps\/Cards\/docs\/roadmap\.md"[^>]*>[^<]*<\/a>、<a href="[^"]*apps\/Mindboard\/docs\/roadmap\.md"/);
  assert.match(html, /id="map"/);
  assert.match(html, /下一步：寫/);
  // D-276：外掛還沒做完的任務沒連進功能地圖，--check 擋下。
  await put('apps/Cards/docs/tasks/b.md', '# B\n\n狀態：規劃中｜下一步：寫｜等誰：Claude\n');
  assert.throws(() => board('--check'), (error: { status: number; stderr: string }) => error.status === 1 && error.stderr.includes('apps/Cards/docs/tasks/b.md  還沒做完、沒連進功能地圖'));
  await put('apps/Cards/docs/tasks/b.md', '# B\n\n狀態：已合併｜完成：好了\n');
  // 寫壞的外掛 roadmap：--check 報檔案與行號。
  const broken = PLUGIN_SAMPLE.replace('| 工作 | 狀態 | 下一步 | 等誰 |', '| 工作 | 狀態 | 下一步 | 卡在 |');
  await put(MINDBOARD, broken);
  assert.throws(() => board('--check'), (error: { status: number; stderr: string }) =>
    error.status === 1 && error.stderr.includes(`${MINDBOARD}:5  「現在在哪裡」的表格少了「等誰」這一欄`));
  // --staged：工作樹修好了、暫存區還是壞的照樣擋。
  const git = (...args: string[]) => execFileSync('git', args, { cwd: root, env, stdio: 'pipe' });
  git('init', '-q');
  git('add', '--', ROADMAP, RELEASE_ROADMAP, MINDBOARD, 'docs/progress-map.md', 'apps/Cards/docs/tasks/a.md');
  await put(MINDBOARD, PLUGIN_SAMPLE);
  assert.match(board('--check'), /讀得出來/);
  assert.throws(() => board('--check', '--staged'), (error: { status: number; stderr: string }) => error.status === 1 && error.stderr.includes(`${MINDBOARD}:5`));
  // --check 也查白板會不會帶出私人資訊（Pages 產生時同樣會擋）。信箱是自編的，拆開寫本檔才不會被掃到。
  await put(MINDBOARD, PLUGIN_SAMPLE.replace('| 規畫中 |', '| 規畫中 ' + 'someone' + '@' + 'example.com |'));
  assert.throws(() => board('--check'), (error: { status: number; stderr: string }) => error.status === 1 && error.stderr.includes('白板會帶出電子郵件'));
});
