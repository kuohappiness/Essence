// 新舊兩版英文製卡各做一課來比（tasks/english-compare.md）：new 走外掛的同一套流程（core/ai 的 nextLesson），old 送外掛現在的英文製作提示。
// 都經 claude 的 CLI 用訂閱跑，不用金鑰。每一步的回覆存在測試資料夾，中斷了再跑同一個指令，從沒做完的那一步接。
// 做好的卡組放進那一版自己的小 vault、狀態是啟用，下一課就接得到這一課；兩版互相看不到。
import { existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, dirname, join } from 'node:path';
import { buildPrompt, inspectReply, issueText, nextLesson, planDraft, planNotes } from '../../src/core/ai/index.ts';
import type { CardForm, LessonInput, LessonRules, LessonStep } from '../../src/core/ai/index.ts';
import { newId, parseDeck } from '../../src/core/deck/index.ts';
import { createState } from '../../src/state/index.ts';
import type { State } from '../../src/state/index.ts';
import { cliPath } from '../cli-path.ts';
import { createNodeFiles } from '../node-files.ts';
import { claudeAdapter, type Adapter } from './adapters.ts';
import { insideRepo } from './folder.ts';
import { APP_ROOT, pluginRules, sectionText, subjectOf } from './prompts.ts';
import { parseStream } from './stream.ts';

type Version = 'new' | 'old';
/** 製卡的用現在外掛預設的；其他幾步照外掛的流程（obsidian/lesson.ts 的 CLAUDE）。 */
const WORKERS = {
  make: { model: 'claude-sonnet-5-5', effort: 'high' }, words: { model: 'claude-sonnet-5-5', effort: 'low' }, copy: { model: 'claude-haiku-5-5', effort: 'low' }, 
  counter: { model: 'claude-sonnet-5-5', effort: 'high' }, questions: { model: 'claude-sonnet-5-5', effort: 'low' },
} as const;
type Worker = keyof typeof WORKERS;
/** 對話：claude 照工作資料夾找以前的對話，所以每次都用同一個空資料夾。 */
const VAULT = 'vault', STEPS = '步驟', LOGS = '執行紀錄', TALK = '對話';

interface StepUse { step: string; model: string; ms: number; input: number; output: number; costUsd: number | null; week: number | null }
interface LessonOptions { folder: string; version: Version; form: CardForm; pdf: string; adapter?: Adapter; log?: (line: string) => void; now?: () => number }

const rulesOf = (): LessonRules => {
  const read = (name: string): string => { const path = `docs/card-rules/next/v2/${name}.md`; return sectionText(readFileSync(join(APP_ROOT, path), 'utf8'), path); };
  return { why: read('why'), english: read('english'), words: read('words'), counter: read('counter') };
};
const num = (value: unknown): number => typeof value === 'number' ? value : 0;

/** 一課做到底。回傳寫出的卡組（相對那一版的 vault）；這一課做過就停下，不重花額度。 */
export async function runLesson({ folder, version, form, pdf, adapter = claudeAdapter(), log = console.log, now = Date.now }: LessonOptions): Promise<string[]> {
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
      for (const step of ['copy', 'why', 'words', 'counter', 'counter-questions', 'why-again', 'words-again', 'counter-again'] as const) {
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

/** lesson <測試資料夾> <new|old> <年級學期> <單元> <教材.pdf> */
export async function lesson(): Promise<void> {
  const [folder, version, term, unit, pdf] = process.argv.slice(3);
  if (!pdf || (version !== 'new' && version !== 'old')) throw Error('用法：npm run rule-test -- lesson <測試資料夾> <new|old> <年級學期> <單元> <教材.pdf>');
  const root = cliPath(folder, 'rule-test');
  if (insideRepo(root)) throw Error('測試資料夾要放在 repo 外面（教材與卡組不進 repo）');
  await runLesson({ folder: root, version, pdf: cliPath(pdf, 'rule-test'), form: { subject: 'english', term, unit: unit.trim(), purpose: '準備段考', supplement: false, pick: true, adjust: '', material: basename(pdf) } });
}
