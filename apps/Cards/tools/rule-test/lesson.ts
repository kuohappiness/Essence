// 新舊兩版英文製卡各做一課來比（tasks/english-compare.md）：new 走外掛的同一套流程（core/ai 的 nextLesson），old 送外掛現在的英文製作提示。
// 都經 claude 的 CLI 用訂閱跑，不用金鑰。每一步的回覆存在測試資料夾，中斷了再跑同一個指令，從沒做完的那一步接。
// 做好的卡組放進那一版自己的小 vault、狀態是啟用，下一課就接得到這一課；兩版互相看不到。
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { buildPrompt, inspectReply, issueText, nextLesson, nextLessonDirect, nextLessonStaged, planDraft, planNotes } from '../../src/core/ai/index.ts';
import type { CardForm, LessonInput, LessonRules, LessonStep, LessonV3Glue, LessonV3Input, Role } from '../../src/core/ai/index.ts';
import { newId, parseDeck } from '../../src/core/deck/index.ts';
import { createState } from '../../src/state/index.ts';
import type { State } from '../../src/state/index.ts';
import { cliPath } from '../cli-path.ts';
import { createNodeFiles } from '../node-files.ts';
import { claudeAdapter, type Adapter } from './adapters.ts';
import { countPdfPages, createStepExecutor, runWithConcurrency, type StepExecutor, type TokenBreakdown } from './executors.ts';
import { insideRepo } from './folder.ts';
import { loadProfile, type LessonProfile, type StrategyName, type TransportKind } from './profiles.ts';
import { APP_ROOT, pluginRules, sectionText, subjectOf } from './prompts.ts';
import { parseStream } from './stream.ts';

type Version = 'new' | 'old' | 'v3';
/** 製卡的用現在外掛預設的；抄的與找反例的照外掛的流程（obsidian/lesson.ts 的 CLAUDE）。 */
const WORKERS = {
  make: { model: 'claude-sonnet-5-5', effort: 'high' }, copy: { model: 'claude-haiku-5-5', effort: 'low' }, counter: { model: 'claude-fable-5-2', effort: 'high' },
} as const;
type Worker = keyof typeof WORKERS;
/** 對話：claude 照工作資料夾找以前的對話，所以每次都用同一個空資料夾。 */
const VAULT = 'vault', STEPS = '步驟', LOGS = '執行紀錄', TALK = '對話';

interface StepUse { step: string; model: string; ms: number; input: number; output: number; costUsd: number | null; week: number | null }
interface V3StepUse {
  step: string;
  label: string;
  role: Role;
  transport: TransportKind;
  provider: string | null;
  model: string;
  resolvedModel: string | null;
  effort: string;
  ms: number;
  tokens: TokenBreakdown;
  reportedCostUsd: number | null;
  catalogCostUsd: number | null;
  week: number | null;
}
interface LessonOptions {
  folder: string;
  version: Version;
  form: CardForm;
  pdf: string;
  adapter?: Adapter;
  /** v3 專用：內建 Profile 名稱、外部 JSON 路徑或 Profile 物件（預設 claude-economy）。 */
  profile?: string | LessonProfile;
  /** v3 專用：覆寫 Profile 的策略（staged 或 direct）。 */
  strategy?: StrategyName;
  /** v3 專用：自訂執行器（測試注入假多 AI 執行器用）。 */
  executor?: StepExecutor;
  /** v3 專用：指定教材總頁數（測試用；預設由 countPdfPages 讀取 PDF）。 */
  materialPages?: number | null;
  /** v3 專用：純文字教材（設定時自動跳過 ingest）。 */
  sourceText?: string | null;
  log?: (line: string) => void;
  now?: () => number;
}

const rulesOf = (): LessonRules => {
  const read = (name: string): string => { const path = `docs/card-rules/next/v2/${name}.md`; return sectionText(readFileSync(join(APP_ROOT, path), 'utf8'), path); };
  return { why: read('why'), english: read('english'), words: read('words'), counter: read('counter') };
};
const glueOf = (): LessonV3Glue => {
  const read = (name: string): string => { const path = `docs/card-rules/next/v3/${name}.md`; return sectionText(readFileSync(join(APP_ROOT, path), 'utf8'), path); };
  return {
    ingestIndex: read('ingest-index'),
    ingestContent: read('ingest-content'),
    skeleton: read('skeleton'),
    counterSkeleton: read('counter-skeleton'),
    fillGrammar: read('fill-grammar'),
    qaGrammar: read('qa-grammar'),
    direct: read('direct'),
  };
};
const num = (value: unknown): number => typeof value === 'number' ? value : 0;

/** 一課做到底。回傳寫出的卡組（相對那一版的 vault）；這一課做過就停下，不重花額度。 */
export async function runLesson(options: LessonOptions): Promise<string[]> {
  if (options.version === 'v3') return runLessonV3(options);
  const { folder, version, form, pdf, adapter = claudeAdapter(), log = console.log, now = Date.now } = options;
  const root = join(folder, version), vault = join(root, VAULT), code = form.unit.split(' ')[0], run = join(root, code);
  const doneFile = join(run, '結果.json');
  if (existsSync(doneFile)) throw Error(`${version} ${code} 已經做好了：${doneFile}`);
  for (const dir of [vault, join(run, STEPS), join(run, LOGS), join(run, TALK)]) mkdirSync(dir, { recursive: true });
  const material = readFileSync(pdf), subject = subjectOf('english'), usesFile = join(run, '用量.json');
  const uses = existsSync(usesFile) ? JSON.parse(readFileSync(usesFile, 'utf8')) as StepUse[] : [];
  const sessions = new Map<string, string>();
  for (const name of readdirSync(join(run, STEPS))) if (name.endsWith('.session')) sessions.set(basename(name, '.session'), readFileSync(join(run, STEPS, name), 'utf8'));
  const state: State = createState({ files: createNodeFiles(vault), device: 'Rule-0000', build: '0.8.0+0000000', fillIds: false });

  /** 送一步，存回覆與用量。resume：接著哪一步的對話。 */
  async function ask(step: string, worker: Worker, text: string, attach: boolean, resume: string | null): Promise<string> {
    const { model, effort } = WORKERS[worker], session = resume === null ? null : sessions.get(resume) ?? null;
    if (resume !== null && session === null) throw Error(`找不到「${resume}」那一段對話，接不下去`);
    log(`${version} ${code} ${step}：${model} ${effort}`);
    let raw = '';
    const result = await adapter({
      text, pdf: attach && session === null ? material : null, resume: session, model, effort, systemPrompt: null, cwd: join(run, TALK), timeoutMs: 60 * 60_000,
      record: (stdout, stderr) => { raw = stdout; writeFileSync(join(run, LOGS, `${step}-${String(now())}.jsonl`), stdout + (stderr ? `\n--- stderr ---\n${stderr}` : ''), 'utf8'); },
    });
    if (result.kind !== 'ok') throw Error(`${step} 沒有跑完（${result.kind}）：${result.message}；再跑同一個指令從這一步接`);
    // 接著原來的對話時，CLI 報的費用是整段對話的累計，扣掉前一步的。
    const before = resume === null ? 0 : uses.filter(use => use.step === resume).at(-1)?.costUsd ?? 0;
    const usage = result.usage ?? {}, week = parseStream(raw).rateLimit;
    const use: StepUse = {
      step, model, ms: result.ms, input: num(usage.input_tokens) + num(usage.cache_creation_input_tokens) + num(usage.cache_read_input_tokens), output: num(usage.output_tokens),
      costUsd: result.costUsd === undefined || result.costUsd === null ? null : result.costUsd - before, week: week?.type === 'seven_day' ? week.utilization ?? null : null,
    };
    uses.push(use);
    writeFileSync(usesFile, JSON.stringify(uses, null, 2) + '\n', 'utf8');
    if (result.session) { sessions.set(step, result.session); writeFileSync(join(run, STEPS, `${step}.session`), result.session, 'utf8'); }
    writeFileSync(join(run, STEPS, `${step}.md`), result.reply, 'utf8');
    for (const warning of result.warnings) log(`  ${warning}`);
    log(`  ${String(Math.round(use.ms / 1000))} 秒，讀 ${String(use.input)}、寫 ${String(use.output)} token${use.week === null ? '' : `，週額度 ${String(use.week)}`}`);
    return result.reply;
  }

  try {
    await state.ready();
    if (state.unread().length) throw Error(`小 vault 有讀不到的檔：${vault}`);
    const taken = new Set(readdirSync(vault, { recursive: true }).map(name => basename(String(name)))), ids = new Set<string>();
    const next = (): string => { const id = newId(Math.random, ids); ids.add(id); return id; };
    const date = new Date(now()).toISOString().slice(0, 10);
    let decks: { path: string; text: string }[], notices: string[];
    if (version === 'new') {
      const known = state.aiKnown(form, subject);
      for (const { id } of known) ids.add(id);
      const input: LessonInput = { form, subject, rules: rulesOf(), known, preview: (path, text) => state.preview(path, text) };
      const replies: Partial<Record<LessonStep, string>> = {};
      for (const step of ['copy', 'why', 'words', 'counter', 'why-again', 'words-again', 'counter-again'] as const) {
        const file = join(run, STEPS, `${step}.md`);
        if (existsSync(file)) replies[step] = readFileSync(file, 'utf8');
      }
      for (;;) {
        const wanted = nextLesson(input, replies);
        if (wanted.kind === 'unread') {
          rmSync(join(run, STEPS, `${wanted.step}.md`));
          throw Error(`${wanted.message}；再跑同一個指令會重送「${wanted.step}」`);
        }
        if (wanted.kind === 'done') {
          const draft = planNotes(wanted.pieces, form, subject, known, next, taken, date, null, wanted.checklist);
          ({ decks } = draft);
          notices = [...wanted.notices, ...draft.waiting.map(({ message }) => message)];
          break;
        }
        // 退回的那一步是同一段對話的第三則：接著原來的對話，只送最後一則。
        const resume = wanted.messages.length > 1 ? wanted.step.replace('-again', '') : null;
        replies[wanted.step] = await ask(wanted.step, wanted.worker, wanted.messages.at(-1)!.text, wanted.material, resume);
      }
    } else {
      const existing = state.aiExisting(subject.subject, form.term), prompt = buildPrompt(form, subject, pluginRules(subject), existing, state.aiWords(subject.subject!, form.term));
      for (const { id } of existing) ids.add(id);
      const file = join(run, STEPS, 'old.md');
      const reply = existsSync(file) ? readFileSync(file, 'utf8') : await ask('old', 'make', prompt.text, true, null);
      const inspection = inspectReply(reply, form, subject, existing, id => state.aiTarget(id));
      if (inspection.errors.length) throw Error(`舊版的回覆存不了，要先看：\n${inspection.errors.map(issueText).join('\n')}`);
      ({ decks } = planDraft(inspection, form, subject, existing, id => state.aiTarget(id), next, taken, date));
      notices = inspection.hints.map(issueText);
    }
    for (const { path, text } of decks) {
      mkdirSync(dirname(join(vault, path)), { recursive: true });
      writeFileSync(join(vault, path), text.replace(/^狀態: 草稿$/m, '狀態: 啟用'), { encoding: 'utf8', flag: 'wx' });
    }
    const counts = decks.map(({ path, text }) => { const { targets } = parseDeck(text); return { path, 進度: targets.length, 題目: targets.reduce((sum, target) => sum + target.prompts.length, 0) }; });
    writeFileSync(doneFile, JSON.stringify({ form, 卡組: counts, 待確認: notices, 用量: uses }, null, 2) + '\n', 'utf8');
    log(`${version} ${code} 做好了：${counts.map(each => `${basename(each.path)} ${String(each.進度)} 份、${String(each.題目)} 題`).join('；')}；待確認 ${String(notices.length)} 件`);
    return decks.map(({ path }) => path);
  } finally { await state.close(); }
}

const roundUsd = (value: number): number => Math.round(value * 1e10) / 1e10;

async function runLessonV3({ folder, form, pdf, profile: profileSpec, strategy: strategyOverride, executor, materialPages, sourceText, log = console.log, now = Date.now }: LessonOptions): Promise<string[]> {
  const profile = loadProfile(profileSpec, strategyOverride);
  const baseProfile = typeof profileSpec === 'string' && !profileSpec.endsWith('.json') ? loadProfile(profileSpec) : null;
  const runTag = baseProfile && baseProfile.strategy !== profile.strategy ? `${profile.name}-${profile.strategy}` : profile.name;
  const root = join(folder, 'v3', runTag), vault = join(root, VAULT), code = form.unit.split(' ')[0], run = join(root, code);
  const doneFile = join(run, '結果.json');
  if (existsSync(doneFile)) throw Error(`v3 (${runTag}) ${code} 已經做好了：${doneFile}`);
  for (const dir of [vault, join(run, STEPS), join(run, LOGS), join(run, TALK)]) mkdirSync(dir, { recursive: true });

  const materialData = readFileSync(pdf);
  const detectedPages = materialPages !== undefined ? materialPages : countPdfPages(materialData);
  const subject = subjectOf('english'), usesFile = join(run, '用量.json');
  const uses: V3StepUse[] = existsSync(usesFile) ? JSON.parse(readFileSync(usesFile, 'utf8')) as V3StepUse[] : [];
  const stepExecutor = executor ?? createStepExecutor({ now });
  const state: State = createState({ files: createNodeFiles(vault), device: 'Rule-0000', build: '0.8.0+0000000', fillIds: false });
  const startedWall = now();

  const replies: Record<string, string | null | undefined> = {};
  for (const name of readdirSync(join(run, STEPS))) {
    if (name.endsWith('.md')) replies[basename(name, '.md')] = readFileSync(join(run, STEPS, name), 'utf8');
  }

  try {
    await state.ready();
    if (state.unread().length) throw Error(`小 vault 有讀不到的檔：${vault}`);
    const taken = new Set(readdirSync(vault, { recursive: true }).map(name => basename(String(name)))), ids = new Set<string>();
    const next = (): string => { const id = newId(Math.random, ids); ids.add(id); return id; };
    const date = new Date(now()).toISOString().slice(0, 10);
    const known = state.aiKnown(form, subject);
    for (const { id } of known) ids.add(id);

    const input: LessonV3Input = {
      form,
      subject,
      rules: rulesOf(),
      glue: glueOf(),
      known,
      options: {
        skipIngest: profile.skipIngest,
        materialPages: sourceText ? null : (detectedPages ?? undefined),
        sourceText: sourceText ?? null,
      },
      preview: (path, text) => state.preview(path, text),
    };
    const strategyFn = profile.strategy === 'direct' ? nextLessonDirect : nextLessonStaged;

    let decks: { path: string; text: string }[];
    let notices: string[];
    for (;;) {
      const wanted = strategyFn(input, replies);
      if (wanted.kind === 'unread') {
        const badFile = join(run, STEPS, `${wanted.stepId}.md`);
        if (existsSync(badFile)) rmSync(badFile);
        throw Error(`${wanted.message}；再跑同一個指令會重送「${wanted.stepId}」`);
      }
      if (wanted.kind === 'done') {
        const draft = planNotes(wanted.pieces, form, subject, known, next, taken, date, null, wanted.checklist);
        ({ decks } = draft);
        notices = [...wanted.notices, ...draft.waiting.map(({ message }) => message)];
        break;
      }
      await runWithConcurrency(wanted.tasks, profile.concurrency, async task => {
        const roleCfg = profile.roles[task.role];
        const taskCwd = join(run, TALK, task.id);
        mkdirSync(taskCwd, { recursive: true });
        log(`v3(${runTag}) ${code} ${task.id} [${task.role}]：${roleCfg.transport} ${roleCfg.model} ${roleCfg.effort}`);
        const executed = await stepExecutor({
          stepId: task.id,
          role: task.role,
          config: roleCfg,
          messages: task.messages,
          material: task.attachMaterial ? { data: materialData, name: basename(pdf), pages: detectedPages } : null,
          cwd: taskCwd,
          timeoutMs: 60 * 60_000,
          record: raw => { writeFileSync(join(run, LOGS, `${task.id}-${String(now())}.log`), raw, 'utf8'); },
        });
        const use: V3StepUse = {
          step: task.id,
          label: task.label,
          role: task.role,
          transport: executed.transport,
          provider: executed.provider,
          model: executed.model,
          resolvedModel: executed.resolvedModel,
          effort: executed.effort,
          ms: executed.ms,
          tokens: executed.tokens,
          reportedCostUsd: executed.reportedCostUsd,
          catalogCostUsd: executed.catalogCostUsd,
          week: executed.week,
        };
        uses.push(use);
        writeFileSync(usesFile, JSON.stringify(uses, null, 2) + '\n', 'utf8');
        writeFileSync(join(run, STEPS, `${task.id}.md`), executed.reply, 'utf8');
        replies[task.id] = executed.reply;
        for (const warning of executed.warnings) log(`  ${warning}`);
        const costText = use.catalogCostUsd === null ? '' : `，牌價 $${use.catalogCostUsd.toFixed(4)}`;
        log(`  ${String(Math.round(use.ms / 1000))} 秒，讀 ${String(use.tokens.input)}、寫 ${String(use.tokens.output)} token${costText}`);
      });
    }

    for (const { path, text } of decks) {
      mkdirSync(dirname(join(vault, path)), { recursive: true });
      writeFileSync(join(vault, path), text.replace(/^狀態: 草稿$/m, '狀態: 啟用'), { encoding: 'utf8', flag: 'wx' });
    }
    const counts = decks.map(({ path, text }) => { const { targets } = parseDeck(text); return { path, 進度: targets.length, 題目: targets.reduce((sum, target) => sum + target.prompts.length, 0) }; });
    const hasReported = uses.some(each => each.reportedCostUsd !== null);
    const hasCatalog = uses.some(each => each.catalogCostUsd !== null);
    const hasReasoning = uses.some(each => each.tokens.reasoning !== null);
    const summary = {
      步數: uses.length,
      壁鐘毫秒: Math.max(0, now() - startedWall),
      累計毫秒: uses.reduce((sum, each) => sum + each.ms, 0),
      input: uses.reduce((sum, each) => sum + each.tokens.input, 0),
      cacheRead: uses.reduce((sum, each) => sum + each.tokens.cacheRead, 0),
      cacheWrite: uses.reduce((sum, each) => sum + each.tokens.cacheWrite, 0),
      output: uses.reduce((sum, each) => sum + each.tokens.output, 0),
      reasoning: hasReasoning ? uses.reduce((sum, each) => sum + (each.tokens.reasoning ?? 0), 0) : null,
      reportedCostUsd: hasReported ? roundUsd(uses.reduce((sum, each) => sum + (each.reportedCostUsd ?? 0), 0)) : null,
      catalogCostUsd: hasCatalog ? roundUsd(uses.reduce((sum, each) => sum + (each.catalogCostUsd ?? 0), 0)) : null,
    };
    writeFileSync(doneFile, JSON.stringify({ profile: profile.name, strategy: profile.strategy, form, 卡組: counts, 待確認: notices, 用量: uses, 合計: summary }, null, 2) + '\n', 'utf8');
    const totalUsd = summary.catalogCostUsd === null ? '' : `；標準化牌價 $${summary.catalogCostUsd.toFixed(4)}`;
    log(`v3(${runTag}) ${code} 做好了：${counts.map(each => `${basename(each.path)} ${String(each.進度)} 份、${String(each.題目)} 題`).join('；')}；待確認 ${String(notices.length)} 件${totalUsd}`);
    return decks.map(({ path }) => path);
  } finally { await state.close(); }
}

/** 解析 lesson CLI 參數（保留 old／new 既有介面，擴充 v3 的 --profile 與 --strategy）。 */
export function parseLessonArgs(argv: readonly string[]): {
  folder: string;
  version: Version;
  term: string;
  unit: string;
  pdf: string;
  profile?: string;
  strategy?: StrategyName;
} {
  const positionals: string[] = [];
  let profile: string | undefined;
  let strategy: StrategyName | undefined;
  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i];
    if (arg === '--profile') {
      const value = argv[++i];
      if (!value) throw Error('--profile 缺少值');
      profile = value;
    } else if (arg.startsWith('--profile=')) {
      profile = arg.slice('--profile='.length);
    } else if (arg === '--strategy') {
      const value = argv[++i];
      if (value !== 'staged' && value !== 'direct') throw Error('--strategy 只能是 staged 或 direct');
      strategy = value;
    } else if (arg.startsWith('--strategy=')) {
      const value = arg.slice('--strategy='.length);
      if (value !== 'staged' && value !== 'direct') throw Error('--strategy 只能是 staged 或 direct');
      strategy = value;
    } else if (arg.startsWith('--')) {
      throw Error(`認不得的參數：${arg}`);
    } else {
      positionals.push(arg);
    }
  }
  const [folder, version, term, unit, pdf] = positionals;
  if (!pdf || (version !== 'new' && version !== 'old' && version !== 'v3')) {
    throw Error('用法：npm run rule-test -- lesson <測試資料夾> <new|old|v3> <年級學期> <單元> <教材.pdf> [--profile <名稱或JSON>] [--strategy <staged|direct>]');
  }
  return { folder, version, term, unit, pdf, ...profile ? { profile } : {}, ...strategy ? { strategy } : {} };
}

/** lesson <測試資料夾> <new|old|v3> <年級學期> <單元> <教材.pdf> [--profile ...] [--strategy ...] */
export async function lesson(): Promise<void> {
  const parsed = parseLessonArgs(process.argv.slice(3));
  const root = cliPath(parsed.folder, 'rule-test');
  if (insideRepo(root)) throw Error('測試資料夾要放在 repo 外面（教材與卡組不進 repo）');
  await runLesson({
    folder: root,
    version: parsed.version,
    pdf: cliPath(parsed.pdf, 'rule-test'),
    profile: parsed.profile,
    strategy: parsed.strategy,
    form: { subject: 'english', term: parsed.term, unit: parsed.unit.trim(), purpose: '準備段考', supplement: false, pick: true, adjust: '', material: basename(parsed.pdf) },
  });
}
