import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { git } from './git.ts';

/**
 * 合併發版 PR 後自動打 tag（簡化升版）：main 上 CI 綠燈的 commit 有 `apps/Cards/release/v<版號>.txt`、還沒有那個 tag，
 * 就在這個 commit 打附註 tag，內容是說明檔第三行起的更新說明。雲端 session 推 tag 會被擋，交給 GitHub Actions 打。
 *
 * 說明檔的格式：第一行 `待測 commit: <sha>`，第二行空白，第三行起是更新說明。tag 不能移，所以條件不符就失敗、不打：
 * 版號檔不一致、版號不比已有的 tag 新、待測 commit 不在這個 commit 之前，或待測 commit 之後外掛的程式又改了
 * （apps/Cards/ 與 packages/ 底下，docs/ 與 release/ 以外的檔）。
 */
export const CARDS = 'apps/Cards';
export const notesPath = (version: string): string => `${CARDS}/release/v${version}.txt`;

export type TagPlan =
  | { action: 'skip'; reason: string }
  | { action: 'tag'; tag: string; commit: string; message: string };

const parseVersion = (value: string): number[] | null => {
  const match = /^v?(\d+)\.(\d+)\.(\d+)$/.exec(value);
  return match ? match.slice(1).map(Number) : null;
};
const newer = (a: number[], b: number[]): boolean => {
  for (let i = 0; i < 3; i++) if (a[i] !== b[i]) return a[i] > b[i];
  return false;
};

/** 讀 root（repo 頂層）的 HEAD，決定要不要打 tag；條件不符丟錯。 */
export async function planTag(root: string): Promise<TagPlan> {
  const read = async (path: string): Promise<string | null> => readFile(join(root, path), 'utf8').catch(() => null);
  const manifest = JSON.parse((await read(`${CARDS}/manifest.json`)) ?? '{}') as { version?: string };
  const version = manifest.version ?? '';
  const parsed = parseVersion(version);
  if (!parsed) throw Error(`manifest.json 的版號讀不懂：${version || '（沒有）'}`);
  const notes = await read(notesPath(version));
  if (notes === null) return { action: 'skip', reason: `沒有 ${notesPath(version)}，不是發版` };
  const tag = 'v' + version;
  let existing = '';
  try { existing = git(root, ['rev-parse', '--verify', '--quiet', `refs/tags/${tag}`]); } catch { /* 還沒有 */ }
  if (existing) return { action: 'skip', reason: `${tag} 已經有了` };

  const pkg = JSON.parse((await read(`${CARDS}/package.json`)) ?? '{}') as { version?: string };
  if (pkg.version !== version) throw Error(`package.json 的版號 ${pkg.version ?? '（沒有）'} 和 manifest.json 的 ${version} 不同`);
  for (const other of git(root, ['tag', '-l', 'v*']).split('\n').filter(Boolean)) {
    const at = parseVersion(other);
    if (at && !newer(parsed, at)) throw Error(`${tag} 不比已有的 ${other} 新`);
  }

  const lines = notes.replace(/\r\n/g, '\n').split('\n');
  const frozen = /^待測 commit: *([0-9a-f]{7,40})\s*$/.exec(lines[0] ?? '')?.[1];
  if (!frozen) throw Error(`${notesPath(version)} 第一行要是「待測 commit: <sha>」`);
  if ((lines[1] ?? '').trim() !== '') throw Error(`${notesPath(version)} 第二行要空白`);
  const message = lines.slice(2).join('\n').trim();
  if (!message) throw Error(`${notesPath(version)} 沒有更新說明`);

  const head = git(root, ['rev-parse', 'HEAD']);
  let commit: string;
  try { commit = git(root, ['rev-parse', '--verify', '--quiet', frozen + '^{commit}']); } catch { throw Error(`找不到待測 commit ${frozen}`); }
  try { git(root, ['merge-base', '--is-ancestor', commit, head]); } catch { throw Error(`待測 commit ${frozen} 不在 ${head.slice(0, 8)} 之前`); }
  const changed = git(root, ['diff', '--name-only', commit, head, '--', CARDS, 'packages']).split('\n').filter(Boolean)
    .filter(path => !path.startsWith(`${CARDS}/docs/`) && !path.startsWith(`${CARDS}/release/`));
  if (changed.length) throw Error(`待測 commit ${frozen} 之後外掛的檔又改了，要重測或改待測 commit：\n- ` + changed.join('\n- '));
  return { action: 'tag', tag, commit: head, message };
}

if (import.meta.main) {
  const { values } = parseArgs({ options: { push: { type: 'boolean' }, root: { type: 'string' } } });
  const root = values.root ?? git(process.cwd(), ['rev-parse', '--show-toplevel']);
  const plan = await planTag(root);
  if (plan.action === 'skip') {
    console.log('不打 tag：' + plan.reason);
  } else {
    git(root, ['tag', '-a', plan.tag, '-m', plan.message, plan.commit]);
    console.log(`打了 ${plan.tag}（${plan.commit.slice(0, 8)}）：\n${plan.message}`);
    if (values.push) {
      git(root, ['push', 'origin', `refs/tags/${plan.tag}`]);
      console.log('已推上去');
    }
  }
}
