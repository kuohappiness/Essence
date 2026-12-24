import assert from 'node:assert/strict';
import { existsSync, readFileSync } from 'node:fs';
import { test } from 'node:test';
import { countDeferred } from '../check-docs.ts';
import { LIST_REDIRECT, REDIRECT } from '../progress-board.ts';
import { renderCanvas } from '../progress-board-canvas.ts';
import { MAP, MapError, count, fileLookup, parseMap, percent, taskState, type TaskLookup } from '../progress-board-data.ts';
import { renderMap, unlinkedTasks } from '../roadmap-board.ts';

const SAMPLE = `# 標題

說明段落，不算進任何一段。

## 製卡

把教材變成卡組。

### 手寫

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | 直接編輯 | 見 [syntax](syntax.md#2-卡組) |
| 🟡 | 標示結構 | \`第四批\` |
| ⚪ | Bases 清單 | |
| 🔵 | 卡片管理 | 外部 <https://example.com> |
`;

const ROOT = new URL('../../', import.meta.url);
const repoLookup = fileLookup(path => (existsSync(new URL(path, ROOT)) ? readFileSync(new URL(path, ROOT), 'utf8') : undefined));

void test('progress-map.md 照格式寫，每一段都有模組與功能', () => {
  const stages = parseMap(readFileSync(new URL(MAP, ROOT), 'utf8'), repoLookup);
  assert.ok(stages.length >= 1);
  for (const stage of stages) {
    assert.ok(stage.description, `${stage.name} 沒有說明`);
    for (const module of stage.modules) assert.ok(module.items.length, `${stage.name}／${module.name} 沒有功能`);
  }
});

void test('讀出段、說明、模組與每一列；第一個 ## 之前的說明不讀', () => {
  const [stage, ...rest] = parseMap(SAMPLE);
  assert.equal(rest.length, 0);
  assert.equal(stage.name, '製卡');
  assert.equal(stage.description, '把教材變成卡組。');
  assert.deepEqual(stage.modules.map(m => m.name), ['手寫']);
  assert.deepEqual(stage.modules[0].items.map(i => i.status), ['done', 'part', 'todo', 'later']);
  assert.equal(stage.modules[0].items[2].note, '');
  assert.equal(stage.modules[0].items[1].note, '<code>第四批</code>');
});

void test('相對連結改成 GitHub 上 docs/ 的網址，外部網址不動', () => {
  const items = parseMap(SAMPLE)[0].modules[0].items;
  assert.match(items[0].note, /href="https:\/\/github\.com\/kuohappiness\/Essence\/blob\/main\/docs\/syntax\.md#2-%E5%8D%A1%E7%B5%84"/);
  assert.match(items[3].note, /href="https:\/\/example\.com"/);
});

void test('不認得的符號報出行號', () => {
  const source = SAMPLE.replace('| ⚪ | Bases', '| ✅ | Bases');
  assert.throws(() => parseMap(source), (error: unknown) => error instanceof MapError && error.line === 15 && error.message.includes('✅'));
});

void test('表格不在模組底下、沒有模組的段、沒有功能的模組都擋下', () => {
  assert.throws(() => parseMap(SAMPLE.replace('### 手寫\n', '')), /模組（###）底下/);
  assert.throws(() => parseMap('## 空的段\n\n說明。\n'), /沒有模組/);
  assert.throws(() => parseMap('## 段\n\n說明。\n\n### 空模組\n\n文字。\n'), /沒有功能/);
  assert.throws(() => parseMap('# 只有標題\n'), /找不到任何一段/);
});

void test('完成度：做完算 1、一部分算一半、v1 之後不算', () => {
  assert.equal(percent({ done: 1, part: 1, todo: 2, later: 5 }), 38);
  assert.equal(percent({ done: 0, part: 0, todo: 0, later: 3 }), null);
  assert.deepEqual(count(parseMap(SAMPLE)[0].modules[0].items), { done: 1, part: 1, todo: 1, later: 1 });
});

void test('白板的功能地圖帶出總完成度與段名，段名會跳脫，並連到畫布頁', () => {
  const html = renderMap(parseMap(SAMPLE.replace('## 製卡', '## 製卡<b>')));
  assert.match(html, /<span class="big">50<small>%<\/small><\/span>/);
  assert.match(html, /製卡&#60;b&#62;/);
  assert.ok(html.includes('href="progress-map-board.html"'));
});

const TASKS = `## 製卡

說明。

### 手寫

| | 功能 | 現況 |
|:-:|---|---|
|  | 做完的 | [a](../apps/Cards/docs/tasks/a.md) |
|  | 一個做完一個沒做完 | [a](../apps/Cards/docs/tasks/a.md)、[b](../apps/Cards/docs/tasks/b.md#3) |
|  | 搬進 history 的 | [c](../history/apps/Cards/docs/tasks/c.md) |
`;
const FAKE: Record<string, string> = {
  'apps/Cards/docs/tasks/a.md': '# A\n\n狀態：已合併｜完成：好了\n',
  'apps/Cards/docs/tasks/b.md': '# B\n\n狀態：實作中｜下一步：寫 [PR 1](x.md) 的 `骨架`｜等誰：Claude\n',
  'history/apps/Cards/docs/tasks/c.md': '# C\n\n狀態：寫什麼都算做完\n',
};
const fake: TaskLookup = fileLookup(path => FAKE[path]);

void test('D-276：符號欄空白的列照任務的狀態行算，沒做完的帶出下一步（連結與反引號拿掉）', () => {
  const items = parseMap(TASKS, fake)[0].modules[0].items;
  assert.deepEqual(items.map(i => i.status), ['done', 'part', 'done']);
  assert.deepEqual(items[1].tasks, ['apps/Cards/docs/tasks/a.md', 'apps/Cards/docs/tasks/b.md']);
  assert.match(items[1].note, /<span class="next">下一步：寫 PR 1 的 骨架<\/span>/);
  assert.doesNotMatch(items[0].note, /下一步/);
});

void test('D-276：空白沒連任務、手寫符號又連任務、任務找不到、沒給 lookup 都擋下；🔵 可以連任務', () => {
  assert.throws(() => parseMap(TASKS.replace('[c](../history/apps/Cards/docs/tasks/c.md)', '沒有連結'), fake), /要連到任務說明/);
  assert.throws(() => parseMap(TASKS.replace('|  | 做完的', '| 🟢 | 做完的'), fake), /符號欄留空/);
  assert.equal(parseMap(TASKS.replace('|  | 做完的', '| 🔵 | 做完的'), fake)[0].modules[0].items[0].status, 'later');
  assert.throws(() => parseMap(TASKS.replace('tasks/a.md) |\n|  | 一個', 'tasks/zzz.md) |\n|  | 一個'), fake), /找不到任務說明 apps\/Cards\/docs\/tasks\/zzz\.md/);
  assert.throws(() => parseMap(TASKS), /要讀任務說明/);
});

void test('任務的狀態行：第一段是已合併、已完成、已結案、等觸發點的算做完，舊寫法與沒有狀態行的不算', () => {
  for (const status of ['已合併｜完成：x', '已完成（2026-11-03）', '已結案 → D-1', '等觸發點｜下一步：說明書｜等誰：—', '**已合併**'])
    assert.equal(taskState('docs/tasks/x.md', `# X\n\n狀態：${status}\n`).done, true, status);
  for (const status of ['實作中｜下一步：x', '規劃中', '待實機｜下一步：發版', '使用者 2026-11-02 同意'])
    assert.equal(taskState('docs/tasks/x.md', `# X\n\n狀態：${status}\n`).done, false, status);
  assert.equal(taskState('docs/tasks/x.md', '# X\n\n沒有狀態行\n').done, false);
  assert.equal(taskState('docs/tasks/x.md', '# X\n\n狀態：等觸發點｜下一步：—｜等誰：—\n').next, '');
  assert.equal([...taskState('docs/tasks/x.md', `# X\n\n狀態：實作中｜下一步：${'字'.repeat(80)}\n`).next].length, 61);
});

void test('D-276：外掛還沒做完的任務沒連進地圖就列出來；審查請求、做完的、最上層的、已連的不列', () => {
  const stages = parseMap(TASKS, fake);
  const states: Record<string, boolean> = { 'apps/Cards/docs/tasks/d.md': false, 'apps/Cards/docs/tasks/e.md': true, 'apps/Cards/docs/tasks/d-review.md': false, 'apps/Cards/docs/tasks/d-l2.md': false, 'docs/tasks/f.md': false, 'apps/Cards/docs/tasks/b.md': false };
  assert.deepEqual(unlinkedTasks(stages, Object.keys(states), file => (file in states ? { done: states[file] } : undefined)), ['apps/Cards/docs/tasks/d.md']);
});

void test('畫布頁每項一張便利貼，項目資料裡的 </script> 不會提早結束 script', () => {
  const source = SAMPLE.replace('| 🟡 | 標示結構 | `第四批` |', '| 🟡 | 標示結構 | 寫了 &lt;/script&gt; 也沒事 |').replace('## 製卡', '## 製卡</script>');
  const html = renderCanvas(parseMap(source), { updated: '2026/11/6 13:00' });
  assert.equal(html.match(/<button class="pin /g)?.length, 4);
  assert.equal(html.match(/<\/script>/g)?.length, 1);
  assert.ok(html.includes('href="roadmap.html#map"'));
});

void test('根網址轉到白板，舊的清單頁轉到白板的功能地圖', () => {
  assert.ok(REDIRECT.includes('url=roadmap.html"'));
  assert.ok(REDIRECT.includes("location.replace('roadmap.html')"));
  assert.ok(LIST_REDIRECT.includes("location.replace('roadmap.html#map')"));
});

void test('畫布頁寫出 v1 結案前待補測幾列；沒給數字就不寫（D-195）', () => {
  const stages = parseMap(SAMPLE);
  assert.match(renderCanvas(stages, { updated: 'x', deferred: 3 }), /v1 結案前待補測 3 列（最上層與 Cards）/);
  assert.doesNotMatch(renderCanvas(stages, { updated: 'x' }), /待補測/);
});

void test('補測列數只算技術債表第一格開頭是「補測：」「補做：」的列', () => {
  const backlog = `## v1

### 技術債

| 項目 | 觸發點 |
|---|---|
| 補測：iPhone 長篇名 | 空檔 |
| 補做：自動接著存 | 空檔 |
| 讀取的等待上限（不是補測：） | 真的發生 |

### 待決問題

| 補測：不在技術債表 | x |
|---|---|
`;
  assert.equal(countDeferred(backlog), 2);
});
