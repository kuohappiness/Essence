# Essence Cards｜平行製卡管線重構規劃（v3：先驗骨架、可摺疊策略、多 AI 路由）

狀態：規劃中｜下一步：使用者審閱規劃與驗收門檻，同意後在平行分支依〈七、施工步驟計畫〉分批實作並於 U5 盲選比較｜等誰：使用者

來自：[新舊兩版英文卡的比較與重出](../tasks/english-compare.md#結果)、[製卡規則與學習閉環優化計畫](../../../../docs/plans/card-rules-and-learning-optimization.md#九製卡)

本文件規劃一套**不先合併、與現行 v2 平行並存**的製卡管線（代稱 `v3`），目標是在**不犧牲品質或進一步提升品質**的前提下，把單課製卡費用壓到現行新版的 1 成（約 $0.50 以內），並探索壓近舊版 1 成（約 $0.25～$0.38）的邊界；同時從結構上保留「未來模型進步時可無痛折疊回單階段」與「隨時切換／混搭不同廠商與執行通道」的擴充性。

> 標示慣例：`💡` 為提案待確認、`[推估]` 為依牌價與既有實測比例推算之未實測數字。沒有使用者明確同意前不標 ✅，未完成的功能不寫成已可使用。

---

## 一、背景、問題根因與和「不做」的比較（D-153、D-177）

### 1. U5 實測基線

同一課國二英文 U5（36 頁無文字層掃描教師講義 PDF）的實測數字見 [english-compare.md〈結果〉](../tasks/english-compare.md#結果)：

| 版本 | 輸出 token（推理占比） | 輸入 token | 費用（美元） | 時間 | 題目數 | 品質觀察 |
|---|---|---|---|---|---|---|
| 舊版 v1.1（Sonnet 5.5 high ×1） | 133,070（82%） | 291,949 | 2.17（扣續寫重讀約 1.67） | 15.7 分 | 230 | 1 題答案與教材不合；45 條說明用 Sonnet 查有 18 條會推錯 |
| 現行新版 v2（7 步，Haiku + Sonnet high + Fable high） | 233,783（84%） | 498,765 | 5.13 | 31.0 分 | 258 | 家長盲選 12：3 領先；抓到 7 條推錯說明（改好 5 條、丟掉 2 條必學） |

### 2. 兩層根因（對照現行程式碼查核）

#### A. 現行 v2 程式碼與規格的既有落差（修補可立即省錢，但壓不到 1 成）
1. **違反規格送出單字題進 Fable**：[counter.md](../card-rules/next/v2/counter.md) 明確規定「單字的打字題不送（優化計畫〈十〉第 4 點）」，但 [`nextLesson`](../../src/core/ai/lesson.ts) 把文法與單字兩篇都送進 [`counterItems`](../../src/core/ai/counter.ts)，導致最貴的 Fable 5.2 high（$40/M 輸出）白做數十題單字拼字盲解，並直接觸發步驟 6（單字重寫，$0.31）。
2. **步驟 7 重驗對象過寬**：[`lesson.ts`](../../src/core/ai/lesson.ts) 以 `changed.has(at)` 篩選重驗對象，只要有 1 條說明被推翻，就把步驟 5 所有改過的 18 筆（包含 11 筆說明原本就沒錯、只改題目的）全數再送 Fable 重驗（$0.49）。
3. **未讀欄位、整筆重寫與快取過期**：[counter.md](../card-rules/next/v2/counter.md) 要求對全部題目評估第三欄「猜不猜得到」，但 [`readCounter`](../../src/core/ai/counter.ts) 完全沒讀；`unsure`（不確定）未攔截照樣退回；`againPrompt` 改一題就要求整筆重寫且重吐整份必學清單；步驟 2／3 與步驟 5／6 間隔超過 5 分鐘導致 CLI 快取失效，且外掛端 [`anthropic-messages.ts`](../../../../packages/ai-client/src/dialects/anthropic-messages.ts) 尚未實作 `cache_control`。

#### B. 結構性成本瓶頸（只在 v2 上修補頂多降到 $1.1～$1.7，無法壓進 1 成）
1. **高價模型反覆視覺掃描 36 頁掃描 PDF**：整份 PDF 約半數是練習題與測驗解答頁（[english.md](../card-rules/next/v2/english.md) 明定不做成卡），v2 仍讓 Sonnet 重讀 4 次，且步驟 3 刻意不給步驟 1 抄好的字表，導致單字步推理／可見字比值高達 7.05 倍（對照無 PDF 的[貼上 30 字實測](../tasks/paste-words.md#結果) 每字 620 token，U5 帶 PDF 每字暴增到約 1,060 token）。
2. **先填 110 題、後驗 32 條「為什麼」（順序顛倒）**：說明驗出推錯時，依附在上面的全部題目與詳解全數白寫重來；又因重寫成本太高只敢修 1 輪，沒修過就直接整筆丟棄（U5 丟掉 2 筆必學文法）。
3. **高難度概念推理與中低難度大量造句綁在同一顆高價模型**：且 [why.md](../card-rules/next/v2/why.md) 要求每筆「先想 5～6 題，留下 3～4 題」，在隱藏推理中額外製造大量被丟棄的草稿題。

### 3. 和「不做（只修補 v2）」的比較（[D-153](../../../../docs/decisions.md#d-153-每個新決定與新任務先和不做比較)、[D-177](../../../../docs/decisions.md#d-177-先問會不會明顯更好優勢明顯代價解決得了就該做)）

| 面向 | 只修補 v2（不做重構） | 平行重構 v3（本規劃，不先合併） |
|---|---|---|
| 預估單課費用 `[推估]` | $1.1～$1.7（現行新版的 21～33%） | **$0.26～$0.50**（現行新版的 **5～10%**，依檔位） |
| 預估等待時間 `[推估]` | 15～20 分鐘 | **5～8 分鐘**（抽取與填題皆平行） |
| 對北極星（[D-253](../../../../docs/decisions.md#d-253-北極星理解知識全貌更輕鬆地學會不貼近每一份考卷)）與品質 | 維持 v2 品質；修一次沒過仍丟棄必學 | 先驗骨架可負擔最多 2 輪修復，目標 **0 筆必學因修不好被丟棄**；但廉價模型造句品質須靠盲選驗證 |
| 未來模型升級成本 | `LessonStep` 寫死 7 步、模型名寫死在程式裡 | 策略與角色路由解耦，未來可直接折回 1～2 步或換任意模型 |
| 新增維護代價 | 低（改數十行既有程式） | 中（新增策略介面、通用輸入抽取與多 AI 轉接器）；透過「平行分支驗證贏了才合」控管風險，不贏不背長期債 |

---

## 二、目標與不可退讓的紅線

### 1. 費用目標拆清兩個基準

- **主目標（相對現行新版 $5.13 的 1 成）**：**≤ $0.51／課**，時間 ≤ 10 分鐘。
- **探索目標（相對舊版 $2.17 的 1 成）**：**≤ $0.22～$0.38／課**（純 Anthropic 極省檔推估落在 $0.26～$0.38；若要穩壓在 $0.22 以下，需測跨廠便宜模型如 Gemini 3.8 Flash 或降骨架檔位，由 U5 實測決定是否傷品質）。

### 2. 六條紅線（任何一條破防就不合併）

1. **品質底線不退讓**：答案錯、孩子寫對卻被判錯 = 0 容忍；必學項目 0 漏；每個知識點的「為什麼」都必須通過獨立無上下文反例閘門。
2. **格式 2 契約 100% 不變**（[syntax.md §12](../syntax.md#12-卡組筆記格式-2)、[D-275](../../../../docs/decisions.md#d-275-卡組筆記格式-2一項一個知識點題型看開頭詞)）：產出與現行 v2 完全相同的兩篇格式 2 草稿，複用既有 `planNotes`、`writeWords`、`checkNotes`、`checkWords`、`wordDiffs`，不碰 ID、題目指紋、排程與舊卡相容。
3. **平行隔離、不先合併**：在獨立分支（`exp/lesson-v3-parallel`）開發，不修改 `main` 上既有 `old` 與 `new`（v2）的行為與規則檔；U5 盲選未過關不合併。
4. **實驗期不動 Obsidian UI**：純核心放 `apps/Cards/src/core/ai/`、多 AI 跑分放 `apps/Cards/tools/rule-test/`；待盲選勝出後才另批接進 [`obsidian/lesson.ts`](../../src/obsidian/lesson.ts)。
5. **金鑰與隱私底線**：API 金鑰一律從環境變數或外掛密鑰庫讀取，絕不寫入 Profile 檔、測試紀錄或 repo；教材與產出卡片放在 repo 外。
6. **遵守模組邊界**（[D-208](../../../../docs/decisions.md#d-208-三個外掛在同一個-repo-開發每個外掛有自己的資料夾)、[D-232](../../../../docs/decisions.md#d-232-ai-連線做成共用套件講四種方言能拿到別的-repo)）：`apps/Cards/` 下僅允許透過 [`core/connect/client.ts`](../../src/core/connect/client.ts) 使用 `packages/ai-client`，必須通過 `node tools/check-app-imports.ts`。

---

## 三、整體架構：三層解耦（無痛升級＋多 AI 擴充） 💡

為避免「多階段管線在未來模型進步後變技術債」與「模型指派寫死難升級」，整體架構拆成三個彼此獨立的層，外掛與測試工具只依賴介面，不綁定任何階段數或單一 AI 廠商：

```mermaid
flowchart TB
  subgraph L1["第一層：永久資產（不隨模型世代改變）"]
    SPEC["教學品質規格（What）<br/>複用 next/v2/ 核心原則與範例"]
    GUARD["確定性程式護欄（$0）<br/>頁數核對、wordDiffs、checkNotes、planNotes"]
  end

  subgraph L2["第二層：可替換／可摺疊策略（How — 純函式）"]
    STAGED["staged 策略<br/>今日省錢通用五階段（支援 skipIngest 折疊）"]
    DIRECT["direct 策略<br/>未來／低價模型 1～2 步直出"]
  end

  subgraph L3["第三層：路由 Profile（4 抽象角色 → 任意模型）"]
    PROF["ingest / core / counter / bulk<br/>零模型名在核心程式內"]
  end

  subgraph L4["第四層：統一執行器（StepExecutor）"]
    CLI1["claude-cli<br/>Claude 訂閱"]
    CLI2["codex-cli<br/>ChatGPT 訂閱"]
    API["api（packages/ai-client）<br/>Gemini / Anthropic / OpenAI / OpenRouter"]
  end

  SPEC --> L2
  L2 --> L3
  L3 --> L4
  L4 --> GUARD
```

### 1. 為什麼不交給最高階模型在執行期動態指派子模型？

- **指揮費吃爆 1 成目標**：[Phase 0A](<../../../../history/apps/Cards/docs/Claude Codex Discussion/2026-12-22-gemini-architecture-phase0a.md>) 實測中，實驗本身 18 次呼叫只花 2% 週額度，指揮實驗的 Opus 對話單獨就燒掉 6%（3 倍）。在執行期讓 $20～$40/M 的高階模型每步累積上下文並決定派工，光指揮費就會打回 $1.0～$2.5。
- **零容忍底線需要確定性**：程式碼狀態機以 $0 保證「頁數 100% 核對、每條 `W` 必過無上下文反例閘門、單字必對照、中斷可精準續接」，避免動態代理隨機省略檢查。
- **外掛執行環境限制**：Obsidian 外掛直連原始 API，不適合自建多輪子代理迴圈與熔斷系統。
- **正確的動態邊界**：把高階模型放在**離線開發期**（演化規則、評測、更新路由表）；執行期只在入口做**一次輕量分診（頁類型判別）**，其餘交由確定性狀態機。

### 2. 統一策略介面（取代寫死的 7 步列舉）

核心模組 `apps/Cards/src/core/ai/strategy.ts` 定義極簡純函式契約，支援單步或多步平行任務：

```ts
export type Role = 'ingest' | 'core' | 'counter' | 'bulk';

export interface StepTask {
  /** 策略內唯一鍵，用來存回覆與斷點續接（不再寫死全系統共用的 LessonStep 列舉） */
  id: string;
  /** 給人看的步驟名稱（UI 與紀錄直接讀，不再另外維護 STEP_NAMES） */
  label: string;
  /** 抽象能力角色，核心程式不出現任何模型 ID */
  role: Role;
  messages: { role: 'user' | 'assistant'; text: string }[];
  /** 是否附原始教材（PDF／照片） */
  attachMaterial: boolean;
  /** 失敗或略過時是否仍可繼續 */
  optional: boolean;
}

export interface StrategyOptions {
  /** 強制跳過視覺轉錄（例如純文字輸入、≤10 頁短圖檔，或 PDF 極便宜的 Gemini Flash） */
  skipIngest?: boolean;
  /** 原始教材總頁數（由呼叫端用 countPdfPages 算好，純文字為 null） */
  materialPages?: number | null;
  /** 若來源已是純文字／轉錄稿，直接傳入；有值時自動跳過 ingest */
  sourceText?: string | null;
}

export type StrategyNext =
  | { kind: 'run'; tasks: StepTask[] } // 1～N 個可同時平行送出的任務
  | { kind: 'done'; pieces: NotesPiece[]; checklist: string; notices: string[] }
  | { kind: 'unread'; stepId: string; message: string };
```

**無痛升級驗證方式**：平行分支裡**同時提供 `staged` 與 `direct` 兩個策略**，共用同一套教學規格、同一套執行器與同一套格式 2 存檔。未來當單一模型又便宜又強時，切換設定成 `direct`（或把 `staged` 刪除）即可，外掛與測試工具零改動。

### 3. 教學規格與步驟膠水分離（零規則分叉）

- **不複製貼上 `next/v2/` 的教學正文**：新增輕量工具 `extractSections(markdown, headings[])`（由單元測試釘住標題存在），從既有 [why.md](../card-rules/next/v2/why.md)、[english.md](../card-rules/next/v2/english.md)、[words.md](../card-rules/next/v2/words.md)、[counter.md](../card-rules/next/v2/counter.md) 抽取對應的教學原則與好壞範例段落。
- `apps/Cards/docs/card-rules/next/v3/` 只放**薄薄的階段膠水指令**（每個檔 20～50 行，只規定該階段的輸入假設、輸出標記與禁忌，例如拿掉「先想 5～6 題」、拿掉未讀的「猜不猜得到」欄）。
- `next/v2/` 檔案在平行分支中**逐字不動**，確保對決實驗時 v2 對照組 100% 純淨。

### 4. 四個抽象角色與多 AI 執行器

- **四個角色**：
  - `ingest`：視覺盤點與逐字轉錄（便宜快速、支援 PDF／圖片）。
  - `core`：建立學習骨架、歸納「為什麼」與例外（高推理）。
  - `counter`：獨立新對話找反例（預設同 `core`，可單獨指派他廠模型實現真正跨廠審查）。
  - `bulk`：照已鎖死骨架寫題目、單字例句與文法題盲解（便宜高吞吐）。
- **三種執行器（共用 `StepExecutor` 介面）**：
  1. `claude-cli`：複用 [`claudeAdapter`](../../tools/rule-test/adapters.ts)（Claude 訂閱跑分，無額外 API 費）。
  2. `codex-cli`：複用 [`codexAdapter`](../../tools/rule-test/adapters.ts)（ChatGPT 訂閱跑分，可免費跨廠當 `counter`）。
  3. `api`：透過 [`core/connect/client.ts`](../../src/core/connect/client.ts) 呼叫 `packages/ai-client`，一次支援 Google（Gemini）、Anthropic、OpenAI、OpenRouter 與自訂端點。
- **統一計費口徑**：每步紀錄同時保存原始 token（`input`、`cacheRead`、`cacheWrite`、`output`、`reasoning`）、執行器自報費用，以及一律照 [`catalog.json`](../../../../packages/ai-client/catalog.json) 牌價換算的「標準化美元費用」，跨 CLI 與跨 API 比較基準一致。

---

## 四、通用管線設計（跨版本、跨來源、跨科目） 💡

為避免規則只適用於單一 36 頁英文教師講義，管線把「輸入型態」與「科目版型」從流程中解耦：

### 1. 階段 1｜通用輸入正規化（`ingest`，可自動跳過）

依輸入自動分流，**不硬寫「單字頁 vs 文法頁」這類特定出版社版型假設**：

| 輸入來源 | 處理方式 | 成本 |
|---|---|---|
| 純文字／Markdown／轉錄稿（[transcript.md](../../../../docs/transcript.md)）／無教材主題 | **自動跳過 `ingest`**，原文直進階段 2 | $0 |
| 短視覺來源（≤ 10 頁課本或照片），或 Profile 設 `skipIngest: true` | **自動跳過 `ingest`**，原圖／PDF 直進階段 2 | $0 |
| 長份掃描 PDF（> 10 頁，無文字層） | 執行通用 `ingest`（見下） | 約 $0.03～$0.05 `[推估]` |

長份掃描 PDF 的通用 `ingest` 刻意避開 [Phase 0A](<../../../../history/apps/Cards/docs/Claude Codex Discussion/2026-12-22-gemini-architecture-phase0a.md>) 的 200 項編號對帳，只做兩件事：
1. **`ingest-index`（`ingest` 角色，低推理）**：逐頁列出 PDF 第 1～N 頁的印製頁碼與三種跨科通用標籤——
   - `教學與例題`（正文、對話、單字表、框起來的重點、並排比較、**老師講解例題**、旁註）
   - `純測驗題`（無新觀念的隨堂練習、閱讀測驗、單元考卷與解答，可略過）
   - `含關鍵圖表`（自然／社會等需保留視覺資訊的實驗裝置、地圖、圖表頁）
   - 程式比對 `countPdfPages(pdf)`，**確定 0 漏頁**。
2. **`ingest-content`（`ingest` 角色，中推理，可依頁區段平行跑 2 批）**：依原頁序逐字轉錄所有 `教學與例題`（與 `含關鍵圖表` 的文字與圖說）為乾淨 Markdown，保留 `**粗體**`、`[框]`、`[字旁註]`、`[例題]`；若教材存在獨立字彙表／詞表，順手在 `<<<字詞清單>>>` 抄一份純文字供最後程式防漏比對。
   - **程式缺頁補救**：若 `ingest-index` 標為 `教學與例題` 的任何一頁沒出現在轉錄文字中（例如 U5 p.173 後的課文解析），程式自動補送一次只抽缺漏頁的請求。
   - **後續所有階段不再重讀 60k 掃描 PDF**（自然／社會遇 `含關鍵圖表` 頁時，預留附圖旗標供日後擴充）。

### 2. 階段 2｜文法／概念骨架與「為什麼」（`skeleton`，`core` 角色）

- 輸入：階段 1 的乾淨教學文字（去掉半數純測驗頁後約 6～10k token）＋ `學過的知識點` ＋ `why`／科目概念段教學規則。
- 輸出：**只交骨架，完全不寫題目與詳解**。每筆只寫：
  - `## 枝名`、知識點名稱、`出處`、`為什麼`／`怎麼分辨`、`什麼時候不適用`、`連結`、`份量`、`題型`（`打字`／`選項: a;;b`／`比較: a;;b;;c;;d`／`排序`／`翻面`）、`必考面向`（例如肯定／否定／問句、或需涵蓋之子情境）。
- 絕不要求 200 項逐項對帳，也不寫「先想 5～6 題」。

### 3. 階段 3｜骨架反例閘門與最多兩輪修復（`counter-skeleton`，`counter` 角色）

- **在寫任何一題之前**，獨立開新對話只送階段 2 的 `W`（說明）與 `L`（連結）（約 2k token，不含題目）。
- 若有 `推錯`／`推不出來`：
  - `skeleton-fix-1`（`core` 角色）：只重修那 5～7 條被推翻的說明（約 3～4k 輸出）。
  - `counter-skeleton-2`（`counter` 角色）：**精準只重驗上次被推翻的那 5～7 條**（徹底根除 v2 的 `changed.has(at)` 漏洞）。
  - 因為骨架極小、每輪修復＋重驗僅約 $0.03～$0.05，支援**最多 2 輪修復**，盡力救回每一個必學知識點（解決 U5 丟掉 2 筆必學的問題）；2 輪仍推翻才標記拿掉並寫在草稿最上面。

### 4. 階段 4｜平行填題：記憶型 ‖ 理解型（`fill`，`bulk` 角色）

兩條線以 `Promise.all` 同時執行（遵守併發上限，預設 3）：

- **`fill-words`（單字／字詞篇）**：
  - 輸入：乾淨教學文字中的單字表與課文對話＋階段 2 鎖死的 `## 枝名`＋`學過的同一個字`＋[words.md](../card-rules/next/v2/words.md) 教學原則。
  - 輸出：與現有 `words.ts` 100% 相容的 `<<<單字>>>`、`<<<以後再做>>>`、`<<<備註>>>`。
- **`fill-grammar-1..K`（文法題目與詳解，依 `## 枝名` 自動均分 2～3 批平行跑）**：
  - 輸入：階段 3 **已驗證通過的骨架**（規則、例外、選項、必考面向全部鎖死）＋該課課文範圍字彙＋[english.md](../card-rules/next/v2/english.md) 題型範例。
  - 輸出：直接為每筆寫 3～4 題（涵蓋 `必考面向`）與一句精準 `詳解`；**拿掉「先想 5～6 題」的隱藏浪費**。每批聚焦 8～12 筆，降低長對話後段偷懶風險且把等待時間壓成 1/3。

### 5. 階段 5｜確定性程式護欄＋文法題盲解＋外科單題修補（`qa`，`bulk` 角色）

1. **程式檢查先行（$0）**：跑現有 `checkNotes`、`checkWords`、`wordDiffs`（對照階段 1 的 `<<<字詞清單>>>`）與缺筆檢查。單字若有漏字或格式錯，只針對那幾個字補交一次 `fill-words-patch`（不重做整篇）。
2. **文法 Q 盲解（`qa-grammar`，`bulk` 角色）**：
   - **嚴格只送文法打字與點選題**（不送單字題、不送排序題、不要求輸出程式不讀的「猜不猜得到」）。
   - 明確區分兩種多解：
     - **`同目標並收`**：另一答案也用到本題要考的文法且正確 → **程式直接把答案補成 `==原答案 | 另一答案==`**，不呼叫 AI 重寫。
     - **`漏線索`／`答案錯`**：另一答案沒用到目標文法、或盲解得出不同主答案 → 送進 `qa-grammar-patch`。
     - **`不確定`**：寫入草稿頂端提醒，不退回重寫。
3. **外科單題修補（`qa-grammar-patch`，`bulk` 或 `core` 角色）**：只送有問題的那幾題（附該筆 `為什麼`），只重交 `<<<Q編號>>>` 單題替換，**不重寫整筆 4 題、不重吐整份必學清單**。

### 6. 附帶策略：`direct`（未來無痛折疊與低價模型對照組）

- 只跑 2 步（純文字／`skipIngest: true`）：`direct-make`（`core` 一次輸出文法與單字，複用同一套教學核心）→ `counter-w`（`counter` 只驗 `W`）→ 必要時單筆修復。
- 目的：① 證明策略層可無痛折疊回少步驟；② 讓使用者可直接用 `--strategy direct --profile gemini-direct` 實測單次低價模型對決多階段管線。

---

## 五、成本、時間預估與已知風險

以 U5（36 頁掃描 PDF、約 60 字詞、約 30 筆文法、約 250 題）照 [`catalog.json`](../../../../packages/ai-client/catalog.json) 牌價估算：

| 方案／Profile | 策略 | 各角色指派（`ingest` / `core` / `counter` / `bulk`） | 預估費用（美元） | 相對 v2（$5.13） | 相對舊版（$2.17） | 預估時間 |
|---|---|---|---|---|---|---|
| 舊版 v1.1（實測） | 單步 | Sonnet 5.5 high | 2.17 | 42% | 100% | 15.7 分 |
| 現行新版 v2（實測） | 7 步 | Haiku / Sonnet high / Fable high | 5.13 | 100% | 236% | 31.0 分 |
| `claude-economy` `[推估]` | `staged` | Haiku / Sonnet med / Sonnet med / Haiku high | **0.26～0.38** | **5～7%** | **12～17%** | **5～7 分** |
| `claude-core-high` `[推估]` | `staged` | Haiku / Sonnet high / Sonnet high / Haiku high | **0.40～0.50** | **8～10%** | **18～23%** | **6～8 分** |
| `claude-x-codex` `[推估]` | `staged` | Haiku / Sonnet med / Codex Sol high / Haiku high | 訂閱實付 $0（換算約 0.35～0.50） | 7～10% | 16～23% | 6～9 分 |
| `claude-balanced`（保底）`[推估]` | `staged` | Haiku / Sonnet high / Sonnet high / Sonnet low | 0.75～0.95 | 15～18% | 35～44% | 8～10 分 |
| `gemini-staged` `[推估]` | `staged` | Flash-Lite / Flash high / Sonnet high / Flash med | 0.32～0.48（現行價） | 6～9% | 15～22% | 4～6 分 |
| `gemini-direct` `[推估]` | `direct` | 跳過 / Flash high / Sonnet high / — | 0.25～0.40（現行價） | 5～8% | 12～18% | 3～5 分 |

### 必須靠實測驗證的四個已知風險（不粉飾）

1. **最大未知數：`Haiku 5.5 high` 的造句、鎖題與記法品質**：目前沒有盲選證據證明 Haiku 寫的難字拼字句自然度與「怎麼記」聯想能打平 Sonnet 5.5 high。若 U5 盲選在這兩類落後，就必須把 `bulk` 切到 `claude-balanced`（Sonnet low）或 `Gemini 3.8 Flash` 重測。
2. **掃描圖視覺細節損耗**：講義中若靠顏色、底線或小圖示標記「認識字彙」或課文片語，階段 1 轉錄成 Markdown 時可能漏標；實測須專門核對課文片語與第二義的覆蓋數，不能只看單字表對照。
3. **同模型（Sonnet）找反例的誤殺率**：Sonnet 在 U5 抓到 7/7 說明錯，但題目挑出比 Fable 多 52%；尚未跑過 [english-cards-v2.md §4](../tasks/english-cards-v2.md#4-反例檢查先驗有沒有用) 的 20 條基準，開跑 U5 前要先花 <$0.10 驗一次誤殺率（門檻 ≤ 2/10）。
4. **自然／社會圖表頁**：本輪先在英文驗證，但 `ingest-index` 已預留 `含關鍵圖表` 標籤；未來擴展到自然／社會時，須確認圖表頁要直接附原圖或轉結構化圖說。

---

## 六、Profile 格式與指令介面設計 💡

### 1. 指令介面（不改動既有 `old` 與 `new`）

```bash
# 預設用 claude-economy（走本機 Claude 訂閱，不花額外 API 費）
npm run rule-test -- lesson <測試資料夾> v3 國二上 "U5" <教材.pdf>

# 切換內建 Profile、策略或自訂外部 JSON Profile
npm run rule-test -- lesson <測試資料夾> v3 國二上 "U5" <教材.pdf> --profile claude-core-high
npm run rule-test -- lesson <測試資料夾> v3 國二上 "U5" <教材.pdf> --profile claude-x-codex
npm run rule-test -- lesson <測試資料夾> v3 國二上 "U5" <教材.pdf> --profile gemini-direct --strategy direct
npm run rule-test -- lesson <測試資料夾> v3 國二上 "U5" <教材.pdf> --profile /path/to/my-profile.json
```

### 2. Profile 結構（不含任何金鑰）

```json
{
  "name": "claude-economy",
  "strategy": "staged",
  "skipIngest": false,
  "concurrency": 3,
  "roles": {
    "ingest": { "transport": "claude-cli", "model": "claude-haiku-5-5", "effort": "medium" },
    "core": { "transport": "claude-cli", "model": "claude-sonnet-5-5", "effort": "medium" },
    "counter": { "transport": "claude-cli", "model": "claude-sonnet-5-5", "effort": "medium" },
    "bulk": { "transport": "claude-cli", "model": "claude-haiku-5-5", "effort": "high" }
  }
}
```

使用 `transport: "api"` 時多填 `"provider": "google" | "anthropic" | "openai" | "openrouter"`，執行器依環境變數讀取金鑰（`GEMINI_API_KEY`／`GOOGLE_API_KEY`、`ANTHROPIC_API_KEY`、`OPENAI_API_KEY`、`OPENROUTER_API_KEY`），缺少即清楚報錯停下。

---

## 七、施工步驟計畫（全部在平行分支進行，不先合併） 💡

施工分為 6 個可獨立檢查的步驟（Step 0～5 在雲端／本機以靜態檢查與假 AI 測試完成；Step 6 需使用者於本機用真實 U5 教材跑一次並盲選）。

| 步驟 | 交付項目 | 涉及檔案（新增為主，不動 `next/v2/` 與 `obsidian/`） | 完成標準與驗證 |
|---|---|---|---|
| **Step 0** 前置與分支 | 檢查進行中 PR（已確認 PR #324 改加深模組，無重疊）、建立平行分支 `exp/lesson-v3-parallel` | 分支已建立；本規劃文件先行進分支 | `node tools/in-flight.ts` 無核心檔案衝突；`node tools/check-docs.ts` 綠燈 |
| **Step 1** 策略介面與規則段落組裝器 | 定義 `Role`、`StepTask`、`StrategyNext`、`StrategyOptions`；實作依 `##` 標題抽取規則段落的工具（不複製貼上 `next/v2/`） | 新增 `apps/Cards/src/core/ai/strategy.ts`、`apps/Cards/src/core/ai/rule-sections.ts`、對應單元測試 | 單元測試驗證現有 `next/v2/` 四份規則的指定標題皆抽得到，少標題時明確報錯 |
| **Step 2** v3 膠水規則與雙策略（`staged`＋`direct`） | 撰寫薄階段膠水檔；實作純函式 `nextLessonStaged`（5 階段：通用 `ingest`＋缺頁補抽、骨架、反例最多 2 輪且只重驗 `overturned`、分枝平行填題、程式檢查＋文法 Q 盲解＋同目標自動並收＋單題外科修補）與 `nextLessonDirect`（2 步對照組） | 新增 `apps/Cards/docs/card-rules/next/v3/*.md`、`apps/Cards/src/core/ai/lesson-v3.ts`、`apps/Cards/src/core/ai/lesson-direct.ts`；微調 `apps/Cards/src/core/ai/index.ts` 匯出 | 產出直接通過既有 `planNotes`、`parseDeck`、`checkNotes`、`checkWords`；零模型 ID 寫進 `core/ai/` |
| **Step 3** 假 AI 全路徑單元測試 | 覆蓋 9 種場景：① 長 PDF 正常跑完 ② `ingest` 缺頁自動補抽 ③ 純文字／`skipIngest` 自動跳過階段 1 ④ 骨架反例第 1 輪推翻→修補→只重驗被推翻筆 ⑤ 骨架第 2 輪仍推翻才丟棄並寫警語 ⑥ 單字漏字只補漏字 ⑦ 文法 Q `同目標並收` 程式自動補 ` \| ` ⑧ 文法 Q `漏線索` 只修單題不重寫整筆 ⑨ `direct` 策略與中途斷點續接 | 新增 `apps/Cards/tests/lesson-v3.test.ts` | `npm test` 全數通過；驗證輸出與格式 2 規範一致 |
| **Step 4** 多 AI 執行器與路由表（`rule-test`） | 建立統一 `StepExecutor`（整合 `claudeAdapter`、`codexAdapter`、新增包裝 [`core/connect/client.ts`](../../src/core/connect/client.ts) 的 `apiAdapter`）；實作 Profile 載入、平行併發控制（`concurrency`）、斷點續接儲存與 `catalog.json` 標準化計費報告；擴充 [`tools/rule-test/lesson.ts`](../../tools/rule-test/lesson.ts) 支援 `v3`、`--profile`、`--strategy` | 新增 `apps/Cards/tools/rule-test/profiles.ts`、`apps/Cards/tools/rule-test/executors.ts`、`apps/Cards/tests/rule-test-v3.test.ts`；擴充 `apps/Cards/tools/rule-test/lesson.ts`（不改動 `old`／`new` 既有行為） | 既有 `tests/rule-test-lesson.test.ts` 零回歸；新測試以假執行器驗證 `claude-cli`、`codex-cli`、`api` 混搭、平行執行與標準化費用報表 |
| **Step 5** 全套靜態閘門（L1） | 跑完 Cards 檢查與根目錄架構／文件／隱私檢查 | 無新增檔，修完所有 lint／型別／knip 問題 | `apps/Cards` `npm run check` 全綠；根目錄 `check-app-imports.ts`、`check-docs.ts`、`check-local-paths.ts`、`secretlint.mjs` 全綠 |
| **Step 6** 真實 U5 上機實測與對決盲選 | ① 先跑 20 條反例基準驗 `Sonnet`（或 `Codex`）誤殺率 ② 在使用者本機同份 U5 36 頁 PDF 跑 `v3 --profile claude-economy`（必要時補跑 `claude-core-high`／`claude-x-codex`／`gemini-direct`）③ 用既有盲選方式將 **v3 vs 現行 v2** 並排 16 對盲測 | 測試結果留在本機 repo 外測試資料夾；只把數據與結論回填進文件 | 過關門檻事前寫死（見下方〈驗收門檻〉） |

### Step 6 對決驗收門檻（事前寫死，看到結果不改）

沿用 [english-compare.md §6](../tasks/english-compare.md#6-怎樣算過) 的嚴格精神，拿 **v3 直接和現行 v2（而非舊版）** 對決，四項全過才算勝出：

1. **家長盲選不輸 v2**：16 對（文法說明、片語、容易搞混、難字拼字句各 4 對，左右打散）中，選 v3 的對數不少於選 v2，且任一類別不輸超過 3／4。
2. **「為什麼」零教錯、零丟棄必學**：逐條檢查所有「為什麼」與「什麼時候不適用」，0 條會讓孩子推錯；且 U5 所有必學文法項目都保留下來（不能像 v2 丟掉 2 筆）。
3. **單字與片語覆蓋不漏**：單字表 0 漏字；課文粗體片語與第二義的覆蓋數不少於 v2。
4. **費用與速度顯著勝出**：標準化費用 **≤ $0.51**（現行 v2 的 1 成；若壓進 ≤ $0.35 為優異），總時間 **≤ 10 分鐘**。

### 實測後的決策分支

- **若 `claude-economy` 過關**：另開收尾 PR 將 `StrategyNext` 接進 [`obsidian/lesson.ts`](../../src/obsidian/lesson.ts)（約 50 行）、幫 [`anthropic-messages.ts`](../../../../packages/ai-client/src/dialects/anthropic-messages.ts) 補上 `cache_control`，並用 U6 做跨課確認後再決定是否取代 v2。
- **若費用過關但盲選輸在 Haiku 造句品質**：不合併；在同分支改切 `--profile claude-balanced`（Sonnet low）或 `--profile gemini-staged`／`gemini-direct` 再跑一次 U5 定位最佳性價比點。
- **若多階段整體未展現壓倒性優勢**：不合併平行分支；只挑出已驗證無爭議的三個 v2 程式漏洞修補回 `main`。

---

## 八、刻意延後與不做項目

- **平行實驗期不做**：修改 Obsidian UI／設定頁、接進 [`obsidian/lesson.ts`](../../src/obsidian/lesson.ts)、修改 `main` 上既有 `v2` 與 `old`、新增 PDF 切頁套件（守住 D-206 分工邊界）、改寫自然／國語／社會規則檔（等英文 v3 盲選過關後再複製到各科）。
- **永遠不做**：執行期由高階模型以多輪對話動態指派子模型。
- **延到勝出後再做**：在 [`anthropic-messages.ts`](../../../../packages/ai-client/src/dialects/anthropic-messages.ts) 加上 `cache_control`（對短教材與多輪重試省輸入費）、外掛設定頁的角色路由選項。

---

## 九、開工前待確認 💬

1. **確認本規劃與〈七、施工步驟計畫〉**：是否照 Step 1～5 直接在 `exp/lesson-v3-parallel` 分支開始寫程式與假 AI 測試？
2. **Step 6 實測優先順序**（開跑前定即可）：除了必跑的 `claude-economy`（Claude 訂閱）外，是否也要一起試 `claude-x-codex`（訂閱免費跨廠反例）或 `gemini-direct`（需本機設 `GEMINI_API_KEY`）？
