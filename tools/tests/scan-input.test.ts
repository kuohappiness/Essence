// 補強 Essence 自己的防線第 2 個 PR（docs/tasks/guard-hardening.md A1、A5）：金鑰掃描補上 UTF-16、檔名與照檔名擋的金鑰檔，
// commit 訊息也掃；推送前（pre-push）與 CI 逐個 commit 掃，先加後刪、沒經過 pre-commit 的內容也擋。
// 假金鑰與帳號名在執行時才拼出來，本檔才不會被掃到；字元是固定的，不是任何服務發的。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import { chmod, mkdir, mkdtemp, readFile, rm, symlink, unlink, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commitChanges, forbiddenName, gitAt, messageText, pushedCommits, utf16 } from '../scan-input.ts';
import { hashPrivateWords } from '../check-local-paths.ts';

const run = promisify(execFile);
const SECRET = 'gh' + 'p_' + 'x7Kq2'.repeat(7) + 'Z';
const LOCAL = 'C:' + String.raw`\Users\alice\AppData`;
/** 推送前與 CI 會叫到的工具：照工作樹的版本複製進暫存 repo，不 stage。 */
const TOOLS = ['secretlint.mjs', 'scan-input.ts', 'check-local-paths.ts', 'hooks.ts', 'deps-state.ts', 'git-state.ts', 'dispatch.ts', 'apps.ts', 'ci-gate.ts'];

interface Repo {
  dir: string;
  git: (...args: string[]) => Promise<{ stdout: string; stderr: string }>;
  node: (args: string[], input?: string, env?: NodeJS.ProcessEnv) => Promise<{ status: number; out: string }>;
  commit: (message: string, files: Record<string, string | Buffer | null>) => Promise<string>;
}

/** 暫存 repo（main 已推到一個 bare 的 origin），工具與 .secretlintrc.json 照工作樹複製，相依借本 repo 的 tools/node_modules。 */
async function repo(t: test.TestContext, hooks: string[] = []): Promise<Repo> {
  const base = await mkdtemp(join(tmpdir(), 'essence-scan-'));
  const dir = join(base, 'repo');
  const modules = join(dir, 'tools/node_modules');
  t.after(async () => {
    await unlink(modules).catch(() => undefined);
    await rm(base, { recursive: true, force: true });
  });
  // 這台的私人字詞清單不帶進暫存 repo：測試自己給清單（雲端環境設了它，「沒有設定」那一段才測得到）。
  const env: NodeJS.ProcessEnv = { ...process.env, ESSENCE_PRIVATE_WORDS: undefined };
  for (const key of Object.keys(env)) if (key.toUpperCase().startsWith('GIT_')) delete env[key];
  delete env.NODE_TEST_CONTEXT;
  const git = (...args: string[]) => run('git', ['-c', 'user.name=ScanTest', '-c', 'user.email=test@example.invalid', ...args], { cwd: dir, env, maxBuffer: 1 << 26 });
  await mkdir(join(dir, 'tools'), { recursive: true });
  await run('git', ['init', '-q', '-b', 'main', dir], { env });
  await run('git', ['init', '-q', '--bare', join(base, 'origin.git')], { env });
  await git('remote', 'add', 'origin', join(base, 'origin.git'));
  for (const name of TOOLS) await writeFile(join(dir, 'tools', name), await readFile(new URL('../' + name, import.meta.url), 'utf8'));
  await writeFile(join(dir, '.secretlintrc.json'), await readFile(new URL('../../.secretlintrc.json', import.meta.url), 'utf8'));
  await symlink(fileURLToPath(new URL('../node_modules', import.meta.url)), modules, 'junction');
  await mkdir(join(dir, '.githooks'));
  for (const name of hooks) {
    await writeFile(join(dir, '.githooks', name), (await readFile(new URL('../../.githooks/' + name, import.meta.url), 'utf8')).replaceAll('\r\n', '\n'));
    await chmod(join(dir, '.githooks', name), 0o755);
  }
  await git('config', 'core.hooksPath', '.githooks');
  const node = async (args: string[], input?: string, extra: NodeJS.ProcessEnv = {}) => {
    const child = run(process.execPath, args, { cwd: dir, env: { ...env, ...extra }, maxBuffer: 1 << 26 });
    child.child.stdin?.end(input ?? '');
    try {
      const { stdout, stderr } = await child;
      return { status: 0, out: stdout + stderr };
    } catch (error) {
      const failed = error as { code?: number; stdout?: string; stderr?: string };
      return { status: failed.code ?? 1, out: (failed.stdout ?? '') + (failed.stderr ?? '') };
    }
  };
  /** 寫檔（null 是刪檔）、只 stage 這些路徑、commit；沒有 pre-commit，等於沒經過提交前的檢查（cherry-pick、rebase、GitHub 上直接改）。 */
  const commit = async (message: string, files: Record<string, string | Buffer | null>) => {
    for (const [path, data] of Object.entries(files)) {
      if (data === null) await git('rm', '-q', '--', path);
      else {
        await mkdir(join(dir, path, '..'), { recursive: true });
        await writeFile(join(dir, path), data);
        await git('add', '--', path);
      }
    }
    await git('commit', '-q', '--allow-empty', '-m', message);
    return (await git('rev-parse', 'HEAD')).stdout.trim();
  };
  await commit('base', { 'README.md': '# R\n' });
  await git('push', '-q', '--no-verify', '-u', 'origin', 'main');
  return { dir, git, node, commit };
}

const pushed = async (r: Repo, ...args: string[]) => r.git('push', ...args).then(({ stdout, stderr }) => ({ ok: true, out: stdout + stderr }),
  (error: { stdout?: string; stderr?: string }) => ({ ok: false, out: (error.stdout ?? '') + (error.stderr ?? '') }));

void test('A1 照檔名擋：.env、*.env、.envrc、憑證與 SSH 私鑰的檔名，大小寫都算；範例檔與一般檔不擋', () => {
  for (const path of ['.env', 'apps/x/.env', '.ENV', '.env.local', '.env.production', 'prod.env', 'Prod.ENV', '.envrc', 'a.pfx', 'b.P12', 'c.p8', 'd.jks',
    'e.keystore', 'server.pem', 'tls.KEY', 'id_rsa', 'id_ed25519', 'id_ecdsa_sk', 'ID_DSA']) assert.equal(forbiddenName(path), true, path);
  for (const path of ['.env.example', '.env.local.example', '.env.sample', '.env.template', 'docs/env.md', 'environment.ts', '.envelope', 'id_rsa.pub',
    'id_ed25519.pub', 'keys.md', 'monkey.ts', 'pem.md', 'README.md']) assert.equal(forbiddenName(path), false, path);
});

void test('A1 UTF-16 轉成文字：有 BOM 的兩種位元組順序、沒有 BOM 的 little-endian（中文為主也算）；UTF-8 與二進位檔不轉', () => {
  const text = '金鑰 key ' + 'ab12'.repeat(10) + '\n';
  const le = Buffer.from(text, 'utf16le');
  assert.equal(utf16(Buffer.concat([Buffer.from([0xff, 0xfe]), le])), text);
  assert.equal(utf16(Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(le).swap16()])), text);
  assert.equal(utf16(le), text);
  const cjk = '中文說明'.repeat(40) + ' token ' + 'ab12'.repeat(10);
  assert.equal(utf16(Buffer.from(cjk, 'utf16le')), cjk);
  assert.equal(utf16(Buffer.from(text, 'utf8')), undefined);
  // 0 平均分在兩邊、或解開有落單的代理字元：二進位檔，交給 secretlint 自己判斷。
  assert.equal(utf16(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0, 0, 0, 0x0d, 0x49, 0x48, 0x44, 0x52, 0, 0, 1, 0])), undefined);
  assert.equal(utf16(Buffer.from([0x41, 0, 0x00, 0xd8, 0x42, 0, 0x43, 0])), undefined);
});

void test('A5 commit 訊息：# 開頭的行與剪刀線以下不算', () => {
  assert.equal(messageText('標題\n\n內文\n# 註解\n# ------------------------ >8 ------------------------\ndiff 留下的字\n'), '標題\n\n內文\n');
});

void test('A1 --staged：照檔名擋、UTF-16 與檔名裡的金鑰都擋，輸出不印金鑰；範例檔照舊只掃內容', async t => {
  const r = await repo(t);
  const staged = async (files: Record<string, string | Buffer>) => {
    for (const [path, data] of Object.entries(files)) {
      await mkdir(join(r.dir, path, '..'), { recursive: true });
      await writeFile(join(r.dir, path), data);
      await r.git('add', '--', path);
    }
    const result = await r.node(['tools/secretlint.mjs', '--staged']);
    await r.git('rm', '-q', '--cached', '--', ...Object.keys(files));
    assert.doesNotMatch(result.out, new RegExp(SECRET), '輸出印出了金鑰');
    return result;
  };
  for (const path of ['.env', 'apps/x/prod.env', '.envrc', 'cert.PFX', 'id_ed25519']) {
    const result = await staged({ [path]: 'VALUE=abc\n' });
    assert.equal(result.status, 1, path);
    assert.match(result.out, new RegExp(`${path.replace(/[.]/g, '\\.')}  金鑰或憑證檔，照檔名擋`), path);
  }
  assert.equal((await staged({ '.env.example': 'VALUE=\n' })).status, 0);
  assert.match((await staged({ '.env.example': `VALUE=${SECRET}\n` })).out, /\.env\.example:1:7 .*secretlint-rule-github/);
  const le = Buffer.from(`key ${SECRET}\n`, 'utf16le');
  for (const [path, data] of [['bom-le.txt', Buffer.concat([Buffer.from([0xff, 0xfe]), le])], ['le.txt', le],
    ['bom-be.txt', Buffer.concat([Buffer.from([0xfe, 0xff]), Buffer.from(le).swap16()])]] as const) {
    assert.match((await staged({ [path]: data })).out, new RegExp(`${path.replace('.', '\\.')}:1:5 .*secretlint-rule-github`), path);
  }
  const named = await staged({ [`docs/a-${SECRET}.md`]: '# A\n' });
  assert.match(named.out, /檔名 docs\/a-\*+\.md .*secretlint-rule-github/);
  // 短的 ed25519 私鑰：secretlint 的私鑰規則要夠長才認，.secretlintrc.json 另外認開頭那一行。
  const key = '-----BEGIN ' + 'OPENSSH PRIVATE KEY-----\nb3BlbnNzaC1rZXktdjEAAAAA\n-----END ' + 'OPENSSH PRIVATE KEY-----\n';
  assert.match((await staged({ 'notes/key.md': key })).out, /notes\/key\.md:1:1 .*secretlint-rule-pattern/);
  assert.equal((await staged({ 'ok.md': '# 沒有金鑰\n' })).status, 0);
});

void test('A1 預設（npm run check 與 CI）：已經追蹤的 .env 也擋', async t => {
  const r = await repo(t);
  assert.equal((await r.node(['tools/secretlint.mjs'])).status, 0);
  await r.commit('env', { 'config/.env': 'A=1\n' });
  assert.match((await r.node(['tools/secretlint.mjs'])).out, /config\/\.env {2}金鑰或憑證檔/);
});

void test('A5 commit-msg 也掃金鑰：訊息裡的金鑰擋，註解行不算', async t => {
  const r = await repo(t, ['commit-msg']);
  await writeFile(join(r.dir, 'a.md'), '# A\n');
  await r.git('add', '--', 'a.md');
  await assert.rejects(r.git('commit', '-q', '-m', `probe ${SECRET}`), /commit 訊息:1:7 .*secretlint-rule-github/);
  await writeFile(join(r.dir, 'message.txt'), `probe\n# ${SECRET}\n`);
  assert.equal((await r.node(['tools/secretlint.mjs', '--message', 'message.txt'])).status, 0);
  await r.git('commit', '-q', '-m', 'probe');
});

void test('A5 逐個 commit：一般 commit 和 parent 比、合併只算和每個 parent 都不同的檔、刪除與第一個 commit', async t => {
  const r = await repo(t);
  const git = gitAt(r.dir);
  const root = (await r.git('rev-list', '--max-parents=0', 'HEAD')).stdout.trim();
  assert.deepEqual(commitChanges(git, [root]).map(change => change.path), ['README.md']);
  const add = await r.commit('add', { 'a.md': 'a\n', 'b.md': 'b\n' });
  const drop = await r.commit('drop', { 'b.md': null });
  assert.deepEqual(commitChanges(git, [add]).map(change => change.path), ['a.md', 'b.md']);
  assert.deepEqual(commitChanges(git, [drop]), []);
  await r.git('checkout', '-q', '-b', 'side');
  await r.commit('side', { 'a.md': 'side\n', 'c.md': 'c\n' });
  await r.git('checkout', '-q', 'main');
  await r.commit('main', { 'a.md': 'main\n' });
  await r.git('merge', '-q', 'side', '-m', 'merge').catch(() => undefined);
  await writeFile(join(r.dir, 'a.md'), 'resolved\n');
  await r.git('add', '--', 'a.md');
  await r.git('commit', '-q', '--no-edit');
  const merge = (await r.git('rev-parse', 'HEAD')).stdout.trim();
  // c.md 和 side 一樣（side 帶進來的），a.md 是解衝突寫的新內容。
  assert.deepEqual(commitChanges(git, [merge]).map(change => change.path), ['a.md']);
});

void test('A5 pre-push：先加後刪、只在訊息裡、合併時寫進去的金鑰與本機路徑都擋；已經在遠端的不再掃；刪分支放行', async t => {
  const r = await repo(t, ['pre-push']);
  const clean = await pushed(r, 'origin', 'main');
  assert.ok(clean.ok, clean.out);
  // 沒有新 commit：0 個。
  await r.commit('docs', { 'a.md': '# A\n' });
  const one = await pushed(r, 'origin', 'main');
  assert.ok(one.ok, one.out);
  assert.match(one.out, /推送前檢查：1 個 commit 的內容與訊息沒有金鑰或本機路徑/);
  const base = (await r.git('rev-parse', 'HEAD')).stdout.trim();
  const blocked = async (why: string, pattern: RegExp) => {
    const result = await pushed(r, 'origin', 'main');
    assert.equal(result.ok, false, why);
    assert.match(result.out, pattern, why);
    assert.match(result.out, /已擋下推送/, why);
    assert.doesNotMatch(result.out, new RegExp(SECRET), `${why}：輸出印出了金鑰`);
    await r.git('reset', '-q', '--hard', base);
  };
  const added = await r.commit('add', { 's.md': `${SECRET}\n` });
  await r.commit('remove', { 's.md': null });
  await blocked('先加後刪', new RegExp(`${added.slice(0, 12)}:s\\.md:1:1 .*secretlint-rule-github`));
  const told = await r.commit(`probe ${SECRET}`, {});
  await blocked('只在訊息裡', new RegExp(`${told.slice(0, 12)} 的 commit 訊息:1:7 .*secretlint-rule-github`));
  const local = await r.commit('local', { 'p.md': `${LOCAL}\n` });
  await r.commit('remove', { 'p.md': null });
  await blocked('本機路徑', new RegExp(`${local.slice(0, 12)}:p\\.md:1:1 {2}Windows 使用者資料夾`));
  await r.commit('env', { '.env': 'A=1\n' });
  await blocked('照檔名擋', /:\.env {2}金鑰或憑證檔/);
  // 合併時解衝突寫進去的：parent 都沒有，算合併 commit 帶進來的。
  await r.git('checkout', '-q', '-b', 'side');
  await r.commit('side', { 'a.md': 'side\n' });
  await r.git('checkout', '-q', 'main');
  await r.commit('main', { 'a.md': 'main\n' });
  await r.git('merge', '-q', 'side', '-m', 'merge').catch(() => undefined);
  await writeFile(join(r.dir, 'a.md'), `${SECRET}\n`);
  await r.git('add', '--', 'a.md');
  await r.git('commit', '-q', '--no-edit');
  const merge = (await r.git('rev-parse', 'HEAD')).stdout.trim();
  await blocked('合併', new RegExp(`${merge.slice(0, 12)}:a\\.md:1:1 .*secretlint-rule-github`));
  await r.git('branch', '-q', '-D', 'side');
  // 已經在遠端的不再掃：main 上有一個沒經過檢查推上去的 .env，分支合併 main 再推，不因為它擋（推上去時就已經公開了）。
  await r.commit('env', { '.env': 'A=1\n' });
  await r.git('push', '-q', '--no-verify', 'origin', 'main');
  await r.git('checkout', '-q', '-b', 'feature', base);
  await r.commit('feature', { 'f.md': '# F\n' });
  await r.git('merge', '-q', '--no-edit', 'origin/main');
  const feature = await pushed(r, '-u', 'origin', 'feature');
  assert.ok(feature.ok, feature.out);
  assert.match(feature.out, /推送前檢查：2 個 commit/);
  const removed = await pushed(r, 'origin', '--delete', 'feature');
  assert.ok(removed.ok, removed.out);
});

void test('A5 pre-push 的邏輯：要推的 commit 不含已經在遠端追蹤分支上的；遠端原本的 SHA 也排除；刪除不推內容', async t => {
  const r = await repo(t);
  const git = gitAt(r.dir);
  const base = (await r.git('rev-parse', 'HEAD')).stdout.trim();
  const one = await r.commit('one', {});
  const two = await r.commit('two', {});
  const zero = '0'.repeat(40);
  assert.deepEqual(pushedCommits(git, `refs/heads/main ${two} refs/heads/main ${base}\n`), [two, one]);
  assert.deepEqual(pushedCommits(git, `refs/heads/main ${two} refs/heads/x ${one}\n`), [two]);
  assert.deepEqual(pushedCommits(git, `refs/heads/new ${two} refs/heads/new ${zero}\n`), [two, one]);
  assert.deepEqual(pushedCommits(git, `(delete) ${zero} refs/heads/main ${two}\n`), []);
  assert.deepEqual(pushedCommits(git, ''), []);
});

void test('A5 CI 逐個 commit 掃這次 push 帶來的（範圍和 plan 一樣）：分支上先加後刪的金鑰擋，乾淨的放行', async t => {
  const r = await repo(t);
  await r.git('checkout', '-q', '-b', 'feature');
  await r.commit('add', { 's.md': `${SECRET}\n` });
  const head = await r.commit('remove', { 's.md': null });
  await r.git('fetch', '-q', 'origin');
  const ci = (sha: string, ref = 'refs/heads/feature') => r.node(['tools/ci-gate.ts', 'commits'], undefined, { GITHUB_EVENT_NAME: 'push', GITHUB_REF: ref, GITHUB_SHA: sha, GITHUB_EVENT_PATH: '' });
  const leaked = await ci(head);
  assert.equal(leaked.status, 1, leaked.out);
  assert.match(leaked.out, /逐個 commit 掃 2 個（push 到分支：和 origin\/main 的合併基點到這次）/);
  assert.match(leaked.out, /:s\.md:1:1 .*secretlint-rule-github/);
  assert.doesNotMatch(leaked.out, new RegExp(SECRET));
  await r.git('checkout', '-q', 'main');
  const clean = await r.commit('docs', { 'a.md': '# A\n' });
  const ok = await ci(clean, 'refs/heads/main');
  assert.equal(ok.status, 0, ok.out);
  assert.match(ok.out, /逐個 commit 掃 2 個（push 到 main，沒有上一次的 SHA，從這次的 commit 起、還不在其他遠端分支上的都算）/);
  // push tag 讀不到範圍：tag 指向一串還沒公開的 commit 時，前面先加後刪的也擋（PR #147 審查）；已經在遠端分支上的不算。
  await r.git('checkout', '-q', '-b', 'tagged');
  await r.commit('add', { 't.md': `${SECRET}\n` });
  const tagged = await r.commit('remove', { 't.md': null });
  const tag = await ci(tagged, 'refs/tags/v1');
  assert.equal(tag.status, 1, tag.out);
  assert.match(tag.out, /逐個 commit 掃 3 個（push tag 一律跑全部，從這次的 commit 起、還不在其他遠端分支上的都算）/);
  assert.match(tag.out, /:t\.md:1:1 .*secretlint-rule-github/);
  await r.git('push', '-q', '--no-verify', 'origin', 'main');
  await r.git('fetch', '-q', 'origin');
  assert.match((await ci(tagged, 'refs/tags/v1')).out, /逐個 commit 掃 2 個/);
});

void test('A1 本機路徑檢查也讀 UTF-16 的檔', async t => {
  const r = await repo(t);
  await writeFile(join(r.dir, 'u.txt'), Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(`說明\n${LOCAL}\n`, 'utf16le')]));
  await r.git('add', '--', 'u.txt');
  const result = await r.node(['tools/check-local-paths.ts', '--staged']);
  assert.equal(result.status, 1, result.out);
  assert.match(result.out, /u\.txt:2:1 {2}Windows 使用者資料夾/);
});

void test('A6 私人字詞：雲端沒有 Obsidian 也擋得到，內容、檔名、commit 訊息與推送前都算；只報位置、不印字詞；設了卻讀不懂就擋', async t => {
  const r = await repo(t);
  // 自編的字，不是任何人的名字。
  const value = hashPrivateWords(['Zorbleck']);
  const env = { ESSENCE_PRIVATE_WORDS: value, CLAUDE_CODE_REMOTE: 'true' };
  await writeFile(join(r.dir, 'a.md'), '# A\n\n給 Zorbleck 的卡組\n');
  await mkdir(join(r.dir, 'decks'));
  await writeFile(join(r.dir, 'decks/zorbleck-english.md'), '# 英文\n');
  await r.git('add', '--', 'a.md', 'decks/zorbleck-english.md');
  const staged = await r.node(['tools/check-local-paths.ts', '--staged'], undefined, env);
  assert.equal(staged.status, 1, staged.out);
  assert.match(staged.out, /a\.md:3:3 {2}私人字詞/);
  assert.match(staged.out, /檔名 decks\/\*{8}-english\.md {2}私人字詞/);
  assert.doesNotMatch(staged.out, /zorbleck/i);
  // 沒有設定：照舊只有其他規則；在雲端時提醒一行。
  const unset = await r.node(['tools/check-local-paths.ts', '--staged'], undefined, { CLAUDE_CODE_REMOTE: 'true' });
  assert.equal(unset.status, 0, unset.out);
  assert.match(unset.out, /警告：這個雲端環境沒有設 ESSENCE_PRIVATE_WORDS/);
  assert.equal((await r.node(['tools/check-local-paths.ts', '--staged'], undefined, { ESSENCE_PRIVATE_WORDS: 'v1:壞掉' })).status, 1);
  // 使用者的電腦：主資料夾的 .local/private-words.txt。
  await mkdir(join(r.dir, '.local'));
  await writeFile(join(r.dir, '.local/private-words.txt'), value + '\n');
  assert.match((await r.node(['tools/check-local-paths.ts', '--staged'])).out, /a\.md:3:3 {2}私人字詞/);
  await rm(join(r.dir, '.local'), { recursive: true });
  // commit 訊息與推送前逐個 commit。
  await writeFile(join(r.dir, 'm.txt'), 'notes for zorbleck\n');
  assert.match((await r.node(['tools/check-local-paths.ts', '--message', 'm.txt'], undefined, env)).out, /commit 訊息:1:11 {2}私人字詞/);
  const added = await r.commit('add', {});
  await r.commit('remove', { 'a.md': null, 'decks/zorbleck-english.md': null });
  const commits = await r.node(['tools/check-local-paths.ts', '--commits'], `${added}\n`, env);
  assert.match(commits.out, new RegExp(`${added.slice(0, 12)}:a\\.md:3:3 {2}私人字詞`));
  assert.match(commits.out, new RegExp(`檔名 ${added.slice(0, 12)}:decks/\\*{8}-english\\.md`));
  assert.doesNotMatch(commits.out, /zorbleck/i);
});
