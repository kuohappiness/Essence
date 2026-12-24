# 打字卡答錯時的原字（L2）

狀態：已結案｜完成：第一輪[報告](<../Claude Codex Discussion/2026-11-30-typed-wrong-input-l2.md>)，處理在[任務說明](../../../../../apps/Cards/docs/tasks/typed-wrong-input.md)〈結果〉｜等誰：—

[任務說明](../../../../../apps/Cards/docs/tasks/typed-wrong-input.md)（D-256）：打字卡第 1 步拼錯時，複習紀錄那一行多寫選填欄位 `input`，存孩子送出的原字（最多 100 個 code point），格式在 [syntax §5](../../../../../apps/Cards/docs/syntax.md#5-複習紀錄) 的欄位表。開工前的格式查核由 Fable 5.2 high 代查（[回報](<../Claude Codex Discussion/2026-11-30-typed-wrong-input-format-review.md>)），處理在任務說明〈格式查核〉。複習紀錄屬於[高風險範圍](../../../../../docs/agents/quality.md#高風險範圍要做-l2)。

遵守 repo 根目錄的 `AGENTS.md`。請新開一個 session，沒參與實作。

## 範圍

- **待審**：`git diff origin/main...` 到這份請求所在的 commit（`git log -1 --format=%H -- apps/Cards/docs/tasks/typed-wrong-input-l2.md`），分支 `claude/project-thread-7x5hjs`，每個 commit 看自己的差異。
- **讀**：任務說明 §1、§2、§4、〈格式查核〉；syntax §5 的 `input` 那一列；D-256（PR #157 的 `docs/decisions.md`，起草時編號 D-255）。
- **重點**：紀錄的寫入與重播不受影響（`entries.ts`、`history.ts`）；`typed.ts` 只在第 1 步 `wrong` 記下原字，回看改評分照抄；測試的預期值是不是獨立手寫；既有測試改動有沒有放寬斷言。

## 回報

只回報，不改產品程式與文件。寫在 `apps/Cards/docs/Claude Codex Discussion/<審查那天>-typed-wrong-input-l2.md`（新檔），標「第一輪」，標題下第一行寫狀態（`狀態：待審｜下一步：Claude 核對｜等誰：Claude`）。每項寫觸發條件、預期與實際、影響、位置與證據，區分「已重現」與「看程式推斷」；照 [D-207](../../../../../docs/decisions.md#d-207-l2-的發現先分一定修可記限制交使用者選修法先收窄最後才加機制) 分。照 [D-171](../../../../../docs/decisions.md#d-171-省-token-靠縮短上下文不靠少審或換模型)，第四輪之後停下交給使用者。最後一行寫沒查的項目與原因。

## 結果

第一輪產品程式沒有發現，處理在[任務說明](../../../../../apps/Cards/docs/tasks/typed-wrong-input.md)〈結果〉。

延後的測試：「補測：打字卡 `input` 的 iPhone 實機」（同任務說明〈結果〉）。
