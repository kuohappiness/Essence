import { TFile, TFolder, type App, type Plugin } from 'obsidian';
import { createFolderGuard, type FolderGuard } from './folder-guard.ts';

// 把系統資料夾的防呆（folder-guard.ts）接上 Obsidian（tasks/system-folder-guard.md §1、§2）。

/** 這台看過原位有檔的系統資料夾（§2-1）：saveLocalStorage，不隨 vault 同步。 */
const SEEN_KEY = 'essence-cards-system-folders';

/**
 * 合併時丟掉兩邊一樣的那一份，照使用者在 Obsidian 設定的刪除方式（L2 R1-9）。設定是系統回收筒（預設）時用 adapter.trashSystem，
 * 丟不進去就改放 vault 的 .trash（adapter.trashLocal，同 vault.trash），不跳通知；fileManager.trashFile 這時只跳通知、回 false，不丟例外
 * （Obsidian 1.15.1；2026-12-17 Windows 實機：vault 在 iCloud 資料夾裡，32 個檔都丟不掉，合併卻說成功）。
 * 最後看磁碟上還在就丟例外，由合併算成沒能合併、記錯誤。
 */
/**
 * Obsidian 實際用的刪除方式：fileManager.getTrashOption 會把系統回收筒用不了的平台（Android）換成 vault 的 .trash（L2 第四輪 P2）；
 * 沒有這個方法的版本退回讀設定。兩個都不是公開的 API。
 */
function trashOption(app: App): unknown {
  const manager = app.fileManager as App['fileManager'] & { getTrashOption?: () => unknown };
  if (typeof manager.getTrashOption === 'function') return manager.getTrashOption();
  return (app.vault as App['vault'] & { getConfig?: (key: string) => unknown }).getConfig?.('trashOption');
}

export async function trashRecord(app: App, file: TFile, memo: { system: boolean } = { system: true }): Promise<void> {
  const { path } = file;
  const { adapter } = app.vault;
  const option = trashOption(app);
  if (option === 'local' || option === 'none') await app.fileManager.trashFile(file);
  // 系統回收筒丟不進去一次，這次開著 Obsidian 的期間就直接放 .trash：iCloud 資料夾每個檔要等 1～3 秒才失敗，
  // 32 個檔超過合併的時限（2026-12-17 Windows 實機）。
  else if (!(memo.system && await adapter.trashSystem(path))) {
    await adapter.trashLocal(path);
    // 放得進 .trash 才算是系統回收筒的問題：檔被鎖住、不見了不關掉系統回收筒（L2 第五輪 P3-1）。
    memo.system = false;
  }
  if (await adapter.exists(path)) throw Error('丟不進垃圾桶：' + path);
}

/**
 * 在 onload 裡呼叫：rename 的監聽要比 state 的監看先註冊，同一批的通知才擋得住（§1-8）。layout ready 之後再呼叫 check()：
 * 之前 vault 的清單還不完整。
 */
export function wireFolderGuard(plugin: Plugin, options: {
  notify: (message: string) => void;
  fail: (error: unknown) => void;
  /**
   * 電腦版刪空資料夾的方法（src/desktop 的 removeEmptyFolder）：Windows 版的 adapter.rmdir(path, false) 對資料夾回 EISDIR
   * （2026-11-07 實機 W2），遞迴的那一種又會刪到最後一次確認之後才同步進來的內容（Codex L2 F2）。沒給時用 adapter 的非遞迴版。
   */
  removeEmpty?: (path: string) => Promise<void>;
}): FolderGuard {
  const { app } = plugin;
  const { vault } = app;
  /** 系統回收筒這次開著 Obsidian 的期間還能不能用（trashRecord）。 */
  const trashMemo = { system: true };
  const empty = async (path: string): Promise<boolean> => { const { files, folders } = await vault.adapter.list(path); return !files.length && !folders.length; };
  const guard = createFolderGuard({
    files: () => vault.getFiles().map(file => file.path),
    known(path) {
      const found = vault.getAbstractFileByPath(path);
      return found instanceof TFolder ? 'folder' : found instanceof TFile ? 'file' : null;
    },
    // Obsidian 在 vault 裡改名、搬動時改的是同一個 TFolder 的 path；Obsidian 以外搬動、刪掉時拿掉舊的、建新的（Codex L2 第四輪）。
    folder(path) {
      const found = vault.getAbstractFileByPath(path);
      return found instanceof TFolder ? found : null;
    },
    // 還在清單裡、而且那個位置就是它本身：拿掉之後同一個位置再建的是另一個物件。
    where: folder => folder instanceof TFolder && vault.getAbstractFileByPath(folder.path) === folder ? folder.path : null,
    // 清單裡它底下的每一項磁碟上都在（第五輪）：磁碟上剛同步來、清單還沒有的不算對不上。讀不到就是對不上。名字照 NFC 比：
    // Mac、iCloud 的檔名可能是分解的寫法，同一個名字不能因此算成對不上、讓每一次搬回都放棄。
    async intact(folder) {
      if (!(folder instanceof TFolder)) return false;
      try {
        const { files, folders } = await vault.adapter.list(folder.path);
        const names = new Set([...files, ...folders].map(path => path.slice(path.lastIndexOf('/') + 1).normalize('NFC')));
        return folder.children.every(child => names.has(child.name.normalize('NFC')));
      } catch { return false; }
    },
    exists: path => vault.adapter.exists(path),
    empty,
    // 只用非遞迴的刪除：有東西就失敗，不會刪到內容。
    rmdir: options.removeEmpty ?? (path => vault.adapter.rmdir(path, false)),
    async move(folder, to) {
      if (!(folder instanceof TFolder)) throw Error('不是資料夾：' + to);
      await app.fileManager.renameFile(folder, to);
    },
    // 合併（tasks/moved-records.md §3）：一個檔一個檔搬，連結跟著改；目的地的上一層沒有就先建。
    async moveFile(path, to) {
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) throw Error('不是檔案：' + path);
      // 一層一層建（L2 R2-6，同 files.ts 的 makeParents）。同時被別人建好了、或磁碟上已經有（iCloud 留下的空資料夾，Obsidian 還沒掃到；
      // L2 R1-5，同 files.ts 的 createFolder）不算失敗。
      const parts = to.split('/').slice(0, -1);
      for (let i = 1; i <= parts.length; i++) {
        const up = parts.slice(0, i).join('/');
        if (vault.getAbstractFileByPath(up)) continue;
        try { await vault.createFolder(up); } catch (error) {
          if (!(vault.getAbstractFileByPath(up) instanceof TFolder) && (await vault.adapter.stat(up).catch(() => null))?.type !== 'folder') throw error;
        }
      }
      await app.fileManager.renameFile(file, to);
    },
    async bytes(path) {
      try { return new Uint8Array(await vault.adapter.readBinary(path)); } catch { return null; }
    },
    async trash(path) {
      const file = vault.getAbstractFileByPath(path);
      if (!(file instanceof TFile)) throw Error('不是檔案：' + path);
      await trashRecord(app, file, trashMemo);
    },
    notify: options.notify,
    fail: options.fail,
    load() {
      const saved: unknown = app.loadLocalStorage(SEEN_KEY);
      return Array.isArray(saved) ? saved.filter((each): each is string => typeof each === 'string') : [];
    },
    save(folders) { app.saveLocalStorage(SEEN_KEY, folders); },
    sleep: ms => new Promise(resolve => { window.setTimeout(resolve, ms); }),
    now: () => Date.now(),
    defer(run) { window.setTimeout(run, 0); },
    later(ms, run) {
      const id = window.setTimeout(run, ms);
      return () => { window.clearTimeout(id); };
    },
  });
  plugin.register(() => { guard.close(); });
  // 監看不了時防呆就不作用。不另外記：state 的監看用同一個 vault.on，layout ready 時會失敗、記一行 init（tasks/error-log.md §2-3），同一個原因不記兩次。
  try {
    plugin.registerEvent(vault.on('rename', (entry, oldPath) => {
      // 事件帶來的資料夾本身直接交給防呆（第五輪），不在之後照路徑重找。
      if (entry instanceof TFolder) guard.renamed(entry.path, oldPath, true, entry);
      else guard.renamed(entry.path, oldPath, false);
      guard.changed();
    }));
    plugin.registerEvent(vault.on('create', () => { guard.changed(); }));
    plugin.registerEvent(vault.on('delete', () => { guard.changed(); }));
  } catch { /* 見上面 */ }
  return guard;
}
