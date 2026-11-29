# 新專案的初始架構第二輪：照 iStock 第一次使用的回報修（給 Claude，雲端執行）

狀態：實作中｜下一步：另開一串做第 2 批剩下的四項（§3〈觸發點到了〉：模板自己的金鑰掃描、commit-msg 與 pre-push、私人字詞的說明）｜等誰：Claude

來自：[新專案的初始架構〈結果〉](project-starter-template.md#結果)

遵守 repo 根目錄的 `AGENTS.md`。建議模型與推理等級：**Opus、高**。雲端做得了（[quality.md〈本機或雲端〉](../agents/quality.md#本機或雲端)）。第 1 批改的是模板資料夾裡的文件與小程式，做 L1；第 2 批改的是模板裡的防線（擋危險 git 指令的 hook、提交前的檢查）；Essence 自己的同名檔在「流程效能優化3」串改（§3），那一部分照 [quality.md〈高風險範圍〉](../agents/quality.md#高風險範圍要做-l2)判斷要不要 L2。

依據：[D-247](../decisions.md#d-247-新專案的初始架構分起步包與成長包防線第-0-天就帶)（第 7 點：第一個用的專案是 iStock）、[第一輪的任務說明](project-starter-template.md)（規格與每一批的結果）。iStock 的回報是 Claude Doc「iStock 第一次設定回報：Essence 模板」（2026-11-29，使用者帶回「新專案初始化模板」串）；要用的內容都抄進這份了，不必回頭讀它。iStock 的核對紀錄是公開的：[iStock D-001〈核對結果〉](https://github.com/kuohappiness/iStock/blob/main/docs/decisions/D-001.md#核對結果)。

## 0. 一段話

iStock 2026-11-29 照模板做完第一次設定，兩項驗收都通過。它同時回報 20 項可以改的地方。這份把 20 項分成兩批：

- **第 1 批（14 項，現在修）**：步驟寫錯或少寫的 7 項、看不懂或容易誤會的 5 項，加上兩個只要一兩行的防線修正。
- **第 2 批（6 項，等觸發點）**：防線繞得過去或會靜靜放行的地方。使用者 2026-11-29 定：Essence 不再維護 iStock，這一批不等 iStock、也不從 iStock 搬；Essence 自己同樣的幾處在「流程效能優化3」串修，模板跟著 Essence 修好的版本改（§3）。

## 1. 和「不做」比較（D-153、D-177）

- **不做會怎樣**：下一個用模板的專案會走 iStock 走過的冤枉路：在雲端代做設定被擋一次、換到使用者的電腦又被擋一次、紅燈的測試 PR 做不出來、八題填完還報「1 個沒填的空格」。防線有實測繞得過的地方，而公開的 repo 只要推上分支就已經公開。
- **做的代價**：第 1 批多半是改 `SETUP.md` 與使用說明的句子；程式只動兩處小的，CI 一行，`.gitignore` 兩行。第 2 批改的是防線本身，每一種繞法都要有測試。
- **更小的做法**：只記進 backlog、不修。不採用：第 1 批很便宜，下一個專案馬上用得到。

## 2. 第 1 批：現在修（14 項）

編號照 iStock 的回報。「檔」那一欄的路徑都在 `templates/project-starter/` 底下。

### 步驟寫錯或少寫的

| # | 檔 | iStock 遇到什麼 | 怎麼改 |
|---|---|---|---|
| B1 | `files/SETUP.md` | 「公開還是私人」排在「絕對不能做的事」後面，但公開與否決定底線怎麼寫（個人資訊能不能進 repo）；iStock 談底線時才回頭想要不要改私人 | 「公開還是私人」移到第 2 題，「絕對不能做的事」變第 3 題；使用說明與測試裡提到題號的地方一起改 |
| B2 | `files/SETUP.md` | 寫「私人 repo 要看 GitHub 的方案支不支援（還沒實測）」。iStock 查到 GitHub 的文件寫明：免費方案的私人 repo 沒有保護規則（rulesets），也沒有自動合併，Pro、Team 以上才有 | 在「公開還是私人」那一題就講清楚這個代價；第 2 步的私人 repo 那一段改成確定的說法。寫之前對一次 GitHub 的官方文件（方案會變），並寫上查的日期 |
| B3 | `files/SETUP.md` 第 2、3 步 | 雲端的 session 改不了 repo 的設定：`gh api` 的 PATCH、POST 都回 403（Repository settings writes are not permitted through this proxy） | 寫明建保護規則、開自動合併這類 repo 設定，只能在使用者的電腦或 GitHub 網頁做，不要在雲端先試 |
| B4 | `files/SETUP.md` 第 2、3 步 | 使用者早就在專案討論串同意，使用者電腦上的 session 仍被安全檢查擋下 | 寫明要在「做這件事的那個對話」裡同意，而且要點名做什麼；直接給一句範例：「同意用 gh 建 main 的保護規則、打開自動合併與合併後自動刪分支」 |
| B5 | `files/SETUP.md` 第 3 步、〈核對與收尾〉 | 雲端也刪不了遠端的分支（`git push --delete` 回 403），核對用的與已合併的分支都留在 GitHub | 第 3 步加開「合併後自動刪除分支」；〈核對與收尾〉寫明沒合併的測試分支由使用者刪（或在使用者的電腦刪），並說到哪一頁刪 |
| B6 | `files/SETUP.md`〈核對與收尾〉 | 想靠「刪掉被連結的檔」做出紅燈的 PR，結果提交前的檢查先擋下，根本提交不了 | 直接寫做法：在測試分支把 `check.yml` 的 check 那個 job 加一行 `exit 1`；PR 驗完就關掉，不合併 |
| B7 | `files/SETUP.md` 第 1 步 | setup script 的範例要填 repo 的資料夾名；GitHub 上叫 iStock，雲端 clone 出來是小寫的 istock | 範例不填名字，改成找有 `.claude/hooks/cloud-setup.mjs` 的資料夾（例如 `for d in */`）；兩種大小寫的資料夾各試一次 |

### 看不懂或容易誤會的

| # | 檔 | iStock 遇到什麼 | 怎麼改 |
|---|---|---|---|
| C1 | `README.md`〈怎麼複製〉方法 A | degit 在雲端印「tar snapshot download or extraction failed; falling back to git clone」，最後照樣複製成功 | 註明這一行是正常的 |
| C2 | `README.md`〈用前先看是不是最新〉 | 列的是 `tools/in-flight.ts`，模板裡是 `tools/in-flight.mjs`，讀的人以為漏了檔 | 加一句：這些是 Essence 裡的路徑，不是模板裡的 |
| C3 | `files/tools/check.mjs` | `SETUP.md` 說明空格記號的那一行也被算成一個空格：八題填完還報「1 個沒填的空格」 | 數空格時略過行內程式碼與程式碼區塊（文件要能說明這個記號本身）；加測試：說明記號的那一行不算，真的空格照算 |
| C4 | `files/dot-claude/hooks/cloud-setup.mjs` 的註解 | 註解寫「寫法見 SETUP.md」，設定做完那份檔就刪了；不是連結，檢查擋不到 | 把 setup script 的範例搬到會留下來的 `files/docs/agents/quality.md`〈本機或雲端〉，`SETUP.md` 第 1 步與這行註解都指過去 |
| C5 | `files/AGENTS.md`〈目的〉 | 沒有地方寫「完整的功能與規格在哪」，iStock 自己加了一行 | 加一行可以不填的「完整的功能與架構」連結（沒有就刪掉那一行），並提醒公開的 repo 不要連到有個人資訊的文件 |

### 兩個一兩行的防線修正

| # | 檔 | 問題 | 怎麼改 |
|---|---|---|---|
| A7 | `files/.github/workflows/check.yml` | 沒寫 `permissions`，CI 拿到的是 repo 的預設權限；預設可寫的 repo 等於給 CI 寫入權 | 最上面寫 `permissions: contents: read`。Essence 自己的 `.github/workflows/check.yml` 也沒寫：先確認每個 job 用到哪些權限，再一起加。Essence 的這一行是例外：使用者 2026-11-29 指定 Essence 自己的修正在「流程效能優化3」串做之前，已經做進第 1 批的 PR，所以留在第 1 批 |
| A2（`.gitignore` 的部分） | `files/.gitignore` | 憑證檔（`.pfx`、`.p12`）是二進位檔，金鑰檢查掃不到；Linux 上 `.gitignore` 分大小寫，大寫的副檔名會漏 | 加 `*.[pP][fF][xX]`、`*.[pP]12`（iStock 已加、已驗）。`check.mjs` 直接擋這類副檔名的那一半在第 2 批 |

## 3. 第 2 批：跟著 Essence 自己修好的版本改（6 項）

**使用者 2026-11-29 定的三件**（「新專案初始化模板」串）：① Essence 不再維護 iStock：寫一份交接單給它，之後各自維護；② Essence 這邊只更新給其他新專案用的通用模板；③ 從 iStock 的回報看出 Essence 自己也該改的，在「流程效能優化3」串做。這一批原本寫「等 iStock 修好、從 iStock 搬回來」，照這三件取消。

**觸發點**：「流程效能優化3」串把下表「Essence 自己」那一欄修好、驗過；或有新專案要用模板了。兩個裡先到的那一個。

**怎麼做**：

- **Essence 的檔和模板一字不差的**（A3、C6、A4）：同一個修法只做一次。那一串修 Essence 的檔時，建議同一個 PR 把模板的同名檔與測試一起改；沒有一起改的，這一批從 Essence 修好的版本搬。
- **模板自己才有的**（A1 與 A2 的 `check.mjs`、A5 的 `.githooks/`、A6 的 `growth/private-words.md`）：這一批在模板裡寫；寫之前先讀那一串核對 Essence 同類檢查的結果。
- 不等 iStock、不從 iStock 搬，也不追它的進度；兩邊的寫法不必一樣。

這幾道防線防的是 AI 自己的失誤，不是防有心的人；`main` 另有保護規則與 CI 擋著。但公開的 repo 推上分支就公開了，等到合併前才擋太晚。

| # | 檔（模板裡） | 繞得過或靜靜放行的地方 | iStock 建議的修法 | Essence 自己 |
|---|---|---|---|---|
| A1 | `tools/check.mjs` | 開頭 8000 位元組裡有 NUL 就整個檔不掃，UTF-16 與二進位檔全跳過；不掃檔名；`.env` 的判斷漏了 `.envrc`、`prod.env`；`.env.example` 的內容不查；金鑰樣式只認帶前綴的 | UTF-16 先轉碼再掃；二進位檔改用副檔名的黑名單直接擋（A2 的另一半：憑證的副檔名）；檔名也掃；`.env` 涵蓋 `.envrc` 與 `*.env`；example 檔也查內容 | 用的是另一套金鑰掃描：核對同樣的幾種情況有沒有漏 |
| A3 | `.claude/hooks/block-dangerous-git.mjs` | `--no-verif` 這類縮寫繞得過（git 接受唯一的前綴）；`git config core.hooksPath` 改到別處或取消，檢查就關了；`git push origin +main`（加號等於強制）沒擋；讀不懂輸入的 JSON 時放行 | 參數用前綴比對；擋改寫或取消 `core.hooksPath`；擋 `+` 開頭的 refspec；讀不懂就擋 | 有：同名檔的規則和模板一字不差 |
| C6 | 同上 | 比對整串指令的文字而誤擋：commit 訊息裡有「 -n 」被當成跳過檢查；heredoc 的內容提到 `git push --force` 也被擋 | 只解析真正的 git 指令與參數，不看引號與 heredoc 裡的文字；和 A3 一起修 | 有：同上 |
| A4 | `.claude/settings.json` | 擋指令的 hook 只接 Bash 與 PowerShell；GitHub 的寫檔工具（`create_or_update_file`、`push_files`）與 `gh api` 寫 contents 直接在 GitHub 上建 commit，所有 git hook 都不經過 | hook 也接 GitHub 的寫檔工具並擋下；`gh api` 寫 contents 也擋；規則寫明檔案只經 git 提交 | 有：也只接 Bash 與 PowerShell |
| A5 | `.githooks/` | 只有 pre-commit：commit 訊息不查；沒有 pre-push；merge、cherry-pick 不跑 pre-commit；CI 只看最後的檔案樹，先加後刪的內容留在歷史裡 | 加 commit-msg 與 pre-push（掃要推出去的每個 commit 的內容與訊息）；CI 也逐個 commit 掃 | 有 commit-msg 與 pre-merge-commit，沒有 pre-push；核對 CI 是不是也只看最後的檔案樹 |
| A6 | `growth/private-words.md` | 「清單不在時略過、不擋」在公開的 repo 會靜靜放行；「合併前由使用者的電腦再跑一次」太晚，推上分支就公開了 | 公開的 repo 缺清單就擋（本機放一份空檔代表確認沒有）；雲端的清單放雲端環境的變數，存雜湊（HMAC）；雜湊不進 repo（短的字詞會被暴力反推） | 核對 Essence 的私人字詞檢查是不是同樣「清單不在就略過」 |

「Essence 自己」那一欄在「流程效能優化3」串做（使用者 2026-11-29），[backlog〈技術債〉](../backlog.md#技術債)記著那一列。

→ [補強 Essence 自己的防線](guard-hardening.md)（2026-11-29）

### 觸發點到了（2026-11-29）：剩下的四項

「流程效能優化3」串同一天把 Essence 自己的修完、驗過（PR #145、#147）。這一批照下面做；上表留著當紀錄，「iStock 建議的修法」那一欄和這裡不同的地方，以這裡為準。

**已經做完、不用再動**：A3、C6、A4。模板的 `files/dot-claude/hooks/block-dangerous-git.mjs` 與 `files/dot-claude/settings.json` 隨 Essence 的 PR #145 一起改好，`tools/tests/project-starter-guards.test.ts` 檢查兩邊的判斷與規則一字不差。

**開工前先讀**：[補強 Essence 自己的防線 §2](guard-hardening.md#2-核對的結果2026-11-29)（核對結果）、[§3](guard-hardening.md#3-修法)（修法）與[〈結果〉](guard-hardening.md#結果)第 2、3 個 PR 那幾段（做了什麼、還抓不到什麼）。Essence 驗過的程式在 `tools/scan-input.ts`、`tools/check-local-paths.ts`、`tools/ci-gate.ts`、`.githooks/`，測試在 `tools/tests/scan-input.test.ts`、`tools/tests/local-paths.test.ts`。

**兩個前提**（第一輪定的，這一批不變）：

- 起步包複製過去就能用：`files/tools/check.mjs` 照舊只用 Node 內建的模組，不裝套件。Essence 用 secretlint，模板搬的是「擋哪些、怎麼判斷」和測試的案例，不是那個套件。
- 模板裡不提 Essence（只有出處那一行），也不放 Essence 的產品內容與私人字詞；測試的假金鑰與假字詞都用自編的。

| # | 檔（都在 `templates/project-starter/` 底下） | 要做到 |
|---|---|---|
| A1、A2 | `files/tools/check.mjs`、`files/.gitignore` | ① 有 NUL 的檔不再整個跳過；UTF-16 的檔（有 BOM、沒有 BOM 的兩種位元組順序）轉碼後再掃。② 檔名也掃金鑰樣式。③ 照檔名直接擋、大小寫都算：`.env`、`.envrc`、`*.env`，憑證與金鑰的副檔名（`.pfx`、`.p12`、`.p8`、`.jks`、`.keystore`、`.pem`、`.key`），SSH 私鑰的檔名（`id_rsa`、`id_ed25519` 這類）；`.env.example`、`.env.sample`、`.env.template` 可以進 repo，但內容照掃。④ 私鑰只要有開頭那一行（`-----BEGIN … PRIVATE KEY-----`）就擋。⑤ `.gitignore` 補上 ③ 的幾類。⑥ 還抓不到的寫在程式開頭與 `files/docs/agents/quality.md`〈檢查指令〉：沒有前綴、又不在 `.env` 這類檔裡的金鑰 |
| A5 | `files/.githooks/`、`files/tools/check.mjs`、`files/.github/workflows/check.yml` | ① 加 `commit-msg`：掃 commit 訊息裡的金鑰。② 加 `pre-push`：掃要推出去的每個 commit 的內容與訊息（cherry-pick、rebase、merge 做出來的也算；合併 commit 要看得到合併時才寫進去的內容）；已經在遠端的不重掃，刪分支放行。③ CI 也逐個 commit 掃這次 push 帶來的內容，不只最後的檔案樹；讀不到範圍時（新分支的第一次 push、push tag）從這次的 commit 往回，掃還不在其他遠端分支上的整串，不能只掃最後一個（checkout 要取完整歷史）。④ 逐個 commit 掃的只有金鑰；待填的空格、連結照舊只看最後的檔案樹。⑤ 新的 hook 檔要有執行權限，現有「git hook 的執行權限」那一項要涵蓋到 |
| A6 | `growth/private-words.md` | 照 Essence 驗過的做法重寫這份說明（使用者 2026-11-29 在「流程效能優化3」串選「放進雲端環境、存雜湊」）：清單做成 HMAC 雜湊的一行設定，金鑰每次隨機產生，雲端放雲端環境的變數、使用者的電腦放 `.local/` 的本機檔，兩個都有就都用，都不進 repo；字從 stdin 傳給產生的指令，不寫進檔案或指令列；內容、檔名、commit 訊息都掃（pre-commit、commit-msg、pre-push）；找到只報位置、不印字詞；設了卻讀不懂就擋；沒設時不擋，在雲端 session 多印一行提醒；CI 沒有這個變數，寫明只有雲端與使用者的電腦擋得到。比對的範圍（拉丁字母整個字、不分大小寫、camelCase 與分隔符號切開的每一段；漢字找子字串）寫清楚。這裡和 iStock 建議的「公開的 repo 缺清單就擋」不同：照 Essence 驗過的版本，沒設只提醒 |

**A6 的範圍**：成長包的小工具維持三支（[D-247](../decisions.md#d-247-新專案的初始架構分起步包與成長包防線第-0-天就帶) 第 4 點），不加第四支。說明裡要不要附可以直接貼進 `check.mjs` 的程式，由實作的人判斷；附的話要有測試，照第 1 批 B7 的做法從文件取出來跑。

**一個提醒**（「流程效能優化3」串給的）：私人字詞的設定放在環境變數時，在暫存 repo 裡跑檢查的測試要先清掉這個變數和雲端的旗標，不然測試會吃到真的清單，或多印一行提醒。

## 4. 驗收

| # | 驗收 | 怎麼判斷 |
|---|---|---|
| 1 | 既有的測試照舊通過 | 模板的測試（複製過去就能用、不帶 Essence 的東西、四支程式與三支工具各自的測試）全過 |
| 2 | C3 | 測試：說明空格記號的那一行不算；程式碼區塊裡的不算；真的空格照算；`SETUP.md` 還在時只報數字、刪掉後還有空格就擋，這兩件不變 |
| 3 | B7 | 新的 setup script 範例，在資料夾名是 `iStock` 與 `istock` 兩種情況都找得到、跑得起來 |
| 4 | B2 | 私人 repo 的說法附 GitHub 官方文件的出處與查的日期 |
| 5 | 冷讀 | 開一個全新的 session，只給它新的 `SETUP.md`，問四題：私人 repo 會少什麼、保護規則誰建在哪裡建、紅燈的 PR 怎麼做、測試分支誰刪。四題都答得出來，不用試了才知道 |
| 6 | 出處 | 使用說明與 `files/docs/workflow.md` 的出處行更新成這一批合併時的日期與 commit |
| 7 | 第 2 批 | A3、C6、A4 已隨 Essence 的 PR #145 驗過。剩下的在 `tools/tests/project-starter*.test.ts`：A1 每一種漏法各一個假金鑰（UTF-16 三種寫法、有 NUL 的檔、檔名、照檔名擋的每一類、只有開頭那一行的私鑰、範例檔的內容）；commit-msg 擋訊息裡的金鑰；pre-push 擋先加後刪、只在訊息裡、照檔名、合併時寫進去的四種，已經在遠端的不重掃、刪分支放行；CI 的逐個 commit 掃含讀不到範圍的情況；A6 附程式的話有測試。把模板複製到暫存 repo 實際 commit、push 一次，上面幾種都擋得下；既有的測試照舊通過 |

## 5. 分批與合併

- **第 1 批**一個 PR。裡面有程式、hook 與 workflow，合併前先問使用者（[D-239](../decisions.md#d-239-只改文件的-prci-綠燈就合併)）。開工前跑 `node tools/in-flight.ts templates .github docs/tasks`。
- 第 1 批合併後，這份的狀態行改成 `狀態：等觸發點｜下一步：「流程效能優化3」串把 Essence 自己同樣的幾處修好、驗過後（或有新專案要用模板時），做第 2 批｜等誰：—`，跑 `node tools/roadmap-sync.ts`。
- **第 2 批**觸發點到了才開工（2026-11-29 到了），一個 PR，合併前先問使用者；做 L1。開工前跑 `node tools/in-flight.ts templates .github docs/tasks tools/tests`。收尾時狀態行改成已合併，出處行照驗收第 6 項更新。backlog〈技術債〉記的那一列是 Essence 自己的，「流程效能優化3」串已經刪了。

## 6. 不做的事

- 不維護 iStock（使用者 2026-11-29）：不替它修、不追它的進度、不要它再回報。交接單已經寫給它（Claude Doc「Essence 給 iStock 的交接單：模板之後各自維護」，https://claude.ai/artifact/2fp5TFXmHFdJYqrd9ZKPCN ）。
- 不回頭改已經用模板開好的專案；各專案拿到後自己改（D-216）。
- Essence 自己的修正不在這份做：在「流程效能優化3」串做。

## 結果

### 第 1 批（2026-11-29，分支 `claude/project-thread-eh3ynz`）

做了什麼（§2 的 14 項都做了）：

- **B1～B7**（`files/SETUP.md`）：「公開還是私人」移到第 2 題、底線變第 3 題（別的檔沒有提到題號，只改這份）；私人 repo 用免費方案少了什麼寫在第 2 題，第 2 步改成確定的說法；第 2、3 步前面加一段：雲端改不了 repo 的設定、要在做事的那個對話點名同意（附範例句）；第 3 步加開「合併後自動刪除分支」，附 `gh api` 指令與讀回確認；〈核對與收尾〉寫明紅燈 PR 的做法（`check` job 加 `- run: exit 1`）、沒合併的測試分支由使用者到 Branches 頁刪；setup script 的範例改成 `for d in */` 找帶著 `cloud-setup.mjs` 的資料夾。
- **C1、C2**（`README.md`）：degit 的那一行是正常的；流程文件的清單是 Essence 裡的路徑。
- **C3**（`files/tools/check.mjs`）：數空格時，Markdown 檔用連結檢查同一個 `stripCode` 略過行內程式碼與程式碼區塊；別的檔照舊整份數。
- **C4**：setup script 的範例搬到 `files/docs/agents/quality.md`〈本機或雲端〉，`SETUP.md` 第 1 步與 `cloud-setup.mjs` 的註解都指過去。
- **C5**（`files/AGENTS.md`）：〈目的〉加一行可以刪的「完整的功能與架構」連結，附公開 repo 的提醒；第 1 題順帶問。
- **A7**：模板與 Essence 的 `check.yml` 都在最上面寫 `permissions: contents: read`。Essence 的每個 job 只做 checkout、`npm ci` 與檢查，`tools/ci-gate.ts` 只讀事件檔、寫 job 的輸出，沒有用到 `GITHUB_TOKEN`；`progress-board.yml` 本來就寫了權限，不動。
- **A2 的 `.gitignore` 部分**：加 `*.[pP][fF][xX]`、`*.[pP]12`。

驗收：

| # | 結果 |
|---|---|
| 1 | 通過：`tools/tests/project-starter*.test.ts` 全過（新加 4 個，共 20 個）；`tools` 的 `npm run check`、型別與 lint 都過。 |
| 2 | 通過：新測試涵蓋行內程式碼與程式碼區塊裡的不算、真的空格照算、刪掉 `SETUP.md` 後只指真的那一格、其他檔都填完時不再報空格（iStock 的情況）。改之前的 `check.mjs` 跑這個測試會失敗。原有「`SETUP.md` 還在只報數字、刪掉後擋」的測試照舊通過。 |
| 3 | 通過：測試從 `quality.md` 取出範例，在資料夾名是 `iStock` 與 `istock` 時各跑一次（旁邊另放一個沒有這支程式的資料夾），兩次都設好 `core.hooksPath`、把 hook 接到使用者設定。 |
| 4 | 通過：`SETUP.md` 附 GitHub 官方文件的 rulesets、自動合併、自動刪除分支三頁網址，寫「2026-11-29 查」。雲端連不到 docs.github.com（代理擋下），改讀同一份文件的原始檔（GitHub 的 `github/docs` repo，main 6dd875c2）：rulesets 與分支保護只在公開 repo 用免費方案時有，私人 repo 要 Pro、Team 以上；自動合併同樣；自動刪除分支每種方案都有。 |
| 5 | 通過：另開一個只讀新 `SETUP.md` 的 session 問四題，四題都答得出來並引得出那一行。它另外指出三處要猜（核對結果與刪 `SETUP.md` 是哪個 PR、沒有保護規則時第 4 件怎麼記、遠端分支是誰刪），都已補上一句。 |
| 6 | 通過：第 1 批合併（PR #139，main d0f9fc0d，2026-11-29）後，`README.md` 與 `files/docs/workflow.md` 的出處行改成這個 commit 與日期，和狀態行同一個只改文件的 PR。 |
| 7 | 第 2 批，還沒做。 |

審查（使用者 2026-11-29 選 Fable 5.2 high 在雲端審，L2）：在 383b6716 審完，沒有擋合併的；四項都修了。

- **F1（小）**：數空格借用的 `stripCode` 會把真的空格當程式碼略過（行首三個反引號的行內程式碼、區塊裡的 ```` ```sh ```` 行被當成收尾、沒收尾的區塊吞到檔尾）。照 CommonMark 收窄：開頭行後面不能再有反引號、收尾行只能有記號與空白、沒收尾的區塊不略過。跨行的行內程式碼、HTML 註解、清單裡縮排的收尾仍不認得，寫在程式的註解裡；要同時有沒填的空格和這種寫法，機率極低。
- **F2（應修）**：測試加一個絕對值：出貨的模板，`SETUP.md` 以外每個記號都要數到（現在 18 個）。
- **F3（小）**：測試的乾淨環境另設 `USERPROFILE`，Windows 上不會寫到真的使用者設定。
- **F4（小）**：〈核對與收尾〉第 4 件寫明用 `gh pr view --json mergeStateStatus` 看到 `BLOCKED` 就算通過、不要真的試合併；寫〈核對結果〉的 PR 自己就是驗自動合併的那一個。
- 修正的那段再審一次（2bdc8280）：沒有擋合併的。**F5**：CRLF 的工作樹認不出區塊（退步，多擋不放行），開頭行的正規式不再要求行尾；**F6、F8**：雲端用不了 `gh pr view`（走 GraphQL，回 403），改成 REST 的 `mergeable_state`，並寫明要等 `gate` 失敗後再查；**F7**：測試補上各自驗到兩條收窄規則的區塊與 CRLF 的例子；**F9**：行中間不成對的反引號仍可能吞字，寫進程式的註解（機率極低，空格總數有測試守著）。
- GitHub 上 Codex 的 P2（私人 repo 用免費方案時讀回是 `[false,true]`）也改了。

和這份不同的地方：

- `quality.md`〈本機或雲端〉另加一行「雲端改不了 repo 的設定、刪不了遠端的分支」：`SETUP.md` 最後會刪掉，這件以後還用得到。
- 私人 repo 用免費方案時，第 3 步不是整步跳過，而是只開「合併後自動刪除分支」（這個每種方案都有）；`SETUP.md` 第 2 步原本寫第 3 步也跳過，一起改了。
- B7 的「兩種大小寫各試一次」用自動測試做，不在真的雲端環境試：範例裡沒有名字，大小寫只影響 `for d in */` 會不會找到，測試已經涵蓋。

延後的測試：（收尾時填）
