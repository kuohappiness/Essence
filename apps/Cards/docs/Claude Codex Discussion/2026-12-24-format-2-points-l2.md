# 知識點的骨架（格式 2 的 PR 1）的 L2 審查

狀態：待審｜下一步：第一輪審查｜等誰：使用者

## 審查請求

先讀 repo 根目錄的 `AGENTS.md` 與 `docs/agents/quality.md`。你是新開的 session，沒參與這次實作。只審查，不改產品程式與文件；可以在系統暫存資料夾重現，結束前刪掉。

### 審查對象

- repo `kuohappiness/Essence`，分支 `claude/project-thread-808e1h`（PR #288）。
- 基準：`807d7f605ab3ace15099d389374b3489ede4c656`（main，也是分支的共同祖先）。
- 待審：`526824986df6cd670a54967bce99f808e776a677`（程式、測試、文件）。本檔不在審查範圍。
- 看差異：`git diff 807d7f605ab3ace15099d389374b3489ede4c656..526824986df6cd670a54967bce99f808e776a677 -- apps/Cards`。先看新檔 `src/core/study/keys.ts`、`src/core/deck/points.ts` 與 `src/core/deck/{types,parse,need}.ts`，再看 `src/state/{ids,index}.ts` 與 `src/core/study/`。

### 規格與優先順序

- [任務說明](../tasks/format-2-reader.md) §3（介面）、§4（不可破壞的與「誰負責擋」）、§5 的 PR 1。§6 的兩個大測試屬於 PR 2、3，這次不查。
- [syntax](../syntax.md) §2-1（`需要版本`）、§5-2（讀不懂的紀錄行）、§12-1（`格式` 屬性）、§12-3（紀錄的鍵）；決定 [D-275](../../../../docs/decisions.md#d-275-卡組筆記格式-2一項一個知識點題型看開頭詞)、D-157（重複的 ID）、D-134（弄丟的 ID）。
- 規格之間有衝突，列成問題，不挑容易通過的那一份。

### 行為與風險

1. **舊卡組完全不變**：目標、問題、指紋、配出的 ID、寫回的文字、今天的份。`points` 由 `targets` 一對一變出來。唯一的例外是規範 §12-1 要的：屬性區寫壞或沒有結束、原文又有「格式」的那一篇，改成整篇擋住。
2. **讀不懂格式的一篇整篇擋住**（`needsNewer`）：`格式: 2` 在 0.8.0 之前、認不得的值、屬性區寫壞而提到「格式」。不出題、存檔與任何寫回都不改一個字、不寫紀錄；裡面的 ID 照樣占用，別篇用同一個 ID 的目標也停。請找「還有哪一條寫入或出題的路沒有問 `needsNewer`」。
3. **弄丟、變成重複的 ID 的偵測**（`state/ids.ts`）從 `Target` 換成 `Point`：判斷要和以前逐項相同（`match`、`idShared`、`observeOne`、`confirmed`、`resolve`）。
4. **拿紀錄的鍵和 ID 比的地方**都要先切過（`pointOf`）。這個 PR 還沒有讀法會產生帶後半段的鍵，但紀錄可能從別台先同步進來（之後的版本寫的）：請看帶後半段的鍵、讀不懂的行、取消行混在一起時，配新 ID、停掉、備份有沒有漏切。
- **不能變的**：紀錄的寫法與鍵、筆記的寫法、FSRS 的參數與重播。
- P1 範圍照 `AGENTS.md`〈Code Review Rules〉。這次特別看「兩筆不同的知識點配到同一個 ID」「刻意留著的 ID 被換掉」「讀不懂的一篇被寫進東西」。

### 驗證方式

- 完整檢查：`cd apps/Cards && npm ci && npm run check`。實作者在 Linux 跑過，全部通過（commit hook 在只有暫存內容的副本跑）。照 `quality.md`，你在沙箱只跑和發現有關的測試，環境造成的固定失敗逐項列出、說明原因；跑的時候一次等到結束，不要短間隔查進度。
- 新的測試：`tests/points.test.ts`、`tests/format-gate.test.ts`；改過的：`tests/deck.test.ts`（每個範例的知識點與目標一對一）、`tests/boundaries.test.ts`（匯出清單）、`tests/install.test.ts`、`tests/rule-test-freeze.test.ts`。
- `npm run compare-versions`：用測試裡的 751 篇卡組（2,788 個目標）加約 4,000 行隨機紀錄做成兩個自編的 vault（一個照原樣、一個讓每一篇的 ID 不同），比基準與待審的 commit，差異都是 0 項。兩個正式 vault 的副本由實作者另外跑，結果寫在本檔〈第一輪〉前。
- 速度：2,000 個目標第一次讀，24 個新程序的中位數從 191 ms 變成 164 ms。
- 沒跑的：iPhone 與 Obsidian 實機（畫面沒有改，PR 5 一起）。

### 實作者自己選的做法（請先看這些）

1. `Point.kind`、`noId`、`carries`、`Target.order`、`self`、`variants` 還沒有加：沒有人讀的欄位留給用到它的 PR。
2. 讀不懂格式的一篇，行尾有 ID 的每一行都算一個只占用 ID 的知識點，不看它是不是清單的項目。寧可多占用。
3. `eligible.ts` 除了 ID 重複，另外擋「同一個 `lt` 出現兩次」：兩個都不出。
4. 讀不懂的紀錄行（`held`）存原文的 `lt`，問的時候才切；`seen` 存切過的 ID。
5. `parse.ts` 的指紋改成共用一個 `TextEncoder`、只把前 4 個位元組轉成十六進位；`order.ts` 的 `altMentions` 沒有「另一種排法」時提早結束。都只是變快，結果相同。

### 回報與權限

每項發現寫觸發條件、預期／實際、影響、位置與證據，區分「已重現」「靜態推斷」「待驗證」，標真實路徑會不會發生與發生機率（code-quality 的 `review.md`〈審查請求範本〉）。照 D-207 分一定修、可記限制、交使用者選。報告的最後一則訊息要完整（呼叫你的程式只保存最後一則）；頭尾寫待審 commit、範圍、測試結果與沒驗的項目及原因。
