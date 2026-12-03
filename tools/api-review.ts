import { spawnSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import { dirname, parse, resolve } from 'node:path';

/**
 * 用 API 金鑰跑 L2 的再審（D-262，docs/agents/quality.md〈用 API 金鑰審查〉）：扣 API 額度，不扣 Claude 對話的用量。
 * 用法：`node tools/api-review.ts --kind recheck --prompt-file <檔> [--budget <美元>] [--out <檔>]`
 * 照 iStock 的 tools/api-review.mjs 改寫（2026-12-03）。
 * - 只收再審：第一輪全審照舊（Codex，不能用時開子代理）。模型與推理等級跟著種類固定，不能自己改。
 * - 金鑰只從環境變數 ESSENCE_REVIEW_API_KEY 讀，只交給子程式的 ANTHROPIC_API_KEY；不印出、不寫進檔案，輸出裡出現就換成 [redacted]。
 * - 子程式只拿到白名單裡的環境變數：登入用的 OAuth token、私人字詞（ESSENCE_PRIVATE_WORDS）都不給。
 * - 用 `claude --bare`：只認 ANTHROPIC_API_KEY，不會退回帳號登入（那樣會改扣對話的用量）。--bare 不跑 hook，所以工具鎖死成
 *   Read、Grep、Glob（--tools），不給 Bash：git diff/log/show 收 --output 能寫檔、--no-index 能讀任何檔。要審的 diff 由呼叫的人先存成檔。
 *   讀檔只准工作資料夾與提示檔所在的資料夾（--add-dir；不給 --allowedTools，其他地方一律被拒）；`.local`（Codex 的回報、
 *   私人字詞清單）與 `.env` 檔不准讀；skill、slash 指令、MCP、設定檔都不載入。--bare 也不自動讀 CLAUDE.md，提示裡要叫它先讀 AGENTS.md。
 * - --budget 是這一次最多花多少美元（claude --max-budget-usd），超過就停；不給就用種類的預設，也不能超過種類的上限。
 * - --out：一開始就先寫「沒有完成」（參數錯以外的任何失敗都不留上一次的結果），寫不進去就不跑；不能和 --prompt-file 同一個檔。
 * 結束碼：0 審完；2 參數錯；3 沒有金鑰（改用原本的審查方式）；1 claude 失敗（額度用完、到上限或出錯）。
 */

const KEY_VAR = 'ESSENCE_REVIEW_API_KEY';

interface Kind { model: string; effort: 'low' | 'medium' | 'high' | 'xhigh'; budget: number; maxBudget: number }

/** 每種用途的模型、推理等級、預設與最高的單次花費（美元）。 */
const KINDS: Record<string, Kind> = {
  recheck: { model: 'claude-fable-5-2', effort: 'high', budget: 15, maxBudget: 30 },
};

const FLAGS: Record<string, 'kind' | 'promptFile' | 'budget' | 'out'> = {
  '--kind': 'kind', '--prompt-file': 'promptFile', '--budget': 'budget', '--out': 'out',
};

/** 子程式要的環境變數：執行、語系、暫存資料夾、經過代理與憑證才連得到 API。不分大小寫：Windows 上是 Path、SystemRoot。 */
const PASS_ENV = /^(PATH|HOME|USER|LANG|LC_[A-Z]+|TZ|TMPDIR|TEMP|TMP|SYSTEMROOT|SYSTEMDRIVE|WINDIR|COMSPEC|PATHEXT|APPDATA|LOCALAPPDATA|USERPROFILE|NODE_EXTRA_CA_CERTS|SSL_CERT_FILE|SSL_CERT_DIR|(HTTPS?|NO|ALL)_PROXY)$/i;
const TOOLS = ['Read', 'Grep', 'Glob'];
const DENY = ['Read(**/.local/**)', 'Read(**/.env)', 'Read(**/.env.*)'];
const NOT_DONE = '（審查沒有完成：看 api-review 的錯誤訊息）\n';

interface Options { kind: string; promptFile: string; out?: string; model: string; effort: string; budget: string; promptDir: string }

function parseArgs(argv: string[]): { opts: Options } | { error: string } {
  const raw: Partial<Record<'kind' | 'promptFile' | 'budget' | 'out', string>> = {};
  for (let i = 0; i < argv.length; i += 2) {
    const name = argv[i] ?? '';
    const value = argv[i + 1];
    const field = Object.hasOwn(FLAGS, name) ? FLAGS[name] : undefined;
    if (!field || value === undefined || value.startsWith('--')) return { error: `看不懂的參數：${name}` };
    if (raw[field] !== undefined) return { error: `參數重複：${name}` };
    raw[field] = value;
  }
  const kindName = raw.kind ?? '';
  const kind = Object.hasOwn(KINDS, kindName) ? KINDS[kindName] : undefined;
  if (!kind) return { error: `--kind 只能是 ${Object.keys(KINDS).join('、')}（第一輪全審照舊用 Codex 或子代理）` };
  if (!raw.promptFile) return { error: '要給 --prompt-file' };
  const budget = raw.budget ?? String(kind.budget);
  if (!/^\d+(\.\d+)?$/.test(budget) || Number(budget) <= 0) return { error: '--budget 要是大於 0 的美元數' };
  if (Number(budget) > kind.maxBudget) return { error: `--budget 不能超過 ${String(kind.maxBudget)}（${kindName}）` };
  if (raw.out && resolve(raw.out) === resolve(raw.promptFile)) return { error: '--out 不能和 --prompt-file 同一個檔' };
  const promptDir = dirname(resolve(raw.promptFile));
  if (promptDir === parse(promptDir).root) return { error: '提示檔要放在專用的資料夾，不能放在根目錄（那個資料夾整個都會被讀得到）' };
  return { opts: { kind: kindName, promptFile: raw.promptFile, ...(raw.out ? { out: raw.out } : {}), model: kind.model, effort: kind.effort, budget, promptDir } };
}

/** 子程式的環境：白名單裡的變數加上金鑰。 */
function childEnv(env: NodeJS.ProcessEnv, key: string): NodeJS.ProcessEnv {
  const out: NodeJS.ProcessEnv = {};
  for (const [name, value] of Object.entries(env)) if (PASS_ENV.test(name)) out[name] = value;
  out.ANTHROPIC_API_KEY = key;
  return out;
}

function claudeArgs(opts: Pick<Options, 'model' | 'effort' | 'budget' | 'promptDir'>): string[] {
  return ['--bare', '-p', '--output-format', 'json', '--model', opts.model, '--effort', opts.effort, '--max-budget-usd', opts.budget,
    '--tools', TOOLS.join(','), '--disable-slash-commands', '--strict-mcp-config', '--setting-sources', '',
    '--add-dir', opts.promptDir, '--disallowedTools', ...DENY];
}

const redact = (text: unknown, key: string): string => (key ? String(text).split(key).join('[redacted]') : String(text));

interface ClaudeResult { result?: unknown; is_error?: unknown; total_cost_usd?: unknown; num_turns?: unknown }

interface Deps { env?: NodeJS.ProcessEnv; bin?: string; cwd?: string; prefix?: string[] }

export function main(argv: string[], { env = process.env, bin = 'claude', cwd = process.cwd(), prefix = [] }: Deps = {}): number {
  const parsed = parseArgs(argv);
  if ('error' in parsed) { console.error(`api-review：${parsed.error}`); return 2; }
  const { opts } = parsed;
  try { if (opts.out) writeFileSync(opts.out, NOT_DONE); } catch (error) {
    console.error(`api-review：結果檔寫不進去：${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const key = (env[KEY_VAR] ?? '').trim();
  if (!key) { console.error(`api-review：沒有環境變數 ${KEY_VAR}，改用原本的審查方式（Codex 或子代理）。`); return 3; }
  if (!key.startsWith('sk-ant-')) { console.error(`api-review：${KEY_VAR} 的格式不像 API 金鑰（值不印出）。`); return 3; }
  let prompt: string;
  try { prompt = readFileSync(opts.promptFile, 'utf8'); } catch (error) {
    console.error(`api-review：${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }
  const run = spawnSync(bin, [...prefix, ...claudeArgs(opts)], { cwd, env: childEnv(env, key), input: prompt, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  if (run.error) { console.error(`api-review：叫不起 claude：${redact(run.error.message, key)}`); return 1; }
  let result: unknown;
  try { result = JSON.parse(run.stdout); } catch {
    console.error(`api-review：claude 沒有回 JSON（exit ${String(run.status)}）：\n${redact(run.stdout, key)}\n${redact(run.stderr, key)}`);
    return 1;
  }
  if (!result || typeof result !== 'object') { console.error(`api-review：claude 回的 JSON 不對（exit ${String(run.status)}）。`); return 1; }
  const r = result as ClaudeResult;
  const text = redact(r.result ?? '', key);
  const cost = typeof r.total_cost_usd === 'number' ? `${r.total_cost_usd.toFixed(2)} 美元` : '不明';
  const turns = typeof r.num_turns === 'number' ? String(r.num_turns) : '?';
  console.error(`api-review：${opts.model} ${opts.effort}，花費約 ${cost}，${turns} 輪；Console 的 Cost 頁才是準的。`);
  if (r.is_error || run.status !== 0 || !text.trim()) {
    console.error(`api-review：claude 回報失敗（exit ${String(run.status)}）：${text}`);
    return 1;
  }
  if (opts.out) writeFileSync(opts.out, `${text}\n`);
  else console.log(text);
  return 0;
}

if (import.meta.main) process.exitCode = main(process.argv.slice(2));
