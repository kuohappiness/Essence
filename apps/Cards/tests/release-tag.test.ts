import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdir, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { gitEnv } from '../tools/git.ts';
import { notesPath, planTag } from '../tools/release-tag.ts';
import { tempFolder } from './helpers/vault.ts';

const env = gitEnv();
const git = (dir: string, ...args: string[]): string => execFileSync('git', args, { cwd: dir, env, encoding: 'utf8' }).trim();
const put = async (dir: string, path: string, text: string): Promise<void> => {
  await mkdir(dirname(join(dir, path)), { recursive: true });
  await writeFile(join(dir, path), text);
};
const commit = (dir: string, message: string): string => {
  git(dir, 'add', '-A');
  git(dir, 'commit', '-q', '-m', message);
  return git(dir, 'rev-parse', 'HEAD');
};

/** 一個假的 repo：apps/Cards 的兩個版號檔與一個程式檔，已有 v0.1.0。 */
async function repo(t: Parameters<typeof tempFolder>[0], version = '0.2.0'): Promise<string> {
  const dir = await tempFolder(t, 'essence-release-tag-');
  git(dir, 'init', '-q', '-b', 'main');
  git(dir, 'config', 'user.email', 'test@example.invalid');
  git(dir, 'config', 'user.name', 'test');
  await put(dir, 'apps/Cards/manifest.json', JSON.stringify({ id: 'essence-cards', version: '0.1.0' }));
  await put(dir, 'apps/Cards/package.json', JSON.stringify({ version: '0.1.0' }));
  await put(dir, 'apps/Cards/src/a.ts', 'export const a = 1;\n');
  commit(dir, 'first');
  git(dir, 'tag', '-a', 'v0.1.0', '-m', '0.1.0');
  await put(dir, 'apps/Cards/manifest.json', JSON.stringify({ id: 'essence-cards', version }));
  await put(dir, 'apps/Cards/package.json', JSON.stringify({ version }));
  await put(dir, 'apps/Cards/src/a.ts', 'export const a = 2;\n');
  commit(dir, 'frozen');
  return dir;
}

void test('自動打 tag：沒有說明檔、已有 tag 不打；有說明檔就在 HEAD 打，內容是第三行起', async t => {
  const dir = await repo(t);
  const frozen = git(dir, 'rev-parse', 'HEAD');
  assert.deepEqual(await planTag(dir), { action: 'skip', reason: `沒有 ${notesPath('0.2.0')}，不是發版` });
  await put(dir, 'apps/Cards/docs/tasks/release.md', '結果\n');
  await put(dir, notesPath('0.2.0'), `待測 commit: ${frozen.slice(0, 8)}\r\n\r\nEssence Cards 0.2.0\r\n\r\n- 新東西\r\n`);
  const head = commit(dir, 'release notes');
  assert.deepEqual(await planTag(dir), { action: 'tag', tag: 'v0.2.0', commit: head, message: 'Essence Cards 0.2.0\n\n- 新東西' });
  git(dir, 'tag', '-a', 'v0.2.0', '-m', 'x', head);
  assert.deepEqual(await planTag(dir), { action: 'skip', reason: 'v0.2.0 已經有了' });
});

void test('自動打 tag：嵌進 main.js 的製卡規則、搬走的程式、版號檔改了都擋；中文檔名的文件不擋', async t => {
  const dir = await repo(t);
  const frozen = git(dir, 'rev-parse', 'HEAD');
  await put(dir, notesPath('0.2.0'), `待測 commit: ${frozen}\n\nx\n`);
  await put(dir, 'apps/Cards/docs/研究/筆記.md', '中文檔名\n');
  commit(dir, 'notes and a doc');
  assert.equal((await planTag(dir)).action, 'tag');
  await put(dir, 'apps/Cards/docs/card-rules/general.md', '規則\n');
  await put(dir, 'experiments/t4/arch/短規則.md', '規則\n');
  commit(dir, 'rules');
  await assert.rejects(planTag(dir), /\n- apps\/Cards\/docs\/card-rules\/general\.md\n- experiments\/t4\/arch\/短規則\.md$/);
  const moved = await repo(t);
  await put(moved, notesPath('0.2.0'), `待測 commit: ${git(moved, 'rev-parse', 'HEAD')}\n\nx\n`);
  await mkdir(join(moved, 'apps/Cards/docs'), { recursive: true });
  git(moved, 'mv', 'apps/Cards/src/a.ts', 'apps/Cards/docs/a.ts');
  commit(moved, 'move');
  await assert.rejects(planTag(moved), /\n- apps\/Cards\/src\/a\.ts$/);
  const bumped = await repo(t);
  await put(bumped, 'apps/Cards/manifest.json', JSON.stringify({ id: 'essence-cards', version: '0.2.0', x: 1 }));
  await put(bumped, notesPath('0.2.0'), `待測 commit: ${git(bumped, 'rev-parse', 'HEAD')}\n\nx\n`);
  commit(bumped, 'bump in release PR');
  await assert.rejects(planTag(bumped), /版號要在凍結前合併/);
});

void test('自動打 tag：待測 commit 之後外掛的程式又改了、格式不對、版號不新或不一致，都失敗不打', async t => {
  const dir = await repo(t);
  const frozen = git(dir, 'rev-parse', 'HEAD');
  await put(dir, 'apps/Cards/src/a.ts', 'export const a = 3;\n');
  await put(dir, 'packages/x/b.ts', '1\n');
  await put(dir, notesPath('0.2.0'), `待測 commit: ${frozen}\n\nEssence Cards 0.2.0\n`);
  commit(dir, 'changed after freeze');
  await assert.rejects(planTag(dir), /之後外掛的建置輸入又改了.*\n- apps\/Cards\/src\/a\.ts\n- packages\/x\/b\.ts$/s);

  await put(dir, notesPath('0.2.0'), 'Essence Cards 0.2.0\n');
  commit(dir, 'no frozen line');
  await assert.rejects(planTag(dir), /第一行要是「待測 commit: <sha>」/);
  await put(dir, notesPath('0.2.0'), `待測 commit: ${'0'.repeat(40)}\n\nx\n`);
  commit(dir, 'unknown');
  await assert.rejects(planTag(dir), /找不到待測 commit/);
  await put(dir, notesPath('0.2.0'), `待測 commit: ${frozen}\n\n\n`);
  commit(dir, 'empty');
  await assert.rejects(planTag(dir), /沒有更新說明/);

  const old = await repo(t, '0.1.0');
  git(old, 'tag', '-d', 'v0.1.0');
  git(old, 'tag', '-a', 'v0.3.0', '-m', 'later', 'HEAD~1');
  await put(old, notesPath('0.1.0'), `待測 commit: ${git(old, 'rev-parse', 'HEAD')}\n\nx\n`);
  commit(old, 'notes');
  await assert.rejects(planTag(old), /v0\.1\.0 不比已有的 v0\.3\.0 新/);

  const mismatch = await repo(t);
  await put(mismatch, 'apps/Cards/package.json', JSON.stringify({ version: '0.1.9' }));
  await put(mismatch, notesPath('0.2.0'), `待測 commit: ${git(mismatch, 'rev-parse', 'HEAD')}\n\nx\n`);
  commit(mismatch, 'notes');
  await assert.rejects(planTag(mismatch), /package\.json 的版號 0\.1\.9 和 manifest\.json 的 0\.2\.0 不同/);
});
