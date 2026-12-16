import { MarkdownView, type App } from 'obsidian';
import { applyText } from './save.ts';

// 外掛直接改了磁碟上的卡組之後，開著那一篇的分頁跟上磁碟（tasks/moved-records.md §6）。
// Obsidian 以外改過、搬過的筆記，開著的分頁可能還留著舊的字（閱讀模式的隱藏編輯器不跟著重讀，Windows 實機 2026-11-16、11-18）；之後它一存檔，
// 舊的字就把外掛剛寫的蓋掉（2026-12-16 重做社會卡：啟用 3 秒後被存回「草稿」，畫面沒有提醒）。寫完就讓它們和磁碟一致，它們再存也是新的字。

const lf = (text: string): string => text.replace(/\r\n?/g, '\n');

/**
 * written：這次寫過的檔 → 寫之前的全文（不知道是 null）。閱讀模式的分頁和磁碟不同就換成磁碟的字（閱讀模式沒有家長打的字）；
 * 編輯模式的分頁只有還是寫之前那一版時才跟上（經編輯器的交易，游標與 Undo 照常），有家長之後打的字就不動。不會 reject，錯誤交給 onError。
 */
export async function followDisk(app: App, written: ReadonlyMap<string, string | null>, onError: (error: unknown) => void): Promise<void> {
  for (const leaf of app.workspace.getLeavesOfType('markdown')) {
    const view = leaf.view;
    if (!(view instanceof MarkdownView) || !view.file || !written.has(view.file.path)) continue;
    try {
      const disk = lf(await app.vault.read(view.file));
      const data = lf(view.getViewData());
      if (data === disk) continue;
      if (view.getMode() === 'source') {
        const before = written.get(view.file.path);
        if (before === null || before === undefined || data !== lf(before)) continue;
        applyText(view.editor, view.editor.getValue(), disk);
      } else view.setViewData(disk, false);
    } catch (error) { onError(error); }
  }
}
