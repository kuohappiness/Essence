# 題型模組第 B 步（好幾題的排序各科都能點）的 L2 審查

狀態：待審｜下一步：Fable 5.2 high（使用者 2026-11-30 選的審查者，這個任務照舊用它）審第一輪、寫在本檔〈第一輪〉｜等誰：Codex

## 審查請求

遵守 repo 根目錄的 `AGENTS.md`。請新開一個 session，沒參與這次實作。只審查，不改產品程式與文件；可以在隔離的暫存資料夾重現。

### 審查對象

- repo `kuohappiness/Essence`，分支 `claude/project-thread-vpoerm`。
- 基準：`98f2bcc4`（第 C 步與格式查核之後）。
- 待審：`d3f36dee`（程式、測試、syntax 與題型專區）。第 C 步的 L2 另有[請求](2026-11-30-visible-text-l2.md)，不在這次範圍。

### 規格與優先順序

- [任務說明](../tasks/question-type-modules.md) §2（2-2～2-6）與〈結果〉的〈第 B 步〉；[格式查核回報](2026-11-30-question-type-modules-format-review.md)（A1～A6 是查過沒問題的，F1～F8 的處理在任務說明 2-6）。
- 決定：[D-243](../../../../docs/decisions.md#d-243-好幾題的排序各科都用點的)、D-193 第 8 點、D-187 第 3 點、D-238、D-240、D-204 第 6 點、D-149 第 3 點；修法照 D-207。
- [syntax](../syntax.md) §2-3〈全詩順序卡〉〈句子排序〉、§5 的 `cell` 與〈比較卡的紀錄〉。
- F1（別科認不認另一種排法）還在等使用者選，實作先照建議的甲（不認）。

### 行為與風險

- **會變的**：非英文的卡組、名稱結尾 `排序`、沒寫 `全詩`、好幾題、每一題都讀得成句子的目標，從翻面變句子排序，畫面是中文（`lang="zh-Hant"`、不加 `is-english`、句首不轉大寫、第一格前不換行、不念）。
- **不能變的**：英文卡組的解析結果與畫面；一題的目標（別科照全詩）；題目指紋；複習紀錄的欄位（和英文的句子排序同一種形狀）；`needsOf`（不加需要版本）；舊版讀新版紀錄。
- P1 範圍：寫進筆記的格式被改壞、指紋或紀錄遺失重複、排程算錯（`AGENTS.md`〈Code Review Rules〉）。

### 驗證方式

- `cd apps/Cards && npm ci && npm run check`。新測試在 `tests/sentence-order-any-subject*.test.ts`、`tests/sentence-order-old-version.test.ts`（clone 真的 `v0.6.0` 標籤）。
- 沒跑的：兩個正式 vault 的 `compare-versions` 與 Windows 的畫面（§2-5 平台事實表），L2 之後在使用者的電腦跑；iPhone 併 0.7.0。

### 實作者自己選的做法（請先看這些）

1. 語言用選填的 `lang?: 'zh-Hant'`，只在非英文的卡組帶，不是每個 `SentenceOrder` 都帶的布林：英文卡組的解析結果和以前逐字相同。
2. 非英文整個不呼叫 `readOthers`（連 `order-alt-all-right` 也不會有），寫了的由 `parse.ts` 的 `order-alt-invalid` 提示（條件改成「不是英文的句子排序」）。
3. `insertMarkedSlots` 多一個 `english` 參數：中文的只看 `breakFirst`（全是 false），所以永遠不換行。
4. 舊版相容的測試用 `compare-versions` 的快照（`snapshot` 對 `v0.6.0` 與現在），不另寫一支在舊版跑的腳本；混版的四種情況逐步加一行比一次。
5. 讀不成句子的格只寫進 syntax 與測試，不提示（F4，照 D-187 以來的做法；使用者要提示再加）。

### 回報與權限

每項發現寫觸發條件、預期／實際、影響、位置與證據，區分「已重現」「靜態推斷」「待驗證」，標真實路徑會不會發生與發生機率（code-quality 的 `review.md`〈審查請求範本〉）。照 D-207 分一定修、可記限制、交使用者選。寫在本檔〈第一輪〉，標題下的狀態行改成「待修」或「再審通過」。
