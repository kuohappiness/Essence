import { MarkdownView, type App } from 'obsidian';

/** 編輯器一律用 \n，檔案可能是 \r\n：換行不同不算不一樣。 */
const sameText = (a: string, b: string): boolean => a.replace(/\r\n?/g, '\n') === b.replace(/\r\n?/g, '\n');

/**
 * Obsidian 沒收到外部修改的通知時（Windows 的 iCloud Drive，2026-12-16 國語 L10 由 Claude 從外面改；雲端 Obsidian 1.15.1 停掉檔案監看重現），
 * 開著這一篇的分頁連同 view.data 都停在舊的字：編輯模式按「啟用」或「加入」一直說「還沒存進去」；閱讀模式啟用之後切回編輯模式一打字，
 * Obsidian 把舊的字存回去，狀態變回草稿，外面加的內容也不見（tasks/moved-records.md §6）。
 *
 * 這裡把開著 path、內容和磁碟不同、又沒有沒存修改的分頁照磁碟重讀（TextFileView.onLoadFile，公開 API）。編輯模式的編輯器和 view.data
 * 不同就是家長打了還沒存的字：不重讀、回傳 true，讓呼叫的地方照舊說「還沒存進去」。閱讀模式的隱藏編輯器不算（它本來就不跟著重讀，
 * Obsidian 也不從它存檔；切回編輯模式時才從 view.data 載入）。
 */
async function reloadStale(app: App, path: string, disk: string): Promise<boolean> {
  let unsaved = false;
  for (const leaf of app.workspace.getLeavesOfType('markdown')) {
    const view = leaf.view;
    if (!(view instanceof MarkdownView) || view.file?.path !== path) continue;
    const source = view.getMode() === 'source';
    if (source && sameText(view.editor.getValue(), disk)) continue;
    if (sameText(view.data, disk)) continue;
    if (source && !sameText(view.editor.getValue(), view.data)) { unsaved = true; continue; }
    await view.onLoadFile(view.file);
  }
  return unsaved;
}

/** 讀磁碟上 path 的原文，順便重讀停在舊字的分頁（reloadStale）。檔不見了是 null。 */
export async function readAndReload(app: App, path: string): Promise<{ disk: string; unsaved: boolean } | null> {
  const file = app.vault.getFileByPath(path);
  if (!file) return null;
  const disk = await app.vault.read(file);
  return { disk, unsaved: await reloadStale(app, path, disk) };
}
