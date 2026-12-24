import { ItemView, MarkdownView } from 'obsidian';
import type { App, Plugin, WorkspaceLeaf } from 'obsidian';
import { notesView } from '../core/ai/index.ts';
import type { NoteRow, NotesView } from '../core/ai/index.ts';
import type { State } from '../state/index.ts';

// 檢視畫面（tasks/english-cards-v2.md PR 6）：右側欄，照 `##` 列出正在看的那一篇卡組的每一筆，錯誤與待確認在最上面，點了跳到那一行。
// 只有格式 2 的卡組。放側欄不放視窗：要一邊看清單一邊改筆記；大綱窗格只看得到標題，看不到每一筆。

const PANEL = 'essence-cards-notes';
export const PANEL_NAME = '檢視卡組';

const rowText = ({ questions, parts, scope, carried }: NoteRow, later: boolean): string => [
  ...later ? [] : [questions ? `${String(questions)} 題` : '沒有題目'],
  ...parts.length ? [parts.join('、')] : [], ...scope === '必學' ? [] : [`份量：${scope}`], ...carried ? ['沿用以前的'] : [],
].join('｜');

class NotesPanel extends ItemView {
  private readonly read: () => { path: string; view: NotesView } | null;
  private readonly jump: (path: string, line: number) => void;
  constructor(leaf: WorkspaceLeaf, read: NotesPanel['read'], jump: NotesPanel['jump']) {
    super(leaf);
    this.read = read;
    this.jump = jump;
  }
  getViewType(): string { return PANEL; }
  getDisplayText(): string { return PANEL_NAME; }
  override getIcon(): string { return 'list-checks'; }
  override onOpen(): Promise<void> { this.draw(); return Promise.resolve(); }

  draw(): void {
    const el = this.contentEl, now = this.read();
    el.empty();
    el.addClass('essence-cards-notes');
    if (!now) { el.createEl('p', { text: '打開一篇卡組筆記，這裡會列出它的每一個知識點。', cls: 'essence-cards-issue-note' }); return; }
    const { path, view } = now;
    const line = (at: HTMLElement, to: number, cls: string): HTMLElement => {
      const button = at.createEl('button', { cls });
      button.addEventListener('click', () => { this.jump(path, to); });
      return button;
    };
    el.createEl('h4', { text: path.slice(path.lastIndexOf('/') + 1, -3) });
    el.createEl('p', { text: `${String(view.total.entries)} 筆，${String(view.total.questions)} 題`, cls: 'essence-cards-issue-note' });
    if (view.issues.length) {
      el.createEl('h5', { text: `要看一下的 ${String(view.issues.length)} 個` });
      for (const { line: at, entry, wrong, message } of view.issues) {
        const button = line(el, at, `essence-cards-notes-row ${wrong ? 'is-wrong' : 'is-hint'}`);
        if (entry !== null) button.createEl('span', { text: entry });
        button.createEl('small', { text: message });
      }
    }
    for (const { title, later, rows } of view.groups) {
      if (title !== null) el.createEl('h5', { text: title });
      for (const row of rows) {
        const button = line(el, row.line, `essence-cards-notes-row${row.issues ? ' is-hint' : ''}`);
        button.createEl('span', { text: row.name });
        const more = rowText(row, later && !row.questions);
        if (more) button.createEl('small', { text: more });
      }
    }
  }
}

export interface NotesPanelHost { plugin: Plugin; state: () => State | null; openNote: (path: string, line: number) => void }
export interface NotesPanelWiring { can(path: string): boolean; open(): void; refresh(): void }

export function wireNotesPanel({ plugin, state, openNote }: NotesPanelHost): NotesPanelWiring {
  const app: App = plugin.app;
  /** 正在看的那一篇：點到側欄時使用中的不是筆記，留著上一篇。 */
  let shown: MarkdownView | null = null;
  let timer: number | null = null;
  /** 內容看編輯器目前的文字，打字就跟著變；連結照整個 vault 判斷。 */
  const read = (): { path: string; view: NotesView } | null => {
    const path = shown?.file?.path, now = state();
    if (!shown || !path || !now || !can(path)) return null;
    const text = shown.editor.getValue();
    const known = new Set(now.decks().flatMap(({ deck }) => deck.points.flatMap(({ id }) => id ?? [])));
    return { path, view: notesView(text, now.preview(path, text), known) };
  };
  const can = (path: string): boolean => state()?.decks().some(each => each.path === path && each.deck.props.format === 2) ?? false;
  const jump = (path: string, line: number): void => {
    const leaf = app.workspace.getLeavesOfType('markdown').find(each => each.view === shown);
    if (!leaf || shown?.file?.path !== path) { openNote(path, line); return; }
    app.workspace.setActiveLeaf(leaf, { focus: true });
    shown.setEphemeralState({ line });
  };
  const panels = (): NotesPanel[] => app.workspace.getLeavesOfType(PANEL).flatMap(({ view }) => view instanceof NotesPanel ? [view] : []);
  const refresh = (): void => {
    if (!panels().length) return;
    shown = app.workspace.getActiveViewOfType(MarkdownView) ?? shown;
    for (const panel of panels()) panel.draw();
  };
  const open = (): void => {
    shown = app.workspace.getActiveViewOfType(MarkdownView) ?? shown;
    const reveal = async (): Promise<void> => {
      let leaf: WorkspaceLeaf | null = app.workspace.getLeavesOfType(PANEL).at(0) ?? null;
      if (!leaf) { leaf = app.workspace.getRightLeaf(false); await leaf?.setViewState({ type: PANEL, active: true }); }
      if (leaf) await app.workspace.revealLeaf(leaf);
      refresh();
    };
    void reveal();
  };
  plugin.registerView(PANEL, leaf => new NotesPanel(leaf, read, jump));
  plugin.registerEvent(app.workspace.on('active-leaf-change', refresh));
  plugin.registerEvent(app.workspace.on('editor-change', () => {
    if (timer !== null) window.clearTimeout(timer);
    timer = window.setTimeout(() => { timer = null; refresh(); }, 500);
  }));
  plugin.register(() => { if (timer !== null) window.clearTimeout(timer); });
  return { can, open, refresh };
}
