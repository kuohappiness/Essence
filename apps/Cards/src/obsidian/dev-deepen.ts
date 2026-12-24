import { MarkdownView, Modal } from 'obsidian';
import type { App } from 'obsidian';
import type { DeepenNotesDone } from '../core/ai/index.ts';
import type { Material } from '../core/connect/index.ts';
import { createDeepenNotes } from './deepen-notes.ts';
import type { DeepenNotesDeps } from './deepen-notes.ts';
import { lessonRules, useLine } from './dev-lesson.ts';
import type { LessonHost } from './dev-lesson.ts';
import { directHost, pdfPages } from './ai-direct-host.ts';
import { materialField, sendingView } from './direct-ui.ts';
import { STEP_NAMES } from './lesson.ts';
import { editorOf } from './save.ts';
import { readAndReload } from './stale-views.ts';

// 加深新格式的一篇（tasks/deepen-format-2.md）的視窗：只有開發版有。開著要加深的那一篇，寫一句方向（選填）按「開始」；做完列出要加的每一行，家長看過按「寫進筆記」才寫。

const RUN = 'essence-cards-dev-deepen';
const lf = (text: string): string => text.replace(/\r\n?/g, '\n');
const editingView = (app: App, path: string): MarkdownView | null =>
  app.workspace.getLeavesOfType('markdown').flatMap(({ view }) => view instanceof MarkdownView && view.file?.path === path && view.getMode() === 'source' ? [view] : [])[0] ?? null;

class DeepenModal extends Modal {
  private readonly materials: Material[] = [];
  private direction = '';
  private stopView: () => void = () => {};
  private readonly host: LessonHost;
  private readonly path: string | null;
  private readonly deepen: ReturnType<typeof createDeepenNotes>;
  constructor(host: LessonHost, direct: DeepenNotesDeps['direct']) {
    super(host.app);
    const { app } = host;
    this.host = host;
    this.path = app.workspace.getActiveFile()?.path ?? null;
    this.deepen = createDeepenNotes({
      direct, rules: lessonRules(), state: () => host.state,
      store: { load: () => app.loadLocalStorage(RUN) as unknown, save: run => { app.saveLocalStorage(RUN, run); } },
      editor: path => { const view = editingView(app, path); return view && editorOf(view, path); },
      unsaved: async path => {
        if ((await readAndReload(app, path))?.unsaved) return true;
        const view = editingView(app, path);
        return !!view?.file && lf(view.editor.getValue()) !== lf(await app.vault.read(view.file));
      },
      names: () => new Set(app.vault.getMarkdownFiles().map(file => file.basename.toLowerCase())),
      now: () => ({ ms: Date.now(), offset: -new Date().getTimezoneOffset() }),
    });
  }

  override onOpen(): void {
    this.modalEl.addClass('essence-cards-ai-modal');
    this.titleEl.setText('加深這一篇（新格式，開發版）');
    this.draw();
  }
  override onClose(): void { this.deepen.cancel(); this.stopView(); }

  private draw(message = ''): void {
    const el = this.contentEl, run = this.deepen.load(), path = run?.path ?? this.path;
    el.empty();
    if (message) el.createEl('p', { text: message, cls: 'essence-cards-backup-problem' });
    const form = el.createDiv({ cls: 'essence-cards-ai-form' });
    const row = (label: string): HTMLElement => { form.createDiv({ text: label }); return form.createDiv(); };
    row(run ? '做到一半' : '這一篇').setText(path ?? '先打開要加深的那一篇');
    if (!run) {
      const direction = row('想加什麼').createEl('input', { type: 'text', placeholder: '可以不填：做「以後再做」裡到時候的，常錯的加新題' });
      direction.value = this.direction;
      direction.addEventListener('input', () => { this.direction = direction.value; });
    }
    if (!run || run.files.length) {
      const field = materialField(row('教材檔'), this.materials, '可以不附；附了，出處和例子會照教材。', pdfPages, () => { field.draw(); });
      field.draw();
    }
    for (const use of run?.uses ?? []) el.createEl('p', { text: useLine(use) });
    const buttons = el.createDiv({ cls: 'essence-cards-issue-buttons' });
    buttons.createEl('button', { text: run ? '接著做' : '開始', cls: 'mod-cta' }).addEventListener('click', () => { void this.start(path); });
    if (run) buttons.createEl('button', { text: '不要這一次，重新開始' }).addEventListener('click', () => { this.deepen.drop(); this.draw(); });
  }

  private async start(path: string | null): Promise<void> {
    if (!this.deepen.load()) {
      const subject = this.host.ai?.subjects.find(({ key }) => key === 'english');
      const started = path === null ? { error: '先打開要加深的那一篇' } : subject ? await this.deepen.begin(path, subject, this.direction, this.materials) : { error: '這台裝置的製卡沒有打開' };
      if ('error' in started) { this.draw(started.error); return; }
    }
    const views: ReturnType<typeof sendingView>[] = [];
    this.stopView = () => { views.at(-1)?.stop(); };
    const result = await this.deepen.go(this.materials, (step, uses) => {
      this.stopView();
      this.contentEl.empty();
      for (const use of uses) this.contentEl.createEl('p', { text: useLine(use) });
      views.push(sendingView(this.contentEl, STEP_NAMES[step], () => Date.now(), () => { this.deepen.cancel(); }));
    }, event => { views.at(-1)?.progress(event); });
    this.stopView();
    if (result.kind === 'stop') this.draw(result.message); else this.review(result.done);
  }

  /** 要加的每一行都列出來；打勾的才寫。 */
  private review(done: DeepenNotesDone, message = '', skipped = new Set<string>()): void {
    const el = this.contentEl, run = this.deepen.load();
    el.empty();
    if (message) el.createEl('p', { text: message, cls: 'essence-cards-backup-problem' });
    el.createEl('p', { text: done.additions.length ? `要加進「${run?.path ?? ''}」的。原來的字不會動；不要的取消打勾。` : 'AI 看過了，這次沒有要加的。' });
    for (const each of done.additions) {
      const label = el.createEl('label'), box = label.createEl('input', { type: 'checkbox' });
      label.createSpan({ text: ` ${each.name === null ? each.label : `${each.label} → ${each.name}`}（${each.status}）` });
      box.checked = !skipped.has(each.id);
      box.disabled = run?.job !== undefined;
      box.addEventListener('change', () => { if (box.checked) skipped.delete(each.id); else skipped.add(each.id); });
      el.createEl('pre', { text: each.lines.join('\n') });
    }
    const list = (title: string, lines: readonly string[]): void => {
      if (!lines.length) return;
      el.createEl('p', { text: title });
      const ul = el.createEl('ul');
      for (const line of lines) ul.createEl('li', { text: line });
    };
    list('要知道的', done.notices);
    list('AI 的備註', done.remarks);
    const buttons = el.createDiv({ cls: 'essence-cards-issue-buttons' });
    if (done.additions.length) {
      const write = buttons.createEl('button', { text: '寫進筆記', cls: 'mod-cta' });
      write.addEventListener('click', () => {
        const chosen = done.additions.filter(({ id }) => !skipped.has(id));
        if (!chosen.length) { this.review(done, '一筆都沒有打勾；不要這一次就按「不要」。', skipped); return; }
        write.disabled = true;
        void this.write(done, chosen, skipped);
      });
    }
    buttons.createEl('button', { text: done.additions.length ? '不要' : '知道了' }).addEventListener('click', () => { this.deepen.drop(); this.close(); });
  }
  private async write(done: DeepenNotesDone, chosen: DeepenNotesDone['additions'], skipped: Set<string>): Promise<void> {
    const resumed = this.deepen.load()?.job !== undefined, saved = await this.deepen.save(done, chosen);
    if (saved.kind === 'stop') { this.review(done, saved.message, skipped); return; }
    this.contentEl.empty();
    this.contentEl.createEl('p', { text: resumed ? '上次已經寫進筆記了，這次把紀錄存好。' : `寫進筆記了：${chosen.map(each => each.name ?? each.label).join('、')}` });
    this.host.check();
  }
}

/** 打開視窗；沒有連線的裝置（手機）說明原因。 */
export function openDeepenNotes(host: LessonHost): { opened: boolean; why?: string } {
  if (!host.live) return { opened: false, why: '這台裝置沒有「AI 連線」' };
  new DeepenModal(host, directHost(host.app, log => { host.onFailure(log); }, host.live)).open();
  return { opened: true };
}
