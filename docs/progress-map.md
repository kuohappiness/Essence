# Essence｜開發進度地圖

整個專案（Cards、Capture、Mindboard）的功能，照製卡到複習的流程排列，標出每項做到哪裡。[進度網頁](https://kuohappiness.github.io/Essence/roadmap.html)的下半頁由這份自動產生。

- **符號自動算**：連到任務說明（`tasks/*.md`）的列，符號欄留空，網頁照任務的狀態行算：全部做完（已合併、已完成、已結案、等觸發點，或已搬進 `history/`）是 🟢，還有沒做完的是 🟡，網頁也帶出它的「下一步」。開新任務時在對應的列連過去（或加一列），之後不用再改這裡（[D-276](decisions.md#d-276-功能地圖的符號照任務的狀態行自動算和進度白板合成一頁)）。Cards 還沒做完的任務沒連進來，提交前的檢查會擋。
- **手寫的符號**：沒有任務的列才手寫：🟢 做完　🟡 做了一部分　⚪ 還沒開工（以上是 v1）　🔵 v1 之後。🟢 指正常流程和改不回來的部分都做完、可以用；延後的補測不影響（[D-195](decisions.md#d-195-測試分兩類改不回來的做足其餘延後但不漏)），網頁會從 [backlog 的技術債表](../apps/Cards/docs/backlog.md#技術債)數出還有幾列「補測：」「補做：」。一列只做了一部分、剩下的另有任務或還沒開工時，拆成兩列。
- **格式**：`##` 是流程的一段，下一行一句話說這段做什麼；`###` 是模組；功能寫在模組底下的表格，一列一項：符號、功能、現況（一句話，可以加連結）。功能的說明不在這裡重寫，留在 [product.md](../apps/Cards/docs/product.md#5-範圍-第-7-步) 與 [backlog](backlog.md)。
- **網頁**：`main` 上這份、roadmap 或任務說明有變動時，GitHub Actions 用 `tools/roadmap-board.ts` 產生網頁、發布到 GitHub Pages；[畫布](https://kuohappiness.github.io/Essence/progress-map-board.html)（可拖、可縮放）用同一份資料。本機預覽：`node tools/roadmap-board.ts`，輸出在 `_site/`。

## 教材

把課本、講義交給 AI 製卡。v1 由家長在自己的 AI 對話附課本；轉錄成教材庫的 Essence Capture 在第二階段（[D-206](decisions.md#d-206-essence-capture-移到第二階段v1-的教材直接附給-ai)）。

### 轉錄（Essence Capture）

| | 功能 | 現況 |
|:-:|---|---|
| 🟡 | 推薦的 AI 服務與模型 | T4 實測選定模型（[ai-models.md](ai-models.md)）；家長的預設選單還沒做 |
| 🔵 | PDF 與圖片轉錄成教材庫 | 第二階段（D-206）；repo 只有說明檔，雛形在 `experiments/t4/` |
| 🔵 | 轉錄稿和原頁比對 | 跟著 Capture 到第二階段 |

### 教材來源

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | 自己寫的筆記當教材 | 手寫卡組連到筆記段落 |
| 🟢 | 課本直接附給 AI | AI 製卡最小版：家長在自己的 AI 對話附課本照片或 PDF（D-206） |
| ⚪ | 教材不限課本、補充筆記另外放 | D-152；跟 AI 製卡模組做 |
| 🔵 | NotebookLM 對照與匯入 | 暫緩 |

## 規則

告訴 AI 怎麼拆學習目標、怎麼出題（製卡規則）。

### 通用規則

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | 通用規則（R3 五步） | 換成三層之前的舊規則，留給加深用 |
|  | 三層製卡規則：核心＋題型＋科目 | [english-three-layer-plugin](../apps/Cards/docs/tasks/english-three-layer-plugin.md)、[chinese-science-three-layer-plugin](../apps/Cards/docs/tasks/chinese-science-three-layer-plugin.md)、[rule-restructure-plugin](../apps/Cards/docs/tasks/rule-restructure-plugin.md) |
|  | 筆記新格式（格式 2）：一項一個知識點 | [format-2-spec](../apps/Cards/docs/tasks/format-2-spec.md)、[format-2-reader](../apps/Cards/docs/tasks/format-2-reader.md) |
|  | 英文規則瘦身、新規則的製卡 | [english-rules-slim](../history/apps/Cards/docs/tasks/english-rules-slim.md)、[english-cards-v2](../apps/Cards/docs/tasks/english-cards-v2.md)、[english-compare](../apps/Cards/docs/tasks/english-compare.md)、[paste-words](../apps/Cards/docs/tasks/paste-words.md)、[deepen-format-2](../apps/Cards/docs/tasks/deepen-format-2.md) |
|  | 自然規則瘦身 | [science-rules-slim](../apps/Cards/docs/tasks/science-rules-slim.md) |
|  | 國語規則瘦身 | [chinese-rules-slim](../apps/Cards/docs/tasks/chinese-rules-slim.md) |
|  | 國小社會規則瘦身 | [social-rules-slim](../apps/Cards/docs/tasks/social-rules-slim.md) |
| 🟡 | 不限學業的知識領域 | 規則寫好了，等 AI 製卡模組 |

### 科目預設

| | 功能 | 現況 |
|:-:|---|---|
| 🟡 | 國中自然 | 規則已用過 |
| 🟡 | 英文 | v0.15 草稿（拿不準的舊目標放候選，未試用）；v0.14 翰林八上 L4、L5 試過 |
| 🟢 | 國小社會 | v0.9 定稿（2026-11-23）；地理、歷史單元試過，公民類還沒試 |
| 🟡 | 國小國語 | v0.8（拿不準的舊目標放候選，未試用）；接著試 L8 |
| 🔵 | 各科的學習地圖規範 | 數學、歷史、地理、公民等；指定 v1 之後必做 |

### 家長調整與改版

| | 功能 | 現況 |
|:-:|---|---|
| ⚪ | 家長調整規則（第 ④ 層） | D-020 |
| ⚪ | 內建規則改版時的處理 | D-151：沒改過的跟著更新，自訂版提示家長 |
| 🔵 | 可抽換的製卡規則 | 一段時期換重點、匯入專家寫的方向；待討論 |

## 製卡

把教材變成卡組：手寫，或 AI 產生後家長審核。

### 手寫卡組

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | 直接在 Obsidian 編輯卡組 |  |
| 🟢 | 自由安排卡組位置 |  |
| 🟢 | 學習目標 ID 自動配、重複 ID 先停家長選 | D-034、D-157 |
| ⚪ | 新增卡組：表單建檔、年級學期帶目前學期、寫法範例框 | D-223 |
| ⚪ | 英文一行一題自動補上英翻中、中翻英 | D-223 |
| 🟢 | 語法檢查：寫錯只跳過那個目標並提示 | 存檔時提示 |
| 🟢 | 編輯畫面標示結構 | 看不懂的出處點一下用小表單改；只在電腦 |
| ⚪ | Bases 卡組清單 |  |

### AI 接法

| | 功能 | 現況 |
|:-:|---|---|
| ⚪ | 訂閱接法 | 要先過 G1～G4 驗證（D-126） |
|  | 複製貼上：第一次製卡 | [ai-cards-mvp](../apps/Cards/docs/tasks/ai-cards-mvp.md) |
|  | 複製貼上：引言框的「加入」與「全部加入」 | [ai-cards-add](../apps/Cards/docs/tasks/ai-cards-add.md) |
|  | 送給 AI 的材料（英文單字清單等） | [ai-cards-materials](../apps/Cards/docs/tasks/ai-cards-materials.md) |
|  | 只加進已有學習目標的一段 | [existing-only-piece](../apps/Cards/docs/tasks/existing-only-piece.md) |
|  | API 直連：設定頁、直接製作與加深 | [ai-direct](../apps/Cards/docs/tasks/ai-direct.md)、[ai-direct-continue](../apps/Cards/docs/tasks/ai-direct-continue.md)、[ai-live-models](tasks/ai-live-models.md) |
|  | 家長的手機也能製卡與啟用 | [phone-cards](../apps/Cards/docs/tasks/phone-cards.md) |
| ⚪ | 筆記與側欄修改 |  |
| ⚪ | 點選填空的家長勾選 | D-182、D-192 |

### 審核與快照

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | AI 卡片的審核：草稿 → 啟用 | 第一次製卡存成草稿，家長按「啟用」才出題；iPhone 測過，0.4.0 起在正式版 |
|  | 預覽畫面的單張卡回饋 | [card-feedback](../apps/Cards/docs/tasks/card-feedback.md) |
| 🟡 | AI 製卡快照 | D-042；第一次製卡會存，加深之後做 |

### v1 之後

| | 功能 | 現況 |
|:-:|---|---|
| 🔵 | 完整卡片管理、候選卡勾選介面 |  |
| 🔵 | 多種呈現、備註提示、AI 反向題、填空漸進 |  |

## 複習

學生每天在 iPhone 上複習、自評，程式排下一次。

### 每天的份

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | 今天要複習（入口一科一列） |  |
| 🟢 | 出卡順序 |  |
| 🟢 | 新卡 |  |
|  | 新的單字與字詞由孩子自己背、目錄的「背不熟的」 | [self-study-words](../apps/Cards/docs/tasks/self-study-words.md) |
| 🟢 | 每日時間上限 | 設定頁能調，改了今天的份馬上變；0.5.0（2026-11-14）起存在設定檔（D-201），電腦和 iPhone 都能改 |
| ⚪ | 濾網 | 設定頁的部分還沒做 |

### 作答與題型

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | 翻面與四級自評 |  |
| 🟢 | 英文打字比對 | D-158 |
|  | 打字答錯時存第一次打的字 | [typed-wrong-input](../apps/Cards/docs/tasks/typed-wrong-input.md) |
| 🟢 | 題目池輪替 |  |
|  | 題型接點與點選填空（相似字比較卡） | [question-type-seam](../apps/Cards/docs/tasks/question-type-seam.md)；0.5.0 對照改上下排（D-203） |
|  | 題型照形式分、每一科通用 | [question-type-modules](../apps/Cards/docs/tasks/question-type-modules.md) |
|  | 多音字的點選填空 | [polyphone-pick](../apps/Cards/docs/tasks/polyphone-pick.md) |
|  | 配對與單選、連連看 | [matching-single-choice](../apps/Cards/docs/tasks/matching-single-choice.md)、[matching-many](../apps/Cards/docs/tasks/matching-many.md) |
|  | 接句卡的畫面 | D-185、D-189；[couplet-cards](../apps/Cards/docs/tasks/couplet-cards.md) |
|  | 全詩順序卡 | D-187、D-204；[poem-order](../history/apps/Cards/docs/tasks/poem-order.md) |
|  | 英文的新目標（打字、排序） | D-193；[english-typed-order](../apps/Cards/docs/tasks/english-typed-order.md)、[sentence-order-alternatives](../apps/Cards/docs/tasks/sentence-order-alternatives.md) |
| 🟢 | 記憶錨點改成圖示 | D-184：燈泡，冒號後面換行；0.4.0（2026-11-12）；0.5.0 燈泡淡黃色（D-203） |
| 🔵 | 拼句練習、造句 |  |
| 🔵 | 找錯題 | 改到 v1 之後 |
| 🔵 | 題庫、選擇題、考古題模擬考 |  |
| 🔵 | 國文卡的楷書 |  |
| 🔵 | 英文重點詞彙多一題新情境 | 暫緩 |

### 朗讀

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | 英文朗讀 |  |
| 🟢 | 朗讀改成喇叭圖示 | D-188：英文已改，關掉會記住；0.4.0（2026-11-12） |
| 🔵 | 中文朗讀 | iPhone 系統語音太難聽、多音字會念錯，v1 不做（[D-205](decisions.md#d-205-中文朗讀-v1-不做留到第二階段)） |
| 🔵 | 發音檢查、語音模型 |  |

### 排程

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | FSRS 排程 |  |
| 🟢 | 目標保持率 | 設定頁能調，改了馬上重排；0.5.0（2026-11-14）起存在設定檔（D-201），電腦和 iPhone 都能改 |
| 🔵 | FSRS 參數個人化 |  |

### 範圍與目錄

| | 功能 | 現況 |
|:-:|---|---|
|  | 考試範圍 | [exam-scope](../apps/Cards/docs/tasks/exam-scope.md) |
|  | 小考前的密集複習（練習） | [quiz-practice](../apps/Cards/docs/tasks/quiz-practice.md) |
|  | 目錄：看得到、練得到 | [entry-and-catalog](../apps/Cards/docs/tasks/entry-and-catalog.md) |
| ⚪ | 目錄的管理模式（第三批） | 還沒開 |
| 🟢 | 跳回出處 | 筆記可以跳；課本照出處的頁碼翻；打開轉錄稿的圖表跟著 Capture 到第二階段（D-206） |
|  | 小考標記 | [quiz-mark](../apps/Cards/docs/tasks/quiz-mark.md) |
| ⚪ | 考前抽測 |  |

### Essence Mindboard

| | 功能 | 現況 |
|:-:|---|---|
| 🔵 | 把知識架構畫成圖、挖空回想 | 第三個外掛，還沒開工 |

## 內層循環

看複習結果，補強不會的、加深已經會的。

### 補強

| | 功能 | 現況 |
|:-:|---|---|
| ⚪ | 錯題補強：拍考卷 → 錯題本草稿 → 採用 | D-061、D-113 |
| ⚪ | 練今天採用的錯題補強 | D-159 |
| ⚪ | 常錯單字補記憶錨點 | D-103、D-108 |
| ⚪ | 某一題總是答錯時提醒拆開 | D-028 |
| 🔵 | 看錯題說明、考前弱點講義 |  |

### 加深

| | 功能 | 現況 |
|:-:|---|---|
| ⚪ | 循序漸進加深 | D-100、D-136 |
|  | 加深這一節與加深的主動提示 | D-194；[ai-cards-deepen](../apps/Cards/docs/tasks/ai-cards-deepen.md) |
| 🔵 | 知識庫、依能力產生複習、精熟循環 |  |

### 給家長

| | 功能 | 現況 |
|:-:|---|---|
| ⚪ | 給家長的建議（入口提醒區） | D-103 |
| 🔵 | 學生回報問題的家長列表 | 記錄的部分 v1 已做 |

### 動機

| | 功能 | 現況 |
|:-:|---|---|
| 🔵 | 學習儀表板、記憶狀態地圖、晉升與獎賞 | 含學習地圖的視覺化 |

## 外層循環

用實際紀錄找出製卡規則哪裡不好，再改規則。

### 證據與改進

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | 複習紀錄（只往後追加） |  |
| 🟢 | 製卡規則的試用紀錄 | [trials.md](../apps/Cards/docs/card-rules/trials.md) |
|  | 狀態與設定的變更紀錄、考試切面 | 0.4.0 起收資料；目錄的批次暫停做管理模式時接；[record-gaps](../apps/Cards/docs/tasks/record-gaps.md) |
|  | 製卡規則的比較測試工具 | [rule-test-tool](../apps/Cards/docs/tasks/rule-test-tool.md)、[rule-test-d236](../apps/Cards/docs/tasks/rule-test-d236.md)、[rule-test-validation-set](../apps/Cards/docs/tasks/rule-test-validation-set.md) |
|  | 製卡規則重整的比較測試 | [rule-restructure-test](../apps/Cards/docs/tasks/rule-restructure-test.md) |
| ⚪ | 比對 ID、計數、照固定條件重跑 | D-114 |
| 🔵 | 用家長的採用率優化製卡規則 | 靠 v1 的快照 |
| 🔵 | AI 評測集、多家庭規則回饋 | 暫緩 |

## 底座

讓上面每一段都能安全運作：更新、備份、錯誤、同步、說明書。

### 更新與備份

| | 功能 | 現況 |
|:-:|---|---|
| 🟢 | 版本紀錄、讀取閘門、正式安裝 | D-149；0.1.0 起，現在 0.4.0（2026-11-12） |
|  | 外掛內備份 | D-150、D-162；[plugin-backup](../apps/Cards/docs/tasks/plugin-backup.md) |
|  | 還原畫面（只在電腦） | iPhone 看得到還原的結果；[plugin-restore](../apps/Cards/docs/tasks/plugin-restore.md) |
| 🔵 | 模型自動更新 |  |

### 錯誤與回報

| | 功能 | 現況 |
|:-:|---|---|
|  | 正式版的錯誤紀錄 | D-155、D-173；[error-log](../apps/Cards/docs/tasks/error-log.md) |
| 🟢 | 學生在複習畫面回報問題 | D-160 |

### 檔案與同步

| | 功能 | 現況 |
|:-:|---|---|
|  | iCloud 雲端佔位檔 | [icloud-placeholders](../apps/Cards/docs/tasks/icloud-placeholders.md) |
|  | 設定頁 | 依功能分區，設定存在 vault 的一般檔；[settings-page](../apps/Cards/docs/tasks/settings-page.md)、[settings-vault-file](../apps/Cards/docs/tasks/settings-vault-file.md) |
|  | 系統資料夾的防呆 | [system-folder-guard](../apps/Cards/docs/tasks/system-folder-guard.md) |
|  | AI 連線模組：可以換廠商、別的 repo 也能用 | [ai-client](tasks/ai-client.md) |
| 🔵 | 不用 iCloud 的同步（Dropbox 最小驗證） |  |
| 🔵 | 獨立 App、網頁版 |  |
| 🔵 | 三個外掛共用設定 |  |
| 🔵 | 自訂配色、英文版介面 |  |

### 說明

| | 功能 | 現況 |
|:-:|---|---|
| ⚪ | 使用說明書（HTML） | 規畫討論中：[章節表、樣式與開工時機](../apps/Cards/docs/plans/manual.md)；要求累積在 D-048 補充 |
