# Essence Capture｜待做與待決

狀態：Capture 還沒開工，2026-11-16 移到第二階段（[D-206](../../../docs/decisions.md#d-206-essence-capture-移到第二階段v1-的教材直接附給-ai)），v1 的教材由家長在自己的 AI 對話附課本；下面「v1 要做的」改成第二階段開工時要做的；這裡收 Capture 的 v1 工作、第二階段候選與待決問題（2026-10-31 從 backlog 與各份規畫整理過來）（2026-11 搬到這裡，D-208 第一步）

[backlog 入口](../../../docs/backlog.md#essence-capture-與-essence-mindboard)｜[文件存放規則](../../../docs/plans/README.md)

Capture 的定位見 [D-076](../../../docs/decisions.md#d-076-capture-是知識入口教材轉錄成教材庫)、[D-031](../../../docs/decisions.md#d-031-capture-定位與交接約定修訂)，repo 改成和 Cards 同一個（[D-208](../../../docs/decisions.md#d-208-三個外掛在同一個-repo-開發每個外掛有自己的資料夾)）；轉錄稿的格式是和 Cards 唯一的接點，只寫在 [轉錄稿格式](../../../docs/transcript.md#1-轉錄稿)。

## 待處理

### v1 要做的

| 任務 | 目前安排與細項 |
|---|---|
| PDF 與圖片忠實轉錄成教材庫 | v1 範圍（[D-076](../../../docs/decisions.md#d-076-capture-是知識入口教材轉錄成教材庫)）；雛形是試作場的 `experiments/t4/`（D-076 補充 2026-10-13） |
| Capture 開工前先找現成專案（使用者 2026-10-14 提出；2026-10-28 決定放 v1，[D-130](../../../docs/decisions.md#d-130-任務分成-v1-與第二階段) 補充） | Capture 照 D-111 開工時先做：到 GitHub 搜尋現成、可以參考的專案（例如 PDF、影片、網頁轉 Markdown 的工具或 Obsidian 外掛），評估它們的做法與缺點，再優化成最好的版本；不從零開始，也不直接照搬 |
| 課本切頁送 AI 轉錄（使用者 2026-11-27：「切PDF轉錄是會放在capture裡面做」） | 來自 [Cards 直接呼叫 AI](../../Cards/docs/tasks/ai-direct.md#使用者的決定)〈使用者的決定〉第 2 點。教材怎麼送給 AI，使用者在那邊選過「切出那幾頁成一份小 PDF」：文字層和頁面圖都在，只付那幾頁的錢；轉錄時照這個做。Obsidian 1.15.1 內建的 pdf.js 5.3.34 不能切頁（沒有 `extractPages`），要加 `pdf-lib`（1.17.1，壓縮後約 432 KB）或有人維護的分支，量法與數字見那份的〈結果〉。呼叫 AI 用共用套件 `packages/ai-client`（[D-232](../../../docs/decisions.md#d-232-ai-連線做成共用套件講四種方言能拿到別的-repo)） |
| 切頁與轉錄開工前，先和 AI 平台接法比（使用者 2026-12-16 選「記方向，段考後再驗」） | 家長的 AI 平台（Claude、Codex、Antigravity 這一類）自己讀得了整份課本 PDF（2026-12-16 試跑，34 頁讀完），課本到 AI 中間這一段可能不用我們做。開工前先看 [AI 平台接法](../../../docs/plans/agent-platform.md) 驗到哪裡，比過再決定切頁與轉錄做不做、做多少 |
| 在同一個 repo 的 `apps/Capture/` 開發（使用者 2026-11-17） | 寫第一行程式前照 [D-208](../../../docs/decisions.md#d-208-三個外掛在同一個-repo-開發每個外掛有自己的資料夾) 第 5 點建 `apps/Capture/`，這份規畫搬進 `apps/Capture/docs/`；第一個需要共同規格的任務把轉錄稿格式搬到最上層 `docs/`（第 6 點）；現有的 `Essence-Capture` repo 之後當公開 repo |

### 待決問題

- 💬 轉錄稿的圖號會重複（國小社會試用，Claude 2026-10-26）：康軒國小社會的圖號每兩頁重新編（p.42 有圖 2，p.44 也有圖 2），[轉錄稿格式](../../../docs/transcript.md#1-轉錄稿) 的 `^fig2` 在同一篇轉錄稿會重複，出處的「圖 2」也指不到一張。可能的做法：這類課本的圖 ID 加頁碼（`^p44-fig2`），出處寫 `p.44 圖 2`。轉錄稿格式是兩個外掛的接點（最上層的 docs/transcript.md，D-208 第 6 點），要改時 Capture 寫端與 Cards 讀端一起改；寫 Capture 的轉錄或 AI 製卡模組時定。2026-11-03 Sol 對照（[任務說明](../../Cards/docs/tasks/elementary-social-sol-trial.md)〈結果〉）用了 `to-formal.mjs` 的退路 `^p48-fig3`（頁碼加這一頁第幾張，不等於課本圖號；課本圖號留在圖說開頭），68 個錨點沒有重複。
- 💬 課本加習作時，轉錄稿與出處怎麼寫（國小社會 Sol 對照，Claude 2026-11-03）：這次把課本 p.40～51 和習作 p.12～15 合成一份轉錄稿，Sol 兩次都把出處寫成 `課本 p.42`、`習作 p.12～13`，`check-syntax.mjs` 認不得（53、56 處）。課本和習作的頁碼也可能重疊。要定的是：習作是另一份轉錄稿，還是同一份裡的一節；出處怎麼指到習作的頁（例如連到習作那一份的頁碼錨點）。和上一項一起，寫 Capture 的轉錄或 AI 製卡模組時定，改法同上一項。題庫的題目多半來自習作，最晚在定題庫格式之前定（[D-260](../../../docs/decisions.md#d-260-學習資料庫ai-產生的不進教材庫複製卡組只帶知識) 第 6 點）。
- 💬 v1 的卡組沒有 `材料`，Capture 轉錄後接不回教材（學習資料庫討論，[D-260](../../../docs/decisions.md#d-260-學習資料庫ai-產生的不進教材庫複製卡組只帶知識) 第 6 點）：v1 的教材直接附給 AI（[D-206](../../../docs/decisions.md#d-206-essence-capture-移到第二階段v1-的教材直接附給-ai)），卡組的出處 `p.44` 只是文字，跳不回教材（[syntax §2-1](../../Cards/docs/syntax.md#2-1-屬性)）。Capture 轉錄完，照檔名（冊別科目、單元）找沒有 `材料` 的候選卡組，請家長確認後補上；出版社版次只能請家長確認；轉錄後「接著製卡」的自動填。觸發點：Capture 開工時。
- 💬 `來源類型` 同時代表兩件事（同上）：有這個屬性就不當卡組讀，也就是「這是考試範圍的教材」（[轉錄稿格式](../../../docs/transcript.md#1-轉錄稿)）。Capture 是通用的知識入口，第二階段收網頁、影片也會寫 `來源類型`，Cards 就會把它們當教材、做出來的目標算課內。收網頁、影片之前，把「不是卡組」和「是不是這次範圍的教材」分開，走開工前的格式查核。
- Capture 的協作規則要獨立（使用者 2026-10-20 提出）：Capture 完成、準備發布前，把只指向本 repo 的 AGENTS.md（D-076 補充）改成一份完整、獨立的 AGENTS.md 與說明，因為它是可以獨立使用的外掛。

### 第二階段想做的事

#### 影片、網頁來源與整理成好讀的筆記

影片、網頁等來源，以及整理成好讀的筆記，列第二階段（D-076：「影片、網頁、整理成好讀的筆記，之後再做」）；PDF 與圖片轉錄也移到第二階段（[D-206](../../../docs/decisions.md#d-206-essence-capture-移到第二階段v1-的教材直接附給-ai)）。

「開始做 Essence Capture 前先找現成專案」2026-10-28 改列 v1（[D-130](../../../docs/decisions.md#d-130-任務分成-v1-與第二階段) 補充），見上方〈v1 要做的〉。

#### NotebookLM 當上游

| 點子 | 原意與目前資訊 | 狀態或來源 |
|---|---|---|
| NotebookLM 擔任 Capture 的位置 | YouTube 影片、沒有課本的領域（D-038 的攝影、醫學影片），可以先在 NotebookLM 整理成報告，存進 vault 當來源筆記，再由 Essence Cards 製卡。學業科目仍以課本為依據製卡（D-021），避免多一層 AI 摘要的錯誤。2026-10-13 更新：PDF 與圖片改由 v1 的 Capture 忠實轉錄（[D-076](../../../docs/decisions.md#d-076-capture-是知識入口教材轉錄成教材庫)），原本「可能讓 Capture 延後或縮小」不再成立；NotebookLM 只剩 YouTube、沒有課本的領域這類來源可以當上游 | 💡 |

## 已轉出

### 和 Cards 有關、留在 Cards 的項目

- 外掛內的備份還沒排除 Capture 的轉錄教材：Cards 的技術債，見 [backlog 技術債](../../Cards/docs/backlog.md#技術債)（[D-150](../../../docs/decisions.md#d-150-備份與還原) 第 4 點）。
- 三個外掛共用設定（API 金鑰設一次）：見 [AI 與外掛生態](../../../docs/plans/ai-and-ecosystem.md#三個外掛共用設定)。
- 和 Mindboard 共用教材庫：見 [Essence Mindboard](../../Mindboard/docs/backlog.md)。
