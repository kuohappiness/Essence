// 合併與重播的狀態：hooks.ts（合併進 main 前查 CI）用（L2 第二輪 N1、第三輪 M1）。
import { execFileSync } from 'node:child_process';

const tryGit = (root: string, args: string[]) => {
  try {
    return execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] }).trim();
  } catch {
    return undefined;
  }
};

/** 合併的 commit：Git 把要合併的放在 GITHEAD_<sha> 環境變數（pre-merge-commit 執行時還沒有 MERGE_HEAD；2026-11-12 在 Git for Windows 實測）。 */
export function mergeHeads(root: string, env: NodeJS.ProcessEnv = process.env): string[] {
  const heads = Object.keys(env).flatMap(key => /^GITHEAD_([0-9a-f]{40,64})$/i.exec(key)?.[1].toLowerCase() ?? []);
  if (heads.length) return heads;
  const head = tryGit(root, ['rev-parse', '--quiet', '--verify', 'MERGE_HEAD']);
  return head ? [head] : [];
}
