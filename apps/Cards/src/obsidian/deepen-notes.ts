import { addToNotes, beginDeepen, canDeepen, carriedIds, nextDeepenNotes, runDeepen, sha256Hex, stamp } from '../core/ai/index.ts';
import type { CardForm, DeepenJob, DeepenNotesDone, DeepenNotesInput, KnownPoint, LessonRules, PromptSubject } from '../core/ai/index.ts';
import { newId } from '../core/deck/index.ts';
import { materialProblem, sentFiles } from '../core/connect/index.ts';
import type { Material } from '../core/connect/index.ts';
import type { EditorHandle, State } from '../state/index.ts';
import { readiness } from './deepen.ts';
import { createSteps, modelsOf, repliesText } from './lesson.ts';
import type { LessonDeps, StepRun } from './lesson.ts';

// 新格式的加深（tasks/deepen-format-2.md）的執行：開始時記下這一篇的樣子，一步一步送，家長看過才寫進筆記，再把原文與快照存好。
// 只有開發用的建置載入（dev-deepen.ts）；換成正式的跟著第 4-B 步。不碰 Obsidian，測試直接用。

/** 做到一半的一篇，存在這台裝置。text、known、mastery、carried 是開始那一刻的，同樣的回覆才會算出同樣的下一步。job 是已經寫進筆記、還在存原文與快照的。 */
export interface DeepenRun extends StepRun { v: 1; path: string; text: string; form: CardForm; subject: PromptSubject; known: KnownPoint[]; mastery: DeepenNotesInput['mastery']; carried: string[]; job?: DeepenJob }
export interface DeepenNotesDeps extends Pick<LessonDeps, 'direct' | 'now' | 'state'> {
  rules: LessonRules & { deepen: string };
  store: { load(): unknown; save(run: DeepenRun | null): void };
  /** 開著這一篇的編輯器；有還沒存的字時 unsaved 是 true。 */
  editor: (path: string) => EditorHandle | null;
  unsaved: (path: string) => Promise<boolean>;
  /** 整個 vault 現在的 Markdown 檔名（小寫、不含 .md）。 */
  names: () => Set<string>;
}
/** 家長留下的那幾筆。 */
type Chosen = readonly DeepenNotesDone['additions'][number][];
type Saved = { kind: 'done' } | { kind: 'stop'; message: string };
const stop = (message: string): Saved => ({ kind: 'stop', message });

const NOT: Record<string, string> = {
  unsaved: '這篇筆記有還沒存進去的字，先不寫；等一下再按「寫進筆記」',
  locked: '這一篇前一次寫入花太久，這次開著 Obsidian 的期間不再寫它；重開之後再按「寫進筆記」，已經寫進去的不會多寫',
  phone: '加深只在電腦上做', loading: '正在讀取卡組；等一下再按「寫進筆記」', 'needs-update': '這一篇需要新版的外掛才讀得懂，先不寫',
};
const AGAIN = '等一下再按「寫進筆記」，已經寫進去的不會多寫';

export function createDeepenNotes(deps: DeepenNotesDeps) {
  const load = (): DeepenRun | null => { const run = deps.store.load() as DeepenRun | null | undefined; return run?.v === 1 ? run : null; };
  const inputOf = (run: DeepenRun, state: State): DeepenNotesInput => ({ ...run, rules: deps.rules, preview: (path, text) => state.preview(path, text) });
  const steps = createSteps<DeepenRun, DeepenNotesDone>({
    direct: deps.direct, now: deps.now, load, save: run => { deps.store.save(run); },
    next(run) { const state = deps.state(); return state && nextDeepenNotes(inputOf(run, state), run.replies); },
  });

  /** 寫進筆記之後要存的：送出的提示、每一步的回覆，和加了哪幾行。格式 1 的加深同一套（deepen-job.ts），差在卡組已經寫好了。 */
  function record(run: DeepenRun, state: State, done: DeepenNotesDone, chosen: Chosen): DeepenJob {
    const at = deps.now(), time = stamp(at.ms, at.offset), first = nextDeepenNotes(inputOf(run, state), {});
    const prompt = first.kind === 'ask' ? first.messages[0].text : '', cut = prompt.indexOf('## 這一次的任務\n');
    const part = (name: string, text: string): DeepenJob['parts'][number] => ({ name, version: 'v2.0', text, sha256: sha256Hex(text) });
    const deck = state.preview(run.path, run.text), ids = deck.points.flatMap(({ id }) => id ?? []);
    const job: DeepenJob = {
      kind: 'deepen', id: newId(Math.random, new Set(), { letterFirst: true }), copiedAt: time, copiedMs: at.ms, deck: run.path, ids, baseSha: sha256Hex(run.text), form: run.form,
      subject: { key: 'english', label: '英文', subject: run.subject.subject, r3: run.subject.r3 }, parts: [part('格式 2 的加深規則', prompt.slice(0, cut)), part('任務資料', prompt.slice(cut))], promptSha: sha256Hex(prompt),
      stable: Object.entries(run.mastery).filter(([, each]) => each === 'stable').map(([id]) => id).sort(), sent: ids.length, save: null,
    };
    const body = chosen.map(({ id, name, label, lines }) => [`- ${id} ${name ?? label}`, ...lines.map(line => `    ${line}`)].join('\n')).join('\n\n');
    return beginDeepen(job, repliesText(run), modelsOf(run), { boxes: [], noteItems: [], ids: [], edits: done.notices, snapshotBody: `# 加進筆記的\n\n${body}\n` }, time, deps.names());
  }

  /** 寫進筆記，讀回來核對。已經寫好的（上一次寫到一半關掉）不再寫。 */
  async function write(state: State, path: string, chosen: Chosen): Promise<Saved> {
    const label = (ids: readonly string[]): string => chosen.filter(({ id }) => ids.includes(id)).map(each => `「${each.label}」`).join('、');
    const refused = (result: ReturnType<typeof addToNotes>): string => result.kind !== 'not' ? '' : result.why === 'changed' ? `這幾筆在送出之後改過了，沒有寫：${label(result.ids)}。請重新加深`
      : result.why === 'missing' ? `筆記裡找不到這幾筆（或同一個代號有兩筆），沒有寫：${label(result.ids)}` : `照這樣寫會弄壞原來的題目，沒有寫：${label(result.ids)}。請回報這個問題`;
    const now = readiness(state, path, 2);
    if (!now.ok) return stop(now.why);
    const text = await state.aiRead(path);
    if (text === null) return stop('找不到這一篇');
    const before = addToNotes(text, chosen);
    if (before.kind === 'done') return { kind: 'done' };
    if (before.kind === 'not') return stop(refused(before));
    // 做到一半的可能放了幾天：這段時間別篇開始沿用的也不加。
    const carried = carriedIds(state.decks(), path), taken = chosen.filter(({ id }) => carried.includes(id) && !now.deck.points.find(point => point.id === id)?.prints.length);
    if (taken.length) return stop(`這幾筆別篇已經用「沿用」在出題，沒有寫：${label(taken.map(({ id }) => id))}。取消打勾再寫其他的`);
    if (await deps.unsaved(path)) return stop(NOT.unsaved);
    // 寫的那一刻再看一次最新的全文：中間可能又改過。
    const latest: { plan: ReturnType<typeof addToNotes> } = { plan: before };
    const result = await state.aiAppend(path, deps.editor(path), now => { latest.plan = addToNotes(now, chosen); return latest.plan.kind === 'ready' ? { text: latest.plan.text } : { why: 'changed' }; });
    if (result.kind === 'not' && result.why === 'changed' && latest.plan.kind !== 'ready') return latest.plan.kind === 'done' ? { kind: 'done' } : stop(refused(latest.plan));
    if (result.kind === 'not') return stop(NOT[result.why] ?? `現在不能寫；${AGAIN}`);
    if (result.kind === 'timeout') return stop(`寫進去花太久，不知道寫成沒有。${NOT.locked}`);
    if (result.kind === 'failed') return stop(`寫的時候出了問題；${AGAIN}`);
    const after = await state.aiRead(path);
    return after !== null && addToNotes(after, chosen).kind === 'done' ? { kind: 'done' } : stop('寫進去之後讀回來和要寫的不同；請看一下這篇筆記，並回報這個問題');
  }

  return {
    ...steps,
    load,
    drop(): void { deps.store.save(null); },
    /** 開始一篇：記下它現在的樣子，還沒送。沒有要做的就說，不花錢。 */
    async begin(path: string, subject: PromptSubject, direction: string, materials: readonly Material[]): Promise<DeepenRun | { error: string }> {
      const state = deps.state(), now = readiness(state, path, 2);
      if (!now.ok) return { error: now.why };
      if (!state || state.writeBlock(true) !== null || !state.aiSettled()) return { error: '卡組還沒讀完，等一下再按' };
      const { term, unit } = now.deck.props, problem = materials.length ? materialProblem(materials) : null;
      if (now.deck.props.subject !== subject.subject) return { error: '新格式的加深現在只有英文' };
      if (problem) return { error: problem };
      const text = await state.aiRead(path);
      if (text === null) return { error: '找不到這一篇' };
      const form: CardForm = {
        subject: 'english', term: term ?? '', unit: unit ? `${unit.code} ${unit.name}`.trim() : now.name, purpose: '平常複習', supplement: true, pick: true, adjust: direction.trim(), material: materials.map(({ name }) => name).join('、'),
      };
      const run: DeepenRun = { v: 1, path, text, form, subject, known: state.aiKnown(form, subject), mastery: Object.fromEntries(now.mastery), carried: carriedIds(state.decks(), path), files: sentFiles(materials), replies: {}, uses: [] };
      if (!canDeepen(inputOf(run, state), direction)) return { error: '這一篇現在沒有要加深的：沒有「以後再做」，也沒有常錯的。想加別的，就在上面寫一句' };
      deps.store.save(run);
      return run;
    },
    /** 家長看過、按了「寫進筆記」。chosen 是留下的那幾筆。寫好筆記才存原文與快照；停在哪裡，再按一次都接得下去。 */
    async save(done: DeepenNotesDone, chosen: Chosen): Promise<Saved> {
      const run = load(), state = deps.state();
      if (!run || !state) return stop('沒有做到一半的工作');
      let job = run.job;
      if (!job) {
        const wrote = await write(state, run.path, chosen);
        if (wrote.kind === 'stop') return wrote;
        job = record(run, state, done, chosen);
        deps.store.save({ ...run, job });
      }
      const result = await runDeepen(job, {
        store(next) { deps.store.save({ ...run, job: next }); }, remove() { deps.store.save(null); }, read: path => state.aiRead(path), displaced: path => state.aiDisplaced(path),
        append: () => Promise.resolve({ kind: 'not', why: 'verify' }), create: (path, text) => state.aiCreate(path, text), names: deps.names,
      });
      return result.kind === 'done' ? { kind: 'done' } : stop(`已經寫進筆記了，只是這次的紀錄還沒存好；${AGAIN}`);
    },
  };
}
