# 0.6.0 的四個手感問題（D-266）的 L2 審查

狀態：待審｜下一步：Codex（gpt-6.2-sol high）第二輪只審 R1、R2 的修正｜等誰：Codex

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

## 第一輪

審查者：Codex gpt-6.2-sol high（新 session，沒參與實作），2026-12-10，在使用者電腦上另開的 worktree（HEAD `3596a0c6`）跑，693 秒、172,057 token。報告由 Claude 照原文存進來，本機路徑換成「worktree」。審查者寫的狀態是「待修｜2 項 P2 建議合併前修正，另有 2 項規格文字需對齊。未發現 P1。」

送審前在同一個 worktree、沙箱外跑的 `npm run check`：型別、lint、knip 通過；測試 3615 項，3613 通過、2 失敗、0 略過。2 項失敗都是新 worktree 在 Windows 用 CRLF 取出檔案造成的（`rule-test-contrast.test.ts:149` 的 `split('\n')` 留下 `\r`、`rule-test-spec.test.ts:41` 的預期檔變 CRLF），和這次的改動無關；`syntax.md` 也取出成 CRLF，先轉回 LF 才跑（`git diff` 沒有差異）。

### 報告原文

> **待修｜2 項 P2 建議合併前修正，另有 2 項規格文字需對齊。未發現 P1。**
>
> 審查 PR #214 的 `b2cd37c31db050d478253251f4943a5bf901f856`，其檔案內容與 `85034001f83ed27457d32726e98750eadadfb750` 相同。以 `494a289c51196970ccfe651456d9e853e4986959` 為基準，查核 Cards 的 33 個改動檔案與 D-266 四項行為。233 項相關既有測試通過，另有 7 項獨立探針取得結果。
>
> **一定修**
>
> **R1｜P2｜剛答錯的比較目標會在組卡時被加回，緊接著重出｜已重現**
>
> - **觸發條件與實際結果**：同組的 `lendxx` 答成 `near`、`borrow` 答成 `miss`，再把另一張 `third0` 答成 `near`。等 `borrow` 到期、其餘兩個仍在等待時重開複習，畫面只出 `borrow`。再答一次 `miss`，下一張立即顯示 `[borrow, lendxx]`，且 `early: true`。用實際 `createState` 與 `createSession` 在「今天的份」和「單篇全部卡」都重現。依 D-266 第 2 點，有獨立的 `third0` 可提早出時，應先出那一張。
> - **原因與影響**：`earlyPick` 按單一目標排除剛才作答的 `borrow`，選中較早到期的 `lendxx`。之後 `joins` 在提早出題時又把答錯的 `borrow` 併回。畫面用 `every` 判斷整張是否剛才出過，有 `lendxx` 就直接放行。這是正常複習路徑，需同組有不同評分，且在 `miss` 到期、`near` 仍在等的時段再答錯。條件成立即可重現，實際頻率未量測。建議讓提早出題的選擇與等待判定使用同一份組卡結果，修正後以同一情境再審。
>
> **R2｜P2｜英文句首保留大寫會誤用卡組屬性，也會漏掉句中的人名｜已重現**
>
> - **預期與實際**：用 `syntax.md` 的合法屬性 `單元: L1 Back to School`，題目 `==School== ==starts== ==at eight==.` 的第一個字鍵仍是 `School`，預期是 `school`。反過來，同一卡組有 `I saw John Smith yesterday.`，句首的 `Smith` 卻變成 `smith`。有 `I met Anne-Marie yesterday.` 時，句首的 `Anne-Marie` 也變成 `anne-Marie`。三個卡組都由實際解析入口讀入，均無解析診斷。
> - **原因與影響**：`capitalNames` 掃整份原始 Markdown，把 `to School` 的 `School` 收進保留集合。比對 `John Smith` 時，第一個匹配已消耗 `John`，下一次無法用字尾的 `n` 判定 `Smith`。連字號姓名則只收進 `Anne`，和出卡時比對的 `Anne-Marie` 不一致。一般教材的單元名稱和人名就能觸發，會洩漏普通詞塊的位置，或在字鍵與移到句中的答案顯示錯誤大小寫。建議將掃描範圍限於可作為句中證據的文字，並用一致的詞界辨認姓名。
>
> **規格文字需對齊**
>
> **R3｜P3｜`May` 與句中標點的規則有出入｜已重現**
>
> - D-266、任務 §4 和 `syntax.md` 都寫月份保留大寫，審查委託另列 `May` 例外。實際上，單獨的 `May I come in?` 出 `may`，同一卡組加入 `It is in May.` 後就出 `May`。這會在同時教月份和助動詞時影響字鍵。建議由使用者確認兩種用法的預期，再同步規格。
> - 任務 §4 和 `syntax.md` 列的是小寫字母或逗號後的空白。實作也採用分號與冒號。探針用 `Listen; Tom is here.` 和 `Listen: Tom is here.`，兩例都保留句首字鍵的 `Tom`。建議在規格中寫清楚支援的標點。
>
> **R4｜P3｜多音字只有補充時，審查委託的「照舊」容易被讀成保留讀音列｜已重現**
>
> - 多音字只有共用錨點「先想是不是變大」、各讀音都沒有對應錨點時，實際畫面有 **0 列讀音對照**，原句仍在補充區。這符合 D-266 第 3 點及任務 §3。審查委託把 `choice.rest` 和有錨點並列，容易讓人預期仍會顯示整組讀音。建議把委託改成「隱藏無錨點的讀音對照，保留底下的補充」。
>
> **驗證結果**
>
> - Windows／Node `v24.13.0`，14 個相關測試檔共 **233 通過、0 失敗**。初跑的環境問題有兩項：快照缺 Git 標籤資料，補上暫存 Git 資料後舊版測試通過。esbuild 掃描上層目錄遭沙箱拒絕，改由暫存副本的 UI 測試輔助程式讀取模組後通過。另核實 `85034001` 的 GitHub Actions `plan`、`shared`、`cards`、`gate` 均成功。
> - 排序整題揭曉、其他點選題型逐格操作、等待畫面的按鈕與進度、相似字有部分錨點時保留整組，以及英文替代排法均有測試覆蓋。另以外部紀錄通知重現等待畫面更新，畫面由「這張等一下再出」轉成「今天的份完成了！」，進度為 1／1。
> - 用實際作答寫出排序紀錄，核對目標 `head01` 與指紋 `13ee7816` 在基準與待審版相同。紀錄含 `good / "my mother"`、`miss / "dinner" / retry: "skip"`、`miss / null` 三格。用真正的 `v0.6.0` 和待審版各讀兩份相同的紀錄，均合併為一筆作答，重播結果相同，再出時間均為作答後 60 秒。
> - 審查結論適用於 `b2cd37c3`／`85034001` 的 D-266 四項改動。系統暫存資料已刪除，repo 追蹤檔未修改。**待驗證**：iPhone／Obsidian 實際版面、實機同步，以及正式 vault 的 `compare-versions`。本輪使用 Node UI 替身與合成資料，本機完整 `npm run check` 依委託採上述 CI 結果。

## Claude 回應

照 D-207 分：R1、R2 一定修（正常使用就碰得到）；R3 的標點只差文字，`May` 記成限制並寫進規格；R4 只是請求的措辭，同意審查者的讀法，程式不動。

- **R1**（`28bcfc43`）：同意，已用同一情境重現（修之前三個新測試都失敗）。修在提早出的共用入口 `earlyPick`：等待中的目標，出成卡時會帶到剛才那張的都往後排；「會帶到」＝自己在剛才那張裡，或和剛才那張裡還在等的目標同一組。組的身分抽成 `compose.ts` 的 `cardGroupKey`（比較卡同組、單選同一組選項；原本是 `plan.ts` 的 `groupKey`，現在兩處共用一份）。畫面的判斷從 `every` 改成 `some`：提早出的卡只要帶到剛才那張的任何一個目標就先顯示等待畫面，和 `earlyPick` 的「別無選擇才給這種卡」一致。測試：`pick-flow.test.ts` 的三則 `L2 R1`（全部卡、今天的份各一則：先出 `third0`；只剩同組的：等待畫面，現在再試出 `[borrow, lendxx]`）。
  - 已知的差異：今天的份的單選併卡看 `share` 加 `more`，比 `earlyPick` 看的範圍大；剛才那張的單選目標在另一個佇列、又在等的時候，畫面可能多顯示一次等待畫面（比較保守的那一邊，不會緊接著重出）。
- **R2**（`2edb0aeb`）：同意。人名只從正文的清單項目找（目標與題目；連結照 `visibleText(…, 'starts')` 換成顯示的字），屬性、標題、一般段落不算；連字號接著的算同一個字；每找到一個，從它最後一個字母接著找，`John Smith` 兩個都算（lint 擋 lookbehind，iOS 16.4 以前不支援，所以用 `exec` 迴圈）。上一行結尾的小寫字母和換行之後的句首不再連起來（空白只認空格、tab、不換行空白）。測試：`english-order-head.test.ts` 的兩則 `L2 R2`。
- **R3**：標點寫進 `syntax.md` §2-3 與任務說明 §4（小寫字母或逗號、分號、冒號加空白）。`May` 照現在：單獨出現時當助動詞轉小寫，卡組句中寫過大寫的 `May`（`in May`）才留；同時教月份和 `May I…` 句首時會留大寫，影響只是那一題句首的位置看得出來，機率低，寫進 `syntax.md` 與任務說明，不另加機制。
- **R4**：同意審查者的讀法，實作照 D-266 第 3 點與任務 §3（沒有錨點的讀音對照不放、底下的補充照留），不改。

完整檢查：兩個 commit 的 commit hook 都跑了 Cards 的完整檢查並通過。

## 第二輪

這一輪只讀：本節、〈審查對象〉、上一輪的〈Claude 回應〉。還沒結的發現：R1、R2（R3 的文字與 R4 已結，驗收證據在〈Claude 回應〉）。

- 待審：`2edb0aeb`（分支最新的程式 commit），只看 `git diff 3596a0c6..2edb0aeb`（R1、R2 的修正、測試與文件）。
- 請查：R1 的修法對「今天的份」與「全部卡」、比較卡與單選是否都成立，`cardGroupKey` 換掉 `plan.ts` 的 `groupKey` 之後新卡排在一起與估時有沒有變；`some` 會不會在不該等的時候顯示等待畫面（例如剛才那張的目標答對、不會被併回來）。R2 的找法有沒有新的誤認或漏認（屬性、標題、連結、縮寫、所有格、換行）。
- 回報照〈回報與權限〉；延續前一輪的發現標「延續 R1」「延續 R2」，修正帶出的標「R1 修正引入」。
