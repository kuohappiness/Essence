import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { appendFile, copyFile, mkdir, mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { RULE_MARKER, RULE_SUBJECTS, ruleText } from '../src/core/ai/index.ts';
import { buildPlugin, embedRules, RULES_FROM_ROOT, ruleFiles } from '../tools/build.mjs';

// tasks/ai-cards-mvp.md §1：規則組嵌進外掛、記版號與雜湊。

const root = fileURLToPath(new URL('../', import.meta.url));
const sha = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');

void test('§1 送出範圍：只送標記以下，換行統一成 \\n、拿掉 BOM 與前後空行；R3 整份送，拿掉單獨一行的 {{任務資料}}', () => {
  const doc = '﻿# 標題\r\n\r\n> 狀態：v0.2，估 35～45 個\r\n\r\n' + RULE_MARKER + '\r\n\r\n## 規則\r\n\r\n- 一\r\n\r\n';
  assert.equal(ruleText(doc, { path: 'a.md', marker: true }), '## 規則\n\n- 一');
  assert.equal(ruleText('# 五步\n\n做法\n\n{{任務資料}}\n', { path: 'b.md', marker: false }), '# 五步\n\n做法');
  assert.throws(() => ruleText('# 沒有標記\n', { path: 'c.md', marker: true }), /c\.md 找不到標記/);
  assert.throws(() => ruleText('{{科目預設}}\n', { path: 'd.md', marker: false }), /d\.md 還有沒填的變數/);
  assert.throws(() => ruleText('# x\n' + RULE_MARKER + '\n\n', { path: 'e.md', marker: true }), /e\.md 送出的部分是空的/);
});

void test('切換式的區塊標記（english-three-layer-plugin §2）：照任務與點選填空留或拿掉區塊，表外的條件丟錯', () => {
  const doc = ['# x', RULE_MARKER, '', '共用', '', '<!-- 以下只在製作時送 -->', '', '製作', '', '<!-- 以下只在點選填空不要時送 -->', '不要的話',
    '<!-- 以下每次送 -->', '又共用', '<!-- 以下只在加深時送 -->', '加深', '<!-- 以下只在錯題分析時送 -->', '錯題', ''].join('\n');
  const file = { path: 'a.md', marker: true };
  assert.equal(ruleText(doc, file), '共用\n\n製作\n\n又共用');
  assert.equal(ruleText(doc, file, { task: '製作', pick: true }), '共用\n\n製作\n\n又共用');
  assert.equal(ruleText(doc, file, { task: '製作', pick: false }), '共用\n\n製作\n\n不要的話\n\n又共用');
  assert.equal(ruleText(doc, file, { task: '加深', pick: true }), '共用\n\n又共用\n\n加深');
  assert.equal(ruleText(doc, file, { task: '錯題分析', pick: true }), '共用\n\n又共用\n\n錯題');
  assert.throws(() => ruleText('# x\n' + RULE_MARKER + '\n一\n<!-- 以下只在小考時送 -->\n二\n', { path: 'b.md', marker: true }), /b\.md 第 4 行.*小考/);
  assert.throws(() => ruleText('# x\n' + RULE_MARKER + '\n一\n<!-- 以下只在製作時送 --> 多的字\n二\n', { path: 'c.md', marker: true }), /c\.md 第 4 行/);
  // Object 原型上的名字不算條件（PR #204 L2 第 1 輪）。
  assert.throws(() => ruleText('# x\n' + RULE_MARKER + '\n一\n<!-- 以下只在constructor時送 -->\n二\n', { path: 'e.md', marker: true }), /e\.md 第 4 行.*constructor/);
  // 整段都拿掉時照舊丟「送出的部分是空的」。
  assert.throws(() => ruleText('# x\n' + RULE_MARKER + '\n<!-- 以下只在加深時送 -->\n二\n', { path: 'd.md', marker: true }), /d\.md 送出的部分是空的/);
});

void test('§1 表：五科全開（§0），規則照表的順序；card-rules 的每一份剛好一個標記，狀態框不送', async () => {
  assert.deepEqual(RULE_SUBJECTS.map(subject => subject.label), ['國語（國小）', '英文（國中）', '自然', '社會（國小）', '其他']);
  const r3 = ['格式', '短規則', '判斷邊界', '五步'];
  assert.deepEqual(Object.fromEntries(RULE_SUBJECTS.map(subject => [subject.key, subject.files.map(file => `${file.name} ${file.version}`)])), {
    chinese: ['共用核心 v1.0', '製作 v1.0', '國小國語 v1.0'],
    english: ['共用核心 v1.0', '製作 v1.0', '英文 v1.1'],
    science: ['共用核心 v1.0', '製作 v1.0', '國中自然 v1.0'],
    general: ['通用 v0.16', '一般知識 v0.5'],
    social: ['共用核心 v1.0', '製作 v1.0', '國小社會 v1.0'],
  });
  // 加深另寫規則的是三層的科目（D-259、D-263、D-265：加深照舊，D-228 第 3 點）。
  assert.deepEqual(RULE_SUBJECTS.filter(subject => subject.deepen).map(subject => [subject.key, subject.deepen!.map(file => `${file.name} ${file.version}`)]), [
    ['chinese', [...r3.map(name => name + ' R3 第二輪'), '國小國語 v0.12']],
    ['english', ['通用 v0.16', '英文 v0.18']],
    ['science', r3.map(name => name + ' R3 第二輪')],
    ['social', [...r3.map(name => name + ' R3 第二輪'), '國小社會 v0.9']],
  ]);
  assert.deepEqual(RULE_SUBJECTS.filter(subject => subject.core).map(subject => subject.key), ['chinese', 'english', 'science', 'social']);
  // 只挑 Cards 的製卡規則（R3 的實驗檔整份送、沒有標記）；挑不到時這一段會默默跳過，所以先確認有挑到。
  const marked = ruleFiles().filter(path => path.startsWith('apps/Cards/docs/card-rules/'));
  assert.ok(marked.length > 0, '一份 card-rules 都沒挑到');
  for (const path of marked) {
    const text = await readFile(join(root, RULES_FROM_ROOT, path), 'utf8');
    assert.equal(text.split(RULE_MARKER).length - 1, 1, path + ' 的標記');
  }
  const rules = await embedRules();
  assert.deepEqual(Object.keys(rules), ['chinese', 'chinese/加深', 'english', 'english/加深', 'science', 'science/加深', 'social', 'social/加深', 'general']);
  assert.deepEqual(rules['social/加深'].map(rule => rule.name), RULE_SUBJECTS.find(subject => subject.key === 'social')!.deepen!.map(file => file.name));
  for (const subject of RULE_SUBJECTS) {
    assert.deepEqual(rules[subject.key].map(rule => rule.name), subject.files.map(file => file.name));
    for (const rule of rules[subject.key]) {
      assert.equal(rule.sha256, sha(rule.text), rule.name);
      assert.ok(!rule.text.includes('> 狀態') && !rule.text.includes('\r') && !rule.text.includes('{{'), rule.name);
    }
  }
  // 狀態框裡給 AI 的那一段搬到標記下面，字不改（§1）。
  assert.ok(rules['english/加深'][1].text.startsWith('適用於國中英文，不限版本；國小之後用同一份接上。搭配通用規則（common.md）使用；與通用規則衝突時，以本檔為準。'));
  assert.ok(rules['english/加深'][0].text.startsWith('## 你的任務'));
});

void test('§1 建置：表上的檔讀不到就失敗，說出是哪一份', async t => {
  const dir = await mkdtemp(join(tmpdir(), 'essence-rules-'));
  t.after(() => rm(dir, { recursive: true, force: true }));
  await assert.rejects(embedRules(dir), /AI 製卡的規則檔讀不到：apps\/Cards\/docs\/card-rules\/core\.md/);
});

void test('D-208 第二步 §A5 規則檔的基準和 Cards 的根分開：預設是 repo 的根，buildPlugin 的 rulesRoot 可以另外指定', async t => {
  const repo = resolve(execFileSync('git', ['rev-parse', '--show-toplevel'], { cwd: root, encoding: 'utf8' }).trim());
  assert.equal(resolve(root, RULES_FROM_ROOT), repo, '表上的路徑從 repo 的根算');
  const expected = await embedRules(repo);
  assert.deepEqual(await embedRules(), expected, '不給基準時用 repo 的根');
  // 只有規則檔、沒有 Cards 程式的資料夾也讀得到：讀的是基準，不是 Cards 的根。
  const copy = await mkdtemp(join(tmpdir(), 'essence-rules-root-'));
  const empty = await mkdtemp(join(tmpdir(), 'essence-rules-empty-'));
  t.after(async () => { await rm(copy, { recursive: true, force: true }); await rm(empty, { recursive: true, force: true }); });
  for (const path of ruleFiles()) {
    await mkdir(dirname(join(copy, path)), { recursive: true });
    await copyFile(join(repo, path), join(copy, path));
  }
  assert.deepEqual(await embedRules(copy), expected);
  await assert.rejects(buildPlugin({ root, rulesRoot: empty, outdir: empty }), /AI 製卡的規則檔讀不到/, 'buildPlugin 照 rulesRoot 讀');
});

void test('建置擋還沒嵌的切換（PR #204 L2）：規則檔有「點選填空不要」的區塊、或沒另寫加深的科目有只給加深的區塊，都停下', async () => {
  const repo = resolve(root, RULES_FROM_ROOT);
  const tmp = await mkdtemp(join(tmpdir(), 'ec-guard-'));
  try {
    for (const path of ruleFiles()) { await mkdir(dirname(join(tmp, path)), { recursive: true }); await copyFile(join(repo, path), join(tmp, path)); }
    const add = async (path: string, block: string): Promise<void> => {
      await appendFile(join(tmp, path), `\n${block}\n- 多的一句\n`);
    };
    const chinese = RULE_SUBJECTS.find(each => each.key === 'chinese')!.files.at(-1)!.path;
    await add(chinese, '<!-- 以下只在點選填空不要時送 --> ');
    await assert.rejects(embedRules(tmp), /沒勾點選填空時送的不同/);
    await copyFile(join(repo, chinese), join(tmp, chinese));
    // 國語、自然換三層後（D-265）沒另寫加深的只剩「其他」。
    const general = RULE_SUBJECTS.find(each => each.key === 'general')!.files.at(-1)!.path;
    await add(general, '<!-- 以下只在加深時送 -->');
    await assert.rejects(embedRules(tmp), /加深時送的和製作不同/);
  } finally { await rm(tmp, { recursive: true, force: true }); }
});
