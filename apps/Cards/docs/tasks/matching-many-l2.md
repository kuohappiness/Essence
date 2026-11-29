# 配對第 2 段連連看（L2 審查請求）

狀態：待審｜下一步：第一輪，審查者是 Fable 5.2 high（Codex 的 Sol 在使用者的帳號用不了，使用者 2026-11-29 在決定卡選）｜等誰：Claude

遵守 repo 根目錄的 `AGENTS.md`。建議推理等級：**高**。請**新開一個對話**；只審查、不改產品程式，可以在隔離環境重現。

[任務說明](matching-many.md) §2～§10：有選項行的目標，答案可以用 `;;` 接好幾個；同一組有一題這樣，整組每一列都可以放好幾個（`Single.many`），一列要剛好放對才算對，`pick` 記成清單（[D-252](../../../../docs/decisions.md#d-252-連連看配對一列可以放好幾個答案)）。寫進筆記的寫法多一種、複習紀錄的 `pick` 多一種形狀、作答與判分，屬於高風險範圍；`AGENTS.md`〈Code Review Rules〉的 P1 範圍都碰得到。

## 審查對象

- 分支 `claude/project-thread-uhawjp`（PR #138）；和 `main` 的共同祖先 `e99c3a4e946f881c03021654d0f076425841f304`。
- 程式在六個 commit，照任務說明的章節：
  - `e36cc37f` 認法與比較工具（§2、§3、§9）
  - `809012c0` 組卡、作答、判分與紀錄（§4、§5）
  - `b320e757` 畫面（§6）
  - `e143da28` AI 草稿的檢查與加題核對（§7）
  - `c4dbc093` 社會的規則與版號（§8）；試作停損成立，請求所在的 commit 整段拿掉
  - `836485ce` 文件（§10）與兩個草稿檢查的例子
- `8223fd4c` 是示意頁（使用者看過說「可以」）、`1761a38d` 是試作的紀錄，不審。沒有未提交的修改。

## 第一輪

- **待審**：共同祖先到這份請求所在的 commit（`git log -1 --format=%H -- apps/Cards/docs/tasks/matching-many-l2.md`）的差異。
- **規格**：任務說明 §2～§10 與〈驗收〉；D-252、D-249、D-250；`apps/Cards/docs/syntax.md` §2-3〈單選與配對〉、§5 的 `pick`。規格之間有衝突的列成問題。任務說明裡 Codex 前兩輪的發現（R1～R12 與第二輪）已經寫進正文，請看實作有沒有照做，不重審規格本身。
- **不可破壞的性質**：沒有 `;;` 答案、選項頭尾沒有分號的卡組，讀法、組卡、作答、紀錄和第 1 段完全一樣；`v0.6.0` 與第 1 段（`bad3e103`）讀新寫法照任務說明 §2 的表，指紋相同；兩個舊版的 `parseLine` 讀 `pick` 是清單的行都是合法的作答；補 ID、改縮排、加進已有、搬候選不動答案那一行，寫回冪等。
- **驗證方式**：在 `apps/Cards/` 跑 `npm run check`（型別、lint、knip、全部測試）。實作者在雲端 Linux（Node 24）每個改程式的 commit 都跑過，最後一次 3,458 項、0 失敗。跨版本的測試要 git 的 `v0.6.0` 標籤與 `bad3e103`（`tests/helpers/old-version.ts` 把 repo clone 到暫存資料夾再跑）。沒跑的：Windows 與 iPhone 的畫面、兩個正式 vault 的 `compare-versions`、§8 的試作（都在使用者的電腦另外做）。真的畫面用雲端的截圖工具看過作答中、再選、結果三張。
- **實作者自己選的做法**（規格沒寫或寫「由實作定」的，請先看）：
  1. `many` 的卡，`Blank.answer` 不放值，只有 `answers`；L1 列了讀 `Blank.answer` 的三處（`compose.ts` 的比較卡補一句、`pick.ts` 的 `createPick`、`PickCard.tsx` 的對照），都碰不到 `many` 的卡（任務說明〈結果〉）。
  2. `Single.many` 在 `parseDeck` 的最後一步定（`parse.ts` 的 `manyGroups`）：照 `Single.key` 分組，暫停的、沒有 ID 的也算。
  3. 作答流程另寫一支 `src/review/pick-many.ts`，第 1 段的 `pick.ts` 只在 `createPick` 開頭多一行轉過去；共用的常數搬到 `pick-shared.ts`。新的動作 `unpick`（點小塊拿掉並換到那一列）。
  4. 再選時：第一次就按沒印象的列不能改、顯示「？」；結果時那一列的字全部標「漏了」。再選時按沒印象，結果照第一次放的字標。
  5. 結果的小塊：對的與差一點的列照最後放的字、上同一種顏色；沒印象的列先列最後放的字（對的「留著」、錯的「劃掉」），再補上漏的。
  6. 紀錄：`also` 的每一格也照同樣的規則檢查 `pick`（`entries.ts`）；`PickWords` 型別。
  7. 比較工具：沒有 `many` 的單選，如果某一題的答案超過一個就丟錯（不該出現）。
  8. AI 的檢查：`leaks` 本身改成每一個答案都看（草稿與加進已有都用它）；新的 `takesAll`（照比對鍵）、新代碼 `single-all-answers`；加進已有的目標先查全選、再查寫出答案。`verify` 比其他目標時把單選的 `many` 一律當成 `false` 再比。
  9. 社會的規則（§8）：`c4dbc093` 寫進 `pickRules`，試作停損成立，之後的 commit 整段拿掉、版號退回，和 `main` 一樣（任務說明〈結果〉）。請看拿掉之後版號、比較測試工具的任務段與測試是否和 `main` 一致；規則本身不審。
- **回報**：寫在 `apps/Cards/docs/Claude Codex Discussion/2026-11-29-matching-many-l2.md`（新檔），標「第一輪」；照 [code-quality 的審查請求範本](../../../../.claude/skills/code-quality/review.md#審查請求範本)〈回報與權限〉。照 D-171，第四輪之後停下交給使用者。
