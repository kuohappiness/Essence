# 0.6.0 的四個手感問題（D-266）的 L2 審查

狀態：待審｜下一步：Codex（gpt-6.2-sol high）第一輪全審｜等誰：Codex

## 審查請求

先讀 repo 根目錄的 `AGENTS.md` 與 `docs/agents/quality.md`。你是新開的 session，沒參與這次實作。只審查，不改產品程式與文件；可以在系統暫存資料夾重現，結束前刪掉。

### 審查對象

- repo `kuohappiness/Essence`，分支 `claude/project-thread-5cwd4x`（PR #214）。
- 基準：`494a289c51196970ccfe651456d9e853e4986959`（main，D-266 與任務說明合併之後；也是分支的共同祖先）。
- 待審：`b2cd37c3`（程式、測試、syntax、backlog 的補測列）；`85034001` 是合併 main 的 commit，沒有程式差異。本檔是之後才加的，不在審查範圍。
- 看差異：`git diff 494a289c..85034001 -- apps/Cards`（33 個檔，+454／−56）。

### 規格與優先順序

- [任務說明](../tasks/feel-fixes-0.6.0.md) §1～§5（〈結果〉還沒寫）。
- 決定：[D-266](../../../../docs/decisions.md#d-266-060-的四個手感問題排序按沒印象整題揭曉剛答錯的不緊接著重出)（四點），它修改 D-062、D-187，補充 D-203、D-248。用 `node tools/decisions-index.ts D-266` 查。
- [syntax](../syntax.md) §2-3〈句子排序〉的句首大寫那一行，與紀錄那一節新加的〈排序按「沒印象」〉；[question-types](../question-types.md) 排序的判定。
- 規格之間有衝突，列成問題，不挑容易通過的那一份。

### 行為與風險

1. **排序按「沒印象」**（`src/review/pick.ts` 的 `giveUp`）：排序卡（全詩與句子）在作答階段或再選一次階段按一次「沒印象」就整題揭曉（`stage = 'result'`）。空格寫 `pick: null`、沒有 `retry`；已填錯的寫 `retry: "skip"`；已填對的照舊算對。別的題型的「沒印象」不能變（仍一格一格）。
2. **剛答錯的不緊接著重出**（`src/core/study/practice.ts` 的 `lastCard`、`earlyPick`；`session.ts` 的 `nextCard`；`src/review/session.ts` 的 `waiting`、`retryNow`；`done.ts` 的 `WAIT_VIEW`）：沒有到時間也沒有新卡、要提早出時，先出不是「剛才那張」的；只剩剛才那張時，複習畫面先顯示「這張等一下再出」（現在再試／結束複習），按「現在再試」才出。**排程本身（FSRS、到期、紀錄重播）不能變**：只改提早出的那一張選誰。
3. **相似字整組都沒有記憶錨點時不放對照**（`src/ui/PickCard.tsx`）：有任何一列有錨點，或有其他選項（`choice.rest`）時，照舊。
4. **英文句子排序句首那塊轉小寫**（`kinds/order.ts` 的 `markLowerHeads`、`parse.ts`、`compose.ts` 的 `lowered`、`OrderCard.tsx`）：卡組不改，解析時在題目上標 `lower`，出題時把句首那塊轉小寫，揭曉時第一格再轉回大寫。保留大寫：`I` 與 `I'm` 這類、全大寫兩字母以上、星期與月份（May 除外）、Mr/Mrs/Ms/Dr、卡組裡在句中出現過大寫的字（人名、地名）。
- **不能變的**：題目指紋、學習目標 ID、紀錄欄位（沒有新欄位）、舊版讀新版紀錄、非英文卡組的解析結果、排程。
- P1 範圍照 `AGENTS.md`〈Code Review Rules〉：紀錄遺失或重複、排程算錯、舊版讀不到。

### 驗證方式

- 完整檢查：`cd apps/Cards && npm ci && npm run check`。`85034001` 的 CI（gate、cards、shared、plan）全綠，commit hook 也跑過完整的 Cards 檢查。照 `quality.md`，你在沙箱只跑和發現有關的測試，環境造成的固定失敗逐項列出、說明原因；跑的時候一次等到結束，不要短間隔查進度。
- 新的與改過的測試：`tests/english-order-head.test.ts`、`tests/last-card.test.ts`（新）；`poem-order-flow`、`english-order-alternatives`、`english-order-ui`、`pick-ui`、`pick-flow`、`review-session`、`review-ui`、`practice`、`many-flow`、`boundaries`、`english-ai-check`。
- 沒跑的：iPhone 實機（記在 Cards backlog〈技術債〉「補測：0.6.0 四個手感問題的 iPhone 實機（D-266）」）；正式 vault 的 `compare-versions`。

### 實作者自己選的做法（請先看這些）

1. 「剛才那張」怎麼認（`lastCard`）：從紀錄最後往前，跳過 `src: 'mistake'` 的，取最後一筆；同一張卡的（`with ?? t` 相同）而且在它之前 60 秒內的目標都算。用紀錄算，不在畫面另存狀態，所以重開外掛也一樣。
2. `earlyPick` 只在原本就要提早出（D-062）的那一步換順序：等待中的照到時間排，先取第一個不是剛才那張的；只剩它時才取它。`chooseSpaced` 有結果時不經過這裡。
3. 等待畫面只在畫面層（`review/session.ts`）：下一張是 `early`、而且每個空格的目標都在 `lastCard` 裡才顯示。預覽（`preview.ts`）的 `retryNow` 什麼都不做。
4. `giveUp` 在作答階段先把沒填的標成跳過、再算對錯；在再選一次階段只把還要重選的格改成沒答對並寫 `retry: "skip"`。全詩的順序用原本的 `rank(orders)` 重排。
5. 人名的判斷只看卡組本身：`capitalNames` 抓「小寫字母或 `, ; :` 後面空格接著的大寫字」，不讀「另一種排法」那幾行（那裡的句首大寫會被誤認）；所有格先去掉再比。
6. `src/core/ai/check.ts` 拿掉「英文排序卡句首要寫大寫」的 AI 提醒，因為畫面已經會轉。

### 回報與權限

每項發現寫觸發條件、預期／實際、影響、位置與證據，區分「已重現」「靜態推斷」「待驗證」，標真實路徑會不會發生與發生機率（code-quality 的 `review.md`〈審查請求範本〉）。照 D-207 分一定修、可記限制、交使用者選。報告的最後一則訊息要完整（呼叫你的程式只保存最後一則）；頭尾寫待審 commit、範圍、測試結果與沒驗的項目及原因。
