import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { gitEnv } from '../tools/git.ts';
import { registerTestVault } from '../tools/install.ts';
import { addReleaseVault, latestTag, needsAsking, releaseVaults, sameBuild } from '../tools/release.ts';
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
