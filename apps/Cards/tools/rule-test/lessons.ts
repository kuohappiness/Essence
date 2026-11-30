// 比較測試工具：課的狀態（任務說明 tasks/rule-test-validation-set.md §2，D-257）。
// 課庫底下有 教材.pdf 的資料夾才是一課；每課的 使用紀錄.md 只往後加行，照行的開頭認出是哪一種，算出用過、預留或沒用過，
// 以及每一批人評還封存著沒有。例子比對（examples.ts）照這裡的狀態決定比哪幾課、哪幾課當背景。
import { appendFileSync, existsSync, readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { cliPath } from '../cli-path.ts';
import { insideRepo } from './folder.ts';

const DATE = String.raw`(\d{4}-\d{2}-\d{2})`;
const SHA = '([0-9a-f]{7,40})';
const SHORT = '([0-9a-f]{8})';
const BATCH = '「([^」]+)」';

/** 使用紀錄的一行（§2-2）。認不得的行不算任何一種。 */
export type UsageLine =
  | { kind: '解開'; commit: string }
  | { kind: '用過'; reason: string }
  | { kind: '預留' | '解除預留'; reason: string }
  | { kind: '切半'; batch: string; split: '課' | '目標整組' }
  | { kind: '匯入'; batch: string }
  | { kind: '開發半讀過' | '封存半讀過'; batch: string; commit: string };

const PATTERNS: [RegExp, (match: RegExpExecArray) => UsageLine][] = [
  [new RegExp(`^- ${DATE}「.*」批 \\d+ 解開，commit ${SHA}（`), m => ({ kind: '解開', commit: m[2] })],
  [new RegExp(`^- ${DATE} 用過：(.+)$`), m => ({ kind: '用過', reason: m[2] })],
  [new RegExp(`^- ${DATE} 預留：(.+)$`), m => ({ kind: '預留', reason: m[2] })],
  [new RegExp(`^- ${DATE} 解除預留：(.+)$`), m => ({ kind: '解除預留', reason: m[2] })],
  [new RegExp(`^- ${DATE} 人評${BATCH}切半：這一課 \\d+ 張，開發半 \\d+、封存半 \\d+，照(課|目標整組)分，分半 ${SHORT}$`), m => ({ kind: '切半', batch: m[2], split: m[3] as '課' | '目標整組' })],
  [new RegExp(`^- ${DATE} 人評${BATCH}匯入：`), m => ({ kind: '匯入', batch: m[2] })],
  [new RegExp(`^- ${DATE} 人評${BATCH}開發半讀過，commit ${SHA}，評分說明 ${SHORT}：.+$`), m => ({ kind: '開發半讀過', batch: m[2], commit: m[3] })],
  [new RegExp(`^- ${DATE} 人評${BATCH}封存半讀過（使用者同意），commit ${SHA}，評分說明 ${SHORT}，評審結果 ${SHORT}：.+；之後只當回歸$`), m => ({ kind: '封存半讀過', batch: m[2], commit: m[3] })],
];

/** 照行的順序讀（不照日期：unblind 寫的是 UTC 日期，其餘是當地日期）。 */
export function parseUsage(text: string): UsageLine[] {
  return text.replace(/\r\n?/g, '\n').split('\n').flatMap(line => {
    for (const [pattern, make] of PATTERNS) {
      const match = pattern.exec(line);
      if (match) return [make(match)];
    }
    return [];
  });
}

interface Batch { name: string; split: '課' | '目標整組'; sealed: boolean }
export interface Lesson {
  code: string;
  dir: string;
  state: '用過' | '預留' | '沒用過';
  /** 解開、開發半讀過、封存半讀過的 commit（F15 拿來和候選規則比新舊）。 */
  commits: string[];
  /** 「用過」那一行的原因（工具之外調過規則的課，沒有 commit）。 */
  marked: string[];
  /** 評分表的每一版（`評分表.md`、`評分表 v2.md`…），照檔名排。 */
  rubrics: string[];
  /** 有沒有 保護字.txt。 */
  words: boolean;
  batches: Batch[];
}

const USAGE = '使用紀錄.md';
export const PROTECT_FILE = '保護字.txt';

/** 一課的狀態（§2-3）。 */
export function lessonOf(library: string, code: string): Lesson {
  const dir = join(library, code);
  const usage = existsSync(join(dir, USAGE)) ? parseUsage(readFileSync(join(dir, USAGE), 'utf8')) : [];
  const commits = usage.flatMap(line => line.kind === '解開' || line.kind === '開發半讀過' || line.kind === '封存半讀過' ? [line.commit] : []);
  const marked = usage.flatMap(line => line.kind === '用過' ? [line.reason] : []);
  const reserve = usage.filter(line => line.kind === '預留' || line.kind === '解除預留').at(-1);
  const state = commits.length || marked.length ? '用過' : reserve?.kind === '預留' ? '預留' : '沒用過';
  const batches: Batch[] = [];
  for (const line of usage) {
    if (line.kind === '切半' && !batches.some(each => each.name === line.batch)) batches.push({ name: line.batch, split: line.split, sealed: true });
    if (line.kind === '封存半讀過') for (const each of batches) if (each.name === line.batch) each.sealed = false;
  }
  const rubrics = readdirSync(dir).filter(name => /^評分表( v\d+)?\.md$/.test(name)).sort();
  return { code, dir, state, commits, marked, rubrics, words: existsSync(join(dir, PROTECT_FILE)), batches };
}

/** 課庫裡的每一課（§2-1）：有 教材.pdf 的資料夾，`_` 開頭的不算。照代號排。 */
export function listLessons(library: string): Lesson[] {
  if (!existsSync(library)) throw Error(`找不到課庫：${library}`);
  return readdirSync(library, { withFileTypes: true })
    .filter(entry => entry.isDirectory() && !entry.name.startsWith('_') && existsSync(join(library, entry.name, '教材.pdf')))
    .map(entry => entry.name).sort().map(code => lessonOf(library, code));
}

/** 使用者電腦的當地日期（YYYY-MM-DD）。 */
function localDate(now = new Date()): string {
  const pad = (n: number): string => String(n).padStart(2, '0');
  return `${String(now.getFullYear())}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}`;
}

/** 原因與用途：去掉換行與頭尾空白；空的停下（§2-2）。 */
function oneLine(text: string | undefined, what: string): string {
  const line = (text ?? '').replace(/[\r\n]+/g, ' ').trim();
  if (!line) throw Error(`${what}不能是空的`);
  return line;
}

/** 在一課的使用紀錄最後加一行（只往後加）。 */
function appendUsage(lesson: Lesson, line: string): void {
  const file = join(lesson.dir, USAGE);
  const before = existsSync(file) ? readFileSync(file, 'utf8') : '';
  appendFileSync(file, `${before && !before.endsWith('\n') ? '\n' : ''}${line}\n`, 'utf8');
}

/** 命令列給的課庫：要在 repo 外（D-003）。 */
export function openLibrary(path: string | undefined, usage: string): string {
  if (!path) throw Error(`用法：${usage}`);
  const library = cliPath(path, 'rule-test');
  if (!existsSync(library)) throw Error(`找不到課庫：${library}`);
  if (insideRepo(library)) throw Error(`課庫在 repo 裡（${library}）：教材、評分表與評等是私人資料，放到 repo 外面`);
  return library;
}

function findLesson(library: string, code: string | undefined, usage: string): Lesson {
  if (!code) throw Error(`用法：${usage}`);
  const found = listLessons(library).find(each => each.code === code);
  if (!found) throw Error(`課庫裡沒有課「${code}」（要有 ${join(library, code, '教材.pdf')}）`);
  return found;
}

/** 一課一行的說明（`lessons`）。 */
function describe(lesson: Lesson): string {
  const parts = [lesson.state === '用過' && lesson.marked.length && !lesson.commits.length ? `用過（${lesson.marked.join('；')}）` : lesson.state];
  parts.push(lesson.rubrics.length ? `評分表 ${lesson.rubrics.join('、')}` : '沒有評分表');
  if (lesson.words) parts.push('有保護字');
  if (!lesson.rubrics.length && !lesson.words && lesson.state !== '用過') parts.push('例子比對比不到');
  for (const batch of lesson.batches) parts.push(`人評「${batch.name}」照${batch.split}分，${batch.sealed ? '封存半還封存著' : '封存半讀過'}`);
  return `${lesson.code}：${parts.join('｜')}`;
}

/** `npm run rule-test -- lessons <課庫>` */
export function lessons(args = process.argv.slice(3), log: (line: string) => void = console.log): void {
  const library = openLibrary(args[0], 'npm run rule-test -- lessons <課庫>');
  const all = listLessons(library);
  if (!all.length) log('課庫裡還沒有課（課是有 教材.pdf 的資料夾）。');
  for (const lesson of all) log(describe(lesson));
}

/** `npm run rule-test -- reserve <課庫> <課> <原因>`；`--release` 解除。 */
export function reserve(args = process.argv.slice(3), log: (line: string) => void = console.log, now = new Date()): void {
  const usage = 'npm run rule-test -- reserve <課庫> <課> <原因> [--release]';
  const release = args.includes('--release');
  const [path, code, ...rest] = args.filter(arg => arg !== '--release');
  const library = openLibrary(path, usage);
  const lesson = findLesson(library, code, usage);
  const reason = oneLine(rest.join(' '), '原因');
  if (release) {
    if (lesson.state !== '預留') throw Error(`課「${lesson.code}」不是預留課（現在是${lesson.state}）`);
    appendUsage(lesson, `- ${localDate(now)} 解除預留：${reason}`);
    log(`課「${lesson.code}」解除預留。`);
    return;
  }
  if (lesson.state === '用過') throw Error(`課「${lesson.code}」已經用過，不能當預留課（預留課要留給比較測試當新課，D-257 第 6 點）`);
  if (lesson.state === '預留') throw Error(`課「${lesson.code}」已經是預留課`);
  appendUsage(lesson, `- ${localDate(now)} 預留：${reason}`);
  log(`課「${lesson.code}」預留了：審卡時的意見先封存，不拿來改規則。`);
  if (!lesson.rubrics.length && !lesson.words) log(`提醒：這一課沒有評分表也沒有 ${PROTECT_FILE}，例子比對比不到；要保護就把單字、片語或句子一行一個寫進 ${join(lesson.dir, PROTECT_FILE)}。`);
}

/** `npm run rule-test -- mark-used <課庫> <課> <原因>`：工具之外調過規則的課（§2-5）。 */
export function markUsed(args = process.argv.slice(3), log: (line: string) => void = console.log, now = new Date()): void {
  const usage = 'npm run rule-test -- mark-used <課庫> <課> <原因>';
  const [path, code, ...rest] = args;
  const library = openLibrary(path, usage);
  const lesson = findLesson(library, code, usage);
  appendUsage(lesson, `- ${localDate(now)} 用過：${oneLine(rest.join(' '), '原因')}`);
  log(`課「${lesson.code}」記成用過：之後只當回歸，例子比對不比它，它的評分表當背景。`);
}
