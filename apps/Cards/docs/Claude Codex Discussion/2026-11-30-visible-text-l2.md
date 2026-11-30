# 題型模組第 C 步（去格式一處）的 L2 審查

狀態：待審｜下一步：Fable 5.2 high（使用者 2026-11-30 在決定卡選，代替 Codex）審第一輪、寫在本檔〈第一輪〉｜等誰：Codex

## 審查請求

遵守 repo 根目錄的 `AGENTS.md`。請新開一個 session，沒參與這次實作。只審查，不改產品程式與文件；可以在隔離的暫存資料夾重現。

### 審查對象

- repo `kuohappiness/Essence`，分支 `claude/project-thread-vpoerm`。
- 基準：`origin/main` 的 `db52909dc9fd29c1adc0d39d16d8bfeafe6664bb`（分支從這裡開）。
- 待審：`527243b1`（去格式一處）、`0d9b6105`（規格表補兩列）（`git log --oneline db52909d..HEAD -- apps/Cards/src apps/Cards/tests apps/Cards/eslint-suppressions.json` 列出的程式 commit）。沒有未提交的修改。
- 同一個分支另有第 B 步格式查核的請求（`apps/Cards/docs/tasks/question-type-modules-format-review.md`），不在這次審查範圍。

### 規格與優先順序

- [任務說明](../tasks/question-type-modules.md) §3（3-1～3-5）與〈結果〉的〈第 C 步〉（實作者寫的做法與差分結果）。
- 依據：[D-207](../../../../docs/decisions.md#d-207-l2-的發現先分一定修可記限制交使用者選修法先收窄最後才加機制)（修法先收窄）；`fingerprint`（`parse.ts`）照原文不經過去格式，是複習紀錄與出題歷史的身分（P1，`AGENTS.md`〈Code Review Rules〉）。
- [syntax.md](../syntax.md) §2-3（比較卡、多音字、句子排序、接句、打字）、§2-6 題目的寫法：使用者寫進筆記的格式這次沒有改。

### 行為與風險

- **這次是純重構**：每一種用法照合併前各處自己的寫法搬進 `src/core/deck/visible.ts`，對任何輸入新舊逐字相同（§3-3 的不變量 1～6）。〈可以不一樣〉那幾類（句首、`foldPick`、朗讀、補充分行）實作者選擇不改，也要逐字相同。
- 公開介面：`src/core/deck/index.ts` 多 `compareKey`、`plainOr`、`stripEmphasis`、`visibleText`，少 `pickKey`、`choiceStem`；`withoutComments` 改從 `visible.ts` 匯出。
- 主要呼叫端：`kinds/`（比較卡、多音字、句子排序、接句、打字、單選、配對）、`base-form.ts`、`typed-answer.ts`、`review/english.ts`、`review/extras.ts`、`core/ai/check.ts`、`core/ai/prompt.ts`。
- 不可破壞的性質：比較卡的組身分與答案比對（`compareKey`）、多音字的同一句（`compareKey` stem）、打字答案、文法提示、句子排序的詞塊與句首、接句的切句、補充分行、AI 草稿的幾條檢查；指紋。
- 掃描測試（`tests/visible.test.ts` 最後一個）：`src/` 裡 `.replace`、`.replaceAll` 的第一個參數含強調、註解、連結、程式碼記號的，只能在 `visible.ts` 或允許清單（13 項，各附原因）。

### 驗證方式

- `cd apps/Cards && npm ci && npm run check`（型別、lint、knip、全部測試）。
- 差分腳本不進 repo；做法與數字在任務說明〈結果〉的〈第 C 步〉。審查者可以自己寫一支：舊版用 `git worktree add <暫存> db52909d` 載入，內部函式在暫存副本的檔尾加 `export`。
- 沒跑的：兩個正式 vault 的 `compare-versions`（要使用者的電腦，L2 之後跑）；§3-4 平台事實表第二列（只有和現在不一樣的格子要在 Windows 看，這次沒有不一樣的，所以沒跑）。
- iPhone：畫面沒有改，不需要。

### 實作者自己選的做法（請先看這些）

1. `visibleText` 照用法分 `'blanks' | 'starts' | 'speech'` 三種，不是 §3-2 的 `{ marks: 'keep' | 'drop' }`：句首、朗讀照合併前各自的寫法，沒有改用數空格那一套（§3-3〈可以不一樣〉沒採用，D-207）。
2. `stripEmphasis(text, preset)` 用六組有名字的設定（`paired`、`marks`、`bold`、`typed`、`block`、`wrapped`），每一組是原本的 regex 串，不是由「哪幾種記號、要不要成對、看不看字界」組出來。
3. `plainOr(text, kind)` 四種：`block`、`sentence`、`couplet`、`extras`；`extras` 回傳的是整段簡單格式拿掉後的字，只用來判斷。多音字的換行與清單記號仍在 `polyphone.ts`。
4. `compareKey(text, { stem, unpaired })`：`unpaired` 是 AI 草稿的 `foldPick`（不成對的 `**`、`==` 也拿）。
5. `countBlanks` 留在 `kinds/shared.ts`，改用 `visibleText(…, 'blanks')`；`foldWidth`、`withoutComments` 搬進 `visible.ts`。
6. `.map(pickKey)` 改成 `.map(item => compareKey(item))`（第二個參數是選項，不能直接傳給 `map`）。

### 回報與權限

每項發現寫觸發條件、預期／實際、影響、位置與證據，區分「已重現」「靜態推斷」「待驗證」，標真實路徑會不會發生與發生機率（code-quality 的 `review.md`〈審查請求範本〉）。照 D-207 分一定修、可記限制、交使用者選。寫在本檔〈第一輪〉，標題下的狀態行改成「待修」或「再審通過」。
