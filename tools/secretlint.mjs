// 金鑰掃描（secretlint，規則在 .secretlintrc.json）。用法：
//   node tools/secretlint.mjs                     Git 追蹤的檔，內容讀工作樹（npm run secretlint，npm run check 與 CI 用）
//   node tools/secretlint.mjs --staged            這次 commit 的檔，讀暫存區（pre-commit 每次都跑）
//   node tools/secretlint.mjs --message <檔案>     commit 訊息（commit-msg）
//   node tools/secretlint.mjs --commits           stdin 列出的每個 commit 帶進來的檔與訊息（pre-push 與 CI，tools/hooks.ts 的 scanCommits）
// 只改文件的 commit 也掃：repo 公開，推上分支就公開了（第二次里程碑檢查 R4）。四種都也掃檔名、照檔名直接擋金鑰與憑證檔
// （.env、憑證的副檔名…，scan-input.ts 的 forbiddenName），UTF-16 的檔轉碼後再掃（docs/tasks/guard-hardening.md A1）。
// 內容一律照原樣寫進暫存資料夾再掃，每個檔各放一個子資料夾，只差大小寫的兩個路徑也各掃一份（L2 R8）。暫存區與 commit 的內容
// 直接讀 blob：工作檔裡沒 stage 的修改（L2 R1）與 .gitattributes 的轉換（編碼、filter、換行、ident，L2 R7）都不影響結果，
// filter 的指令也不會執行。二進位檔照 secretlint 自己的判斷略過。
// secretlint 的 JSON 結果含檔案原文，不印；每個發現印一行「位置:行:欄  說明（規則）」，金鑰遮住。
// 列檔與設定一律以 repo 根為準：npm 在 tools/ 執行 script，照 CWD 只會掃到 tools/（D-208 第一步 §1）。
import { execFileSync } from 'node:child_process';
import { lstatSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, isAbsolute, join, relative } from 'node:path';
import { runSecretLint } from 'secretlint';
import { commitChanges, commitMessages, forbiddenName, gitAt, messageText, readBlobs, utf16 } from './scan-input.ts';

const root = execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim();
const git = gitAt(root);
const args = process.argv.slice(2);
const wanted = path => path && !path.split('/').includes('node_modules') && path !== 'main.js';
const short = commit => commit.slice(0, 12);

/** 讀不到內容就擋：不能當成沒有金鑰。 */
function need(data, label) {
  if (!data) throw new Error(`讀不到 ${label} 的內容`);
  return data;
}

/** 要掃的內容：label 是輸出裡的位置；path 是 repo 裡的路徑（訊息沒有），照它擋檔名、也掃檔名。 */
function collect() {
  const message = args.indexOf('--message');
  if (message !== -1) return [{ label: 'commit 訊息', data: Buffer.from(messageText(readFileSync(args[message + 1], 'utf8'))) }];
  if (args.includes('--commits')) {
    const commits = readFileSync(0, 'utf8').split(/\s+/).filter(Boolean);
    const changes = commitChanges(git, commits).filter(change => wanted(change.path));
    const blobs = readBlobs(git, changes.map(change => change.object));
    const entries = changes.map((change, i) => {
      const label = `${short(change.commit)}:${change.path}`;
      return { label, path: change.path, data: need(blobs[i], label) };
    });
    for (const [commit, text] of commitMessages(git, commits)) entries.push({ label: `${short(commit)} 的 commit 訊息`, data: Buffer.from(text) });
    return entries;
  }
  if (args.includes('--staged')) {
    // 型別變更（T，例如 symlink 換成一般檔）也是這次 commit 的新內容。在 hook 原本的環境讀：git commit <路徑>、-a 用的是暫時的索引。
    const chosen = new Set(git(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRT']).toString('utf8').split('\0').filter(wanted));
    const index = [];
    // ls-files -s：「<mode> <物件> <stage>\t<路徑>」。列整個索引再挑：路徑不當成 pathspec，* 與 : 不會被解讀；子模組沒有內容，略過。
    for (const entry of git(['ls-files', '-s', '-z']).toString('utf8').split('\0').filter(Boolean)) {
      const tab = entry.indexOf('\t');
      const [mode, object, stage] = entry.slice(0, tab).split(' ');
      const path = entry.slice(tab + 1);
      if (stage === '0' && mode !== '160000' && chosen.has(path)) index.push({ path, object });
    }
    const blobs = readBlobs(git, index.map(entry => entry.object));
    return index.map((entry, i) => ({ label: entry.path, path: entry.path, data: need(blobs[i], entry.path) }));
  }
  const entries = [];
  for (const path of git(['ls-files', '-z']).toString('utf8').split('\0').filter(wanted)) {
    const file = join(root, path);
    let stat;
    try { stat = lstatSync(file); } catch { continue; } // 工作樹裡刪掉了
    if (stat.isDirectory()) continue; // 子模組
    // symlink 掃它指的路徑（和 Git 存的內容一樣），不跟著讀到 repo 外。
    entries.push({ label: path, path, data: stat.isSymbolicLink() ? Buffer.from(readlinkSync(file)) : readFileSync(file) });
  }
  return entries;
}

/** 檔名清單：每個路徑一行；names.at 記每個路徑在清單裡的起點（字串的位置，和 secretlint 的 range 一樣），找到時換回是哪個檔。 */
function nameList(entries) {
  const paths = [...new Set(entries.flatMap(entry => (entry.path ? [entry.path] : [])))];
  const at = [];
  let offset = 0;
  for (const path of paths) {
    at.push(offset);
    offset += path.length + 1;
  }
  return { label: '檔名', data: Buffer.from(paths.join('\n') + '\n'), names: { paths, at } };
}

/** 找到的位置：檔名的那一行換回路徑，路徑裡的金鑰遮住。 */
function where(entry, message) {
  if (!entry.names) return `${entry.label}:${message.loc.start.line}:${message.loc.start.column + 1}`;
  const { paths, at } = entry.names;
  const [start, end] = message.range;
  let n = at.length - 1;
  while (n > 0 && at[n] > start) n--;
  const path = paths[n];
  const from = Math.max(0, start - at[n]);
  const to = Math.min(path.length, end - at[n]);
  return `檔名 ${path.slice(0, from)}${'*'.repeat(Math.max(0, to - from))}${path.slice(to)}`;
}

/** 照原樣寫進暫存資料夾（UTF-16 的轉成 UTF-8）再掃；回傳每個發現一行。 */
async function scan(entries) {
  const copy = mkdtempSync(join(tmpdir(), 'essence-secretlint-'));
  try {
    const files = entries.map((entry, i) => {
      const inside = join(String(i), entry.path ?? 'commit-message.txt');
      // Git 的路徑已經擋過 ..，照樣確認寫在自己的子資料夾裡。
      const back = relative(join(copy, String(i)), join(copy, inside));
      if (!back || isAbsolute(back) || back.split(/[\\/]/)[0] === '..') throw new Error(`${entry.label} 不在 repo 裡`);
      mkdirSync(dirname(join(copy, inside)), { recursive: true });
      const text = utf16(entry.data);
      writeFileSync(join(copy, inside), text === undefined ? entry.data : text, { flag: 'wx' });
      return inside;
    });
    const result = await runSecretLint({
      cliOptions: { cwd: copy, filePathOrGlobList: files, noGlob: true, respectGitignore: false },
      engineOptions: { cwd: root, configFilePath: join(root, '.secretlintrc.json'), formatter: 'json', color: false, maskSecrets: true },
    });
    if (result.stderr) console.error(result.stderr);
    const found = [];
    for (const file of JSON.parse(result.stdout || '[]')) {
      const entry = entries[Number(relative(copy, file.filePath).split(/[\\/]/)[0])];
      for (const message of file.messages) found.push(`${where(entry, message)}  ${message.message}（${message.ruleId}）`);
    }
    if (result.exitStatus !== 0 && !found.length) found.push(`secretlint 結束碼 ${result.exitStatus}，沒有列出原因`);
    return found;
  } finally {
    rmSync(copy, { recursive: true, force: true, maxRetries: 5 });
  }
}

let entries;
try {
  entries = collect();
} catch (error) {
  console.error(`取不出要掃的內容，沒有掃金鑰：${error.stderr?.toString().trim() || error.message}`);
  process.exit(1);
}
const problems = entries.filter(entry => entry.path && forbiddenName(entry.path))
  .map(entry => `${entry.label}  金鑰或憑證檔，照檔名擋（這類檔的值沒有前綴，掃內容抓不到）：不要放進 repo；範例檔取名 .env.example`);
if (entries.length) {
  const all = entries.some(entry => entry.path) ? [...entries, nameList(entries)] : entries;
  try {
    problems.push(...(await scan(all)));
  } catch (error) {
    console.error(`寫不出要掃的副本，沒有掃金鑰：${error.message}`);
    process.exit(1);
  }
}
if (problems.length) {
  console.error('找到金鑰（repo 是公開的，推上去就公開了，進了 git 歷史就拿不掉）：');
  for (const line of problems) console.error('  ' + line);
  console.error('金鑰改從環境變數或 .local/ 讀；測試要用的假金鑰在執行時才拼出來（例子見 tools/tests/secretlint.test.ts）。');
  process.exitCode = 1;
}
