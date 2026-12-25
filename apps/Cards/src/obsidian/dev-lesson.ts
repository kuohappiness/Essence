import { Modal } from 'obsidian';
import type { App } from 'obsidian';
import { readPasted, topicUnit } from '../core/ai/index.ts';
import type { CardForm, DeepenNotesInput } from '../core/ai/index.ts';
import type { DirectLog, Material } from '../core/connect/index.ts';
import type { State } from '../state/index.ts';
import type { AiCards, DirectDeps } from './ai-cards.ts';
import { directHost, pdfPages } from './ai-direct-host.ts';
import { materialField, sendingView } from './direct-ui.ts';
import { createLesson, STEP_NAMES } from './lesson.ts';
import type { LessonRun, LessonUse } from './lesson.ts';
import type { LiveModels } from './live-models.ts';

// 用新規則製一課英文卡的視窗（tasks/english-cards-v2.md PR 5）：只有開發版有。填單元、選教材（或貼上一串單字，tasks/paste-words.md），按「開始」就從頭做到存成草稿；中途停下或關掉，再開從那一步接著做。

/** tools/build.mjs 的 define：每一份新規則的 JSON；正式建置是空字串。 */
declare const LESSON_RULES: string;
export const lessonRules = (): DeepenNotesInput['rules'] => JSON.parse(LESSON_RULES) as DeepenNotesInput['rules'];
const RUN = 'essence-cards-dev-lesson';
const TERMS = ['國一上', '國一下', '國二上', '國二下', '國三上', '國三下'];

export interface LessonHost { app: App; ai: AiCards | null; state: State | null; live: LiveModels | null; onFailure(log: DirectLog): void; openNote(path: string): void; check(): void }

export const useLine = (use: LessonUse): string => `✓ ${STEP_NAMES[use.step]}：${use.model}，${String(Math.round(use.ms / 1000))} 秒，寫 ${String(use.output ?? '?')} token，${use.cost === null ? '不知道多少錢' : `約 US$${use.cost.toFixed(3)}`}`;

/** 貼上的讀成什麼：開始之前看得到，免得少了幾個字才發現。 */
function pastedLine(text: string): string {
  const { words, repeated, unread } = readPasted(text);
  return [`${String(words.length)} 個字`, ...repeated.length ? [`重複的只做一次：${repeated.join('、')}`] : [], ...unread.length ? [`沒有英文，不做：${unread.join('、')}`] : []].join('；');
}

class LessonModal extends Modal {
  private readonly materials: Material[] = [];
  /** 貼上單字的那一種；填到一半出錯重畫時留著。 */
  private pasting = false;
  private pasted = '';
  private name = '';
  private term = '國二上';
  private stopView: () => void = () => {};
  private readonly host: LessonHost;
  private readonly lesson: ReturnType<typeof createLesson>;
  constructor(host: LessonHost, direct: DirectDeps) {
    super(host.app);
    this.host = host;
    this.lesson = createLesson({
      cards: () => host.ai, direct, rules: lessonRules(), state: () => host.state,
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
      row('做到一半').setText(`${run.form.term}英文 ${run.form.unit}；${run.pasted ? pastedLine(run.pasted.text) : `教材 ${run.files.map(({ name }) => name).join('、')}`}`);
      begin = () => run;
    } else {
      const from = row('從哪裡做').createEl('select');
      for (const [value, text] of [['material', '一課的教材'], ['paste', '貼上單字']]) from.createEl('option', { text, value });
      from.value = this.pasting ? 'paste' : 'material';
      from.addEventListener('change', () => { this.pasting = from.value === 'paste'; this.draw(); });
      const term = row('年級學期').createEl('select');
      for (const each of TERMS) term.createEl('option', { text: each, value: each });
      term.value = this.term;
      term.addEventListener('change', () => { this.term = term.value; });
      const subject = this.host.ai?.subjects.find(({ key }) => key === 'english');
      const base: CardForm = { subject: 'english', term: '', unit: '', purpose: '準備段考', supplement: false, adjust: '', material: '' };
      if (this.pasting) {
        const name = row('名稱').createEl('input', { type: 'text', placeholder: '例如「老師 12/30」' });
        name.value = this.name;
        name.addEventListener('input', () => { this.name = name.value; });
        const box = row('單字').createEl('textarea', { cls: 'essence-cards-ai-paste', attr: { rows: '12', placeholder: '一行一個字，後面有沒有中文都可以' } });
        const count = row('').createDiv({ cls: 'essence-cards-ai-pick-note' });
        const show = (): void => { this.pasted = box.value; count.setText(pastedLine(box.value)); };
        box.value = this.pasted;
        box.addEventListener('input', show);
        show();
        begin = () => {
          const unit = topicUnit(name.value);
          if (!subject) return { error: '這台裝置的製卡沒有打開' };
          return unit === null ? { error: '先填名稱。' } : this.lesson.begin({ ...base, term: term.value, unit, supplement: true }, subject, [], box.value);
        };
      } else {
        const unit = row('單元').createEl('input', { type: 'text' });
        const pick = row('點選填空').createEl('input', { type: 'checkbox' });
        pick.checked = true;
        begin = () => subject ? this.lesson.begin({ ...base, term: term.value, unit: unit.value.trim(), pick: pick.checked }, subject, this.materials) : { error: '這台裝置的製卡沒有打開' };
      }
    }
    if (run ? !run.pasted : !this.pasting) {
      const field = materialField(row('教材檔'), this.materials, '這一課的 PDF 或照片。', pdfPages, () => { field.draw(); });
      field.draw();
    }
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
  new LessonModal(host, directHost(host.app, log => { host.onFailure(log); }, host.live)).open();
  return { opened: true };
}
