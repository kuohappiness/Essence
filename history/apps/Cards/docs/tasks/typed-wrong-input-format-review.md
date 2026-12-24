# 打字卡答錯時的原字（格式查核）

狀態：已結案｜完成：Fable 5.2 high 代查（使用者 2026-11-30 選）的[回報](<../Claude Codex Discussion/2026-11-30-typed-wrong-input-format-review.md>)，處理在[任務說明](../../../../../apps/Cards/docs/tasks/typed-wrong-input.md)〈格式查核〉｜等誰：—

依 [D-140](../../../../../docs/decisions.md#d-140-fable-規劃opus-執行codex-查核) 第 4 點與 [quality.md〈開工前的格式查核〉](../../../../../docs/agents/quality.md#開工前的格式查核)：[任務說明](../../../../../apps/Cards/docs/tasks/typed-wrong-input.md) §2 在複習紀錄的作答行加一個選填欄位 `input`（打字卡第 1 步拼錯時孩子送出的原字，D-256）。

遵守 repo 根目錄的 `AGENTS.md`。請新開一個 session，沒參與寫這份任務說明。

## 基準

分支 `claude/project-thread-7x5hjs` 上這份請求所在的 commit（`git log -1 --format=%H -- apps/Cards/docs/tasks/typed-wrong-input-format-review.md`），hash 寫進回報。§2 是提案，已先寫進分支上的 syntax §5 的欄位表（`input` 那一列），程式也照提案先寫了（`git diff origin/main...` 看）；查核看的是格式，程式只在判斷格式需要時看。對照已發布版本用 `git show v0.6.0:<路徑>`（正式 vault 裝的版本）。D-256 的全文在 PR #157 的 `docs/decisions.md`（起草時編號 D-255）；`main` 還沒有時用 `git fetch origin pull/157/head` 讀。

## 讀什麼

- [任務說明](../../../../../apps/Cards/docs/tasks/typed-wrong-input.md) §1、§2、§4。
- [syntax §5](../../../../../apps/Cards/docs/syntax.md#5-複習紀錄) 的欄位表、〈比較卡的紀錄〉的〈舊版〉〈衝突副本〉、[§5-2](../../../../../apps/Cards/docs/syntax.md#5-2-讀不懂的行)、[§5-3](../../../../../apps/Cards/docs/syntax.md#5-3-還原檔)。
- 決定：D-256、[D-115](../../../../../docs/decisions.md#d-115-回頭查要用的證據先收好) 第 2 組、[D-120](../../../../../docs/decisions.md#d-120-今天的佇列的細節)（`typed`）、[D-121](../../../../../docs/decisions.md#d-121-打字卡答錯時的三步流程)、[D-158](../../../../../docs/decisions.md#d-158-打字卡看起來一樣的字元與多按的空白不算錯照打可以跳過)、[D-084](../../../../../docs/decisions.md#d-084-回看上一張與滑動手勢)、[D-149](../../../../../docs/decisions.md#d-149-更新與相容版本紀錄讀取閘門與正式安裝) 第 3 點。
- 程式：`src/core/study/entries.ts`（`encodeEntry`、`encodeNew`、`parseLine`）、`src/core/study/history.ts`（`sameReview`）、`src/review/typed.ts`、`src/core/study/index.ts` 的 `typedKey`；讀紀錄的工具（`tools/` 底下用到 `.jsonl` 的）。

## 要查的事

1. 和已有的決定、syntax.md 有沒有矛盾（欄位名稱、順序、「程式不讀」的說法）。
2. **舊版與舊資料**：`0.6.0` 與更早的版本讀到有 `input` 的行會怎樣（讀取閘門、`need`、壞行救回、還原的比對）；repo 裡讀紀錄的工具會不會因為多一欄出錯。
3. **原字的內容**：iPhone 輸入框可能送進來的字（自動更正、全形、不換行空白、emoji、注音輸入法組字中的字、貼上的換行）寫進 JSON 後，會不會讓一行壞掉或讀回不同；`input` 會不會碰到 §5-2 的救回規則（例如字串裡有 `{"t":`）。
4. **上限**：100 個 code point 合不合理、切法（不切開 surrogate pair；組合字元會不會被切開，要不要改成照字素）。
5. **回看改評分、衝突副本、還原**：§2 第 4～6 點夠不夠，有沒有漏的路徑。
6. **邊界與測試**：§4 的驗收少了哪些該寫成測試的。

只回報有證據的；不擴張成新的功能。

## 回報

只回報，不改產品程式與文件。寫在 `apps/Cards/docs/Claude Codex Discussion/<查核那天>-typed-wrong-input-format-review.md`，標題下第一行寫狀態（`狀態：待審｜下一步：Claude 核對回報、改任務說明 §2｜等誰：Claude`）。每項寫結論、證據、建議（照寫／改寫法／加例子），區分「已重現」與「看規格推斷」；照 [D-207](../../../../../docs/decisions.md#d-207-l2-的發現先分一定修可記限制交使用者選修法先收窄最後才加機制) 分：一定修、可記限制、交使用者選。最後一行寫沒查的項目與原因。
