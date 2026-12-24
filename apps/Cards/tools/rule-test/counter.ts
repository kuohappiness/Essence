// 反例檢查有沒有用（tasks/english-cards-v2.md §4）：把 counter.md 和 20 條「為什麼」打散送給另一家的 AI，照代號讀回來，
// 數抓到幾條寫錯的、誤殺幾條正確的。反例成不成立由 Claude 看 結果.md 對照，程式只看有沒有標出來。
import { createHash } from 'node:crypto';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { ruleText } from '../../src/core/ai/index.ts';
import { codexAdapter, type Adapter } from './adapters.ts';
import { COUNTER_SAMPLES, type CounterSample } from './counter-samples.ts';

const MODEL = 'gpt-6.2-sol', EFFORT = 'high';
/** 過關（計畫〈十六〉第 4 步）：10 條寫錯的抓到 8 條以上，10 條正確的誤殺 2 條以下；每一次都要。 */
const PASS = { caught: 8, killed: 2 };

const VERDICTS = ['找不到', '推錯', '少見', '推不出來', '兩種都對'] as const;
type Verdict = typeof VERDICTS[number];
/** 要退回去改的兩種；「少見」與「兩種都對」只是提醒，不算推翻。 */
const overturned = (verdict: Verdict): boolean => verdict === '推錯' || verdict === '推不出來';

/** 打散的順序由 seed 決定，同一個 seed 每次一樣；代號 W1 起照打散後的順序。 */
export function shuffled(samples: readonly CounterSample[], seed: string): CounterSample[] {
  const rank = (sample: CounterSample): string => createHash('sha256').update(`${seed}\n${sample.name}`).digest('hex');
  return samples.map(sample => ({ sample, at: rank(sample) })).sort((a, b) => a.at < b.at ? -1 : 1).map(({ sample }) => sample);
}

export function counterPrompt(rule: string, samples: readonly CounterSample[]): string {
  return [
    ruleText(rule, { path: 'counter.md', marker: true }).trim(),
    '## 要檢查的',
    '只有說明（W），沒有題目和連結。不用查資料、不用讀檔案，直接回答。',
    ...samples.map((sample, i) => [`W${String(i + 1)}　${sample.name}`, ...sample.lines].join('\n')),
  ].join('\n\n') + '\n';
}

export interface CounterScore {
  rows: { code: string; sample: CounterSample; verdict: Verdict; reply: string }[];
  caught: number;
  killed: number;
  pass: boolean;
}

/** 照代號讀回來；少一個、多一個、重複或認不得的，整次不算（回傳問題），不猜。 */
export function scoreReply(reply: string, samples: readonly CounterSample[]): CounterScore | { problems: string[] } {
  const answers = new Map<string, { verdict: Verdict; reply: string }>(), problems: string[] = [];
  for (const line of reply.split('\n').map(each => each.trim()).filter(Boolean)) {
    const found = /^(W\d+)\s*[｜|]\s*([^｜|]+)/.exec(line);
    if (!found) continue;
    const verdict = VERDICTS.find(each => found[2].trim().startsWith(each));
    if (!verdict) problems.push(`${found[1]} 認不得：${found[2].trim()}`);
    else if (answers.has(found[1])) problems.push(`${found[1]} 重複`);
    else answers.set(found[1], { verdict, reply: line });
  }
  const codes = samples.map((_, i) => `W${String(i + 1)}`);
  problems.push(...codes.filter(code => !answers.has(code) && !problems.some(each => each.startsWith(`${code} `))).map(code => `${code} 沒有回答`));
  problems.push(...[...answers.keys()].filter(code => !codes.includes(code)).map(code => `${code} 不是送出去的代號`));
  if (problems.length) return { problems };
  const rows = samples.map((sample, i) => ({ code: codes[i], sample, ...answers.get(codes[i])! }));
  const count = (flawed: boolean): number => rows.filter(row => Boolean(row.sample.flaw) === flawed && overturned(row.verdict)).length;
  const caught = count(true), killed = count(false);
  return { rows, caught, killed, pass: caught >= PASS.caught && killed <= PASS.killed };
}

function scoreReport({ rows, caught, killed, pass }: CounterScore): string {
  const part = (flawed: boolean): string[] => rows.filter(row => Boolean(row.sample.flaw) === flawed).map(({ code, sample, verdict, reply }) => [
    `- ${overturned(verdict) === flawed ? '✓' : '✗'} **${sample.name}**（${code}）`,
    ...sample.flaw ? [`    - 事先寫好的反例：${sample.flaw.wrong} → ${sample.flaw.right}`] : [],
    `    - AI：${reply}`,
  ].join('\n'));
  return [
    `# 反例檢查的驗證結果：${pass ? '數字過關' : '沒過'}`,
    `寫錯的抓到 ${String(caught)} 條（要 ${String(PASS.caught)} 條以上），正確的誤殺 ${String(killed)} 條（要 ${String(PASS.killed)} 條以下）。標出來的反例成不成立，由 Claude 逐條看過才算。`,
    '## 寫錯的', part(true).join('\n'), '## 正確的', part(false).join('\n'),
  ].join('\n\n') + '\n';
}

/** 跑一次：資料夾已經跑過就停下，不蓋掉、不重花額度。回傳過了沒有。 */
export async function runCounter(folder: string, seed: string, rule: string, adapter: Adapter): Promise<boolean> {
  if (existsSync(folder)) throw Error(`${folder} 已經有了：每一次用新的資料夾`);
  mkdirSync(folder, { recursive: true });
  const write = (name: string, text: string): void => { writeFileSync(join(folder, name), text, 'utf8'); };
  const samples = shuffled(COUNTER_SAMPLES, seed), text = counterPrompt(rule, samples);
  write('提示.md', text);
  const cwd = mkdtempSync(join(tmpdir(), 'counter-'));
  try {
    const result = await adapter({
      text, pdf: null, resume: null, model: MODEL, effort: EFFORT, systemPrompt: null, cwd, timeoutMs: 20 * 60_000,
      record: (stdout, stderr) => { write('執行紀錄.log', `${stdout}\n${stderr}`); },
    });
    if (result.kind !== 'ok') throw Error(`沒有跑完（${result.kind}）：${result.message}`);
    write('回覆.md', result.reply);
    console.log(`${String(Math.round(result.ms / 1000))} 秒｜session ${result.session ?? '讀不到'}（週額度從這一份 session 紀錄讀，見 README）`);
    const score = scoreReply(result.reply, samples);
    if ('problems' in score) throw Error(`回覆讀不完整，這一次不算：${score.problems.join('；')}`);
    write('結果.md', scoreReport(score));
    console.log(`${score.pass ? '數字過關' : '沒過'}：抓到 ${String(score.caught)}/10，誤殺 ${String(score.killed)}/10；逐條看 ${join(folder, '結果.md')}`);
    return score.pass;
  } finally { rmSync(cwd, { recursive: true, force: true }); }
}

/** counter <新的資料夾> <第幾次>：第幾次決定打散的順序。 */
export async function counter(): Promise<void> {
  const [folder, seed] = process.argv.slice(3);
  if (!folder || !seed) throw Error('用法：npm run rule-test -- counter <新的資料夾> <第幾次>');
  const rule = readFileSync(new URL('../../docs/card-rules/next/v2/counter.md', import.meta.url), 'utf8');
  if (!await runCounter(resolve(folder), seed, rule, codexAdapter())) process.exitCode = 2;
}
