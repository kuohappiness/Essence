# 題型模組第 C 步（去格式一處）的 L2 審查

狀態：已結案｜完成：第一輪沒有一定修、沒有 P1；F1 補了例子，F2、F3 記成限制，不再送審（Claude 回應在最後）；合併前還要兩個 vault 的 `compare-versions`，寫在任務說明｜等誰：—

## 審查請求

遵守 repo 根目錄的 `AGENTS.md`。請新開一個 session，沒參與這次實作。只審查，不改產品程式與文件；可以在隔離的暫存資料夾重現。

### 審查對象

- repo `kuohappiness/Essence`，分支 `claude/project-thread-vpoerm`。
- 基準：`origin/main` 的 `db52909dc9fd29c1adc0d39d16d8bfeafe6664bb`（分支從這裡開）。
- 待審：`527243b1`（去格式一處）、`0d9b6105`（規格表補兩列）（`git log --oneline db52909d..HEAD -- apps/Cards/src apps/Cards/tests apps/Cards/eslint-suppressions.json` 列出的程式 commit）。沒有未提交的修改。
- 同一個分支另有第 B 步格式查核的請求（`apps/Cards/docs/tasks/question-type-modules-format-review.md`），不在這次審查範圍。

### 規格與優先順序

- [任務說明](../../../../../apps/Cards/docs/tasks/question-type-modules.md) §3（3-1～3-5）與〈結果〉的〈第 C 步〉（實作者寫的做法與差分結果）。
- 依據：[D-207](../../../../../docs/decisions.md#d-207-l2-的發現先分一定修可記限制交使用者選修法先收窄最後才加機制)（修法先收窄）；`fingerprint`（`parse.ts`）照原文不經過去格式，是複習紀錄與出題歷史的身分（P1，`AGENTS.md`〈Code Review Rules〉）。
- [syntax.md](../../../../../apps/Cards/docs/syntax.md) §2-3（比較卡、多音字、句子排序、接句、打字）、§2-6 題目的寫法：使用者寫進筆記的格式這次沒有改。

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

## 第一輪

審查者：Fable 5.2 high（沒參與實作，替 Codex 代審，使用者 2026-11-30 選）。（審查者的工具不能寫檔，全文由 Claude 原樣存進來；審查者建議的狀態行是「待修｜下一步：沒有一定修、沒有 P1；Claude 補 F1 的例子（不加機制、不必再送 L2），F2、F3 記成已知的限制，之後照原訂在使用者的電腦跑兩個 vault 的 `compare-versions`｜等誰：Claude」。）

**結論**：新舊行為沒有找到任何不同。發現 3 項，都不是行為上的錯：一定修 0 項；不加機制、不必再送 L2、建議直接補的 1 項（F1）；可記限制 2 項（F2、F3）；交使用者選 0 項（F2 有一個要不要加寬的選項，不做也可以）。指紋與複習紀錄的身分沒有變，沒有 P1。

### 審的範圍

- 待審：分支 `claude/project-thread-vpoerm` 的 `16fc7fba`；程式 commit 是 `527243b1`、`0d9b6105`。基準 `db52909d`（`git merge-base` 確認）。`db52909d..16fc7fba` 在 `apps/Cards/src`、`tests`、`eslint-suppressions.json` 只改了 19 個檔，都是去格式這件事的；`parse.ts`（`fingerprint`）不在裡面。之後分支上的 commit（含第 B 步的 `d3f36dee`）不在這次範圍，行號都是 `16fc7fba` 的。
- 做法：在暫存的 worktree 與副本裡跑，沒有改主工作樹的任何檔案。差分腳本是自己寫的（沒有實作者的腳本可重跑），輸入的產生方式也和〈結果〉寫的不同。

### 跑了什麼

1. **`npm run check`**（`16fc7fba`，Node v24.22.3；`node_modules` 用 symlink 指到主工作樹的安裝，沒有另外 `npm ci`）：型別、lint、knip 都過；測試 3,556 個，3,552 通過、4 略過、0 失敗。
2. **逐行對照 diff**：六組 `stripEmphasis`、`visibleText` 三種、`plainOr` 四種、`compareKey` 的 regex 與先後、旗標，和基準各處的寫法逐字一樣；`foldPick` 的 `fromCodePoint`／`[\s　]` 和 `foldWidth`／`\s` 等價；`SIMPLE` 是唯一帶 `g` 的模組常數，只用在 `.replace`，沒有 `lastIndex` 殘留的問題；`.map(item => compareKey(item))` 五處都改了，沒有直接傳函式的。
3. **函式層級差分**：舊版從 `db52909d` 的副本載入（內部函式在副本檔尾加 `export`），新版從 `16fc7fba`。1,232,826 個字串，每個比 45 種（另 4 種兩個參數的：`mentions`、`leaks`、`answerShown`、`takesAll`）。**沒有差異。**
   - 輸入：57 個記號（強調、連結、嵌入、註解、HTML、跳脫、字元參照、全形、零寬字元、組合字元、康熙部首、換行與 `\r` 等）長度 1～3 全部排過，其中 28 個長度 4 也全部排過，共 803,155 個；隨機接片段 400,000 個（成對、巢狀、不成對的包法都有）；`tests/` 裡每一個字串常值整段、逐行、照 `::` 與冒號切開，29,671 個。
   - 比的 45 種包含請求點名的每一項：`pickKey`↔`compareKey`、`choiceStem`↔`stem`、`foldPick`↔`unpaired`（內部函式與照原始碼抄的各比一次）、`unbold`↔`paired`、`marks`、`bold`（`replaceAll` 與 regex 兩種原寫法）、`typed`、`wrapped`、`plainBlock`↔`block`、`sentence`、`couplet`、`extras`、`visibleOf`↔`blanks`、句首的 `visibleText`↔`starts`、`plain`↔`speech`、`countBlanks`、`plainSentence`、`coupletLines`、`closed`、`anchorBreak`、`splitTranslation`、`typedAnswer`（兩種標籤）、`pairWordOf`、`readTyping`、`splitName`、`membersOf`、`readGroup`、`englishParts`、`lineSpeech`、`fillBlank`、`typedSentence`、`sentenceLead`、`opensFirstBlock`、`allOrNone`、`asksWhichOf`、`answerItems`、`readOptionLines` 等。
   - 每個分支走到的筆數最少的是 `splitTranslation` 分兩行 1,290、`readGroup` 讀得出組 2,301、`wrapped` 拿掉整段粗體 2,729；其餘都在 6,000 以上（例如有不成對的記號 240,686、`stem` 的 NFKC 改到全形以外的字 144,533、字元參照算成空格 23,238、詞塊收了又拿掉記號 21,553）。
4. **卡組層級差分**：99,179 份卡組（186,260 個目標、272,517 題的指紋）。每份比 `parseDeck` 的整個結果（一般、`bare`、`layout` 三種，含 `targets`、`problems`、每一題的 `fingerprint`）、`needsOf`、每個目標的 `learnedWord`、`baseForm`、`typedHint`、`choiceProblems`、`pickWord`、`learnedWords`，和同一份文字的 AI 草稿 `check`。**沒有差異。**
   - 輸入：11 份種子卡組（句子排序兩份含另一種排法、文法、變化與英翻中、多音字兩份、比較卡、接句、全詩、單選與配對、一般問答與補充）加 4 份 AI 草稿，每份在題目、名稱、答案裡隨機插一段、包一段、刪一字、重複一段，共 88,783 份；`tests/` 裡含 `::`、`==`、`＿` 的字串當卡組，單行的再放進 8 種名稱底下，10,396 份。
   - 認成的題型：句子排序 8,664（第一格句首 true 7,566、false 16,396）、多音字 4,408、比較卡 17,151、接句 16,643、文法 17,752、變化 11,643、單選 12,726、全詩 8,339。
5. **差分抓不抓得到**：自己放 5 個改壞的 `visible.ts`（和實作者那 5 個不同）：`paired` 的先後對調、句首不認圖片的 `!`、`compareKey` 的空白只認半形與全形空白、補充分行不看結尾空白、朗讀的嵌入不能跨行，函式層級都報出不同（最後一個只有窮舉那一批抓到，輸入是 `![[\n]]`）。
6. **掃描測試**：在副本的 `src/` 放 20 種寫法的探針檔跑 `tests/visible.test.ts`（結果在 F2）。
7. **現有測試釘住多少**：17 個各改一行的 `visible.ts`，各跑全部測試（結果在 F1）。
8. **其他**：ESLint 基準新舊都是 13 筆 lookbehind（`order.ts` 1、`extras.ts` 1 → `visible.ts` 2）；`boundaries.test.ts` 的匯出清單和請求寫的一樣（多 4 少 2，`withoutComments` 照舊）；規格表一、二每一格對照程式看過，沒有寫錯的格子；`deck.test.ts` 的效能測試新舊各跑三次，新版沒有變慢（約 120～135 ms 對 140～148 ms）。

### 沒跑的

- 兩個正式 vault 的 `compare-versions`：這裡沒有使用者的 vault，照請求留到 L2 之後。
- Obsidian、Windows、iPhone：畫面沒有改，照請求不看。
- 實作者的差分腳本：不在 repo，沒有重跑；上面的數字都是自己的腳本。
- 基準 `db52909d` 的 `npm run check`：只載入它的函式來比，沒有整套跑。
- F1 的改壞只試了 17 個單行的，不是全部可能的改法。

### 一定修

沒有。

### 不加機制、不必再送 L2，建議直接補

**F1｜規格（§3-5「每一格至少一個例子」）｜現有測試沒有釘住 11 個邊界，其中 3 個在 `compareKey`（比較卡的組身分）｜已重現**

- **觸發條件**：不是現在的錯。之後有人改 `visible.ts` 的某一行（例如把兩個 regex 對調、把 `\s` 換成列舉的空白），而差分腳本不在 repo。
- **預期／實際**：`visible.ts` 開頭寫「要改一種用法，改這裡的那一格與規格表，tests/visible.test.ts 每一格有一個例子」，§3-5 要規格表的欄是四個函式。實際上 `compareKey` 沒有欄，只有一段文字加 7 個斷言；把下面任何一行改壞，測試照樣通過（17 個裡 11 個活下來，6 個被抓到）。實作者自己的第 ③ 個改壞版本也是這一類，已經補了兩列（`0d9b6105`）。

  | `visible.ts` 改壞的那一行 | 分得出來的輸入 | 現在 | 改壞後 |
  |---|---|---|---|
  | 99 行 `paired` 先拿 `==` 再拿 `**` | `compareKey('**==**a==')` | `a` | `****a` |
  | 99 行 `paired` 的 `**` 裡面不准有 `*` | `compareKey('**a*b**')` | `a*b` | `**a*b**` |
  | 159 行 `compareKey` 的 `\s+` 改成 `[ \t　]+` | `compareKey('ice' + U+00A0 + 'cream')`、`'ice\ncream'` | `ice cream` | 留著 U+00A0、`\n` |
  | 110 行 `wrapped` 少了開頭的 `^` | `stripEmphasis('塞**外**', 'wrapped')` | 照原文 | `塞外` |
  | 61 行 `withoutComments` 不跨行 | `withoutComments('甲%%註\n解%%乙')` | `甲乙` | 照原文 |
  | 117 行 `BLOCK_LEFT` 少了 `*` | `plainOr('2*3', 'block')` | `null` | `2*3` |
  | 108 行詞塊的 `_` 前面只看字母、不看數字 | `plainOr('1_st_ x', 'block')` | `null` | `1st x` |
  | 88 行數空格的嵌入可以跨行 | `visibleText('![[＿\n＿]]', 'blanks')` | 照原文（兩格） | `\0`（零格） |
  | 87 行數空格的註解不跨行 | `visibleText('%%＿\n%%', 'blanks')` | 空字串（零格） | 照原文（一格） |
  | 82 行朗讀的嵌入不能跨行 | `visibleText('![[a\nb]] go', 'speech')` | `  go` | `!a\nb go` |
  | 123 行 `SIMPLE` 少了 `(?<=\S)` | `plainOr('**She left. **', 'extras')` | `null` | 空字串（收） |

- **影響**：這次的行為沒有受影響（差分沒有差異）。影響的是這次重構要換來的東西：去格式集中在一處之後，靠規格表的例子保證「改一格不會動到別格」。前三列是比較卡的組身分、組員與答案比對的鍵，改到會讓紀錄與併卡對不上（請求列為不可破壞的性質）；不換行空白（U+00A0）是從網頁、PDF 貼上常見的字。
- **真實路徑／機率**：現在不會發生。之後改 `visible.ts` 才會，而且要剛好改到這幾行；改的人只會看到測試全過。
- **位置**：`apps/Cards/tests/visible.test.ts`（規格表一、二與 `compareKey` 的斷言）、`apps/Cards/src/core/deck/visible.ts` 上表各行。
- **證據**：已重現。每一個改壞的版本先跑 `tests/visible.test.ts` 與另外 113 個讀到卡組、AI 檢查、複習的測試檔（2,208 個測試），活下來的 11 個再合起來跑剩下的 95 個檔（1,348 個測試、0 失敗），兩批合起來就是全部 3,556 個；`deck.test.ts` 的效能測試在平行跑時會超過 200 ms，和改壞無關，不算。上表的值是分別載入現在的與改壞的 `visible.ts` 算出來的。被抓到的 6 個：`marks` 多拿 `__`、`typed` 不拿 `_`、`compareKey` 整串 NFKC、`LEFTOVER` 少了 `~`、句首多拿單一 `_`、`stem` 不併底線。
- **建議**：在 `tests/visible.test.ts` 補上表 11 個輸入的字面預期值（`compareKey` 那三個放進它自己的測試）。只加測試、不動產品程式，不必再送 L2。

### 可記限制

**F2｜規格（§3-5 掃描測試）｜掃描測試只看得到一部分寫法，`kinds/order.ts:41` 就有一處它看不到的｜已重現**

- **觸發條件**：之後有人在 `visible.ts` 以外用下面「看不到」的寫法拿掉記號。
- **預期／實際**：請求寫「`src/` 裡 `.replace`、`.replaceAll` 的第一個參數含強調、註解、連結、程式碼記號的，只能在 `visible.ts` 或允許清單」。實際在副本的 `src/review/` 放探針檔跑掃描測試：
  - 擋得到（4 種）：regex 常值 `/\*\*|==/g`、同一檔的 regex 常數、函式裡的區域常數、Markdown 連結的 regex。
  - 看不到（13 種，測試照過）：字元類別裡的記號 `/[*_]+/g`、`/[*=~]/g`、`/[*]{2}/g`，量詞寫法 `/={2}/g`，單一底線的成對 `/_(.+?)_/g`（詞塊那一組的最後一段就是這個形狀），字串 `replaceAll('*', '')`、`replaceAll('_', '')`，樣板字串 `` replaceAll(`**`, '') ``，`split('**').join('')`、`split(/\*\*|==/).join('')`，`new RegExp(…)`，放在物件裡的 regex，別檔匯入的常數。
  - 允許清單照「檔名加 pattern 裡的一段字」比，不看換成什麼：在 `kinds/order.ts` 加一行 `text.replace(/%%[^]*?%%/g, '')`（等於再寫一次 `withoutComments`）也過，因為清單裡同一檔有「註解遮成 `\0`」那一項。
  - 現在的 `src/` 裡，照「這個 regex 會不會吃掉 `*`、`_`、`==` 這些記號」重掃一次，掃描沒報、又真的是去格式的只有一處：`kinds/order.ts:41` 的 `.replace(/[\s\p{Ps}\p{Pi}"'*_]+$/u, '')`，判斷句首時把第一格前面結尾的 `*`、`_` 拿掉（`他說：*==where==*` 這種）。它是基準就有的、這次沒有動，行為沒變；但規格表一的 `starts` 欄寫 `*`、`_`「照原文」，句首真正的規則有一半在這一行。其餘沒報的是跳脫 regex 字元、清單符號、頭尾標點，和去格式無關。
- **影響**：掃描測試擋得住合併前那十幾處的寫法再出現（每一處都含 `\*\*`、`==` 或反引號），擋不住上面的形狀。沒有行為上的影響。
- **真實路徑／機率**：只在之後新增程式時發生；照專案的習慣（regex 常值、`\*\*`）寫的多半擋得到，機率低。
- **位置**：`apps/Cards/tests/visible.test.ts:135`（`MARKUP`）、`:168`（只認 regex 常值、字串常值、同檔常數）、`:170`（允許清單的比法）；`apps/Cards/src/core/deck/kinds/order.ts:41`。
- **證據**：已重現（探針檔 20 行，測試只報其中 4 行；`order.ts` 加兩行，只報含反引號的那一行）。
- **建議**：記成已知的限制，不加機制：在掃描測試的註解與任務說明〈結果〉寫明它擋的是哪幾種寫法、看不到哪幾種；`visibleText` 的 `starts` 說明加一句「句首另外在 `order.ts:41` 拿掉結尾的 `*`、`_`」。要改成照「regex 會不會吃掉記號」來掃也做得到，代價是允許清單要多列約 12 項（跳脫 regex 字元 4 處、清單符號 3 處、檔名、標點與括號 4 處等），我的看法是不值得，要做再問使用者。

**F3｜設計（實作者自己選的第 3 點）｜`plainOr(text, 'extras')` 回傳的不是「拿掉格式後的字」，是連格式裡的字一起拿掉｜靜態推斷**

- **觸發條件**：之後有人把 `plainOr(…, 'extras')` 的回傳值拿去顯示或比對。
- **預期／實際**：§3-2 與函式開頭的說明是「只剩允許的格式時，回傳拿掉那些格式後的字」；`block`、`sentence`、`couplet` 都是這樣（`a**粗**b` → `a粗b`）。`extras` 回傳 `ab`（粗體裡的字也不見了），`**She left.**` 回傳空字串。函式的說明有寫「只用來判斷」，規格表二的測試也照這個值寫。
- **影響**：現在沒有。唯一的呼叫端 `review/extras.ts:54` 只看是不是 `null`；`sentence`、`couplet` 的呼叫端也只看是不是 `null`，只有 `block` 用到回傳的字。
- **真實路徑／機率**：走不到（全 `src/` 只有 `extras.ts:54` 一處用 `'extras'`，`grep` 確認）。
- **位置**：`apps/Cards/src/core/deck/visible.ts:147-148`、`apps/Cards/src/review/extras.ts:54`。
- **建議**：記成已知的限制即可，請求已經列出這個選擇；之後若有第二個呼叫端要用回傳的字，再把 `extras` 拆成只回傳是或不是的函式。

### 交使用者選

沒有（F2 的加寬掃描是選項，不做也可以）。

### 逐項回覆請求的〈實作者自己選的做法〉

1. `visibleText` 三種：`blanks`、`starts`、`speech` 和基準的 `visibleOf`、`order.ts` 的 `visibleText`、`english.ts` 的 `plain` 逐字相同（函式層級各 1,232,826 筆）；〈可以不一樣〉沒有採用，句首（`starts`）在卡組層級 23,962 題也相同。
2. `stripEmphasis` 六組：regex 與先後和基準逐字相同；先後有沒有關係，`paired` 對調就會不同（F1 第一列），所以照原樣搬是對的。
3. `plainOr` 四種：相同；回傳值的事見 F3。多音字的換行與清單記號留在 `polyphone.ts`，`plainSentence` 新舊相同。
4. `compareKey` 的 `stem`、`unpaired`：相同。`stem` 與 `unpaired` 同時給時只看 `stem`，現在沒有呼叫端這樣用。
5. `countBlanks`：相同（含字元參照 23,238 筆、兩格以上 6,050 筆）。
6. `.map(item => compareKey(item))`：五處都改了，沒有直接傳函式的。

待審 commit：`16fc7fba`（程式 `527243b1`、`0d9b6105`）。測試結果：`npm run check` 全過；兩層差分沒有差異。沒驗的：兩個正式 vault 的 `compare-versions`（沒有 vault）、Obsidian 實機（畫面沒有改）。

## Claude 回應（第一輪）

2026-11-30 核對：F1 表裡 11 個輸入在現在的程式上逐一算過，和「現在」那一欄相同。

| 編號 | 處理 |
|---|---|
| F1 | 照建議補進 `tests/visible.test.ts`（兩個新測試：`compareKey` 的 4 個斷言、其他用法的 8 個斷言），只加測試，不再送審 |
| F2 | 記成限制：掃描測試的註解寫明看不到的寫法與允許清單的比法；`visible.ts` 的 `starts` 說明加一句句首另外在 `sentenceCells` 拿掉結尾的 `*`、`_`。不加寬掃描（審查者也認為不值得） |
| F3 | 記成限制，寫在任務說明〈結果〉〈第 C 步〉；`plainOr` 的說明本來就寫「只用來判斷」 |
