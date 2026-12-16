# AI 連線：模型選單從服務讀、價格每天更新（給 Claude）

狀態：規劃中｜下一步：使用者排開工後照本文施工（先做套件，再接 Cards 的設定頁與製卡畫面）｜等誰：使用者

來自：[D-268](../decisions.md#d-268-模型選單從服務即時讀價格與上限每天從-openrouter-的公開列表讀)（使用者 2026-12-16 在「調整外掛的 AI 連線設定」串選「乙 三」）

遵守 repo 根目錄的 `AGENTS.md`。建議模型與推理等級：**Opus、高**。改 `packages/ai-client` 的公開介面、Cards 的設定與送出前的費用，屬於[高風險範圍](../agents/quality.md#高風險範圍要做-l2)，合併前做 L2。快照的格式不變（D-268 第 3 點），不用做格式查核；施工時發現要改 `apps/Cards/docs/syntax.md` 就停下來先問。

依據：D-268、[D-232](../decisions.md#d-232-ai-連線做成共用套件講四種方言能拿到別的-repo)（共用套件）、[D-231](../decisions.md#d-231-外掛直接呼叫-ai-只走-api-金鑰取消訂閱接法)（送出前估費用）、[D-244](../decisions.md#d-244-ai-服務的名稱只有一套)（服務名稱）、[D-072](../decisions.md#d-072-ai-服務的推薦與設定方式)（推薦）。現在的做法：[AI 連線模組](ai-client.md)、[Cards 直接呼叫 AI](../../apps/Cards/docs/tasks/ai-direct.md) §2～§4。

## 和「不做」比較（D-153、D-177）

見 D-268〈曾考慮的做法〉與〈代價與解法〉。一句話：不做的話，家長只能選目錄裡手寫的 7 個模型（ChatGPT 只有 GPT-5.6 Terra），價格停在 11 月；做了，選單就是這把金鑰真的能用的模型，價格每天更新，不用人補。

## 平台事實（2026-12-16）

- **OpenRouter 公開列表**：`GET https://openrouter.ai/api/v1/models`，不用金鑰。2026-12-16 用使用者電腦的瀏覽器讀過：473 個模型；每一筆有 `id`（例如 `openai/gpt-6.3-astra`、`anthropic/claude-sonnet-5.5`、`google/gemini-3.8-flash`）、`canonical_slug`（帶日期）、`pricing`（每 token 美元的字串：`prompt`、`completion`、`input_cache_read`、`input_cache_write`，長上下文在 `overrides[].min_prompt_tokens`）、`context_length`、`top_provider.max_completion_tokens`、`architecture.input_modalities`／`output_modalities`（`file` 表示能讀 PDF）、`supported_parameters`（有 `reasoning` 表示收推理等級）、`expiration_date`。同一個模型還有 `:batch`、`:free`、`:tee` 這類變體，對名稱時跳過。
- **名稱寫法不同**：Claude 在服務上是 `claude-sonnet-5-5`，在 OpenRouter 是 `anthropic/claude-sonnet-5.5`；Gemini 在服務上是 `models/gemini-3.8-flash`；OpenAI 有帶日期的快照名（`gpt-4o-2024-11-20`）。
- **OpenRouter 和目錄的價差**：Gemini 3.8 Flash 在 OpenRouter 是輸入 0.825、輸出 4.125，目錄（官方 11-25）是 0.75、3.75。施工時核對三家主要模型，差距寫進〈結果〉。
- **各家的模型列表**（套件的 `check` 已經讀，`parseModels` 只留 `id` 與名稱）：OpenAI 只給 `id`、`created`、`owned_by`，沒有能力欄位，會混著語音、畫圖、向量、審核模型；Anthropic 給 `display_name`、`created_at`，預設一頁 20 個、要翻頁；Gemini 給 `supportedGenerationMethods`、`outputTokenLimit`，一頁 50 個、要翻頁；OpenRouter 帶金鑰讀的和公開的一樣。翻頁與欄位施工時用真的回應核對（下面的實機）。
- `check` 讀回應的上限是 4 MB（`CHECK_BODY_MAX_BYTES`）；OpenRouter 的公開列表施工時量大小，超過就另設上限。

## §1 套件（`packages/ai-client`）

1. **讀模型列表**：新增公開介面（名稱施工時定，例如 `listModels`），回這把金鑰能用的模型：`id`、名稱、建立時間，加上服務自己給的能力欄位（Gemini 的生成方式與輸出上限）。會翻頁；`check` 改成共用同一段。
2. **讀價格列表**：新增 `loadMarket()` 這類介面，讀 OpenRouter 的公開列表，交回「廠商代號＋模型 → 價格、輸出上限、輸入種類、收不收推理」的表。不帶金鑰、不帶任何呼叫端的資料。網址可以由呼叫端換或不用（套件不認識呼叫它的人）。
3. **對名稱**：服務的模型名稱對到 OpenRouter 的 `id`。規則寫成資料與測試：前綴照廠商（`openai/`、`anthropic/`、`google/`），Claude 把版本的 `-` 換成 `.`，Gemini 拿掉 `models/`，跳過 `:` 後綴的變體，帶日期的快照名先比完整名再比拿掉日期的。對不上就是沒有價格，不猜。
4. **過濾**：只留輸出文字的。順序：OpenRouter 有這個模型就看 `output_modalities` 是不是只有 `text`；Gemini 看 `supportedGenerationMethods` 有沒有 `generateContent`；其他照名稱濾掉語音、畫圖、向量、審核、即時這類（清單寫成資料，附例子）。
5. **合成選單用的資料**：每個模型的價格、上限、輸入種類、推理，照「價格列表 → 內建目錄 → 沒有」的順序取。估費用（`estimate`）與送出的輸出上限都用合成後的；`牌價日期` 是價格列表的讀取日期，從目錄來的照目錄的日期。
6. README、CHANGELOG、情境表測試照 [AI 連線模組](ai-client.md)〈7〉的寫法補；`mockFetch` 加三家列表與 OpenRouter 列表的範例回應（從真的回應裁短，金鑰與帳號資料拿掉）。

## §2 Cards

1. **存在這台裝置**：兩份快取（這一家的模型列表、價格列表）和讀取時間，跟 AI 連線的其他設定存同一處（`saveLocalStorage`）。
2. **什麼時候讀**：設好金鑰時（金鑰換了也算）讀這一家的列表；之後每天第一次打開設定頁或製卡畫面時，在背景更新兩份，不擋畫面。讀不到時用上次的，再沒有用內建目錄，畫面不跳錯；設定頁的模型那一列寫一行小字「模型清單 12-16 更新」或「讀不到最新的模型清單，先用上次的」。
3. **設定頁的模型選單**：推薦的（[AI 模型推薦](../ai-models.md)）排最上面加標籤，其他照建立時間新到舊。選過、後來從列表消失的模型照舊留在選單（標「列表上沒有」），送出失敗照現在的 `model_not_found` 處理。OpenRouter 的模型多（約 470 個），改成有搜尋的選單或照廠商分組，施工時做一版截圖給使用者看再定；原本的「自己填」欄留著當退路。
4. **推理等級**：模型不收推理時，選單只剩「照服務的預設」；其他照現在。
5. **製卡畫面的費用**：照合成後的價格估；沒有價格寫「不知道這個模型的價格」（現在 OpenRouter 的寫法）。快照照舊。
6. **對外連線的說明**：Cards 的 README 寫明會連的網站（各家的 API、OpenRouter 的公開列表）、什麼時候連、送什麼。
7. 順便修 [Cards backlog](../../apps/Cards/docs/backlog.md) 的「OpenRouter 模型欄打字時整頁重畫會失焦」（選單換掉以後多半就沒了，確認後刪那一列）。

## §3 驗收

- 三家與 OpenRouter 的模型列表都有範例測試：過濾後留下的、濾掉的各舉例；翻頁讀完整。
- 名稱對照有表格測試：12-16 這份列表裡 Claude 5.5 三個、Fable 5.2、GPT-6.x、GPT-5.6、Gemini 3.8 Flash、3.5 Flash-Lite、Gemini 4 都對得上；`:batch` 不會被當成本體。
- 讀不到（斷網、逾時、回 HTML、太大）時退回上次的、再退回內建目錄，畫面不跳錯；錯誤進錯誤紀錄（`where: "ai"`）。
- 價格列表的請求裡沒有金鑰、沒有 `Authorization` 標頭：測試掃送出的請求。
- 金鑰不外流的既有測試照舊通過（[ai-direct.md](../../apps/Cards/docs/tasks/ai-direct.md) §2 驗收第一條）。
- 同一段回覆，存出來的卡組與快照本文和改之前一樣；快照屬性區只有 `費用`、`牌價日期` 的值可能不同。

## §4 實機

使用者的 Windows 電腦、測試 vault「Essence Cards Test」：三家各用使用者自己貼的真金鑰讀一次列表（不製卡、不花錢），截設定頁的選單；不連網時打開設定頁，確認退回上次的。OpenRouter 只讀公開列表，不用金鑰。這一步要使用者在電腦前貼金鑰，集中成一次。

## 待決（不擋開工）

- OpenRouter 選單的樣子（搜尋或分組）：§2 第 3 點，做出截圖再定。
- 推薦的模型要不要改（畫面推薦 GPT-5.6 Terra，英文製卡實測後維持 Sonnet 5.5 high，[優化三層製卡架構](<../../apps/Cards/docs/Claude Codex Discussion/2026-11-28-three-layer-optimize.md>) §5-6）：另一題，改 [AI 模型推薦](../ai-models.md)就好，不擋這份。

## 結果

（還沒開工）
