// 金鑰掃描（secretlint.mjs）與本機路徑檢查（check-local-paths.ts）共用的輸入：commit 訊息留下哪些字、要推出去的 commit 帶進來
// 哪些檔、UTF-16 的檔怎麼讀、哪些檔名直接擋（補強 Essence 自己的防線 A1、A5，docs/tasks/guard-hardening.md）。
// 不用 npm 套件：hooks.ts 與 ci-gate.ts 也 import。
import { execFileSync } from 'node:child_process';

/** 在 repo 跑 git，回傳 stdout；失敗就丟錯，由呼叫的地方擋下（讀不到不能當成沒有內容）。 */
export type Git = (args: string[], input?: string) => Buffer;

export const gitAt = (root: string): Git => (args, input) =>
  execFileSync('git', args, { cwd: root, input, maxBuffer: 1 << 30, stdio: ['pipe', 'pipe', 'pipe'] });

/**
 * 照檔名直接擋的金鑰與憑證檔（A1）：.env 這類檔的值沒有前綴，憑證檔是二進位，掃內容都抓不到。大小寫都算。
 * 範例檔（.env.example、.env.sample、.env.template）照舊只掃內容。
 */
export function forbiddenName(path: string): boolean {
  const name = (path.split('/').pop() ?? '').toLowerCase();
  if (name === '.envrc' || /^id_(?:rsa|dsa|ecdsa|ed25519)(?:_sk)?$/.test(name)) return true;
  if (/^\.env(?:\.|$)/.test(name) || name.endsWith('.env')) return !/\.(?:example|sample|template)$/.test(name);
  return /\.(?:pfx|p12|p8|jks|keystore|pem|key)$/.test(name);
}

/**
 * UTF-16 的檔轉成文字（A1）：照 UTF-8 讀時每個字中間夾著 0，金鑰的樣式比對不到。不是 UTF-16 回傳 undefined。
 * 有 BOM 照 BOM；沒有 BOM 的只看有 0 的檔（UTF-8 的文字沒有 0）：英數字在 UTF-16 的高位元組是 0，所以 0 集中在奇數位置
 * 是 little-endian、集中在偶數位置是 big-endian（多出一倍以上才算）；最後要能照 UTF-16 解開（二進位檔多半有落單的代理字元）。
 */
export function utf16(data: Buffer): string | undefined {
  let bigEndian: boolean | undefined;
  let start = 0;
  if (data[0] === 0xff && data[1] === 0xfe) bigEndian = false;
  else if (data[0] === 0xfe && data[1] === 0xff) bigEndian = true;
  if (bigEndian !== undefined) start = 2;
  else if (data.includes(0)) {
    let even = 0;
    let odd = 0;
    for (let i = 0; i < data.length; i++) {
      if (data[i] !== 0) continue;
      if (i % 2) odd++;
      else even++;
    }
    if (odd > 2 * even) bigEndian = false;
    else if (even > 2 * odd) bigEndian = true;
  }
  if (bigEndian === undefined) return undefined;
  const units = Buffer.from(data.subarray(start, start + ((data.length - start) & ~1)));
  if (bigEndian) units.swap16();
  try {
    return new TextDecoder('utf-16le', { fatal: true }).decode(units);
  } catch {
    return undefined;
  }
}

/** commit 訊息裡會留下的部分：照 git 的預設，# 開頭的行是註解，剪刀線（git commit -v）以下不算。 */
export function messageText(raw: string): string {
  const lines = raw.split('\n');
  const cut = lines.findIndex(line => /^# -+ >8 -+\r?$/.test(line));
  return (cut === -1 ? lines : lines.slice(0, cut)).map(line => (line.startsWith('#') ? '' : line)).join('\n');
}

const ZERO = /^0+$/;

/**
 * pre-push 從 stdin 收到的每一行是「<本機 ref> <本機 SHA> <遠端 ref> <遠端 SHA>」，回傳要推出去、還不在任何遠端追蹤分支上的
 * commit（cherry-pick、rebase、合併做出來、沒經過 pre-commit 的也算）。刪除分支（本機 SHA 全是 0）不推內容；遠端原本的 SHA
 * 這裡有的話也排除。
 */
export function pushedCommits(git: Git, input: string): string[] {
  const commits = new Set<string>();
  for (const line of input.split('\n')) {
    const [, local, , remote] = line.trim().split(/\s+/);
    if (!local || ZERO.test(local)) continue;
    const args = ['rev-list', local, '--not', '--remotes'];
    if (remote && !ZERO.test(remote) && isCommit(git, remote)) args.push(remote);
    for (const commit of git(args).toString('utf8').split('\n')) if (commit) commits.add(commit);
  }
  return [...commits];
}

function isCommit(git: Git, sha: string): boolean {
  try {
    git(['cat-file', '-e', `${sha}^{commit}`]);
    return true;
  } catch {
    return false;
  }
}

export interface Change { commit: string; path: string; object: string }

/**
 * 這些 commit 帶進來的檔（新增、修改、改型別；刪除與子模組不算）。一般 commit 和 parent 比，第一個 commit 和空的樹比；
 * 合併 commit 用 combined diff（-c）：只列和每個 parent 都不一樣的檔，和某個 parent 一樣的內容是那個 parent 帶進來的
 * （在要推的 commit 裡就會掃到，已經在遠端的就已經公開了）。
 */
export function commitChanges(git: Git, commits: string[]): Change[] {
  const changes: Change[] = [];
  for (const commit of commits) {
    // -z：「:<各 parent 的 mode> <結果的 mode> <各 parent 的物件> <結果的物件> <狀態>」與路徑各以 NUL 結尾；冒號的個數是 parent 的個數。
    const fields = git(['diff-tree', '-r', '-c', '--root', '--no-commit-id', '--no-renames', '-z', commit]).toString('utf8').split('\0');
    for (let i = 0; i + 1 < fields.length; i += 2) {
      const parents = /^:+/.exec(fields[i])?.[0].length ?? 0;
      const parts = fields[i].slice(parents).split(' ');
      const mode = parts[parents];
      const object = parts[2 * parents + 1];
      if (!parents || !mode || !object) throw new Error(`讀不懂 ${commit} 的 git diff-tree：${fields[i]}`);
      if (mode === '000000' || mode === '160000' || ZERO.test(object)) continue;
      changes.push({ commit, path: fields[i + 1], object });
    }
  }
  return changes;
}

/** 這些 commit 的訊息（原文，不去掉 # 開頭的行：進了 commit 就是內容）。 */
export function commitMessages(git: Git, commits: string[]): Map<string, string> {
  const messages = new Map<string, string>();
  if (!commits.length) return messages;
  const out = git(['log', '--no-walk=unsorted', '--stdin', '--format=%H%n%B%x00'], commits.join('\n') + '\n').toString('utf8');
  for (const chunk of out.split('\0')) {
    const text = chunk.replace(/^\n/, '');
    const end = text.indexOf('\n');
    if (end > 0) messages.set(text.slice(0, end), text.slice(end + 1));
  }
  for (const commit of commits) if (!messages.has(commit)) throw new Error(`讀不到 ${commit} 的訊息`);
  return messages;
}

/** 一次用 git cat-file --batch 讀這些物件（SHA，或 :<路徑> 是暫存區的）；不是 blob 或讀不到的是 undefined。 */
export function readBlobs(git: Git, specs: string[]): (Buffer | undefined)[] {
  if (!specs.length) return [];
  const out = git(['cat-file', '--batch'], specs.join('\n') + '\n');
  const blobs: (Buffer | undefined)[] = [];
  let at = 0;
  for (let n = 0; n < specs.length; n++) {
    const end = out.indexOf(10, at);
    const header = /^\S+ (\S+) (\d+)$/.exec(out.subarray(at, end).toString('utf8'));
    at = end + 1;
    if (!header) {
      blobs.push(undefined); // 「<spec> missing」：讀不到，沒有內容
      continue;
    }
    const size = Number(header[2]);
    blobs.push(header[1] === 'blob' ? out.subarray(at, at + size) : undefined);
    at += size + 1;
  }
  return blobs;
}
