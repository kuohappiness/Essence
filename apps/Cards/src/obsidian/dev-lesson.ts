import { Modal } from 'obsidian';
import type { App } from 'obsidian';
import type { CardForm } from '../core/ai/index.ts';
import type { Material } from '../core/connect/index.ts';
import type { State } from '../state/index.ts';
import type { AiCards, DirectDeps } from './ai-cards.ts';
import { directHost, pdfPages } from './ai-direct-host.ts';
import { materialField, sendingView } from './direct-ui.ts';
import { createLesson, STEP_NAMES } from './lesson.ts';
import type { LessonRun, LessonUse } from './lesson.ts';
import type { LiveModels } from './live-models.ts';

// 用新規則製一課英文卡的視窗（tasks/english-cards-v2.md PR 5）：只有開發版有。填單元、選教材、按「開始」就從頭做到存成草稿；中途停下或關掉，再開從那一步接著做。

/** tools/build.mjs 的 define：四份新規則的 JSON；正式建置是空字串。 */
declare const LESSON_RULES: string;
const RUN = 'essence-cards-dev-lesson';
const TERMS = ['國一上', '國一下', '國二上', '國二下', '國三上', '國三下'];

export interface LessonHost { app: App; ai: AiCards | null; state: State | null; live: LiveModels | null; openNote(path: string): void; check(): void }

const useLine = (use: LessonUse): string => `✓ ${STEP_NAMES[use.step]}：${use.model}，${String(Math.round(use.ms / 1000))} 秒，寫 ${String(use.output ?? '?')} token，${use.cost === null ? '不知道多少錢' : `約 US$${use.cost.toFixed(3)}`}`;

class LessonModal extends Modal {
  private readonly materials: Material[] = [];
  private stopView: () => void = () => {};
  private readonly host: LessonHost;
  private readonly lesson: ReturnType<typeof createLesson>;
  constructor(host: LessonHost, direct: DirectDeps) {
    super(host.app);
    this.host = host;
    this.lesson = createLesson({
      cards: () => host.ai, direct, rules: JSON.parse(LESSON_RULES) as Parameters<typeof createLesson>[0]['rules'], state: () => host.state,
      store: { load: () => host.app.loadLocalStorage(RUN) as unknown, save: run => { host.app.saveLocalStorage(RUN, run); } },
      now: () => ({ ms: Date.now(), offset: -new Date().getTimezoneOffset() }),
    });
  }

  override onOpen(): void {
    this.modalEl.addClass('essence-cards-ai-modal');
    this.setTitle('用新規則製英文卡（開發版）');
    this.draw();
  }
  override onClose(): void { this.lesson.cancel(); this.stopView(); }

  private draw(message = ''): void {
    const el = this.contentEl, run = this.lesson.load();
    el.empty();
    if (message) el.createEl('p', { text: message, cls: 'essence-cards-backup-problem' });
    const form = el.createDiv({ cls: 'essence-cards-ai-form' });
    const row = (label: string): HTMLElement => { form.createDiv({ text: label }); return form.createDiv(); };
    let begin: () => LessonRun | { error: string };
    if (run) {
      row('做到一半').setText(`${run.form.term}英文 ${run.form.unit}；教材 ${run.files.map(({ name }) => name).join('、')}`);
      begin = () => run;
    } else {
      const term = row('年級學期').createEl('select');
      for (const each of TERMS) term.createEl('option', { text: each, value: each });
      term.value = '國二上';
      const unit = row('單元').createEl('input', { type: 'text' });
      const pick = row('點選填空').createEl('input', { type: 'checkbox' });
      pick.checked = true;
      begin = () => {
        const subject = this.host.ai?.subjects.find(({ key }) => key === 'english');
        if (!subject) return { error: '這台裝置的製卡沒有打開' };
        const lesson: CardForm = { subject: 'english', term: term.value, unit: unit.value.trim(), purpose: '準備段考', supplement: false, pick: pick.checked, adjust: '', material: '' };
        return this.lesson.begin(lesson, subject, this.materials);
      };
    }
    const field = materialField(row('教材檔'), this.materials, '這一課的 PDF 或照片。', pdfPages, () => { field.draw(); });
    field.draw();
    for (const use of run?.uses ?? []) el.createEl('p', { text: useLine(use) });
    const buttons = el.createDiv({ cls: 'essence-cards-issue-buttons' });
    buttons.createEl('button', { text: run ? '接著做' : '開始', cls: 'mod-cta' }).addEventListener('click', () => {
      const started = begin();
      if ('error' in started) this.draw(started.error); else void this.go();
    });
    if (run) buttons.createEl('button', { text: '不要這一課，重新開始' }).addEventListener('click', () => { this.lesson.drop(); this.draw(); });
  }

  private async go(): Promise<void> {
    const views: ReturnType<typeof sendingView>[] = [];
    this.stopView = () => { views.at(-1)?.stop(); };
    const result = await this.lesson.go(this.materials, (step, uses) => {
      this.stopView();
      this.contentEl.empty();
      for (const use of uses) this.contentEl.createEl('p', { text: useLine(use) });
      views.push(sendingView(this.contentEl, STEP_NAMES[step], () => Date.now(), () => { this.lesson.cancel(); }));
    }, event => { views.at(-1)?.progress(event); });
    this.stopView();
    if (result.kind === 'stop') { this.draw(result.message); return; }
    const saved = await this.lesson.save(result);
    if (saved.kind === 'stop') { this.draw(saved.message); return; }
    this.contentEl.empty();
    for (const use of result.run.uses) this.contentEl.createEl('p', { text: useLine(use) });
    this.contentEl.createEl('p', { text: `存成草稿了：${saved.decks.join('、')}` });
    for (const path of saved.decks) this.host.openNote(path);
    this.host.check();
  }
}

/** 打開視窗；沒有連線的裝置（手機）說明原因。 */
export function openLesson(host: LessonHost): { opened: boolean; why?: string } {
  if (!host.live) return { opened: false, why: '這台裝置沒有「AI 連線」' };
  new LessonModal(host, directHost(host.app, ({ msg }) => { console.error('Essence Cards', 'ai', msg); }, host.live)).open();
  return { opened: true };
}
