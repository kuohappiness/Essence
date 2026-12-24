# L2 審查請求：文件檢查只查連結、退役 roadmap-sync、白板只讀 roadmap（D-274）

狀態：再審通過（6fd00012）｜下一步：使用者同意後合併｜等誰：使用者

來自：[D-274](../decisions.md#d-274-roadmap-手動維護文件檢查只查連結)

## 審查對象

- repo：kuohappiness/Essence，分支 `claude/project-thread-unat7c`。
- 共同祖先（`origin/main`）：`6097088a366539e2dc343db4e74ee41a77e808f0`；規格與實作在同一個分支，規格是 D-274（`docs/decisions.md` 最後一條）與 `docs/agents/workflow.md`〈roadmap〉〈連結〉。
- 待審 commit：`78a1f07f`（工具）與這份請求所在的 commit 之前的 `8c902521`（文件）。沒有未提交的修改。

## 規格與優先順序

- D-274 第 1～3 點（第 4 點搬 `history/` 是下一個 PR，這次不審）。
- 被修改的：D-217（同步工具）、D-214 第 4、6 點（文件檢查擋的節與「來自」「→」、白板的最近定案）、D-141 與 D-143 的文件檢查範圍。和 D-274 衝突時以 D-274 為準；D-274 本身有漏洞時列成問題。

## 行為與風險

- `tools/check-docs.ts`：只留連結與錨點檢查、例外表、`FROZEN_RULES`，以及 `countDeferred`（進度畫板用）。不可破壞：每個壞連結都要報（找不到檔案、錨點、大小寫、指到 repo 外）；`--staged` 讀暫存區；例外表與 `FROZEN_RULES` 沒用到的項要報。
- 刪掉 `tools/roadmap-sync.ts`、`tools/status-line.ts`、`tools/legacy-status-docs.json` 與它們的測試；`tools/hooks.ts` 的共用檢查與 `tools/package.json` 的 `check` 拿掉 roadmap-sync；`git-state.ts` 只剩 hooks 用的 `mergeHeads`。
- `tools/roadmap-board.ts`：只讀各份 roadmap；「等你」＝等誰寫到「使用者」；正式 vault 版本只認 Cards roadmap「正式使用的…vault 現在是 `x`（日期」那一句；拿掉最近定案與「已合併、還沒發布」。`--check` 的私人資訊檢查保留，Pages 產生時同樣擋。
- `.github/workflows/progress-board.yml` 的 paths 改成只看 roadmap、進度地圖、backlog 與工具。
- 請特別找：hook、分派表（`tools/dispatch.ts`）、CI gate（`tools/ci-gate.ts`、`.github/workflows/check.yml`）或 Cards 的 scripts 還有沒有呼叫已刪的檔；workflow 的 paths 會不會漏掉白板或畫板讀的檔；`findPrivate` 在新版面下會不會漏查某個有顯示的欄（例如「等你」不顯示等誰的文字）。

## 驗證方式

- 實作者跑過（雲端 Linux，Node 24.24.0）：`tools/` 的 `npm run self-check`（290 項全過）、`npm run check`、pre-commit 的全套（共用工具與各軟體的完整檢查都通過）。
- 白板截圖：本機產生 `_site/roadmap.html` 用 Chromium 390 寬看過；GitHub Pages 的發布要合併後才看得到。
- Windows 沒跑。

## 實作者自己選的做法

1. 「已合併、還沒發布」整塊拿掉，不改成手寫：它靠猜〈已完成〉的寫法，現在列出的 16 列其實都已上線。
2. 版本那一句的量詞（「兩個」）用最多 12 個非反引號字容許；寫法不同時顯示「roadmap 沒寫版本」，不從〈已完成〉猜。
3. 「等你」的卡片不顯示等誰的文字，所以那一格寫進信箱不會上白板，也不會被擋（測試改成放在會顯示的狀態欄）。
4. `decisions.ts` 的 `BOUNDARY`、`summariesOf` 改成不匯出（只剩檔內用，knip 要求）。
5. workflow.md 的「狀態行」「來自／→」留著當寫法，不再由工具擋；下一個 PR 搬 `history/` 時靠狀態行分出結束了的檔。

## 回報與權限

照 code-quality 的 `review.md`〈審查請求範本〉〈回報與權限〉：只審查、不改產品程式；每項發現寫觸發條件、預期／實際、影響、位置與證據，標「已重現／靜態推斷／待驗證」與真實路徑會不會發生。

## 第一輪的處理

第一輪（gpt-6.2-sol high，待審 `994c4809`）五項全修，回報原文在專案串。這一輪只讀：本節、〈審查對象〉與下列檔案的差異。

| 發現 | 處理 | 位置 |
|---|---|---|
| R1 行內格式切開的信箱 | `findPrivate` 除了 HTML 原始碼，也查拿掉標籤、解開實體後看得到的文字；測試加粗體切開的信箱與程式碼切開的本機路徑 | `tools/roadmap-board.ts` 的 `findPrivate`；`tools/tests/roadmap-board.test.ts` |
| R2 舊例句蓋掉版本 | `parseVault` 只看〈現在在哪裡〉這一節的一般段落；程式碼區塊、表格、〈已完成〉裡的同句型不算，現行那句前面有舊例子也不會被蓋掉 | `tools/roadmap-board.ts` 的 `parseVault`；同上的測試 |
| R3 原生 HTML 連結 | `linksOf` 也取 `html_block` 與 `html_inline` 的 `href`、`src`（解開 `&amp;` 等實體），照一般連結的規則查；現有 repo 沒有因此多報 | `tools/check-docs.ts` 的 `linksOf`；`tools/tests/check-docs.test.ts` 最後一項 |
| R4 Pages 觸發漏安裝輸入 | paths 加 `tools/package.json` 與 `.githooks/**` | `.github/workflows/progress-board.yml` |
| R5 現行文件的舊說法 | `quality.md` 的 pre-commit 那段改成「roadmap 讀得出來、白板不帶出私人資訊」、〈補完與留到第二階段〉不再說工具產生；backlog 技術債刪掉四列只關完成列核對的 | `docs/agents/quality.md`、`docs/backlog.md` |

請特別看：R1 拿掉標籤時不補空白，會不會把相鄰兩段的字接成假的信箱而誤擋（誤擋只是不發布，可接受，但請說明會不會在現行 roadmap 發生）；R2 的範圍會不會漏掉現行寫法；R3 會不會把 `<a id>`、`name` 或 HTML 註解裡的字當成連結。

## 第二輪的處理

第二輪（待審 `dd6fc4c2`）四項。R2、R3 是同一類的第 2 代，照 code-quality〈修正後收尾〉改成收窄，不再加機制。這一輪只讀：本節、〈審查對象〉與 `dd6fc4c2` 之後的差異（中間合併的 `origin/main` 只帶進別串的文件與 D-275，不必審）。

| 發現 | 處理 |
|---|---|
| R3 第 2 代（HTML 取連結誤報、漏報） | 收窄：拿掉第一輪加的 HTML 擷取，回到只查 Markdown 的 `link_open` 與 `image`；D-274 第 2 點與 workflow.md 寫明只查 Markdown 連結、repo 內部連結不用原生 HTML。測試改成釘住「HTML 的 href 不查」 |
| R2 第 2 代（巢狀與段落中間的舊句、引用框小標） | 收窄：只認 level 0 的 `##` 與段落，而且段落要以「正式使用的」開頭；引用框、清單、表格、程式碼、HTML 註解、段落中間的同樣句型都不算，引用框裡的 `##` 不會結束這一節。測試加這幾種 |
| R1 修正引入（相鄰兩段接成信箱） | 區塊標籤（p、li、dd、summary 等）換成換行，行內標籤才直接拿掉；測試加第二輪的例子 |
| R5 延續 | backlog 技術債表的說明改成「roadmap 那一列移到〈已完成〉」；octopus 那一列拿掉完成列重驗的敘述，只留合併前查 CI 只查第一個分支 |

R4 第二輪已確認。請看這三項收窄後還有沒有走得到的漏洞；第四輪之後照規則停下交使用者。

## 第三輪的處理

第三輪（待審 `0bc62c8e`）四項，R3 的收窄確認通過。這一輪只讀：本節、〈審查對象〉與 `0bc62c8e` 之後的差異。

| 發現 | 處理 |
|---|---|
| 1、2 R2 延續（多行註解、頂層 `#`） | 沒有加新機制：`parseVault` 改用認得 HTML 的解析器（多行註解整段成為 `html_block`，裡面的空行與 `##` 不再算段落或標題），頂層 `#` 也結束這一節。測試加第三輪的兩個例子 |
| 3 R1 延續（工作與等誰拼成信箱） | 白板自己的 `span` 也換成換行；測試加第三輪的例子 |
| 4 R5 延續 | backlog 說明補上條件：roadmap 上有那件工作的列、工作合併或結案時才移，沒有對應列的不用加 |

## 第四輪

使用者 2026-12-24 要第四輪改用 Fable 5.2 high（雲端與使用者電腦各一份），結論都是可合併，沒有 P1、P2。剩下的 P3 都是現行 roadmap 走不到的寫法（`<details>` 或註解裡的舊版本句、註解掉的表格、格子裡用圖片寫本機路徑、讀不到版本時 `--check` 照樣通過），記成已知限制：workflow.md〈roadmap〉寫明 roadmap 不用原生 HTML、註解或圖片，版本那一句自成一段。`quality.md`〈補完與留到第二階段〉的搬列條件和 backlog 改成同一句。照規則第四輪之後不再送審。
