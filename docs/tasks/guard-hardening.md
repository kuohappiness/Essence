# 補強 Essence 自己的防線：擋危險指令、金鑰掃描、私人字詞（給 Claude，雲端執行）

狀態：已合併｜完成：三個 PR 的修法都合併了（第 1 個 PR #145；第 2、3 個合成 PR #147），backlog〈技術債〉那一列已刪；雲端環境「Essence」的私人字詞設定由使用者在設定裡加，沒加時雲端每次 commit 提醒一行｜等誰：—

來自：[新專案的初始架構第二輪 §3](project-starter-fixes.md#3-第-2-批跟著-essence-自己修好的版本改6-項)

遵守 repo 根目錄的 `AGENTS.md`。建議模型與推理等級：**Opus、高**。雲端做得了（[quality.md〈本機或雲端〉](../agents/quality.md#本機或雲端)）。改的是防線本身（hook、提交前的檢查），不在 [quality.md〈高風險範圍〉](../agents/quality.md#高風險範圍要做-l2)，做 L1；每一種繞法與誤擋都要有測試。

## 0. 一段話

iStock 2026-11-29 第一次用新專案模板，回報防線有實測繞得過、會靜靜放行的地方。Essence 自己有同名的檔或同類的檢查。使用者同一天定：Essence 自己的在「流程效能優化3」串修，模板第 2 批跟著這裡修好的版本改（[第二輪 §3](project-starter-fixes.md#3-第-2-批跟著-essence-自己修好的版本改6-項)）。這份記核對的結果、修法與驗收，分三個 PR。

這幾道防線防的是 AI 自己的失誤，不是防有心的人；`main` 另有保護規則與 CI。但 repo 是公開的，推上分支就公開了，等到合併前才擋太晚。

## 1. 和「不做」比較（D-153、D-177）

- **不做會怎樣**：AI 打錯一個縮寫（`--no-verif`）或用 GitHub 的寫檔工具，就跳過所有提交前的檢查；commit 訊息裡寫到「 -n 」又會被誤擋，只能改寫訊息繞過去。雲端的串完全沒擋孩子的 vault 名稱，2026-11-25 已經漏進公開 repo 兩次，進了歷史就拿不掉。
- **做的代價**：hook 從比對文字改成解析指令，程式變長（約 700 行）；每一種寫法都要有測試。私人字詞要在雲端環境的設定放一份雜湊，使用者的電腦另放一份本機檔。
- **更小的做法**：只修 iStock 列出的幾個寫法、繼續比對文字。不採用：比對文字就是誤擋的原因（引號、heredoc 裡的字也算），補一條規則就多一種誤擋。

## 2. 核對的結果（2026-11-29）

模板第 2 批寫模板自己的檢查前讀這一節。

| # | 檢查 | Essence 現在 | 怎麼查的 |
|---|---|---|---|
| A3、C6 | `.claude/hooks/block-dangerous-git.mjs` | 規則和模板一字不差，iStock 回報的繞法與誤擋都有 | 照回報的寫法試 |
| A4 | `.claude/settings.json` | 只接 Bash 與 PowerShell，GitHub 的寫檔工具與 `gh api` 寫 contents 不經過任何 git hook | 讀設定 |
| A1 | 金鑰掃描（secretlint，`tools/secretlint.mjs`） | 有 NUL 的檔照樣掃（和模板不同）；`.env.example` 的內容有掃；真的 RSA 私鑰抓得到。**漏的**：UTF-16 的檔、檔名、`.env`／`.envrc`／`prod.env` 裡沒有前綴的值（沒有照檔名擋的規則）、沒有前綴的金鑰、憑證檔（`.pfx`、`.p12`，二進位）、短的 ed25519 私鑰。`.gitignore` 沒有擋 `.env` 與憑證檔 | 在暫存 repo 放每一種寫法各一個假金鑰，跑 `tools/secretlint.mjs` |
| A5 | 提交前與推送前 | 有 pre-commit、commit-msg、pre-merge-commit，沒有 pre-push。commit-msg 只查本機路徑，不掃金鑰。cherry-pick、rebase 不跑 pre-commit。CI 的共用檢查只看推上去的最後那個檔案樹：先加後刪的內容留在歷史裡、CI 看不到 | 讀 `.githooks/`、`check.yml` |
| A6 | 私人字詞（`tools/check-local-paths.ts`） | 同樣是「清單不在就略過」：vault 名稱只從這台電腦的 Obsidian 設定讀，雲端與 CI 沒有 Obsidian，就只剩通用規則（使用者資料夾、iCloud 路徑），孩子的名字與 vault 名稱都不擋。一個字的名字只擋完整路徑。二進位檔（有 NUL）不掃 | 讀程式 |

## 3. 修法

### 第 1 個 PR：擋危險指令的 hook（A3、C6、A4）

- 把指令切成真的會執行的簡單指令與參數再判斷：Bash 與 PowerShell 各照自己的引號、跳脫字元、heredoc 與 here-string；`sh -c`、`eval`、`$(…)`、反引號、`<(…)`、`pwsh -Command`、`-EncodedCommand`、`cmd /c`、`Invoke-Expression`，以及 `env`、`sudo`、`timeout`、`xargs`、`wsl` 這類接在前面的程式，都拆開看。引號、引號式 heredoc 與註解裡的字不算（C6）。
- git 的選項照 git 自己的解析：接值的選項（`-m`、`-F`、`-o`…）後面那個字不是參數，短選項可以連寫（`-nm x` 是 `-n`，`-mn` 是訊息 n），長選項接受唯一的前綴（`--no-verif`、`--forc`，A3）。
- 新擋的：改掉或取消 `core.hooksPath`（`git config`、`-c`、`--config-env`、`GIT_CONFIG_*`；設回 `.githooks` 與只讀不擋）、refspec 前面的 `+`、`git commit .`、`git add --no-ignore-removal`。輸入不是 JSON 就擋；指令讀不懂（引號沒收尾）又提到 git 就擋。
- A4：`.claude/settings.json` 的 matcher 也接 GitHub 的寫檔工具（`create_or_update_file`、`push_files`、`delete_file`），hook 直接擋；`gh api` 與 `curl`、`Invoke-RestMethod` 寫 contents 或 git 物件也擋。
- 還是看不到的（寫在 hook 開頭）：變數、設定檔裡的 alias、函式與腳本檔的內容。
- 模板的同名檔（`templates/project-starter/files/dot-claude/`）一起改：只差開頭的說明與 pre-commit 那句提醒，測試檢查兩支的判斷與規則一字不差。

### 第 2 個 PR：金鑰掃描（A1、A5）

- UTF-16 的檔轉碼後再掃；檔名也掃；`.env`、`.envrc`、`*.env`、憑證的副檔名（`.pfx`、`.p12`、`.p8`、`.jks`、`.keystore`、`.pem`、`.key`）與 SSH 私鑰的檔名（`id_rsa`、`id_ed25519`…）照檔名直接擋，大小寫都算，`.env.example` 這類範例檔照舊只掃內容。`.gitignore` 加上這幾類。私鑰只要有開頭那一行（`-----BEGIN … PRIVATE KEY-----`）就擋。
- commit-msg 也掃金鑰。
- 加 pre-push：掃要推出去的每個 commit 的內容與訊息（cherry-pick、rebase 做出來的 commit 也算）。
- CI 的共用檢查也逐個 commit 掃這次 push 帶來的內容，不只最後的檔案樹。

### 第 3 個 PR：私人字詞（A6）

使用者 2026-11-29 選「放進雲端環境（存雜湊）」：

- 孩子的名字與 vault 名稱做成 HMAC 雜湊，存在雲端環境「Essence」的設定（環境變數），不進 repo；本機路徑檢查加讀這份，雲端串 commit 時就擋。
- 使用者的電腦另放一份本機檔（在 `.local/`，不進 repo）。
- 找到時只報檔案與行號，不印字詞。
- 一開始放兩個孩子的英文名字與兩個 vault 名稱；中文名字等使用者說了再加。

做法（`tools/check-local-paths.ts`）：

- 設定值是一行 `v1:<金鑰>:<種類><字數>.<雜湊>,…`，雜湊是 HMAC-SHA256 的前 16 個十六進位字，金鑰每次隨機產生。雲端環境的變數叫 `ESSENCE_PRIVATE_WORDS`；使用者的電腦放在主資料夾的 `.local/private-words.txt`，兩個都有就都用。
- 產生：字一行一個從 stdin 傳給 `node tools/check-local-paths.ts --hash-words`，印出的那一行就是設定值；字不寫進檔案，也不寫在指令列的參數裡。
- 拉丁字母的字整個字比對、不分大小寫，camelCase 與底線、連字號分開的每一段也算，接在別的字裡面的不算（測試用自編的字示範）；漢字在連續的漢字裡找子字串。vault 名稱裡就有孩子的名字，所以清單只放名字，擋到名字就擋到 vault 名稱。
- 檔案內容、commit 訊息與檔名都掃（pre-commit、commit-msg、pre-push、CI 逐個 commit），印出的位置裡的字換成 `*`。
- 設了卻讀不懂就擋；沒設時照舊只有其他規則，在雲端 session 裡多印一行提醒。CI（GitHub Actions）沒有這個變數，只有雲端與使用者的電腦擋得到。

## 4. 驗收

| # | 驗收 | 怎麼判斷 |
|---|---|---|
| 1 | 每一種繞法擋下 | `tools/tests/block-dangerous-git.test.ts`：縮寫、`core.hooksPath`、`+` refspec、讀不懂的輸入、包起來的指令、GitHub 的寫檔工具與 API 各有測試 |
| 2 | 誤擋的例子不再擋 | 同一份測試：commit 訊息有「 -n 」、heredoc 與引號裡寫到 `git push --force` |
| 3 | 日常指令照舊能用 | 同一份測試的〈不擋的寫法〉；這個串用過的 333 個 Bash 指令全部重跑一次，只擋下本來就該擋的 |
| 4 | 模板和 Essence 一字不差 | `tools/tests/project-starter-guards.test.ts`：兩支 hook 對同一批輸入結果一樣、規則的程式碼一樣、settings 的 matcher 一樣 |
| 5 | 真的接得上 | 雲端 session 裡重跑一次 setup script，使用者設定換成新的 matcher 後：GitHub 的寫檔工具被擋、`git push --forc` 被擋 |
| 6 | 金鑰掃描 | 第 2 個 PR：§2 A1 漏的每一種各一個假金鑰的測試；pre-push 擋得到先加後刪的金鑰 |
| 7 | 私人字詞 | 第 3 個 PR：雲端沒有 Obsidian 時照樣擋；只報位置、不印字詞；repo 現在的內容沒有誤擋 |

## 5. 分批與合併

- 三個 PR 都改到程式或 hook，合併前先問使用者（[D-239](../decisions.md#d-239-只改文件的-prci-綠燈就合併)）。第 3 個建在第 2 個改過的檔上，這個串一次只能開一個 PR，所以兩個合成一個 PR 送（2026-11-29）。
- 第 1 個 PR 合併後，通知「新專案初始化模板」串：模板的 hook 與設定已經跟著改好了，第 2 批只剩模板自己才有的檢查（A1、A2 的 `check.mjs`、A5 的 `.githooks/`、A6），寫之前讀 §2。
- 三個都合併後，刪 [backlog〈技術債〉](../backlog.md#技術債)的「擋危險 git 指令的 hook 與 CI 有實測繞得過的地方」那一列，狀態行改成已合併。

## 結果

**第 1 個 PR**（2026-11-29）：照 §3 做完。驗收 1～4 的測試全過；驗收 3：這個串用過的 333 個指令重跑，擋下 3 個（`git stash`、在 repo 裡的 `git add -A --dry-run`、暫存 repo 裡的 `git add -- .`），都是規則要擋的。驗收 5：在這個雲端 session 重跑 setup script 後，GitHub 的寫檔工具與 `git push --forc` 都被擋下（Claude Code 接受 matcher 裡的正規表示式）。模板的 hook 與設定在同一個 PR 改好。

PR 上的 Codex 審查找到 5 個還繞得過的寫法，各照同一類補齊（每一類都有測試，原本的 hook 全部放行）：

- 換掉 hook 的設定：`git config` 移除或改名 `core` 區段、用編輯器改（`-e`、`edit`）、設 `include.path`、`includeIf.<條件>.path`（`-c`、`--config-env`、環境變數也算）。
- 接值的 shell 選項：`bash -O extglob -c …` 這類，`-O`、`+O` 後面那個字不是指令；fish 的 `-c`、`--command`、`-C` 也拆開看。
- GraphQL 的 body 從檔案或 stdin 讀（`--input`、`-F query=@檔案`）時看不到內容，直接擋。
- 其他 HTTP 程式：wget 的 `--method`、`--body-file`、`--post-file`，httpie 的資料寫法，PowerShell 參數的縮寫（`-Meth Put`、`-Bo`）。
- cmd 的跳脫字元：`cmd /c g^it add -A`、黏著的 `/c"…"`、Git Bash 的 `//c`。
- 另外補同一類的 `git -c alias.<名稱>=<值>`：子命令是這個名稱時，換成值再看。

修好後這個串用過的 425 個指令重跑，擋下 7 個：6 個是規則要擋的，1 個是寫測試的 heredoc 裡同時寫到 `GIT_CONFIG_KEY_0` 與 `include.path`（環境變數那一條看整段文字，hook 裡寫了：這類文字用編輯檔案的工具寫）。

**第 2 個 PR**（2026-11-29）：照 §3 做完，另外改一件：每個檔各寫進自己的子資料夾再掃，只差大小寫的兩個路徑在不分大小寫的檔案系統上也兩份都掃（原本是擋下、要人處理）。驗收 6：`tools/tests/scan-input.test.ts` 有 §2 A1 漏的每一種（UTF-16 三種寫法、檔名、照檔名擋的檔、短的 ed25519 私鑰）、commit-msg 的金鑰，與 pre-push 擋下的五種（先加後刪、只在訊息裡、本機路徑、照檔名、合併時寫進去）；已經在遠端的不再掃、刪分支放行、CI 的範圍和 plan 一樣也有測試。main 的整段歷史（1,456 個 commit）逐個掃一次金鑰約 18 秒，沒有發現；本機路徑在檢查加上之前的早期 commit 有幾處，不在之後任何 push 的範圍。還抓不到的：沒有前綴、又不在 `.env` 這類檔裡的金鑰（照指派的變數名稱認會擋到測試裡的假金鑰，不做）；secretlint 的規則不認緊接在中文字後面的金鑰（`說明ghp_…`），前面有空白或標點就認得。

**第 3 個 PR**（2026-11-29）：照 §3 做完。驗收 7：`tools/tests/local-paths.test.ts` 測設定值不含原文、比對的範圍（整個字、大小寫、camelCase、漢字）與遮字；`tools/tests/scan-input.test.ts` 在暫存 repo 裡測內容、檔名、commit 訊息、逐個 commit 與本機檔都擋、輸出不印字詞、設定讀不懂就擋。用兩個孩子的英文名字做的設定值掃整個 repo：沒有誤擋；main 最近 300 個 commit 逐個掃，找到的都是 2026-11-25 那兩次已知的漏出（使用者選了不改寫歷史），不在之後任何 push 的範圍。

第 2、3 個合成的 PR 上，Codex 審查找到一個：push tag（與 plan 讀不到範圍、跑全部的其他情況）時，CI 只掃 tag 指向的那一個 commit，前面還沒公開、先加後刪的金鑰看不到。改成從這次的 commit 起、還不在其他遠端分支上的都掃（push 到分支時不算它自己的遠端追蹤分支），測試補上這一種。

雲端驗收（2026-11-30）：使用者在雲端環境「Essence」加好私人字詞的設定後，另開一個跑在該環境的串，在 main 上用 `node tools/check-local-paths.ts --message` 試：普通的訊息 exit 0，沒有「沒有設」的提醒；含孩子英文名字的訊息 exit 1，報「私人字詞」，輸出裡沒有那個名字。

延後的測試：「補測：pre-push 第一次在使用者的 Windows 電腦上跑」
