# 英文換三層收尾的 L2（PR #217）

狀態：待審｜下一步：Codex 第一輪審查｜等誰：Codex

## 審查請求（第一輪）

- **審查對象**：repo `kuohappiness/Essence`，分支 `claude/project-thread-h98iq1`（PR #217）。基準 main `614adf56`（分支的共同祖先）；待審 commit 是分支最新的 commit（`git log -1`），程式改動在 b1854226、9bd21c70、f5dc1e23，其餘是文件。沒有未提交的修改。
- **規格與優先順序**：[英文換三層的外掛程式](../tasks/english-three-layer-plugin.md) §5 與〈結果〉的「§4 第 5 點與 §5」（Codex 契約查核 F1～F3 的修法）；拆篇與整理的原規格 [AI 製卡最小版](../tasks/ai-cards-mvp.md) §4；格式 [syntax.md](../syntax.md)（引言框 §2-9 附近、程式碼區塊的邊界）。D-238、D-240（另一種排法）。
- **行為與風險**：
  - 新函式 `unglue`（`apps/Cards/src/core/ai/reply.ts`），只由 `inspectReply`（`src/core/ai/draft.ts`）在分段沒錯時、拆篇前呼叫；加深（`deepen-write.ts`）不用。它在卡組段裡兩種行前面補一個空行：① `blocksOf` 讀成 `cont`、頂格、整行等於篇名開頭或「篇名開頭＋空白＋篇名」的行；② 引言框裡（拿掉 `>` 再 `blocksOf`）自己開一個段落或接續行的標題行（`calloutHead`）。補的行在原文的行號照下一行。
  - 不可破壞的性質：存的卡組照原文（只多空行）；報錯行號照原文；程式碼區塊裡（框外或框裡）的字不動；縮排的接續行、和篇名只有開頭相同的行不拆；`planDraft` 讀回核對照樣過；`removed`、`adds`、`reasons` 用的行號（整理後的行）和補行後的 `normalized` 一致。
  - 刻意改變的行為：頂格、整行是篇名的行一律拆篇。原本整類測試的期望「和筆記的讀法（listTree）一致」，在「分隔線縮在項目裡、篇名緊接在後」那一格期望存成一篇，現在改成兩篇（`tests/ai-cards.test.ts`〈分隔線只歸還開著的項目〉）。
  - 英文規則 v1.1（`card-rules/english-v1.md`、`next/english.md` v0.11）只加一句排序的限制，送出的字數與雜湊照實改（`ai-rules-core.test.ts`）。
  - 延後的：Cards backlog〈技術債〉新加的 5 列（note-kind 誤報、點選填空「不要」、字首題、例句分行條件、候選加入的位置）。
- **驗證方式**：在 `apps/Cards` 跑 `npm ci`、`npm run check`（commit hook 已在 b1854226、9bd21c70、f5dc1e23 跑過 Cards 完整檢查並通過；CI 綠燈）。相關測試：`tests/ai-cards.test.ts` 的〈頂格的篇名行緊接在清單後面也照篇名拆〉〈引言框的標題行緊接在另一個框後面也分成兩個框〉〈分隔線只歸還開著的項目〉。沒跑：Obsidian 裡存這種黏住的回覆（同一套 `inspectReply`、`planDraft`，2026-12-10 已在 Windows Obsidian 存過正常的 U3 回覆）。
- **實作者自己選的做法**（請先看）：
  1. 黏住時自動補空行、照分開的寫法存，而不是擋下要家長重貼（家長不改題目；理由：AI 少一個空行時意圖明確）。
  2. 只認頂格、整行等於篇名的 `cont` 行；不處理篇名黏在引言框後面（`blocksOf` 已讀成段落，原本就拆得開）。
  3. 補的空行在原文的行號照下一行。
  4. 引言框裡照 `check.ts` 的讀法找標題行（PR #217 GitHub Codex P2 修的）。
  5. F3 只改規則（不放寬程式）：`order-alt-invalid` 在 AI 草稿算錯誤是 tasks/sentence-order-alternatives.md §6 的設計。
- **回報與權限**：只審查，不改檔；可以在隔離環境重現。每項發現寫觸發條件、預期／實際、影響、位置與證據，標「已重現／靜態推斷／待驗證」，以及真實路徑會不會發生與機率。用繁體中文。
