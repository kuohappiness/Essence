import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gitEnv } from '../tools/git.ts';
import { registerTestVault } from '../tools/install.ts';
import { hashBytes } from '../src/core/backup/index.ts';
import { addReleaseVault, alreadyInstalled, latestTag, needsAsking, openVaults, releaseVaults, sameBuild } from '../tools/release.ts';
import { makeVault, tempFolder } from './helpers/vault.ts';

void test('正式 vault 清單：登錄存實際路徑、不重複；測試 vault 不收；沒有清單是空的', async t => {
  const local = await tempFolder(t, 'essence-local-');
  assert.deepEqual(await releaseVaults(local), []);
  const a = await makeVault(t, {});
  const b = await makeVault(t, {});
  await addReleaseVault(a, local);
  await addReleaseVault(a, local);
  assert.equal((await addReleaseVault(b, local)).length, 2);
  assert.equal((JSON.parse(await readFile(join(local, 'release-vaults.json'), 'utf8')) as { vaults: string[] }).vaults.length, 2);
  const testVault = await makeVault(t, {});
  await registerTestVault(testVault, local);
  await assert.rejects(addReleaseVault(testVault, local), /測試 vault/);
});

void test('最新的 tag 照版號比，不照字母；裝的建置對不對得上 tag', async t => {
  const dir = await tempFolder(t, 'essence-tags-');
  const env = gitEnv();
  const git = (...args: string[]): string => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim();
  git('init', '-q', '-b', 'main');
  git('-c', 'user.email=t@example.invalid', '-c', 'user.name=t', 'commit', '-q', '--allow-empty', '-m', 'a');
  for (const tag of ['v0.9.0', 'v0.10.0', 'v0.2.1', 'vx']) git('tag', tag);
  assert.equal(latestTag(dir), 'v0.10.0');
  const commit = '88c9ec8b47101ca2cd4d00121d5ba878867858c2';
  assert.deepEqual([sameBuild('0.7.0+88c9ec8b', '0.7.0', commit), sameBuild('0.7.0+cf97f2f8', '0.7.0', commit), sameBuild('0.6.0+88c9ec8b', '0.7.0', commit),
    sameBuild('0.7.0+88c9ec8b.dirty', '0.7.0', commit), sameBuild(null, '0.7.0', commit)], [true, false, false, false, false]);
});

void test('要先問使用者的：考前提醒、基線缺失、無法比較；差異幾項不算（照更新說明對）', () => {
  const none = { kind: 'none' as const, needsOk: false, message: '沒有生效的考試範圍' };
  assert.deepEqual(needsAsking('A', { exam: none, baseline: { commit: 'x', build: 'y' }, differences: 6 }), []);
  assert.deepEqual(needsAsking('A', { exam: { kind: 'soon', needsOk: true, message: '離段考還有 3 天' }, baseline: { missing: '沒裝過' }, differences: null }),
    ['A：離段考還有 3 天', 'A：發布前比較基線缺失（沒裝過）']);
  assert.deepEqual(needsAsking('A', { exam: none, baseline: { commit: 'x', build: 'y' }, differences: null }), ['A：發布前比較無法比較']);
});

void test('已經裝好：三個檔都和這一版的正式產物相同才算；只換了 main.js（複製到一半失敗）不算', async t => {
  const local = await tempFolder(t, 'essence-local-');
  const files = { 'main.js': '/*! build=0.2.0+abcdef1 */', 'manifest.json': '{"id":"essence-cards"}', 'styles.css': 'a{}' };
  const vault = await makeVault(t, { '.obsidian/plugins/essence-cards/main.js': files['main.js'] });
  const commit = 'abcdef1234567890';
  assert.equal(await alreadyInstalled(vault, local, '0.2.0', commit), false, '沒有正式產物');
  await mkdir(join(local, 'releases/0.2.0'), { recursive: true });
  const sha256 = Object.fromEntries(Object.entries(files).map(([name, text]) => [name, hashBytes(new TextEncoder().encode(text))]));
  await writeFile(join(local, 'releases/0.2.0/release.json'), JSON.stringify({ commit, sha256 }));
  assert.equal(await alreadyInstalled(vault, local, '0.2.0', commit), false, 'manifest.json 與 styles.css 還是舊的');
  await writeFile(join(vault, '.obsidian/plugins/essence-cards/manifest.json'), files['manifest.json']);
  await writeFile(join(vault, '.obsidian/plugins/essence-cards/styles.css'), files['styles.css']);
  assert.equal(await alreadyInstalled(vault, local, '0.2.0', commit), true);
  assert.equal(await alreadyInstalled(vault, local, '0.2.0', 'ffffff'), false, '別的 commit 的產物');
});

void test('--open：每個 vault 各開一次，中文與符號編進網址；一個打不開，下一個照開；不是 Windows 不開', () => {
  const opened: string[] = [];
  const start = (url: string): string | null => { opened.push(url); return opened.length === 1 ? '找不到程式' : null; };
  openVaults(['D:\\筆記 & 卡片', 'D:\\b'], 'linux', start);
  assert.deepEqual(opened, []);
  openVaults(['D:\\筆記 & 卡片', 'D:\\b'], 'win32', start);
  assert.deepEqual(opened, ['obsidian://open?path=D%3A%5C%E7%AD%86%E8%A8%98%20%26%20%E5%8D%A1%E7%89%87', 'obsidian://open?path=D%3A%5Cb']);
});
