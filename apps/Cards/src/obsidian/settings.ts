import { Modal, Notice, Platform, PluginSettingTab, requireApiVersion, SecretComponent, Setting, setIcon } from 'obsidian';
import type { App, ButtonComponent, Plugin } from 'obsidian';
import type { BackupStatus, PluginBy } from '../core/backup/index.ts';
import { cardsClient, keyOf, modelChoices, modelOf, providerChoices, providerName, readConnection, REASONING_CHOICES, reasoningAvailable, sharedWith, testConnection, withSecret } from '../core/connect/index.ts';
import type { Connection, KeyLookup, ProviderSpec } from '../core/connect/index.ts';
import { CAP_MINUTES, RETENTIONS, SEMESTERS } from '../core/settings/index.ts';
import type { SaveResult, SettingsChange, SettingsKey, SettingsStore } from '../core/settings/index.ts';
import { aiConnection, deepenRemindOff, phoneCards, previewButton, previewFeedback, previewReveal, quizMark } from '../ui/prefs.ts';
import type { BackupWiring } from './backup.ts';
import type { LiveModels } from './live-models.ts';

// 外掛的設定分頁（D-104：用 Obsidian 內建的設定分頁）。依功能分區、不寫「給家長」這類角色（D-156：學生也可能自己用）。
// 「複習」的上限、保持率、倒數與「學期」存在設定檔 `Essence Cards/設定.json`、跟著同步（tasks/settings-page.md、tasks/settings-vault-file.md）；預覽與小考的開關只存在這台裝置（D-161、D-163 第 6 點）；「備份」見 tasks/plugin-backup.md §1-5；AI 製卡之後的任務再加。
// 「AI 連線」只在電腦（apps/Cards/docs/tasks/ai-direct.md §2）：服務、模型、推理等級存在這台裝置，金鑰存在 Obsidian 的 SecretStorage，只記它的名稱。

const REVIEW = {
  section: '複習',
  cap: '每日時間上限',
  capNote: '全部科目加起來的時間。',
  retention: '目標保持率',
  retentionInfo: ['到了該複習的時候，預計還記得的比例。', '調低：複習次數少，但會多忘一些。', '調高：記得更牢，但每天要複習更多。'],
  countdown: '考試倒數',
  countdownNote: '入口的科目底下顯示距離考試幾天。',
  reset: '恢復預設',
  button: '顯示「預覽」按鈕',
  buttonNote: '卡組筆記的標題列多一顆「預覽」，看卡片在複習畫面上的樣子，不記錄、不動排程。只影響這台裝置。',
  reveal: '預覽時自動展開答案',
  revealNote: '一進卡片就是背面。只影響這台裝置。',
  feedback: '預覽時可以留回饋',
  feedbackNote: '預覽的每張卡下面多一列：可以用、要改、不要這張，也可以寫一句話。存在「紀錄/回饋/」，給改進製卡規則用，不影響複習與排程。只影響這台裝置。',
  quiz: '小考標記',
  quizNote: '在目錄替單元或某一篇設小考日期，入口最上面會多一列。不改複習的排程。只影響這台裝置的目錄按鈕。',
  deepen: '這台電腦的加深提醒',
  deepenNote: '一篇卡組有一半以上的新目標記穩了，入口的提醒一區會問要不要加深。關掉後仍可用命令「加深這一節」。',
};
/** 手機的製卡開關（D-226 第 1 點、tasks/phone-cards.md §2-1）：只在手機顯示；打開時先問。照 D-156 只寫功能、不寫角色，寫的是哪一種裝置不要打開。 */
const CARDS = {
  section: 'AI 製卡',
  phone: '在這台裝置製卡',
  phoneNote: '打開後，這台手機也能用 AI 製卡、存成草稿。只影響這台裝置。草稿很長，建議在電腦上製卡；手機適合臨時補幾張。',
  confirmTitle: '在這台裝置打開製卡？',
  confirm: '打開後，這台手機可以用 AI 製卡，存成草稿卡組。孩子複習用的手機或平板不要打開，免得不小心改到卡組。只影響這台裝置，其他裝置不會跟著打開；隨時可以回到這裡關掉。',
  yes: '打開',
  no: '取消',
};
/** 「AI 連線」（ai-direct.md §2）：Obsidian 1.11.4 起才有 SecretStorage，舊版只寫一句、不退回別的存法。 */
const AI = {
  section: 'AI 連線',
  update: '要直接製作，請先把 Obsidian 更新到 1.11.4 以上。',
  provider: '服務',
  key: '金鑰',
  keyNote: '金鑰只存在這台電腦，不會同步到手機；其他外掛也讀得到 Obsidian 存的金鑰。',
  model: '模型',
  modelFree: '照 OpenRouter 網站上的模型名稱填。',
  /** 選項太多時（OpenRouter 約 470 個）改成可以打字找的欄位（ai-live-models.md §2 第 3 點）。 */
  modelSearch: '打幾個字就會列出相符的模型，例如 gemini、claude。',
  modelExample: 'google/gemini-3.8-flash',
  /** 存的模型不在讀到的清單上（下架或這把金鑰用不了）：照樣列出來，免得畫面和實際送出的不同。 */
  notListed: (label: string) => `${label}（清單上沒有）`,
  listing: '正在讀這個服務的模型清單與價格…',
  listedOn: (day: string) => `模型清單 ${day} 更新。`,
  listLater: '設好金鑰之後，會讀這個服務能用的模型。',
  /** 選了金鑰但它是空的或樣子不對：不讀清單，說為什麼（實機發現：原本什麼都不寫）。 */
  listBadKey: '這把金鑰是空的或樣子不對，讀不到模型清單；請在上面重新貼上，或選另一把。',
  reasoning: '推理等級',
  reasoningNone: '這個模型不能調推理等級，照服務的預設。',
  test: '測試連線',
  testNote: '讀一次這個服務的模型清單，確認金鑰能用；不產生內容、不花錢。',
  testing: '測試中…',
  /** 成功打勾、換顏色，另跳一個提示：結果常常半秒就出來，同樣的結果再按一次字也不變，只有一行小字看起來像沒反應（合併前實機發現）。 */
  ok: (text: string) => `✓ ${text}`,
  notice: (text: string) => `Essence Cards：${text}`,
  failed: '測試連線沒有完成，請再按一次；一直這樣，請回報給開發者。',
  shared: (names: string) => `這把金鑰也設給了 ${names}；每一家的金鑰不能通用，請確認選對了。`,
  keyFrom: (where: string, name: string, billed: boolean) => `金鑰到 ${where}申請${billed ? '，另外計費' : ''}，和 ${name} 的訂閱無關。`,
};
/**
 * 金鑰到哪裡申請（D-244 第 5 點）：選單寫的是產品名稱，金鑰卻是廠商的 API，和訂閱分開；有訂閱的家長容易以為能直接用。
 * 照代號找（代號不上畫面）；名稱照目錄的寫。OpenRouter 沒有訂閱，不寫。
 */
const KEY_FROM: Partial<Record<string, { where: string; billed: boolean }>> = {
  openai: { where: 'OpenAI 的 API 網站', billed: true },
  anthropic: { where: 'Anthropic 的 API 網站', billed: true },
  google: { where: 'Google 的 AI Studio 網站', billed: false },
};
/** 模型超過這麼多個就不用下拉選單，改成打字找（OpenRouter 約 470 個）。 */
const MENU_LIMIT = 80;
/** 設定檔讀不到（tasks/settings-vault-file.md §3）：設定頁最上面一列。 */
const MISSING = {
  note: '設定檔讀不到：先用這台上次確認的設定。',
  recreate: '重新建立',
};
const TERM = {
  section: '學期',
  semester: '目前學期',
  note: '每年 2/1 自動換成下學期，8/1 換成下一個年級的上學期，也能手動改。',
  unset: '未設定',
};
const TEXTS = {
  section: '備份',
  phone: '備份在電腦上做',
  location: '位置',
  /** 位置下面只放一行短說明，旁邊的 ⓘ 點開才看到三點（使用者 2026-10-29：整段太長）。 */
  note: '預設存在這台電腦，外掛不會上傳。',
  details: [
    '不能選 vault 裡面或連到 vault 的資料夾（備份會被當成卡組讀進來）。',
    '選有雲端同步的資料夾，備份會跟著上傳。',
    '選外接硬碟時，沒接上的那次備份會失敗；成功之前先暫停修改卡組。',
  ],
  change: '變更…',
  useDefault: '用預設位置',
  paste: '貼上資料夾的完整路徑',
  usePasted: '使用這個位置',
  refused: '這個位置不能用：',
  last: '上次備份',
  now: '立即備份',
  open: '打開備份資料夾',
  loading: '準備中…',
  restore: '還原',
  restoreNote: '選一份備份，逐檔比對之後勾選要還原的。',
  restoreNotYet: '還原目前只在 Windows 驗過。',
  restoreOpen: '還原…',
};
const BY: Record<PluginBy | 'restore', string> = { 'new-version': '新版第一次', monthly: '每月', manual: '手動', restore: '還原前' };

/** 這台電腦的當地時間，到分。 */
function local(ms: number): string {
  const date = new Date(ms);
  const two = (n: number): string => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())} ${two(date.getHours())}:${two(date.getMinutes())}`;
}

/** 「上次備份」那一行：時間與結果；失敗時寫是哪一步、哪個檔與原因（D-154）。 */
function describe(status: BackupStatus): string[] {
  const lines: string[] = [];
  if (status.running) lines.push(`正在備份（${BY[status.running]}）…`);
  if (status.failure) lines.push(`${local(status.failure.time)} 失敗（${BY[status.failure.by]}）：${status.failure.step}：${status.failure.message}`);
  if (status.last) lines.push(`${local(status.last.time)} 成功` + (status.failure ? '（之後的備份失敗，暫停修改卡組）' : ''));
  else if (!status.running && !status.failure) lines.push(status.checked ? '還沒有備份' : '確認中…');
  if (status.cleanup.length) lines.push('清理舊備份沒做完，下次備份後再試：' + status.cleanup.join('；'));
  return lines;
}

export interface SettingsHost {
  plugin: Plugin;
  /** 電腦上的備份；還沒載入是 null。 */
  backup: () => BackupWiring | null;
  /** 電腦專用的功能載入失敗的原因。 */
  backupError: () => string | null;
  /** 預覽的開關變了：按鈕與命令立刻跟著，不用重開。 */
  previewChanged: () => void;
  /** 加深提醒的開關變了（tasks/ai-cards-deepen.md §5-2）：重算提醒一區。 */
  deepenChanged?: () => void;
  /** 手機的製卡開關變了（tasks/phone-cards.md §2-1）：命令、圖示跟著，關掉時開著的 AI 製卡視窗關掉。 */
  phoneCardsChanged?: () => void;
  /** 同步的設定（設定檔）。 */
  settings: SettingsStore;
  /** 今天（`YYYY-MM-DD`，清晨 4 點換日）：選學期時記下選的那一天。 */
  today: () => string;
  /** 這台確認過設定檔、現在它不存在（tasks/settings-vault-file.md §3）。 */
  settingsMissing: () => boolean;
  /** 重新建立設定檔：寫出這台上次確認的設定；檔已經回來是 changed、不寫。 */
  recreateSettings: () => Promise<SaveResult | 'changed'>;
  /** 打開還原的視窗（tasks/plugin-restore.md §1）。 */
  openRestore: () => void;
  /** 這次沒有存下：提示並記下（tasks/settings-page.md §2-6）。 */
  saveFailed: (result: Exclude<SaveResult, 'saved'>) => void;
  /** 測試連線在拿金鑰、畫結果時丟出的錯（ai-direct.md §2，L2 第一輪 R6）：交給錯誤紀錄。 */
  aiFailed: (error: unknown) => void;
  /** 模型清單與價格每天更新（D-268）：只在電腦。 */
  live?: LiveModels;
}

/** ⓘ 點開或收起 details；重畫時由呼叫端保留開著沒。 */
function infoToggle(icon: HTMLElement, details: HTMLElement, open: () => boolean, set: (open: boolean) => void): void {
  setIcon(icon, 'info');
  details.toggle(open());
  const toggle = (): void => {
    set(!open());
    details.toggle(open());
    icon.setAttribute('aria-expanded', String(open()));
  };
  icon.addEventListener('click', toggle);
  icon.addEventListener('keydown', event => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); toggle(); } });
}
const infoAttr = (open: boolean): Record<string, string> => ({ role: 'button', tabindex: '0', 'aria-label': '說明', 'aria-expanded': String(open) });

/** 打開手機製卡前的確認（D-226 第 1 點）：按「打開」才是 true；取消、點外面、按 Esc 都是 false，只回答一次。 */
class ConfirmModal extends Modal {
  private answered = false;
  private readonly body: string;
  private readonly yes: string;
  private readonly no: string;
  private readonly done: (yes: boolean) => void;
  constructor(app: App, title: string, body: string, yes: string, no: string, done: (yes: boolean) => void) {
    super(app);
    this.titleEl.setText(title);
    this.body = body;
    this.yes = yes;
    this.no = no;
    this.done = done;
  }
  private answer(yes: boolean): void {
    if (this.answered) return;
    this.answered = true;
    this.done(yes);
  }
  onOpen(): void {
    this.contentEl.createEl('p', { text: this.body });
    const buttons = this.contentEl.createDiv({ cls: 'modal-button-container' });
    buttons.createEl('button', { text: this.no }).addEventListener('click', () => { this.answer(false); this.close(); });
    buttons.createEl('button', { text: this.yes, cls: 'mod-cta' }).addEventListener('click', () => { this.answer(true); this.close(); });
  }
  onClose(): void {
    this.answer(false);
    this.contentEl.empty();
  }
}

class EssenceSettingTab extends PluginSettingTab {
  private readonly host: SettingsHost;
  /** 重畫時保留：ⓘ 點開了沒、選錯位置時的說明、叫不到選資料夾對話框時改用文字欄位。 */
  private expanded = false;
  private retentionOpen = false;
  private problem: string | null = null;
  private typing = false;
  /** 打開備份資料夾失敗的原因。 */
  private opening: string | null = null;
  /** 測試連線：進行中的可以中止（關掉設定頁、停用外掛），結果留到換服務或金鑰、關掉設定頁為止。 */
  private aiClient: ReturnType<typeof cardsClient> | null = null;
  private aiTest: AbortController | null = null;
  private aiResult: { ok: boolean; text: string } | null = null;
  /** 開著設定頁時訂閱模型清單讀完的通知（D-268），關掉就取消。 */
  private unwatch: (() => void) | null = null;
  constructor(app: App, host: SettingsHost) {
    super(app, host.plugin);
    this.host = host;
    host.plugin.register(() => { this.stopTest(); this.unwatch?.(); });
  }

  /** 關掉設定頁：進行中的測試連線中止，結果不留。 */
  hide(): void {
    this.stopTest();
    this.aiResult = null;
    this.unwatch?.();
    this.unwatch = null;
    super.hide();
  }

  private stopTest(): void {
    this.aiTest?.abort();
    this.aiTest = null;
  }

  /** Obsidian 打開這個分頁時呼叫：先用手上的值畫，同時重讀，值不同才重畫（§5）。 */
  display(): void {
    void this.host.settings.reload();
    const live = this.host.live;
    if (live && !this.unwatch) this.unwatch = live.subscribe(() => { this.refresh(); });
    this.draw();
    // 打開設定頁時看要不要重讀模型清單與價格（一天一次）；讀不到跳提示。
    void live?.refresh({ notify: true });
  }

  private draw(): void {
    const { containerEl } = this;
    containerEl.empty();
    if (this.host.settingsMissing()) {
      new Setting(containerEl).setDesc(MISSING.note).addButton(button => button.setButtonText(MISSING.recreate).onClick(() => { void this.recreate(); }));
    }
    this.review(containerEl);
    this.term(containerEl);
    if (!Platform.isDesktopApp) this.cards(containerEl);
    else this.ai(containerEl);
    new Setting(containerEl).setName(TEXTS.section).setHeading();
    if (!Platform.isDesktopApp) {
      new Setting(containerEl).setDesc(TEXTS.phone);
      return;
    }
    const backup = this.host.backup();
    if (!backup) {
      new Setting(containerEl).setDesc(this.host.backupError() ?? TEXTS.loading);
      return;
    }
    this.location(containerEl, backup);
    this.status(containerEl, backup);
    new Setting(containerEl).setName(TEXTS.restore).setDesc(backup.desktop.restorable ? TEXTS.restoreNote : TEXTS.restoreNotYet)
      .addButton(button => button.setButtonText(TEXTS.restoreOpen).setDisabled(!backup.desktop.restorable).onClick(() => { this.host.openRestore(); }));
  }

  /** 存一項；沒存下時提示，畫面回到實際的值。存成功時由 store 的通知重畫。 */
  private async save(change: SettingsChange): Promise<void> {
    const result = await this.host.settings.change(change);
    if (result === 'saved') return;
    this.host.saveFailed(result);
    this.refresh();
  }

  /** 重新建立設定檔（tasks/settings-vault-file.md §3）：寫好之後由 store 的通知重畫；檔已經回來就重讀，那一列跟著消失。 */
  private async recreate(): Promise<void> {
    const result = await this.host.recreateSettings();
    if (result === 'saved') return;
    if (result === 'changed') { await this.host.settings.reload(); return; }
    this.host.saveFailed(result);
    this.refresh();
  }

  /** 存過才有恢復預設（D-149 第 7 點）。 */
  private resetButton(row: Setting, key: Exclude<SettingsKey, 'semester'>): void {
    if (!this.host.settings.saved().includes(key)) return;
    row.addExtraButton(button => button.setIcon('rotate-ccw').setTooltip(REVIEW.reset).onClick(() => { void this.save({ key, value: null }); }));
  }

  private review(containerEl: HTMLElement): void {
    const { settings, examCountdown } = this.host.settings.value();
    new Setting(containerEl).setName(REVIEW.section).setHeading();
    const cap = new Setting(containerEl).setName(REVIEW.cap).setDesc(REVIEW.capNote).addDropdown(dropdown => {
      for (const minutes of CAP_MINUTES) dropdown.addOption(String(minutes), `${String(minutes)} 分鐘`);
      dropdown.setValue(String(settings.capMinutes)).onChange(value => { void this.save({ key: 'capMinutes', value: Number(value) }); });
    });
    this.resetButton(cap, 'capMinutes');
    const retention = new Setting(containerEl).setName(REVIEW.retention).addDropdown(dropdown => {
      for (const rate of RETENTIONS) dropdown.addOption(String(rate), `${String(Math.round(rate * 100))}%`);
      dropdown.setValue(String(settings.retention)).onChange(value => { void this.save({ key: 'retention', value: Number(value) }); });
    });
    const icon = retention.nameEl.createSpan({ cls: 'essence-cards-backup-info clickable-icon', attr: infoAttr(this.retentionOpen) });
    const details = retention.descEl.createEl('ul', { cls: 'essence-cards-backup-details' });
    for (const text of REVIEW.retentionInfo) details.createEl('li', { text });
    infoToggle(icon, details, () => this.retentionOpen, open => { this.retentionOpen = open; });
    this.resetButton(retention, 'retention');
    const countdown = new Setting(containerEl).setName(REVIEW.countdown).setDesc(REVIEW.countdownNote).addToggle(toggle => toggle.setValue(examCountdown).onChange(on => { void this.save({ key: 'examCountdown', value: on }); }));
    this.resetButton(countdown, 'examCountdown');
    new Setting(containerEl).setName(REVIEW.button).setDesc(REVIEW.buttonNote).addToggle(toggle => toggle.setValue(previewButton.get(this.app)).onChange(on => {
      previewButton.set(this.app, on);
      this.host.previewChanged();
    }));
    new Setting(containerEl).setName(REVIEW.reveal).setDesc(REVIEW.revealNote).addToggle(toggle => toggle.setValue(previewReveal.get(this.app)).onChange(on => {
      previewReveal.set(this.app, on);
    }));
    // 預覽的回饋（tasks/card-feedback.md §3-4）：下一次打開預覽才算，已經開著的不跟著變。
    new Setting(containerEl).setName(REVIEW.feedback).setDesc(REVIEW.feedbackNote).addToggle(toggle => toggle.setValue(previewFeedback.get(this.app)).onChange(on => {
      previewFeedback.set(this.app, on);
    }));
    new Setting(containerEl).setName(REVIEW.quiz).setDesc(REVIEW.quizNote).addToggle(toggle => toggle.setValue(quizMark.get(this.app)).onChange(on => {
      quizMark.set(this.app, on);
    }));
    // 加深只在電腦（D-134）：關掉不取消正在做的、不刪引言框，再打開時保留每篇的「這次不用」（D-194 第 9 點）。
    if (Platform.isDesktopApp) new Setting(containerEl).setName(REVIEW.deepen).setDesc(REVIEW.deepenNote).addToggle(toggle => toggle.setValue(!deepenRemindOff.get(this.app)).onChange(on => {
      deepenRemindOff.set(this.app, !on);
      this.host.deepenChanged?.();
    }));
  }

  /** 手機的「AI 製卡」一區（D-226 第 1 點）：打開先跳確認視窗，取消就維持關；關掉不用問。 */
  private cards(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(CARDS.section).setHeading();
    new Setting(containerEl).setName(CARDS.phone).setDesc(CARDS.phoneNote).addToggle(toggle => toggle.setValue(phoneCards.get(this.app)).onChange(on => {
      if (!on) {
        phoneCards.set(this.app, false);
        this.host.phoneCardsChanged?.();
        return;
      }
      // 確認之前不存：視窗被關掉或按取消，開關回到關。按了「打開」不再 setValue：Obsidian 的 setValue 會再叫一次 onChange，又跳一次確認。
      new ConfirmModal(this.app, CARDS.confirmTitle, CARDS.confirm, CARDS.yes, CARDS.no, yes => {
        if (!yes) { toggle.setValue(false); return; }
        phoneCards.set(this.app, true);
        this.host.phoneCardsChanged?.();
      }).open();
    }));
  }

  /**
   * 電腦的「AI 連線」一區（ai-direct.md §2）：服務、金鑰（Obsidian 的 SecretComponent，只存名稱）、模型、推理等級、測試連線。
   * 每次改都從這台裝置重讀再存，不用畫的時候的舊值；換服務或金鑰時結果清掉。
   */
  private ai(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(AI.section).setHeading();
    if (!requireApiVersion('1.11.4')) {
      new Setting(containerEl).setDesc(AI.update);
      return;
    }
    const live = this.host.live;
    const client = live?.client() ?? (this.aiClient ??= cardsClient());
    const providers = client.providers();
    const current = (): Connection => readConnection(aiConnection.get(this.app), providers);
    const update = (change: (connection: Connection) => Connection): void => { aiConnection.set(this.app, change(current())); };
    const connection = current();
    const provider = providers.find(item => item.id === connection.provider);
    if (!provider) return;
    new Setting(containerEl).setName(AI.provider).addDropdown(dropdown => {
      for (const choice of providerChoices(providers)) dropdown.addOption(choice.id, choice.label);
      dropdown.setValue(provider.id).onChange(id => {
        update(saved => ({ ...saved, provider: id }));
        this.stopTest();
        this.aiResult = null;
        this.draw();
        void live?.refresh({ notify: true });
      });
    });
    const keyRow = new Setting(containerEl).setName(AI.key).setDesc(AI.keyNote).addComponent(el => new SecretComponent(this.app, el)
      .setValue(connection.secrets[provider.id] ?? '')
      .onChange(id => {
        update(saved => withSecret(saved, provider.id, id));
        this.stopTest();
        this.aiResult = null;
        this.refresh();
        // 換了金鑰：這把能用的模型可能不同，馬上重讀。
        void live?.refresh({ force: true, notify: true });
      }));
    const from = KEY_FROM[provider.id];
    if (from) keyRow.descEl.createDiv({ text: AI.keyFrom(from.where, providerName(provider), from.billed) });
    const shared = sharedWith(connection).map(id => providers.find(item => item.id === id)).filter(item => item !== undefined).map(providerName);
    if (shared.length) keyRow.descEl.createDiv({ text: AI.shared(shared.join('、')), cls: 'essence-cards-backup-problem' });
    const chosen = modelOf(connection, provider);
    this.modelRow(containerEl, provider, chosen, id => { update(saved => ({ ...saved, models: { ...saved.models, [provider.id]: id.trim() } })); });
    const canReason = reasoningAvailable(provider, chosen);
    const reasoningRow = new Setting(containerEl).setName(AI.reasoning).addDropdown(dropdown => {
      for (const choice of REASONING_CHOICES) dropdown.addOption(choice.value, choice.label);
      dropdown.setValue(canReason ? connection.reasoning : 'default').setDisabled(!canReason).onChange(value => {
        const reasoning = REASONING_CHOICES.find(choice => choice.value === value)?.value ?? 'default';
        update(saved => ({ ...saved, reasoning }));
      });
    });
    if (!canReason) reasoningRow.setDesc(AI.reasoningNone);
    const test = new Setting(containerEl).setName(AI.test).setDesc(AI.testNote);
    if (this.aiTest) test.descEl.createDiv({ text: AI.testing });
    else if (this.aiResult) test.descEl.createDiv({ text: this.aiResult.ok ? AI.ok(this.aiResult.text) : this.aiResult.text, cls: this.aiResult.ok ? 'essence-cards-ai-ok' : 'essence-cards-backup-problem' });
    test.addButton(button => button.setButtonText(AI.test).setDisabled(this.aiTest !== null).onClick(() => { void this.runTest(client); }));
  }

  /**
   * 模型那一列（D-268，ai-live-models.md §2 第 2、3 點）：有讀到這把金鑰能用的模型就照它列，沒讀過照外掛內建的；
   * 選項太多（OpenRouter）或沒有選項時改成打字的欄位，附上讀到的模型讓家長找。下面寫清單哪一天更新、正在讀，或讀不到的原因。
   * 選模型會改到推理等級能不能調，所以選了就重畫。
   */
  private modelRow(containerEl: HTMLElement, provider: ProviderSpec, chosen: string, save: (id: string) => void): void {
    const live = this.host.live;
    const listed = live?.listed(provider.id) ?? null;
    const models = modelChoices(provider, listed);
    const row = new Setting(containerEl).setName(AI.model);
    if (models.length && models.length <= MENU_LIMIT) {
      if (!models.some(choice => choice.id === chosen) && chosen) {
        models.push({ id: chosen, label: AI.notListed(provider.models.find(model => model.id === chosen)?.label ?? chosen) });
      }
      row.addDropdown(dropdown => {
        for (const choice of models) dropdown.addOption(choice.id, choice.label);
        dropdown.setValue(chosen).onChange(id => { save(id); this.refresh(); });
      });
    } else {
      row.setDesc(models.length ? AI.modelSearch : AI.modelFree);
      const listId = `essence-cards-models-${provider.id}`;
      row.addText(text => {
        text.setPlaceholder(AI.modelExample).setValue(chosen).onChange(save);
        // 打完離開欄位才重畫（推理等級照新的模型），打字時不重畫，免得失焦（L2 第二輪 N2）。
        text.inputEl.addEventListener('change', () => { this.refresh(); });
        if (models.length) text.inputEl.setAttribute('list', listId);
      });
      if (models.length) {
        const options = row.controlEl.createEl('datalist', { attr: { id: listId } });
        for (const choice of models) options.createEl('option', { attr: { value: choice.id }, text: choice.label === choice.id ? '' : choice.label });
      }
    }
    if (!live) return;
    const status = live.status(provider.id);
    const secret = readConnection(aiConnection.get(this.app), [provider]).secrets[provider.id];
    if (status.busy) row.descEl.createDiv({ text: AI.listing });
    else if (status.listProblem) row.descEl.createDiv({ text: status.listProblem, cls: 'essence-cards-backup-problem' });
    else if (status.listDay) row.descEl.createDiv({ text: AI.listedOn(status.listDay) });
    else if (!secret) row.descEl.createDiv({ text: AI.listLater });
    else if (!this.keyUsable()) row.descEl.createDiv({ text: AI.listBadKey, cls: 'essence-cards-backup-problem' });
    if (!status.busy && status.marketProblem) row.descEl.createDiv({ text: status.marketProblem, cls: 'essence-cards-backup-problem' });
  }

  /** 現在選的金鑰能不能拿來讀清單；拿金鑰丟錯當成能用（不在這裡多寫一句，測試連線會說）。 */
  private keyUsable(): boolean {
    try {
      if (!requireApiVersion('1.11.4')) return true;
      return keyOf(readConnection(aiConnection.get(this.app), this.host.live?.client().providers() ?? []), id => this.app.secretStorage.getSecret(id)).ok;
    } catch {
      return true;
    }
  }

  /**
   * 按「測試連線」：金鑰這時才向 SecretStorage 拿，交給套件後不留；中止了（關掉設定頁、停用外掛、換服務）就不畫結果。
   * 拿金鑰或重畫丟出錯時（L2 第一輪 R6），按鈕回來、寫一句，錯誤交給錯誤紀錄；不讓它停在「測試中…」。
   */
  private async runTest(client: ReturnType<typeof cardsClient>): Promise<void> {
    this.stopTest();
    const controller = this.aiTest = new AbortController();
    try {
      const connection = readConnection(aiConnection.get(this.app), client.providers());
      const key: KeyLookup = requireApiVersion('1.11.4') ? keyOf(connection, id => this.app.secretStorage.getSecret(id)) : { ok: false, why: 'unset' };
      this.aiResult = null;
      this.refresh();
      const result = await testConnection(client, { provider: connection.provider, key, signal: controller.signal });
      if (this.aiTest !== controller) return;
      this.aiTest = null;
      this.aiResult = { ok: result.ok, text: result.text };
      new Notice(AI.notice(result.text));
      this.refresh();
      // 連得上：順便重讀模型清單與價格（之前讀不到時，這就是再試一次的按鈕）。
      if (result.ok) void this.host.live?.refresh({ force: true, notify: true });
    } catch (error) {
      // 先讓按鈕回來，再交給錯誤紀錄（D-155）：記錄本身出錯也不會停在「測試中…」（L2 第二輪 S1）。已經被換掉或中止的這一次不畫。
      const current = this.aiTest === controller;
      if (current) {
        this.aiTest = null;
        this.aiResult = { ok: false, text: AI.failed };
        new Notice(AI.notice(AI.failed));
      }
      try {
        this.host.aiFailed(error);
      } finally {
        if (current) this.refresh();
      }
    }
  }

  private term(containerEl: HTMLElement): void {
    new Setting(containerEl).setName(TERM.section).setHeading();
    new Setting(containerEl).setName(TERM.semester).setDesc(TERM.note).addDropdown(dropdown => {
      dropdown.addOption('', TERM.unset);
      for (const semester of SEMESTERS) dropdown.addOption(semester, semester);
      dropdown.setValue(this.host.settings.semester() ?? '').onChange(value => {
        void this.save({ key: 'semester', value: value ? { value, setOn: this.host.today() } : null });
      });
    });
  }

  /** 備份或設定變了：設定頁開著時重畫。 */
  refresh(): void {
    if (this.containerEl.isShown()) this.draw();
  }

  private location(containerEl: HTMLElement, backup: BackupWiring): void {
    const custom = backup.custom();
    const row = new Setting(containerEl).setName(TEXTS.location);
    row.settingEl.addClass('essence-cards-backup-location');
    row.descEl.createDiv({ text: custom ?? backup.desktop.defaultFolder, cls: 'essence-cards-backup-path' });
    const note = row.descEl.createDiv({ cls: 'essence-cards-backup-note' });
    note.createSpan({ text: TEXTS.note });
    const info = note.createSpan({ cls: 'essence-cards-backup-info clickable-icon', attr: infoAttr(this.expanded) });
    const details = row.descEl.createEl('ul', { cls: 'essence-cards-backup-details' });
    for (const text of TEXTS.details) details.createEl('li', { text });
    infoToggle(info, details, () => this.expanded, open => { this.expanded = open; });
    if (this.problem) row.descEl.createDiv({ text: TEXTS.refused + this.problem, cls: 'essence-cards-backup-problem' });

    if (this.typing) {
      let pasted = '';
      row.addText(text => text.setPlaceholder(TEXTS.paste).onChange(value => { pasted = value.trim(); }));
      row.addButton(button => button.setButtonText(TEXTS.usePasted).onClick(() => { void this.use(backup, pasted); }));
    } else {
      row.addButton(button => button.setButtonText(TEXTS.change).onClick(() => { void this.choose(backup); }));
    }
    row.addButton(button => button.setButtonText(TEXTS.useDefault).setDisabled(custom === null).onClick(() => {
      backup.setFolder(null);
      this.problem = null;
      this.draw();
    }));
  }

  /** 系統的選資料夾對話框（§1-1）；叫不到就改成文字欄位貼路徑。 */
  private async choose(backup: BackupWiring): Promise<void> {
    let chosen: string | null;
    try { chosen = await backup.desktop.choose(backup.custom() ?? backup.desktop.defaultFolder); } catch {
      this.typing = true;
      this.draw();
      return;
    }
    if (chosen !== null) await this.use(backup, chosen);
  }

  /** 選了不能用的位置：當場說明原因，不換位置（§1-5）；可以用就記下實際路徑，位置那一列顯示的是它。 */
  private async use(backup: BackupWiring, folder: string): Promise<void> {
    if (!folder) return;
    this.problem = await backup.useFolder(folder);
    if (!this.problem) this.typing = false;
    this.draw();
  }

  private status(containerEl: HTMLElement, backup: BackupWiring): void {
    const status = backup.runner.status();
    const row = new Setting(containerEl).setName(TEXTS.last);
    row.settingEl.addClass('essence-cards-backup-status');
    for (const line of describe(status)) row.descEl.createDiv({ text: line });
    if (status.failure) row.descEl.firstElementChild?.addClass('essence-cards-backup-problem');
    if (this.opening) row.descEl.createDiv({ text: '打不開備份資料夾：' + this.opening, cls: 'essence-cards-backup-problem' });
    row.addButton((button: ButtonComponent) => button.setButtonText(TEXTS.now).setCta().setDisabled(status.running !== null).onClick(() => {
      void backup.runner.backup();
    }));
    row.addButton(button => button.setButtonText(TEXTS.open).onClick(() => {
      void backup.desktop.open(backup.custom() ?? backup.desktop.defaultFolder).then(error => { this.opening = error; this.draw(); });
    }));
  }
}

/** 接上設定分頁；交回備份狀態變了時重畫的函式。 */
export function wireSettings(host: SettingsHost): { refresh: () => void } {
  const tab = new EssenceSettingTab(host.plugin.app, host);
  host.plugin.addSettingTab(tab);
  return { refresh: () => { tab.refresh(); } };
}
