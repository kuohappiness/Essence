// 本機路徑與私人字詞檢查（第二次里程碑檢查 R5）：repo 是公開的，Windows 帳號名、iCloud 雲碟的路徑、vault 名稱、孩子的名字不能進 repo。
// 用法：
//   node tools/check-local-paths.ts                   Git 追蹤的檔，內容讀工作樹（npm run check 與 CI 用）
//   node tools/check-local-paths.ts --staged          暫存區的內容（pre-commit 每次都跑，只改文件的 commit 也掃）
//   node tools/check-local-paths.ts --message <檔案>   commit 訊息（commit-msg）
//   node tools/check-local-paths.ts --commits         stdin 列出的每個 commit 帶進來的檔與訊息（pre-push 與 CI，tools/hooks.ts 的 scanCommits）
//   node tools/check-local-paths.ts --hash-words      把 stdin 一行一個的私人字詞做成設定值（印到 stdout，見下面〈私人字詞〉）
// 三種規則：
//   通用規則不含任何真實的值，CI 也擋得到：使用者資料夾（C:\Users\<帳號>、/home/<帳號>、/Users/<帳號>）與
//   iCloud 雲碟（<磁碟>:\…\iCloudDrive）的完整路徑。佔位字（<帳號>）、環境變數與少數範例名（someone）放行。
//   本機規則在執行時從這台電腦取，不寫進 repo：家目錄、帳號名、Obsidian 登錄的 vault 路徑與名稱（測試 vault 的名稱除外）。
//   私人字詞（孩子的名字等）只存雜湊，雲端與 CI 沒有 Obsidian 也擋得到：檔案內容、commit 訊息與檔名都掃（docs/tasks/guard-hardening.md A6）。
// 找到時每個一行「檔案:行:欄  原因」並以 exit code 1 結束；不印找到的值（CI 的紀錄也是公開的）。UTF-16 的檔轉碼後再掃，
// 其他有 NUL 的檔當二進位略過（scan-input.ts 的 utf16，docs/tasks/guard-hardening.md A1）。
import { execFileSync } from 'node:child_process';
import { createHmac, randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import { homedir, userInfo } from 'node:os';
import { basename, dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { commitChanges, commitMessages, gitAt, messageText, readBlobs, utf16 } from './scan-input.ts';

interface Rule { pattern: RegExp; why: string; allow?: (name: string) => boolean }
interface Found { line: number; column: number; why: string }
interface LocalFacts { home: string; user: string; vaults: string[]; testVaults: string[] }

/** 當範例用的帳號名：文件與測試裡的例子用這些或佔位字。 */
const EXAMPLE_NAMES = new Set(['someone', 'public', 'default', 'runner', 'runneradmin', 'root']);
const isExample = (name: string) => EXAMPLE_NAMES.has(name.toLowerCase());
/** 路徑裡的一段帳號名：開頭不是佔位字（<…>）或變數（%…%、$…、{…}）。 */
const NAME = String.raw`([^\s\\/\x60'"<>%$\{\}|*?:()\[\],;]+)`;

export function genericRules(): Rule[] {
  return [
    {
      pattern: new RegExp(String.raw`(?<![A-Za-z0-9])[A-Za-z]:[\\/]+Users[\\/]+` + NAME, 'gi'),
      why: 'Windows 使用者資料夾的完整路徑（含帳號名）：改成 C:\\Users\\<帳號>\\… 或 %USERPROFILE%',
      allow: isExample,
    },
    {
      pattern: new RegExp(String.raw`(?<![\w.~:/-])/(?:mnt/[a-z]/|[a-z]/)?(?:Users|home)/` + NAME, 'gi'),
      why: '使用者資料夾的完整路徑（含帳號名）：改成 ~ 或 <帳號>',
      allow: isExample,
    },
    {
      pattern: /(?<![A-Za-z0-9])[A-Za-z]:[\\/]+(?:[^\r\n\t\\/`'"<>|%*?:]+[\\/]+)*?iCloud ?Drive(?![A-Za-z])/gi,
      why: 'iCloud 雲碟的完整路徑：改成 <iCloud 根目錄>',
    },
  ];
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** 路徑的分隔符號兩種斜線都認，也認 JSON 裡的雙反斜線；後面不能接著同一段名字的字。 */
const pathPattern = (path: string) =>
  new RegExp(path.split(/[\\/]+/).filter(Boolean).map(escape).join(String.raw`[\\/]+`) + String.raw`(?![^\s\\/\x60'"<>|*?:()\[\],;])`, 'gi');

export function localRules(facts: LocalFacts): Rule[] {
  const rules: Rule[] = [];
  if (facts.user && !isExample(facts.user)) {
    if (facts.home) rules.push({ pattern: pathPattern(facts.home), why: '這台電腦的家目錄' });
    rules.push({ pattern: new RegExp(String.raw`(?<=[\\/])` + escape(facts.user) + String.raw`(?=[\\/])`, 'gi'), why: '路徑裡有這台電腦的帳號名' });
  }
  const tests = new Set(facts.testVaults.map(path => basename(path.replaceAll('\\', '/')).toLowerCase()));
  for (const vault of facts.vaults) {
    if (!vault) continue;
    rules.push({ pattern: pathPattern(vault), why: 'Obsidian 登錄的 vault 路徑' });
    const name = basename(vault.replaceAll('\\', '/'));
    // 一個單字的名字太容易撞到一般文字，只擋完整路徑；測試 vault 的名稱在文件裡會提到。
    if (!/\s/.test(name.trim()) || tests.has(name.toLowerCase())) continue;
    rules.push({
      pattern: new RegExp(String.raw`(?<![\p{L}\p{N}_])` + escape(name.trim()).replace(/\s+/g, String.raw`\s+`) + String.raw`(?![\p{L}\p{N}_])`, 'giu'),
      why: 'Obsidian 登錄的 vault 名稱（不是登錄過的測試 vault）',
    });
  }
  return rules;
}

/**
 * 私人字詞（A6）：只存 HMAC 雜湊、不存原文，所以設定值本身不洩漏是哪些字。來源是環境變數 ESSENCE_PRIVATE_WORDS（雲端環境
 * 「Essence」的設定）與主資料夾的 .local/private-words.txt（使用者的電腦，不進 repo），兩個都有就都用。
 * 格式：v1:<金鑰（base64url）>:<種類><字數>.<雜湊>,…。種類 l 是拉丁字母的一個字（整個字比對、不分大小寫，camelCase 的每一段也算），
 * h 是一串漢字（在連續的漢字裡找）。雜湊是 HMAC-SHA256(金鑰, 「種類:字」) 的前 16 個十六進位字。
 */
export interface PrivateWords { key: Buffer; latin: Map<number, Set<string>>; han: Map<number, Set<string>> }

export const PRIVATE_WHY = '私人字詞（孩子的名字等）：改成代稱';
const digest = (key: Buffer, kind: string, word: string) => createHmac('sha256', key).update(`${kind}:${word}`).digest('hex').slice(0, 16);
const LATIN = /^[a-z][a-z0-9]*$/;
const HAN = /^\p{Script=Han}+$/u;

/** 一行一個字做成設定值；金鑰每次隨機產生。拉丁字母的字與一串漢字以外的（有空白、符號）拆開再給。 */
export function hashPrivateWords(words: string[], key: Buffer = randomBytes(32)): string {
  const entries = new Set<string>();
  for (const raw of words) {
    const word = raw.trim().toLowerCase();
    if (!word) continue;
    const kind = LATIN.test(word) ? 'l' : HAN.test(word) ? 'h' : undefined;
    if (!kind) throw new Error('一行一個字：拉丁字母的一個字，或一串漢字；有空白或符號的拆開寫');
    entries.add(`${kind}${[...word].length}.${digest(key, kind, word)}`);
  }
  if (!entries.size) throw new Error('沒有字');
  return `v1:${key.toString('base64url')}:${[...entries].join(',')}`;
}

export function parsePrivateWords(value: string): PrivateWords {
  const match = /^v1:([A-Za-z0-9_-]{16,}):([lh]\d+\.[0-9a-f]{16}(?:,[lh]\d+\.[0-9a-f]{16})*)$/.exec(value.trim());
  if (!match) throw new Error('私人字詞的設定格式不對');
  const words: PrivateWords = { key: Buffer.from(match[1], 'base64url'), latin: new Map(), han: new Map() };
  for (const entry of match[2].split(',')) {
    const kind = entry[0];
    const [length, hash] = entry.slice(1).split('.');
    const map = kind === 'l' ? words.latin : words.han;
    const set = map.get(Number(length)) ?? new Set<string>();
    set.add(hash);
    map.set(Number(length), set);
  }
  return words;
}

/** 私人字詞在 text 裡的位置（UTF-16 的位置）。 */
export function privateSpans(text: string, lists: PrivateWords[]): { start: number; end: number }[] {
  const spans: { start: number; end: number }[] = [];
  for (const list of lists) {
    const known = new Map<string, boolean>();
    const listed = (kind: 'l' | 'h', word: string, length: number) => {
      const id = kind + word;
      let hit = known.get(id);
      if (hit === undefined) known.set(id, (hit = (kind === 'l' ? list.latin : list.han).get(length)?.has(digest(list.key, kind, word)) ?? false));
      return hit;
    };
    if (list.latin.size) {
      for (const match of text.matchAll(/[A-Za-z][A-Za-z0-9]*/g)) {
        const parts = [{ at: 0, word: match[0] }];
        // camelCase 與數字分開的每一段也算（NameNotes 裡的 Name）。
        for (const part of match[0].matchAll(/[A-Z]?[a-z]+|[A-Z]+(?![a-z])|\d+/g)) if (part[0].length < match[0].length) parts.push({ at: part.index, word: part[0] });
        for (const { at, word } of parts) {
          const lower = word.toLowerCase();
          if (list.latin.has(lower.length) && LATIN.test(lower) && listed('l', lower, lower.length)) spans.push({ start: match.index + at, end: match.index + at + word.length });
        }
      }
    }
    if (list.han.size) {
      for (const match of text.matchAll(/\p{Script=Han}+/gu)) {
        const chars = [...match[0]];
        const offsets = [0];
        for (const char of chars) offsets.push(offsets[offsets.length - 1] + char.length);
        for (const length of list.han.keys()) {
          for (let i = 0; i + length <= chars.length; i++) {
            if (listed('h', chars.slice(i, i + length).join(''), length)) spans.push({ start: match.index + offsets[i], end: match.index + offsets[i + length] });
          }
        }
      }
    }
  }
  return spans;
}

/** 要印出來的字（檔名、位置）把私人字詞換成 *。 */
export function maskPrivate(text: string, lists: PrivateWords[]): string {
  let out = text;
  for (const { start, end } of privateSpans(text, lists)) out = out.slice(0, start) + '*'.repeat(end - start) + out.slice(end);
  return out;
}

/** 找到的位置；同一段文字被好幾條規則找到時只報第一條。 */
export function findLocalPaths(text: string, rules: Rule[], words: PrivateWords[] = []): Found[] {
  const hits: { start: number; end: number; why: string }[] = privateSpans(text, words).map(span => ({ ...span, why: PRIVATE_WHY }));
  for (const rule of rules) {
    for (const match of text.matchAll(rule.pattern)) {
      if (rule.allow && match[1] !== undefined && rule.allow(match[1])) continue;
      hits.push({ start: match.index, end: match.index + match[0].length, why: rule.why });
    }
  }
  const starts = [0];
  for (let i = text.indexOf('\n'); i !== -1; i = text.indexOf('\n', i + 1)) starts.push(i + 1);
  const found: Found[] = [];
  let covered = -1;
  for (const hit of hits.sort((a, b) => a.start - b.start)) {
    if (hit.start < covered) continue;
    covered = hit.end;
    let line = starts.length;
    while (starts[line - 1] > hit.start) line--;
    found.push({ line, column: hit.start - starts[line - 1] + 1, why: hit.why });
  }
  return found;
}

/** repo 根：列檔與讀檔以這裡為準。npm 在 tools/ 執行 script，照 CWD 只會掃到 tools/（D-208 第一步 §1）。執行時才取，測試 import 規則時不跑 git。 */
let root: string | undefined;
const repoRoot = () => (root ??= execFileSync('git', ['rev-parse', '--show-toplevel'], { encoding: 'utf8' }).trim());

const git = (args: string[], input?: string) => gitAt(repoRoot())(args, input);

/** 這台電腦的資訊；讀不到的就略過（CI 上沒有 Obsidian）。 */
function readLocalFacts(): LocalFacts {
  let user = '';
  try { user = userInfo().username; } catch { /* 沒有帳號資訊時只用通用規則 */ }
  const home = homedir();
  const config = process.platform === 'win32' ? join(process.env.APPDATA ?? join(home, 'AppData', 'Roaming'), 'obsidian')
    : process.platform === 'darwin' ? join(home, 'Library', 'Application Support', 'obsidian')
    : join(process.env.XDG_CONFIG_HOME ?? join(home, '.config'), 'obsidian');
  const vaults: string[] = [];
  try {
    const saved = JSON.parse(readFileSync(join(config, 'obsidian.json'), 'utf8')) as { vaults?: Record<string, { path?: unknown }> };
    for (const entry of Object.values(saved.vaults ?? {})) if (typeof entry.path === 'string') vaults.push(entry.path);
  } catch { /* 沒裝 Obsidian 或格式變了：只用其他規則 */ }
  let testVaults: string[] = [];
  try {
    // 測試 vault 的登錄在主資料夾的 .local/（tools/install.ts 的 localFolder），各 worktree 共用。
    const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']).toString('utf8').trim();
    const saved = JSON.parse(readFileSync(join(dirname(common), '.local', 'test-vaults.json'), 'utf8')) as { vaults?: unknown };
    if (Array.isArray(saved.vaults)) testVaults = saved.vaults.filter((path): path is string => typeof path === 'string');
  } catch { /* 沒登錄過測試 vault */ }
  return { home, user, vaults, testVaults };
}

/** 私人字詞的設定：環境變數與主資料夾的 .local/private-words.txt。設了卻讀不懂就丟錯（不能當成沒有字）。 */
function readPrivateWords(): PrivateWords[] {
  const sources: [string, string][] = [];
  if (process.env.ESSENCE_PRIVATE_WORDS?.trim()) sources.push(['環境變數 ESSENCE_PRIVATE_WORDS', process.env.ESSENCE_PRIVATE_WORDS]);
  try {
    const common = git(['rev-parse', '--path-format=absolute', '--git-common-dir']).toString('utf8').trim();
    const text = readFileSync(join(dirname(common), '.local', 'private-words.txt'), 'utf8');
    if (text.trim()) sources.push(['.local/private-words.txt', text]);
  } catch { /* 這台電腦沒有本機檔 */ }
  return sources.map(([name, value]) => {
    try {
      return parsePrivateWords(value);
    } catch {
      throw new Error(`${name} 讀不懂：應該是 node tools/check-local-paths.ts --hash-words 印出的一行`);
    }
  });
}

function main(args: string[]): number {
  if (args.includes('--hash-words')) {
    // 字只從 stdin 讀：寫在指令列或檔案裡會留在紀錄裡。
    console.log(hashPrivateWords(readFileSync(0, 'utf8').split(/\r?\n/)));
    return 0;
  }
  const words = readPrivateWords();
  if (!words.length && process.env.CLAUDE_CODE_REMOTE === 'true') {
    console.error('警告：這個雲端環境沒有設 ESSENCE_PRIVATE_WORDS，孩子的名字擋不到（docs/tasks/guard-hardening.md A6）。');
  }
  const rules = [...genericRules(), ...localRules(readLocalFacts())];
  const report: string[] = [];
  /** 檔名與內容都掃；印出的位置把私人字詞換成 *。 */
  const scan = (label: string, data: Buffer, path?: string) => {
    const shown = maskPrivate(label, words);
    if (path !== undefined && privateSpans(path, words).length) report.push(`檔名 ${shown}  ${PRIVATE_WHY}`);
    const text = utf16(data) ?? (data.includes(0) ? undefined : data.toString('utf8')); // 其他有 NUL 的是二進位檔
    if (text !== undefined) for (const found of findLocalPaths(text, rules, words)) report.push(`${shown}:${found.line}:${found.column}  ${found.why}`);
  };
  const message = args.indexOf('--message');
  if (message !== -1) {
    scan('commit 訊息', Buffer.from(messageText(readFileSync(args[message + 1], 'utf8'))));
  } else if (args.includes('--commits')) {
    const commits = readFileSync(0, 'utf8').split(/\s+/).filter(Boolean);
    const changes = commitChanges(git, commits);
    const blobs = readBlobs(git, changes.map(change => change.object));
    changes.forEach((change, i) => {
      const data = blobs[i];
      if (!data) throw new Error(`讀不到 ${change.commit} 的 ${change.path}`);
      scan(`${change.commit.slice(0, 12)}:${change.path}`, data, change.path);
    });
    for (const [commit, text] of commitMessages(git, commits)) scan(`${commit.slice(0, 12)} 的 commit 訊息`, Buffer.from(text));
  } else if (args.includes('--staged')) {
    // 型別變更（T，例如 symlink 換成一般檔）也是這次 commit 的新內容。子模組與讀不到的沒有內容，略過。
    const paths = git(['diff', '--cached', '--name-only', '-z', '--diff-filter=ACMRT']).toString('utf8').split('\0').filter(Boolean);
    const blobs = readBlobs(git, paths.map(path => ':' + path));
    for (const [i, data] of blobs.entries()) if (data) scan(paths[i], data, paths[i]);
  } else {
    for (const path of git(['ls-files', '-z']).toString('utf8').split('\0').filter(Boolean)) {
      const file = join(repoRoot(), path);
      if (existsSync(file)) scan(path, readFileSync(file), path);
    }
  }
  if (!report.length) return 0;
  console.error('找到本機路徑或私人字詞（repo 是公開的，進了 git 歷史就拿不掉）：');
  for (const line of report) console.error('  ' + line);
  console.error('帳號名改成 <帳號>（例如 C:\\Users\\<帳號>\\…），iCloud 雲碟改成 <iCloud 根目錄>，vault 名稱改成「正式 vault」，孩子的名字改成「孩子」「國小的孩子」這類代稱。');
  return 1;
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    process.exitCode = main(process.argv.slice(2));
  } catch (error) {
    // 讀不到內容不能當成沒有問題。
    const detail = (error as { stderr?: Buffer }).stderr?.toString().trim() || (error as Error).message;
    console.error(`本機路徑檢查讀不到要掃的內容：${detail}`);
    process.exitCode = 1;
  }
}
