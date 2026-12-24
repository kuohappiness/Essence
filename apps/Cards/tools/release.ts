import { exec, spawnSync } from 'node:child_process';
import { access, mkdir, readFile, readdir, realpath, writeFile } from 'node:fs/promises';
import { dirname, join } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';
import { hashBytes, lastVersions, readBuild } from '../src/core/backup/index.ts';
import { LOG_FOLDER } from '../src/core/study/index.ts';
import { cliPath } from './cli-path.ts';
import { git, gitEnv } from './git.ts';
import { isTestVault, localFolder } from './install.ts';
import type { CheckResult, UpdateOptions } from './update-vault.ts';
import { pluginConfig } from './vault-io.ts';

/**
 * 簡化升版：一個指令對所有正式 vault 做升正式版的第 5～9 步（apps/Cards/docs/release.md）。
 * tag 由 GitHub 在合併發版 PR 後打（tools/release-tag.ts）；這裡只在使用者的電腦做 GitHub 做不到的事：
 *
 * - `--add <vault>`：登錄一個正式 vault（清單在 .local/release-vaults.json，只在本機，不進 repo）。
 * - `--check [--to <備份資料夾>]`：抓最新的 tag → 在 tag 的乾淨 worktree `npm ci` → 對每個正式 vault 跑 update-vault 的 --check
 *   （三段檢查只跑一次），最後列出「要先問使用者」的事。
 * - `--install [--exam-ok] [--open]`：每個 vault 各自跑 tag 那一版的 update-vault --install（子程序），三個檔都和正式產物相同的跳過；都裝好就移除 worktree；--open 在 Windows 用 Obsidian 打開每個 vault。
 * - `--status`：讀每個 vault 各裝置最後回報的版本，對照最新的 tag。
 */
const shell = promisify(exec);
const cardsRoot = fileURLToPath(new URL('../', import.meta.url));
const listPath = (local: string): string => join(local, 'release-vaults.json');

export async function releaseVaults(local: string): Promise<string[]> {
  try {
    const saved = JSON.parse(await readFile(listPath(local), 'utf8')) as { vaults?: unknown };
    return Array.isArray(saved.vaults) ? saved.vaults.filter((path): path is string => typeof path === 'string') : [];
  } catch { return []; }
}

/** 登錄正式 vault：存實際路徑；測試 vault 不收（測試 vault 用開發版，另有 test-vaults.json）。 */
export async function addReleaseVault(vault: string, local: string): Promise<string[]> {
  const real = await realpath(vault);
  await pluginConfig(real);
  if (await isTestVault(real, local)) throw Error('這是登錄過的測試 vault，不能當正式 vault');
  const vaults = await releaseVaults(local);
  if (!vaults.includes(real)) vaults.push(real);
  await mkdir(local, { recursive: true });
  await writeFile(listPath(local), JSON.stringify({ vaults }, null, 2) + '\n');
  return vaults;
}

/** 版號最大的 v* tag。 */
export function latestTag(root: string): string {
  const tag = git(root, ['tag', '-l', 'v*', '--sort=-v:refname']).split('\n').find(name => /^v\d+\.\d+\.\d+$/.test(name));
  if (!tag) throw Error('repo 裡沒有正式版的 tag');
  return tag;
}

/** vault 裡裝的外掛是不是這個 tag 的建置（BUILD 是「版號+commit 前幾碼」）。 */
export function sameBuild(build: string | null, version: string, commit: string): boolean {
  if (!build) return false;
  const [at, hash = ''] = build.split('+');
  return at === version && hash.length >= 7 && !hash.endsWith('.dirty') && commit.startsWith(hash);
}

/**
 * vault 裡的三個檔都和這一版的正式產物（.local/releases/<版號>/release.json）相同才算裝好：只看 main.js 的 BUILD，
 * 複製到一半失敗的 vault 會被當成裝好而跳過（L2 第 1 輪 P2-2）。
 */
export async function alreadyInstalled(vault: string, local: string, version: string, commit: string): Promise<boolean> {
  let release: { commit?: string; sha256?: Record<string, string> };
  try { release = JSON.parse(await readFile(join(local, 'releases', version, 'release.json'), 'utf8')) as typeof release; } catch { return false; }
  if (release.commit !== commit || !release.sha256) return false;
  const folder = join(vault, await pluginConfig(vault), 'plugins/essence-cards');
  for (const name of ['main.js', 'manifest.json', 'styles.css']) {
    const bytes = await readFile(join(folder, name)).catch(() => null);
    if (bytes === null || hashBytes(new Uint8Array(bytes)) !== release.sha256[name]) return false;
  }
  return true;
}

async function installedBuild(vault: string): Promise<string | null> {
  const config = await pluginConfig(vault);
  const text = await readFile(join(vault, config, 'plugins/essence-cards/main.js'), 'utf8').catch(() => null);
  return text === null ? null : readBuild(text).build;
}

interface Target { tag: string; version: string; commit: string; worktree: string; cards: string }

function target(root: string): Target {
  try { git(root, ['fetch', '-q', 'origin', 'main', '--tags']); } catch (error) {
    console.log('（抓不到 GitHub 的 main 與 tag，用本機已有的：' + (error as Error).message.split('\n')[0] + '）');
  }
  const tag = latestTag(root);
  const top = dirname(git(root, ['rev-parse', '--path-format=absolute', '--git-common-dir']));
  const worktree = join(dirname(top), `Essence-release-${tag}`);
  return { tag, version: tag.slice(1), commit: git(root, ['rev-parse', tag + '^{commit}']), worktree, cards: join(worktree, 'apps/Cards') };
}

const exists = (path: string): Promise<boolean> => access(path).then(() => true, () => false);

/**
 * tag 的乾淨 worktree：沒有就建；有就確認 HEAD 是 tag、工作樹乾淨。相依缺了（第一次，或上次 npm ci 中途失敗）就 `npm ci`。
 * 資料夾在、卻不是 worktree（Windows 上次移除只刪了一半）時停下，請先刪掉資料夾。
 */
async function worktree(root: string, at: Target): Promise<void> {
  if (await exists(at.worktree)) {
    let head: string;
    try { head = git(at.worktree, ['rev-parse', 'HEAD']); } catch { throw Error(`${at.worktree} 不是完整的 worktree（上次移除可能只刪了一半）：先刪掉這個資料夾再跑`); }
    if (head !== at.commit) throw Error(`${at.worktree} 不在 ${at.tag} 上；先移除它（git worktree remove，不加 --force）`);
    const dirty = git(at.worktree, ['status', '--porcelain']);
    if (dirty) throw Error(`${at.worktree} 有未提交或未追蹤的檔：\n${dirty}`);
  } else {
    git(root, ['worktree', 'add', '--detach', at.worktree, at.tag]);
  }
  const folders = ['tools', 'apps/Cards', ...(await readdir(join(at.worktree, 'packages')).catch(() => [])).map(name => 'packages/' + name)];
  for (const folder of folders) {
    const cwd = join(at.worktree, folder);
    if (!(await exists(join(cwd, 'package-lock.json'))) || await exists(join(cwd, 'node_modules/.package-lock.json'))) continue;
    console.log(`npm ci：${folder}`);
    await shell('npm ci', { cwd, env: gitEnv(), maxBuffer: 64 * 1024 * 1024 });
  }
}

/** 用 tag 那一版的 update-vault（worktree 裡的），不是目前資料夾的。 */
async function updater(at: Target): Promise<{ checkUpdate: (o: UpdateOptions) => Promise<CheckResult> }> {
  // 路徑是 tag 的 worktree，只能計算出來（同 tools/compare/adapter.ts；這個檔不進外掛，D-148 的邊界檢查管的是 src/）。
  // eslint-disable-next-line essence/module-boundaries
  return await import(pathToFileURL(join(at.cards, 'tools/update-vault.ts')).href) as never;
}

/** --check 的結果裡要先問使用者的事；空的就是可以照第一次的同意直接裝（差異仍要對照更新說明）。 */
export function needsAsking(name: string, result: Pick<CheckResult, 'exam' | 'baseline' | 'differences'>): string[] {
  const asks: string[] = [];
  if (result.exam.needsOk) asks.push(`${name}：${result.exam.message}`);
  if ('missing' in result.baseline) asks.push(`${name}：發布前比較基線缺失（${result.baseline.missing}）`);
  else if (result.differences === null) asks.push(`${name}：發布前比較無法比較`);
  return asks;
}

async function check(root: string, vaults: string[], to: string | undefined): Promise<void> {
  const at = target(root);
  console.log(`這次的版本：${at.tag}（${at.commit.slice(0, 8)}）`);
  await worktree(root, at);
  const { checkUpdate } = await updater(at);
  const asks: string[] = [];
  let notes = '';
  for (const [i, vault] of vaults.entries()) {
    const name = `第 ${i + 1} 個 vault`;
    const result = await checkUpdate({ vault, to, root: at.cards, checksDone: i > 0 });
    notes = result.notes;
    console.log(`\n## ${name}（${vault}）`);
    console.log(`考前提醒：${result.exam.message}`);
    console.log(`備份：${result.backup}`);
    console.log('missing' in result.baseline ? `發布前比較：基線缺失（${result.baseline.missing}）` : `發布前比較：${result.differences === null ? '無法比較' : `差異 ${result.differences} 項`}`);
    console.log(`報告：${result.report}`);
    for (const row of result.devices.filter(device => device.note !== '還原檔')) console.log(`- ${row.device}${row.note ? '（' + row.note + '）' : ''}：${row.build ?? '不確定'}，${row.t}`);
    asks.push(...needsAsking(name, result));
  }
  console.log('\n這一版的更新說明（tag）：\n' + (notes || '（沒有）'));
  console.log(asks.length ? '\n要先問使用者：\n- ' + asks.join('\n- ') : '\n沒有要先問的；差異逐項對照更新說明，都對得到就可以 --install。');
}

/**
 * 安裝用 tag 那一版的 `update-vault --install`，每個 vault 一個子程序：建置（esbuild）的服務程序跟著子程序結束，
 * Windows 上才刪得掉 worktree 裡的 esbuild.exe（L2 第 1 輪 P2-3）。
 */
async function install(root: string, vaults: string[], examOk: boolean, open: boolean): Promise<void> {
  const at = target(root);
  if (!(await exists(at.worktree))) throw Error(`沒有 ${at.tag} 的 worktree；先跑 --check`);
  await worktree(root, at);
  const local = localFolder(root);
  for (const [i, vault] of vaults.entries()) {
    const name = `第 ${i + 1} 個 vault`;
    if (await alreadyInstalled(vault, local, at.version, at.commit)) { console.log(`${name}：已經是 ${at.tag}，跳過`); continue; }
    console.log(`${name}：`);
    const run = spawnSync(process.execPath, ['tools/update-vault.ts', vault, '--install', ...(examOk ? ['--exam-ok'] : [])], { cwd: at.cards, env: gitEnv(), stdio: 'inherit' });
    if (run.status !== 0) throw Error(`${name} 沒有裝好（${vault}）；照上面的訊息處理後重跑 --install，裝好的會跳過`);
  }
  if (open) openVaults(vaults);
  try {
    git(root, ['worktree', 'remove', at.worktree]);
    console.log(`移除了 ${at.worktree}`);
  } catch (error) {
    console.log(`沒有移除 worktree（${at.worktree}），安裝不受影響；看下面的原因，之後手動刪掉這個資料夾：\n${(error as Error).message.split('\n').slice(0, 4).join('\n')}`);
  }
  console.log('iPhone 等 iCloud 同步完後，把 Obsidian 完全關掉再開，才會換成新版（電腦也一樣）。之後跑 --status 確認。');
}

/** 打開一個 vault 的網址。 */
const vaultUrl = (vault: string): string => 'obsidian://open?path=' + encodeURIComponent(vault);

/** 用 PowerShell 的 Start-Process 開網址；網址放環境變數，路徑裡的引號不會被當成指令。回傳錯誤訊息，成功是 null。 */
function startUrl(url: string): string | null {
  const powershell = join(process.env.SystemRoot ?? 'C:\\Windows', 'System32/WindowsPowerShell/v1.0/powershell.exe');
  const run = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', "$ErrorActionPreference = 'Stop'; Start-Process -FilePath $env:ESSENCE_OPEN_URL"],
    { env: { ...process.env, ESSENCE_OPEN_URL: url }, encoding: 'utf8', timeout: 60_000, windowsHide: true });
  if (run.status === 0) return null;
  return run.error?.message ?? (run.stderr.trim().split('\n')[0] || `結束碼 ${run.status}`);
}

/**
 * 在 Windows 用 obsidian:// 打開每個 vault，讓電腦這一台載入新版並回報版本；Obsidian 已經開著那個 vault 時要完全關掉再開。
 * 0.7.1 用 explorer.exe 開沒有反應、也沒有錯誤，改成當時手動成功的 Start-Process；打不開時印出網址，安裝不受影響。
 */
export function openVaults(vaults: string[], platform: string = process.platform, start: (url: string) => string | null = startUrl): void {
  if (platform !== 'win32') { console.log('--open 只在 Windows 有用'); return; }
  for (const [i, vault] of vaults.entries()) {
    const url = vaultUrl(vault);
    const problem = start(url);
    console.log(problem === null ? `已請 Windows 打開第 ${i + 1} 個 vault` : `沒打開第 ${i + 1} 個 vault（${problem}）；從 PowerShell 跑：Start-Process '${url.replaceAll("'", "''")}'`);
  }
}

async function status(root: string, vaults: string[]): Promise<void> {
  const at = target(root);
  let all = true;
  let seen = 0;
  for (const [i, vault] of vaults.entries()) {
    const folder = join(vault, LOG_FOLDER);
    const names = (await readdir(folder).catch(() => [] as string[])).filter(name => name.endsWith('.jsonl'));
    const sources = await Promise.all(names.map(async name => ({ path: `${LOG_FOLDER}/${name}`, text: await readFile(join(folder, name), 'utf8') })));
    console.log(`\n## 第 ${i + 1} 個 vault（${vault}）：這台電腦裝的是 ${await installedBuild(vault) ?? '不確定'}`);
    for (const row of lastVersions(sources).filter(device => device.note === null)) {
      const done = sameBuild(row.build, at.version, at.commit);
      seen++;
      all &&= done;
      console.log(`- ${done ? '✓' : '✗'} ${row.device}：${row.build ?? '不確定'}，${row.t}`);
    }
  }
  if (seen === 0) console.log('\n還沒有裝置回報過版本：等同步、打開 Obsidian 再看。');
  else console.log(all ? `\n回報過的裝置都是 ${at.tag}。不再用的裝置不會回報，對照裝置清單看。` : `\n還有裝置不是 ${at.tag}：等同步、完全關掉 Obsidian 再開。`);
}

if (import.meta.main) {
  const { values, positionals } = parseArgs({ allowPositionals: true, options: {
    add: { type: 'boolean' }, check: { type: 'boolean' }, install: { type: 'boolean' }, status: { type: 'boolean' },
    'exam-ok': { type: 'boolean' }, open: { type: 'boolean' }, to: { type: 'string' },
  } });
  const modes = [values.add, values.check, values.install, values.status].filter(Boolean).length;
  if (modes !== 1 || (values.add ? positionals.length !== 1 : positionals.length !== 0) || (values['exam-ok'] && !values.install) || (values.open && !values.install) || (values.to && !values.check)) {
    throw Error('用法：npm run release -- --add <正式 vault>\n　　　npm run release -- --check [--to <備份資料夾>]\n　　　npm run release -- --install [--exam-ok] [--open]\n　　　npm run release -- --status');
  }
  const root = cardsRoot;
  const local = localFolder(root);
  if (values.add) {
    const vaults = await addReleaseVault(cliPath(positionals[0], 'release'), local);
    console.log(`正式 vault 有 ${vaults.length} 個`);
  } else {
    const vaults = await releaseVaults(local);
    if (vaults.length === 0) throw Error('還沒登錄正式 vault：先跑 npm run release -- --add <vault>');
    if (values.check) await check(root, vaults, values.to === undefined ? undefined : cliPath(values.to, 'release'));
    else if (values.install) await install(root, vaults, !!values['exam-ok'], !!values.open);
    else await status(root, vaults);
  }
}
