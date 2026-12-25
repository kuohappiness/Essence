import { nextLesson, nextWordList, readPasted } from '../core/ai/index.ts';
import type { CardForm, KnownPoint, LessonAsk, LessonDone, LessonInput, LessonReplies, LessonRules, LessonStep, LessonUnread, PromptSubject, SentFile } from '../core/ai/index.ts';
import { directRequest, evidenceOf, failureLog, materialProblem, providerName, providerProblem, reasoningAvailable, sendDirect, sentFiles } from '../core/connect/index.ts';
import type { DirectFailure, DirectProgress, Material, ProviderSpec } from '../core/connect/index.ts';
import type { State } from '../state/index.ts';
import { endpoint, NO_KEY } from './ai-cards.ts';
import type { AiCards, DirectDeps, Outcome } from './ai-cards.ts';

// 用新規則製卡的執行（tasks/english-cards-v2.md §2、PR 5）：問哪一步由 core/ai 的 nextLesson 決定，這裡負責送出、每收到一步就存、記用量。
// 只有開發用的建置載入（dev-lesson.ts）；換成正式的規則由 4-B 做。不碰 Obsidian，測試直接用。

/** 每一步的時間、用量與費用（美元，照牌價估計）：4-B 比新舊兩版要用。 */
export interface LessonUse { step: LessonStep; model: string; ms: number; input: number | null; output: number | null; reasoning: number | null; cost: number | null }
/** 一步一步做的工作（製卡、加深）：教材檔、收到的回覆、用量。 */
export interface StepRun { files: SentFile[]; replies: LessonReplies; uses: LessonUse[] }
/** 做到一半的一課，存在這台裝置。pasted 是貼上單字的那一種（tasks/paste-words.md）的原文與學過的字；known 是開始那一刻的，同樣的回覆才會算出同樣的下一步。教材的內容不存。 */
export interface LessonRun extends StepRun { v: 1; form: CardForm; subject: PromptSubject; known: KnownPoint[]; pasted?: { text: string; learned: string[] } }
export interface LessonDeps {
  cards: () => AiCards | null;
  direct: DirectDeps;
  rules: LessonRules;
  state: () => State | null;
  store: { load(): unknown; save(run: LessonRun | null): void };
  now: () => { ms: number; offset: number };
}
type StepResult<R, D> =
  | { kind: 'done'; run: R; done: D }
  /** 停在這一步；已經收到的都存著，再按一次從這裡接。 */
  | { kind: 'stop'; message: string; step: LessonStep | null };

/** 用 Claude 的金鑰時各步用的模型與思考程度，照 U5 量過的（tasks/english-compare.md〈三個小實驗〉）；model 是 null 時用設定的。別家只有設定的那一個模型。 */
const CLAUDE = {
  copy: { model: 'claude-haiku-5-5', reasoning: 'low' }, words: { model: null, reasoning: 'low' },
  counter: { model: 'claude-sonnet-5-5', reasoning: 'high' }, questions: { model: 'claude-sonnet-5-5', reasoning: 'low' },
} as const;
/** 這一步送哪個模型、用什麼思考程度；reasoning 是 null 時照設定。 */
export function stepModel(provider: ProviderSpec, model: string, worker: LessonAsk['worker']): { model: string; reasoning: 'low' | 'high' | null } {
  if (provider.id !== 'anthropic' || worker === 'make') return { model, reasoning: null };
  const own = CLAUDE[worker].model ?? model;
  return { model: own, reasoning: reasoningAvailable(provider, own) ? CLAUDE[worker].reasoning : null };
}
export const STEP_NAMES: Record<LessonStep, string> = {
  copy: '抄單字表與文法項目', why: '想通的', words: '單字', counter: '找反例', 'counter-questions': '找別的答案', 'why-again': '改想通的', 'words-again': '改單字', 'counter-again': '再找一次反例',
};

/** 每一步的回覆接成一份原文；沒有回覆的不放。 */
export const repliesText = ({ replies }: StepRun): string => Object.entries(replies).flatMap(([step, text]) => text ? [`# ${STEP_NAMES[step as LessonStep]}\n\n${text}`] : []).join('\n\n');
export const modelsOf = ({ uses }: StepRun): string => [...new Set(uses.map(({ model }) => model))].join('、');

/** 一步一步送到做完，每收到一步就存。next 照存著的那一份算下一步；沒有做到一半的、卡組還沒讀完是 null。 */
export function createSteps<R extends StepRun, D extends { kind: 'done' }>(deps: Pick<LessonDeps, 'direct' | 'now'> & { load(): R | null; save(run: R): void; next(run: R): LessonAsk | LessonUnread | D | null }) {
  let sending: AbortController | null = null;

  /** 送一步。成功是整段回覆與用量。 */
  async function send(ask: LessonAsk, materials: readonly Material[], signal: AbortSignal, onProgress?: (event: DirectProgress) => void): Promise<{ ok: true; text: string; use: LessonUse } | { ok: false; failure: DirectFailure }> {
    const { direct } = deps, target = endpoint(direct), key = direct.key();
    const refuse = (text: string): { ok: false; failure: DirectFailure } => ({ ok: false, failure: { kind: 'other', text, next: '', afterResponse: false, settings: true } });
    if ('error' in target) return refuse(target.error);
    if (!key.ok) return refuse(NO_KEY[key.why]);
    const { model: own, reasoning } = stepModel(target.provider, target.model, ask.worker), attached = ask.material ? materials : [];
    const limit = providerProblem(target.provider, own, attached, ask.messages.reduce((sum, { text }) => sum + text.length, 0));
    if (limit) return refuse(limit);
    const base = directRequest({ ...target, apiKey: key.key, prompt: ask.messages[0].text, materials: attached, signal });
    const request = { ...base, model: own, ...reasoning === null ? {} : { reasoning }, input: [...base.input, ...ask.messages.slice(1).map(({ role, text }) => ({ role, content: text }))] };
    const started = deps.now().ms, sent = await sendDirect(direct.client, request, onProgress);
    if (!sent.ok) {
      if (sent.failure.kind !== 'cancelled') direct.onFailure?.(failureLog(sent.failure, sent.error, sent.result, request, providerName(target.provider)), sent.failure);
      return sent;
    }
    const { usage, cost, text } = evidenceOf(sent.result, providerName(target.provider), [], null, deps.now());
    return { ok: true, text, use: { step: ask.step, model: own, ms: deps.now().ms - started, input: usage.input, output: usage.output, reasoning: usage.reasoning, cost: cost?.amount ?? null } };
  }

  return {
    /** 從沒做完的那一步做到底。抄與反例做不成時略過（草稿最上面會寫沒有檢查）；家長取消的不略過。 */
    async go(materials: readonly Material[], onStep?: (step: LessonStep, uses: readonly LessonUse[]) => void, onProgress?: (event: DirectProgress) => void): Promise<StepResult<R, D>> {
      if (sending) return { kind: 'stop', message: '正在做，等它好了再按', step: null };
      const controller = new AbortController();
      sending = controller;
      try {
        for (;;) {
          const run = deps.load(), next = run && deps.next(run);
          if (!run || !next) return { kind: 'stop', message: '沒有做到一半的工作', step: null };
          if (next.kind === 'done') return { kind: 'done', run, done: next };
          if (next.kind === 'unread') {
            // 拿掉那一份回覆，再按一次就重送那一步。
            deps.save({ ...run, replies: { ...run.replies, [next.step]: undefined } });
            return { kind: 'stop', message: `${next.message}；再按一次會重送這一步`, step: next.step };
          }
          if (next.material && JSON.stringify(sentFiles(materials).map(({ sha256 }) => sha256)) !== JSON.stringify(run.files.map(({ sha256 }) => sha256))) return { kind: 'stop', message: `請選原本的教材檔：${run.files.map(({ name }) => name).join('、')}`, step: next.step };
          onStep?.(next.step, run.uses);
          const sent = await send(next, materials, controller.signal, onProgress);
          if (!sent.ok && (!next.optional || sent.failure.kind === 'cancelled')) return { kind: 'stop', message: `${sent.failure.text}${sent.failure.next}`, step: next.step };
          deps.save({ ...run, replies: { ...run.replies, [next.step]: sent.ok ? sent.text : null }, uses: sent.ok ? [...run.uses, sent.use] : run.uses });
        }
      } finally { sending = null; }
    },
    cancel(): void { sending?.abort(); },
  };
}

export function createLesson(deps: LessonDeps) {
  const load = (): LessonRun | null => { const run = deps.store.load() as LessonRun | null | undefined; return run?.v === 1 ? run : null; };
  const steps = createSteps<LessonRun, LessonDone>({
    direct: deps.direct, now: deps.now, load, save: run => { deps.store.save(run); },
    next(run) {
      const state = deps.state();
      if (!state) return null;
      const input: LessonInput = { form: run.form, subject: run.subject, rules: deps.rules, known: run.known, preview: (path, text) => state.preview(path, text) };
      return run.pasted ? nextWordList({ ...input, pasted: run.pasted.text, learned: run.pasted.learned }, run.replies) : nextLesson(input, run.replies);
    },
  });

  return {
    ...steps,
    load,
    drop(): void { deps.store.save(null); },
    /** 開始一課：記下學過的，還沒送。pasted 是家長貼上的單字，有給就不用教材。 */
    begin(form: CardForm, subject: PromptSubject, materials: readonly Material[], pasted?: string): LessonRun | { error: string } {
      const state = deps.state(), problem = pasted === undefined ? materialProblem(materials) : readPasted(pasted).words.length ? null : '先貼上單字，一行一個。';
      if (!state || state.writeBlock(true) !== null || state.unread().length > 0 || !state.aiSettled()) return { error: '卡組還沒讀完，等一下再按' };
      if (!form.unit.trim()) return { error: '先填單元。' };
      if (problem) return { error: problem };
      const run: LessonRun = { v: 1, form, subject, known: state.aiKnown(form, subject), files: sentFiles(materials), ...pasted === undefined ? {} : { pasted: { text: pasted, learned: [...state.aiWords(subject.subject ?? '', form.term)] } }, replies: {}, uses: [] };
      deps.store.save(run);
      return run;
    },
    /** 存成兩篇草稿；開始存之後的中斷由製卡的工作清單接著做，這一課就算結束。 */
    async save({ run, done }: { run: LessonRun; done: LessonDone }): Promise<Outcome> {
      const cards = deps.cards();
      if (!cards) return { kind: 'stop', message: '這台裝置的製卡沒有打開' };
      const before = new Set(cards.jobs().map(({ id }) => id));
      const result = await cards.saveNotes(run.form, done.pieces, run.known, done.checklist, repliesText(run), modelsOf(run));
      if (result.kind === 'done' || cards.jobs().some(({ id }) => !before.has(id))) deps.store.save(null);
      return result;
    },
  };
}
