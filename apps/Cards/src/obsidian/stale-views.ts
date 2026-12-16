import { MarkdownView, type App, type TFile } from 'obsidian';

/** 編輯器一律用 \n，檔案可能是 \r\n：換行不同不算不一樣。 */
const sameText = (a: string, b: string): boolean => a.replace(/\r\n?/g, '\n') === b.replace(/\r\n?/g, '\n');

/**
 * 分頁有沒有還沒存完的字：Obsidian 1.15.1 的 `dirty`（打字後到存好之前）與 `saving`（正在寫）。兩個都沒公開；
 * 不是 boolean（Obsidian 改了）就不知道，回 null，呼叫的地方保守不重讀。不能拿編輯器和 view.data 比：打字 10 ms 後 data 就跟上編輯器（L2 R1）。
 */
function busy(view: MarkdownView): boolean | null {
  const { dirty, saving, lastSavedData } = view as unknown as { dirty?: unknown; saving?: unknown; lastSavedData?: unknown };
  if (typeof dirty !== 'boolean' || typeof saving !== 'boolean' || typeof lastSavedData !== 'string') return null;
  // Obsidian 自動存檔失敗時把 lastSavedData 還原成舊字、dirty 變回 false，view.data 卻是家長打的字（L2 S1）：data 和上次存的不同就是還沒存的字。
  return dirty || saving || !sameText(view.data, lastSavedData);
}

const viewsOf = (app: App, path: string): MarkdownView[] =>
  app.workspace.getLeavesOfType('markdown').flatMap(leaf => leaf.view instanceof MarkdownView && leaf.view.file?.path === path ? [leaf.view] : []);

/**
 * Obsidian 沒收到外部修改的通知時（Windows 的 iCloud Drive，2026-12-16 國語 L10 由 Claude 從外面改；雲端 Obsidian 1.15.1 停掉檔案監看重現），
 * 開著這一篇的分頁連同 view.data 都停在舊的字：編輯模式按「啟用」或「加入」一直說「還沒存進去」；閱讀模式啟用之後切回編輯模式一打字，
 * Obsidian 把舊的字存回去，狀態變回草稿，外面加的內容也不見（tasks/moved-records.md §6）。
 *
 * 這裡把開著 path、內容和磁碟不同、又沒有還沒存完的字的分頁照磁碟重讀（TextFileView.onLoadFile，公開 API；它不存檔，重讀後也不算有沒存的字）。
 * 編輯模式有還沒存完、又和磁碟不同的字：整篇都不重讀，回傳 true，讓呼叫的地方照舊說「還沒存進去」。重讀會清掉復原紀錄，捲動與游標照原本的還原。
 */
async function reloadStale(app: App, path: string, disk: string): Promise<boolean> {
  const stale: MarkdownView[] = [];
  for (const view of viewsOf(app, path)) {
    // view.data 和磁碟一樣：Obsidian 跟得上（編輯模式的編輯器不同就是還沒存的字，交給呼叫的地方照舊判斷）。
    if (sameText(view.data, disk)) continue;
    const now = busy(view);
    if (now === null) continue;
    if (now) {
      if (view.getMode() === 'source' && !sameText(view.editor.getValue(), disk)) return true;
      continue;
    }
    stale.push(view);
  }
  for (const view of stale) {
    // 等前一個重讀的期間分頁可能換了別篇、或打了字：每次都再確認。
    if (view.file?.path !== path || busy(view) !== false) continue;
    // 閱讀模式的 getEphemeralState 沒有捲動（L2 T4）：另外記。
    const place = view.getEphemeralState(), preview = view.getMode() === 'preview' ? view.previewMode.getScroll() : null;
    await view.onLoadFile(view.file);
    // 重讀途中換了別篇：Obsidian 讀完不再確認檔案，分頁可能裝著這一篇的字（L2 S4）。照現在那一篇再讀一次。
    const now = view.file as TFile | null;
    if (now && now.path !== path) await view.onLoadFile(now);
    else { view.setEphemeralState(place); if (preview !== null) view.previewMode.applyScroll(preview); }
  }
  return false;
}

/** 讀磁碟上 path 的原文，順便重讀停在舊字的分頁（reloadStale）。檔不見了是 null。 */
export async function readAndReload(app: App, path: string): Promise<{ disk: string; unsaved: boolean } | null> {
  const file = app.vault.getFileByPath(path);
  if (!file) return null;
  const disk = await app.vault.read(file);
  return { disk, unsaved: await reloadStale(app, path, disk) };
}

/** 寫入前後順便重讀（不是寫入本身）：失敗只記錯誤紀錄，不改寫入與結果（L2 R3、S6）。 */
export async function reloadQuietly(app: App, paths: Iterable<string>, onError: (error: unknown) => void): Promise<void> {
  for (const path of new Set(paths)) {
    try { await readAndReload(app, path); } catch (error) { onError(error); }
  }
}

/** 開著的分頁的檔案路徑（去重）。 */
export const openPaths = (app: App): string[] =>
  [...new Set(app.workspace.getLeavesOfType('markdown').flatMap(leaf => leaf.view instanceof MarkdownView && leaf.view.file ? [leaf.view.file.path] : []))];

/**
 * 存檔按鈕前的重讀：最多等 ms 毫秒。讀完或讀不到（記錯誤紀錄，照舊存，L2 S5）回 true；逾時回 false，不存：照舊存可能把外面改的內容蓋掉（L2 T2）。
 * 逾時之後原本的讀取照樣跑完、照樣重讀停在舊字的分頁，有還沒存完的字照樣不動。
 */
export function reloadWithin(app: App, path: string, ms: number, onError: (error: unknown) => void): Promise<boolean> {
  return new Promise(resolve => {
    const timer = window.setTimeout(() => { resolve(false); }, ms);
    readAndReload(app, path).catch(onError).finally(() => { window.clearTimeout(timer); resolve(true); });
  });
}
