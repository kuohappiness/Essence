# 題型模組第 B 步（好幾題的排序各科都能點）的 L2 審查

狀態：已結案｜完成：第一輪沒有 P1，R1、R2 補了測試、R6 改了註解與文件，R3～R5 記成限制（〈Claude 回應〉），照審查者的建議不再送一輪；F1 照舊在[任務說明](../../../../../apps/Cards/docs/tasks/question-type-modules.md) 2-2 第 5 點等使用者選｜等誰：—

## 審查請求

遵守 repo 根目錄的 `AGENTS.md`。請新開一個 session，沒參與這次實作。只審查，不改產品程式與文件；可以在隔離的暫存資料夾重現。

### 審查對象

- repo `kuohappiness/Essence`，分支 `claude/project-thread-vpoerm`。
- 基準：`98f2bcc4`（第 C 步與格式查核之後）。
- 待審：`d3f36dee`（程式、測試、syntax 與題型專區）。第 C 步的 L2 另有[請求](2026-11-30-visible-text-l2.md)，不在這次範圍。

### 規格與優先順序

- [任務說明](../../../../../apps/Cards/docs/tasks/question-type-modules.md) §2（2-2～2-6）與〈結果〉的〈第 B 步〉；[格式查核回報](2026-11-30-question-type-modules-format-review.md)（A1～A6 是查過沒問題的，F1～F8 的處理在任務說明 2-6）。
- 決定：[D-243](../../../../../docs/decisions.md#d-243-好幾題的排序各科都用點的)、D-193 第 8 點、D-187 第 3 點、D-238、D-240、D-204 第 6 點、D-149 第 3 點；修法照 D-207。
- [syntax](../../../../../apps/Cards/docs/syntax.md) §2-3〈全詩順序卡〉〈句子排序〉、§5 的 `cell` 與〈比較卡的紀錄〉。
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

## 第一輪

審查者：Fable 5.2 high（代 Codex，沒參與實作），2026-11-30。審查者照權限不改主工作樹，報告由 Claude 照原文存進來；本機路徑換成「主工作樹」「scratchpad」（私人路徑檢查擋）。審查者寫的狀態是「待修｜下一步：Claude 補 R1、R2 的測試（不動產品程式，不必再送 L2），R3～R6 記進任務說明與 syntax；F1 照舊等使用者選｜等誰：Claude」。

發現 6 項：一定修 2 項（R1、R2，都只補測試、不動產品程式）、可記限制 4 項（R3～R6），交使用者選 0 項新的（F1 照舊等使用者，附一筆重現）。沒有 P1，沒有找到會讓英文卡組、別科一題的目標、指紋、紀錄或舊版讀錯的輸入。

### 審了什麼、跑了什麼

- **待審**：`d3f36deef8e78c1547c93b9ea36833093c14a1fe`（程式、測試、syntax、題型專區），基準 `98f2bcc45a5767b8014bb4a9e4d09e11738df896`；在分支 HEAD `573dfdee3bce35d16c0e79be9f52d7bafe495424` 的獨立 worktree 跑（`573dfdee` 比 `d3f36dee` 只多文件）。
- **完整檢查**（`573dfdee`，`npm run check`）：型別、lint、knip 通過；測試 3570 個，通過 3566、失敗 0、略過 4（看到的兩個是只在 Windows／特定磁碟跑的）。新的三支測試檔都有跑到，含 clone 真的 `v0.6.0` 的兩個。
- **文件檢查**：`node tools/check-docs.ts`（589 個檔、11331 個連結）與 `node tools/check-app-imports.ts` 通過。
- **新測試在基準上跑**（三支測試檔複製到 `98f2bcc4` 的 worktree）：14 個裡 9 個失敗、5 個通過。通過的是「英文的照舊：同一段旁邊有英文就換行」「英文的卡組照舊」「有一題讀不成句子（F4）」「釘住現狀」「兩台版本不同、紀錄混在一起」。前四個是標明釘住現狀的，合理；第五個見 R2。
- **解析差分**：自己產生 60,000 份卡組（9 種科目寫法含 ` 英文 `、`"英文"`、`英語`、沒寫；22 種名稱；17 種題目；1～3 題；另一種排法、選項行、記憶錨點、第二個目標），基準與待審的 `parseDeck` 結果逐字比。
  - 50,534 份相同；9,466 份不同，**科目是英文的 0 份**。
  - 不同的全部是「沒有卡型 → 排序（句子）、`lang: 'zh-Hant'`」，都是 2 題以上、`starts` 全是 false、沒有 `others`。
  - 這些目標卡型以外的欄位（含每一題的指紋）逐字相同；提示只差 `options-invalid` 的訊息文字（見〈順帶看到的〉）。
- **舊版相容**（自己寫的隨機序列，翻面的行與新版的行混著，good／near／miss 都有，`also` 同一個 `v`）：
  - `v0.6.0` 對待審：36 組序列各取 3 個時間點，108 次比較，`gates`、`due`、30 天、今天的份（清單、目標、佇列、出哪一題、retention、秒數）全部相同，今天的份 108 次都不是空的。
  - `v0.6.0`、`v0.5.0`、`v0.4.0` 各 40 次比較：到期、30 天、今天出哪一題都相同，沒有被停的目標。
- **畫面**（hook 替身跑真的 Review，社會卡組）：`className` 是 `ec-card ec-pick is-sentence`、`lang="zh-Hant"`，`Markdown` 收到 `english: false`、`breakFirst: false`，沒有自動朗讀的開關，字鍵是 `is-words`、3 個一排。
- **syntax 的例子對程式**：`25%`、`H₂O`、`a/b`、`5 mL`、`pH`、`A&B` 是詞塊；`℃`、`→`、`＋`、`~`、`<`、`>`、未成對底線與星號、`&amp;`、程式碼、公式、連結整個目標照翻面；全形句末標點留在字鍵上。和 syntax 改的那幾段一致。
- **沒跑的**：
  - Obsidian 真的渲染器（這裡沒有 Obsidian）。
  - Windows 的畫面與兩個正式 vault 的 `compare-versions`（請求已列為 L2 之後跑）。
  - iPhone。

### 請求列的項目，核對結果

| 項目 | 結果 |
|---|---|
| 英文卡組的解析結果不變 | 成立（差分 0 份不同） |
| 英文卡組的畫面不變 | 成立（`english-order-ui`、`english-order-render` 通過；英文的 `lang` 是 undefined，三個運算式的值和基準相同） |
| 別科一題的目標照舊是全詩 | 成立（差分裡會變的都是 2 題以上） |
| 題目指紋、紀錄欄位、`needsOf` | 成立 |
| 舊版讀新版紀錄 | 成立（上面 228 次比較） |
| 自選做法 1（選填的 `lang`） | 成立；比較工具看不到這一欄，見 R4 |
| 自選做法 2（非英文不呼叫 `readOthers`） | 成立（沒有 `others`，也沒有 `order-alt-all-right`） |
| 自選做法 3（`insertMarkedSlots` 的 `english`） | 程式對；只在 `postProcess` 這一層有測試，見 R1 |
| 自選做法 4（用 `compare-versions` 的快照測舊版） | 性質成立；測試有兩步是空比，見 R2 |
| 自選做法 5（讀不成句子的格不提示） | 和程式一致 |

### 一定修（都只補測試，不動產品程式，不必再送 L2）

**R1｜規格軸｜中文畫面在 `SentenceBody` 這一層沒有測試：還原成基準版，全部測試照過**（已重現）

- 觸發條件：之後有人改 `OrderCard.tsx` 的 `SentenceBody`，或接錯 `lang`。
- 預期：§2-4 的「中文畫面」與 G7 三個例子不換行有測試守著；請求〈會變的〉列的 `lang="zh-Hant"`、不加 `is-english` 有測試會失敗。
- 實際：把 `apps/Cards/src/ui/OrderCard.tsx` 換回 `98f2bcc4` 的內容（`is-english`、`lang="en"`、`english` 恆為 true），`tsc --noEmit` 通過，`npm test` 3570 個測試通過 3566、失敗 0。
- 影響：這一版的程式是對的（上面〈畫面〉那一筆）。但這三個運算式一退回去，中文句子排序就會照英文黏冠詞、旁邊有 `mL`、`pH` 就換行（正是 G7 要擋的），沒有測試會發現。
- 原因：`sentence-order-any-subject-render.test.ts` 直接把 `english: false` 傳給 `postProcess`，繞過了決定這個值的元件；`sentence-order-any-subject.test.ts` 只驗解析與 `view.english`。
- 真實路徑：現在不會發生；是回歸保護的缺口。
- 位置：`apps/Cards/src/ui/OrderCard.tsx:31-32、49、55`；`apps/Cards/tests/sentence-order-any-subject-render.test.ts`。
- 建議：仿 `english-order-ui.test.ts` 加一個社會卡組的畫面測試，驗 `className`、`lang`、`Markdown` 的 `english` 與 `breakFirst`、沒有 `.ec-auto`、第一格放拉丁字母的詞塊（`pH`）不轉大寫。補完把 `OrderCard.tsx` 換回基準版跑一次，確認新測試會失敗。

**R2｜規格軸｜混版測試的第 3、4 步，「今天出哪一題相同」比的是兩個空清單**（已重現）

- 觸發條件：`sentence-order-old-version.test.ts` 第二個測試，`count` 是 3、4 時。
- 預期：§2-4 第 ②、③ 項與〈結果〉寫的「出題次數只加一次由今天出哪一題相同涵蓋」，四種情況都真的比到出哪一題。
- 實際：第 3 步到期是 2026-12-11、第 4 步是 2027-02-06，`NOW` 固定在 2026-11-30，兩版的今天的份都是 `[]`。只有第 1、2 步比到東西。這個測試在基準上也通過，也沒有驗新版真的是 `order`。
- 影響：性質本身成立（上面 228 次隨機比較），所以不是產品問題；是〈結果〉寫的涵蓋範圍比實際大。
- 位置：`apps/Cards/tests/sentence-order-old-version.test.ts:78-93`。
- 建議：每一步的 `now` 取那一步到期之後（或再放一個還沒學的目標），並斷言今天的份不是空的、新版那一張的 `type` 是 `order`。

### 可記限制

**R3｜規格軸（規格漏列）｜別科的句子排序目標，AI「加進已有」加一題排不成的題目，從寫得進去變成留著**（已重現）

- 觸發條件：非英文卡組裡已經有好幾題、名稱結尾 `排序` 的目標（現在是句子排序），AI 草稿對它加一題問答、一格的填空，或含公式的格。
- 預期／實際：

| 加的題目 | 基準 | 待審 |
|---|---|---|
| 問答 `為什麼要攪拌 :: 加速溶解` | 寫入 | 留著「加過去會改到別的內容，請手動搬」 |
| 一格的填空 `最後==過濾==。` | 寫入 | 留著（同上） |
| 含公式 `==$H_2O$== 加 ==鹽==` | 寫入 | 留著（同上） |
| 讀得成的 `==先過濾==，==再蒸發==。` | 寫入 | 寫入 |

- 影響：方向是對的，和英文卡組一致，擋住整個目標默默退回翻面。但這是 D-243「唯一會變的」與 §2-3 的表之外的第二個看得到的改變，留著的原因是通用的那一句，家長看不出是排序的關係。非英文的草稿沒有 `english-order-invalid` 那種檢查，AI 不會被退回重做。
- 真實路徑與機率：要先有別科好幾題的排序目標（預設規則不產生，§2-3 預期兩個 vault 都沒有），AI 又剛好對它加題。很低。
- 位置：`apps/Cards/src/core/ai/existing.ts:272-284、312`（`kindShape` 與 `verify`）。
- 建議：§2-3 的表補一列、syntax 或製卡規則寫一句；要不要給專屬的留項原因，等真的有別科的排序卡組再說。

**R4｜規格軸｜`compare-versions` 的卡型摘要沒有 `lang`**（已重現）

- 觸發條件：兩個版本對同一個句子排序目標的 `lang` 判法不同，而且沒有句首的格。
- 預期：§2-2「存進 `SentenceOrder`（差分與 `compare-versions` 才比得到）」。
- 實際：同一段英文題目放在科目 `英文` 與 `英語` 的卡組，`lang` 一個是 undefined、一個是 `zh-Hant`，卡型摘要逐字相同（`{"id":"order","style":"sentence","items":…,"marks":[[false,false,false],…]}`）。
- 影響：這次合併前的清單不受影響（`v0.6.0` 是沒有卡型，一定列得出來，科目在卡組屬性裡看得到）。之後改語言的判法時，比較工具看不到畫面換了。
- 位置：`apps/Cards/tools/compare/adapter.ts:129-133`（`kindItems.sentence`）、`apps/Cards/tools/compare/snapshot.ts` 的 `KindSnap`。
- 建議：把任務說明那一句改成實際的範圍，或記進 backlog 和「摘要帶上另一種排法」那一列一起補。

**R5｜規格軸｜平台事實表的兩列還是待驗，表上寫的方法驗不到句子排序；長詞塊的字鍵可能放不下**（靜態推斷／待驗證）

- §2-5 兩列寫「待驗：送 L2 前跑完」，請求改成 L2 之後跑（已揭露）。
- 表上的方法是「開發命令 `md-cases` 加這幾種」，但 `apps/Cards/src/obsidian/dev-markdown.ts:212` 呼叫 `postProcess` 不傳 `markers`，`md-cases` 放不了句子排序的格，這次也沒有加例子。要用真的卡組開複習畫面看，或先給 `md-cases` 加入口。
- 字鍵的高度（靜態算，沒有實測）：句子排序的字鍵走 `is-words`，高度固定 60px、字 17px、行高 1.1（`PickCard.css:31-32`），7 個以上排 4 個一排（`PickCard.tsx:116-120`）。
  - 375px 寬時一個鍵內容約 76px，一行 4 個中文字、最多 3 行。
  - 一個詞塊 13 個字以上（7 格以上時）或 19 個字以上（3～6 格時）會超出字鍵。全詩順序卡的字鍵是 `is-lines`、高度自動，沒有這個問題。
  - 測試裡的例子每格 8 個字，剛好 2 行，碰不到。
- 真實路徑：步驟類的長句（「把燒杯放在酒精燈上加熱到沸騰」14 個字）配 7 格以上才會碰到，機率低；英文詞塊每個字比較窄，不容易碰到。
- 建議：Windows 那一次多放一個「8 格、每格 13 個字以上」的例子；真的超出再決定（照 D-207，改樣式會動到看得到的行為，先問使用者）。

**R6｜規範與設計軸｜題型專區的總表與幾處註解還寫「英文的」**（靜態推斷）

- `apps/Cards/docs/question-types.md` 第 22 行的表、第 34 行〈總表〉的「適合練什麼」與「狀態」、〈排序〉的「適合」只寫全詩與英文的詞序；同一節的 bullet 已經改了，不矛盾，只是不齊。
- 註解：`src/core/deck/question-types.ts:32`（「英文的卡組再看句子排序」，現在各科都看）、`src/core/deck/kinds/order.ts:12、28`、`src/core/deck/types.ts:60`、`src/core/study/compose.ts:263`、`src/core/study/types.ts:242`、`src/ui/OrderCard.tsx:10`、`src/ui/rendered.ts:66`、`src/ui/Markdown.tsx:33`。
- 影響：只會誤導下一個讀程式的人；其中 `question-types.ts:32` 寫的認法先後和程式不符。
- 建議：補 R1、R2 時順手改。

### 交使用者選

沒有新的。F1（別科認不認另一種排法）照舊等使用者，補一筆實際的樣子供參考（已重現）：

- 社會卡組的題目 `==因為清廷戰敗==，==所以開港通商==，==從此洋行林立==。`，底下寫 `另一種排法：==從此洋行林立==，==因為清廷戰敗==，==所以開港通商==。`。
- 孩子照家長寫的那一種排，三格全部判錯、進再選；對答案後那一行出現在背面補充。
- 家長那邊有 `order-alt-invalid` 的提示。行為和 §2-2 第 5 點、syntax 寫的一致。

### 順帶看到的（不算發現）

- 別科好幾題的排序目標又帶選項行時，`options-invalid` 的訊息從「題目要全部是問答題…」變成「這個目標已經是排序，不認選項行」；代碼與等級相同。
- 科目寫 `英語` 的英文卡組寫了另一種排法，提示說「只有英文句子排序的題目底下認得」，沒說原因是科目要剛好寫 `英文`；syntax 已經寫明（F5）。
- `==甲== %%==乙==%% ==丙==`（格寫在註解裡）會讀成三格，是英文卡組原本就有的讀法，這一步讓它在各科都適用；不是這次引入的，沒有往下追。

### 結尾

- 審的 commit：`d3f36dee`（在 `573dfdee` 上跑），基準 `98f2bcc4`。
- 沒有 P1；`AGENTS.md`〈Code Review Rules〉列的幾項都沒有發現。
- 沒驗的：Obsidian 真的渲染（G7 三個例子與 8 格的排法）、Windows 與 iPhone 的畫面、兩個正式 vault 的 `compare-versions`。原因：這裡沒有 Obsidian 與 vault 的備份。
- 審查者開的 worktree 已經 `git worktree remove`；主工作樹的檔案沒有動。探針的輸出與獨立腳本留在 session 的 scratchpad（`fable-bl2/`），session 結束就清掉。

## Claude 回應

Claude 2026-11-30 核對。R1、R2 自己重現過；R3～R6 照報告的位置看過程式，和報告一致。

| 編號 | 分類 | 處理 |
|---|---|---|
| R1 | 一定修 | 新增 `tests/sentence-order-any-subject-ui.test.ts`（hook 替身跑真的 Review，自然卡組：`className`、`lang`、`Markdown` 的 `english` 與 `breakFirst`、沒有 `.ec-auto`、第一格的 `pH` 不轉大寫）。把 `OrderCard.tsx` 換回 `98f2bcc4` 跑，這個測試失敗（`'ec-card ec-pick is-sentence is-english'`），換回來通過 |
| R2 | 一定修 | `tests/sentence-order-old-version.test.ts` 第二個測試：clone 一次 `v0.6.0`，每一步先用新版算到期，再在到期後一天比兩版；加斷言今天的份是 `soc001`、舊版 `flip`、新版 `order`。四步都過（第 2 步在重學的那一條，兩版相同） |
| R3 | 可記限制 | 任務說明 2-3 補一段；[Cards backlog](../../../../../apps/Cards/docs/backlog.md)〈已知的限制〉加一列 |
| R4 | 可記限制 | 任務說明 2-2 那一句改成實際的範圍；併進 backlog〈技術債〉比較工具摘要那一列（帶 `lang`） |
| R5 | 可記限制 | 任務說明 2-5 平台事實表改成用真的卡組看，加「一個詞塊 13 個字以上、7 格以上」那一列，Windows 那一次一起看；超出再問使用者 |
| R6 | 一定修（文件） | [題型專區](../../../../../apps/Cards/docs/question-types.md)兩張表與〈排序〉的「適合」補上各科事件與步驟；報告列的 9 處註解改成各科（`question-types.ts` 的認法先後照程式寫） |

〈順帶看到的〉三項不改：`options-invalid` 的訊息變得更準；`英語` 的提示 syntax 已寫明（F5）；註解裡的格是英文卡組原本就有的讀法。
