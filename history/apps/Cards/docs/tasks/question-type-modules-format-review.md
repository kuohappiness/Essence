# 題型模組第 B 步：好幾題的排序各科都能點（格式查核）

狀態：已結案 → [回報](<../Claude Codex Discussion/2026-11-30-question-type-modules-format-review.md>)｜完成：Fable 5.2 high 2026-11-30 查完，Claude 已核對，處理在[任務說明 2-6](../../../../../apps/Cards/docs/tasks/question-type-modules.md#2-6-格式查核的處理)｜等誰：—

依 [D-140](../../../../../docs/decisions.md#d-140-fable-規劃opus-執行codex-查核) 第 4 點與 [quality.md〈開工前的格式查核〉](../../../../../docs/agents/quality.md#開工前的格式查核)：[任務說明](../../../../../apps/Cards/docs/tasks/question-type-modules.md) §2 改 `排序` 的認法（[syntax §2-3](../../../../../apps/Cards/docs/syntax.md)）：非英文的卡組，名稱結尾 `排序`、沒寫 `全詩`、好幾題、每一題都讀得成句子的目標，從照翻面變成句子排序。§2 等這份查核通過才開工（任務說明 §2-5）。

遵守 repo 根目錄的 `AGENTS.md`。請新開一個 session，沒參與寫這份任務說明。

## 基準

分支 `claude/project-thread-vpoerm` 上這份請求所在的 commit（`git log -1 --format=%H -- apps/Cards/docs/tasks/question-type-modules-format-review.md`），hash 寫進回報。第 B 步的程式還沒寫；同一個分支上先有第 C 步（去格式一處，行為不變）的 commit，和這次查核無關。對照已發布版本用 `git show v0.6.0:<路徑>`（正式 vault 裝的版本）。

## 讀什麼

- [任務說明](../../../../../apps/Cards/docs/tasks/question-type-modules.md) §2（2-1～2-5），§1-5（`KIND_NEEDS`）。任務說明寫的 `parse.ts:371` 現在在 `src/core/deck/question-types.ts` 的 `readEarlier`：`const sentence = english ? readSentence(target) : null;`。
- [syntax](../../../../../apps/Cards/docs/syntax.md) §2-3 的〈全詩順序卡〉〈英文的句子排序〉（含〈好幾種順序都對〉）、§2-8 題目指紋、§5 的 `cell`、`pick`、`also` 與〈比較卡的紀錄〉、§0-1 需要版本。
- 決定：[D-193](../../../../../docs/decisions.md#d-193-英文的學習地圖詞是根句型是骨架) 第 8 點、[D-187](../../../../../docs/decisions.md#d-187-全詩順序卡一首一張放在這首最後) 第 3 點、[D-204](../../../../../docs/decisions.md#d-204-全詩順序卡的版面一句一列解釋緊接每句只有打勾有顏色) 第 6 點、[D-248](../../../../../docs/decisions.md#d-248-排序是自己一種題型)、[D-238](../../../../../docs/decisions.md#d-238-英文的句子排序好幾種順序都對時都算對)、[D-240](../../../../../docs/decisions.md#d-240-另一種排法的格外只准標點不同)、[D-233](../../../../../docs/decisions.md#d-233-題型照形式分各科與題庫共用配對單選也進每天複習)。
- 程式：`src/core/deck/kinds/order.ts`（`readOrder`、`readSentence`、`sentenceCells`、`readOthers`）、`src/core/deck/question-types.ts`（`readEarlier`、`KIND_NEEDS`）、`src/core/study/`（句子排序怎麼組卡、寫紀錄；翻面的填空怎麼輪替）、`src/review/english.ts` 的 `isEnglish`、`src/ui/OrderCard.tsx`（`lang="en"`、`is-english`、`breakFirst`）、`src/ui/rendered.ts`（`postProcess`、`insertMarkedSlots`、`englishBeside`）、`src/core/ai/check.ts` 的 `english-order-*`。

## 提案（§2-2，還沒實作）

1. `readEarlier` 拿掉 `english ?`：非英文的卡組，`readOrder` 讀不成（好幾題）時也試 `readSentence`。一題的照舊先被 `readOrder` 讀成全詩。
2. 呈現照卡組的科目，解析時算好、存進 `SentenceOrder`（例如多一個語言的欄位）：非英文的 `starts` 全是 false、畫面 `lang="zh-Hant"`、不加 `is-english`、不念；`postProcess` 收到卡組的語言，中文不看 `englishBeside`。
3. `syntax.md` 第 267 行「不符合時（好幾題…）照原題型出」改成好幾題的各科都讀成句子排序；英文那一段的「科目是英文的卡組裡」照 D-ID 改。

## 要查的事

1. **和已有的決定、syntax.md 有沒有矛盾**：D-193 第 8 點、D-187 第 3 點、syntax 第 267、269、289 行（「別科」的另一種排法不算）。
2. **舊版與舊資料**：
   - 0.6.0 與更早的版本照翻面出這種目標，新版照句子排序出；同一個目標兩台裝置版本不同時，兩種紀錄混在一起（翻面填空的輪替、句子排序的 `cell`、`pick`、`also`）會不會讀錯、排錯或擋住讀取（讀取閘門、`need`）。
   - 已經用翻面複習過的這種目標，升級後變成句子排序：舊紀錄的指紋、輪替歷史接不接得上，排程會不會跳。
   - `KIND_NEEDS` 的排序是 `null`（不加需要版本）：這次還成立嗎。
3. **邊界**：
   - 沒寫科目的卡組（任務說明 §2-4 列的 `english-order.test.ts:44`），好幾題時會變。
   - 另一種排法（D-238）：`readSentence` 會順便讀 `另一種排法：`，非英文的句子排序是不是也認，和 syntax 第 289 行「別科不算」怎麼對。
   - 句末標點容錯（`FINAL` 只認 `.?!`）、詞塊的純文字規則（`plainOr block`）放到中文、單位、化學式（`==mL==`、`==pH==`）時有沒有讀錯。
   - 有一題讀不成句子（只有一格、問答題、詞塊有連結）時照翻面，不提示：家長看不出為什麼這一個目標沒變點選，要不要提示。
4. **測試**：§2-4 的驗收少了哪些該寫成測試的。

只回報有證據的；不擴張成新的功能。

## 回報

只回報，不改產品程式與文件。寫在 `apps/Cards/docs/Claude Codex Discussion/<查核那天>-question-type-modules-format-review.md`，標題下第一行寫狀態（`狀態：待審｜下一步：Claude 核對回報、改任務說明 §2｜等誰：Claude`）。每項寫結論、證據、建議（照寫／改寫法／加例子），區分「已重現」與「看規格推斷」；照 [D-207](../../../../../docs/decisions.md#d-207-l2-的發現先分一定修可記限制交使用者選修法先收窄最後才加機制) 第 2 點分成一定修、可記限制、交使用者選。
