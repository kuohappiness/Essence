# 升正式版的步驟

> 狀態：✅ 已確認（使用者 2026-12-17 同意「升版改成只同意一次」）：取代「照 [0.4.0 第五項](../../../history/apps/Cards/docs/tasks/release-0.4.0.md#第五項升正式版)九步」，0.7.1 起照這份做。

每一版的任務說明（`tasks/release-<版號>.md`）只寫這一版的內容、測試與〈結果〉，升版本身照這份。安裝的條件照 [D-149](../../../docs/decisions.md#d-149-更新與相容版本紀錄讀取閘門與正式安裝)，擋法都在程式裡（`tools/install.ts`、`tools/update-vault.ts`），這裡不重寫。

## 為什麼這樣改（和照舊比）

0.7.0 照舊流程的卡點：雲端 session 推 tag 被擋，要在使用者的電腦另外打；`update-vault --install` 只記得最後一次 `--check` 的 vault，第二個 vault 要重跑一次檢查（三段檢查約數分鐘）；兩個 vault 各自下指令、各自讀換版；使用者要說兩次同意。改成下面的做法後，使用者只同意一次，電腦上的工作一個指令一步，tag 由 GitHub 打。

## 使用者要做的

1. 看發版 PR 的說明（更新說明、考前提醒、正式 vault 在用嗎），**同意一次**。
2. 電腦開著（讓 Claude 在上面跑）；iPhone 等同步後把 Obsidian 完全關掉再開。

只有 `--check` 列出「要先問使用者」的事（考前 7 天內或考試期間、發布前比較的基線缺失或比不了），或差異對不到更新說明時，Claude 才再問一次。

## Claude 的步驟

| 步 | 做什麼 | 在哪裡 |
|---|---|---|
| 1 | 核對：這一版的測試都過；記下**待測 commit**（測過的那個 commit）。版號檔（`package.json`、`package-lock.json` 兩處、`manifest.json`）要在凍結前就合併，待測 commit 已含新版號 | 雲端 |
| 2 | 開**發版 PR**：只加 `apps/Cards/release/v<版號>.txt`（格式見下）與文件，不改外掛的檔；PR 說明寫更新說明、當下查的考前提醒、正式 vault 在不在用。**問使用者要不要升**，同意才合併（說明檔不是 Markdown，不走只改文件自動合併） | 雲端 |
| 3 | 合併後，`main` 的 Check 綠燈時 GitHub 自動打附註 tag（`.github/workflows/release-tag.yml` → `tools/release-tag.ts`）。待測 commit 之後建置的輸入又改了（外掛的程式、設定，以及嵌進 `main.js` 的製卡規則 `docs/card-rules/`、`experiments/t4/arch/`）、版號不新或不一致時不打、那個 run 失敗：照訊息改，發新的發版 PR。已知限制：好幾個 main 的 Check 幾乎同時完成時，排隊中的 run 可能被取代，發版 commit 沒打到就手動 re-run 那個 run | GitHub |
| 4 | `npm run release -- --check`：抓 tag、在 tag 的乾淨 worktree（主資料夾旁的 `Essence-release-v<版號>`）`npm ci`、對每個正式 vault 備份與發布前比較（三段檢查只跑一次） | 使用者的電腦（RC） |
| 5 | 看輸出：「要先問使用者」是空的、每個差異都對得到更新說明，就直接下一步；否則把摘要給使用者看、問 | 雲端 |
| 6 | `npm run release -- --install --open`：每個 vault 各自安裝（已經是這一版的跳過），裝好移除 worktree，在 Windows 用 Obsidian 打開每個 vault 讓電腦這一台換版。考前提醒在範圍內、使用者同意了才加 `--exam-ok`（套用到這次所有 vault，所以只在每個列過提醒的 vault 使用者都同意時加；只有部分同意時，同意的那個在 worktree 的 `apps/Cards` 裡單獨跑 `npm run update-vault -- <vault> --install --exam-ok`，其他的等考後） | 使用者的電腦（RC） |
| 7 | 等手機同步、使用者重開後 `npm run release -- --status`：每個 vault 各裝置最後回報的版本，對照 tag；不再用的裝置不會回報，對照該版任務說明的裝置清單 | 使用者的電腦（RC） |
| 8 | 收尾：該版任務說明的〈結果〉、roadmap、技術債表 | 雲端 |

跑第 4 步前，筆電插電、Windows 電源模式設「最佳效能」：省電模式下速度測試過不了（0.7.1 第一次用時遇到，見 [release-0.7.1.md](../../../history/apps/Cards/docs/tasks/release-0.7.1.md#結果)），裝完可以改回來。

第一次用之前，每個正式 vault 登錄一次：`npm run release -- --add <vault>`（清單在主資料夾的 `.local/release-vaults.json`，各 worktree 共用、不進 repo；登錄過的測試 vault 不收）。

**發版說明檔**：第一行 `待測 commit: <sha>`，第二行空白，第三行起是 tag 的內容（更新說明，請每台裝置更新、完全關掉再打開 Obsidian）。tag 不能移：之後才發現問題就發下一個版號。

**退回**：`npm run install-vault -- <正式 vault> --release <舊版號>`（照舊）。

**已知限制**（L2 兩輪的 P3，先記著）：

- 「要先問使用者」只印在 `--check` 的輸出，沒寫進紀錄，`--install` 不會擋；靠 Claude 照第 5 步看。
- 0.7.1 第一次用時確認：GitHub 自動打 tag、Windows 移除 worktree 都成功；`--open` 沒打開 Obsidian，要從 PowerShell 開 `obsidian://` 網址（[release-0.7.1.md](../../../history/apps/Cards/docs/tasks/release-0.7.1.md#結果)，技術債「修：`--open` 沒打開 Obsidian」）。tag 沒打出來時失敗是安全的（不打），在使用者電腦手動打的舊做法還能用。
