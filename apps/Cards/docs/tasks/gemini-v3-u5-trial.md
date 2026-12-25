# Gemini 平行製卡流程（v3）的 U5 實測

狀態：已結案：U5 實測完，不採用整套流程；要不要只借「先驗說明、再寫題目」另外決定

來自：[新舊兩版英文卡的比較與重出](english-compare.md)。規劃書是 [lesson-v3-parallel.md](../plans/lesson-v3-parallel.md)（Gemini 寫，這個分支才有）。這裡只寫數字與觀察，教材轉錄和做出來的卡留在使用者電腦的測試資料夾，不進 repo。

## 怎麼跑的

- 程式：這個分支（`claude/project-thread-hgfn2m`）。Gemini 用一份檔案交付 21 個檔，Claude 逐字還原，雜湊都對得上；`npm run check` 4,099 項 0 失敗。
- 教材：和舊版、新版比較時同一份 U5 講義教師版掃描 PDF（36 頁）。
- 指令：`npm run rule-test -- lesson <測試資料夾> v3 國二上 "U5" <教材.pdf>`，只跑預設的 claude-economy（抄寫、填題、盲解用 Haiku 5.5，骨架與找反例用 Sonnet 5.5 medium），走 Claude 訂閱。
- 2026-12-25 在使用者電腦跑。所有 AI 步驟跑完後，程式在整理盲解題目時當掉：`formatGrammarQuestion` 用 `=== undefined` 判斷，真的解析器給的是 `null`，假 AI 測試沒抓到。修好這一行（已提交）後從存檔續跑，前面的步驟沒有重送。

## 結果

| | 舊版（單步 Sonnet high） | 新版 v2 | v3（claude-economy） |
|---|---|---|---|
| 費用（美元） | 2.17 | 7.10 | 0.94（CLI 自報 1.07） |
| 時間 | 15.7 分 | 31 分（各步加總） | 約 21 分（平行步驟取最長，不含當掉重跑） |
| 單字 | 105 題 | 127 份 134 題 | 126 份 134 題 |
| 文法 | 45 份 125 題 | 35 份 124 題 | 35 份 117 題 |
| 草稿頂端待確認 | — | 3 件 | 77 件 |

v3 合計讀 44.5 萬、寫 40.5 萬 token。它自己定的門檻（0.51 美元、10 分鐘）都沒達到：骨架一步 Sonnet 就 0.46 美元，填單字一步 Haiku 跑了 8 分鐘。

### 每一步

| 步驟 | 模型 | 讀入／寫出 token | 時間 | 美元 |
|---|---|---|---|---|
| ingest-index | Haiku medium | 60,587／4,272 | 39 秒 | 0.010 |
| ingest-content-1、2 | Haiku medium | 122,501／31,059 | 88 秒（平行） | 0.031 |
| skeleton | Sonnet medium | 33,337／37,711 | 295 秒 | 0.459 |
| counter-skeleton-1 | Sonnet medium | 7,166／15,748 | 133 秒 | 0.172 |
| skeleton-fix-1 | Sonnet medium | 30,761／1,723 | 13 秒 | 0.090 |
| fill-grammar-1～3 | Haiku high | 112,628／154,298 | 265 秒（平行） | 0.091 |
| fill-words | Haiku high | 34,597／112,183 | 484 秒 | 0.060 |
| fill-words-patch | Haiku high | 29,909／2,007 | 14 秒 | 0.005 |
| qa-grammar（盲解） | Haiku high | 7,905／39,133 | 165 秒 | 0.021 |
| qa-grammar-patch | Haiku high | 5,399／7,121 | 35 秒 | 0.004 |

## 觀察

**好的地方**
- 先驗說明再寫題目有用：36 條說明抓到 6 條會推錯（例：go to downtown、What a nice weather、one／ones），修一輪就過，沒有因為修不好而丟掉。
- 單字篇的份數、題數和新版差不多。

**擋住採用的問題**
1. **孩子寫錯也會被算對。** 盲解標「同目標並收」的答案由程式直接收進 `==…==`，沒有再查。帶兩個以上答案的題目 41 題，至少十幾題收進的是別的東西：考 picnicking 的題目收了 went jogging、went biking；考「the 加姓氏加 s」的收了 my friends；考 go on a bus ride 的收了 went with his best friends。
2. **必學掉了 5 筆**（去 home／here／there 不加 to、go 加 V-ing、go on a … ride、ask 後面接什麼、感嘆句 What／How）。其中 3 筆是 Haiku 把整筆包在 ```markdown 程式碼框裡，解析器讀不到，整筆消失；另外 2 筆是名稱改了，對不上必學清單。
3. **格式錯多**：13 題比較題的答案不在選項裡；4 題上下樓梯的答案寫成「Go up the stairs | Walk up the stairs」，和選項對不上；6 筆沒有題目；AI 給自己的「注意：」混進筆記；單字 get 的拼字題答案是 gets to。
4. **盲解標「不確定」41 題**，多半是句子缺線索（get on／get off、next to／across from、by bus／on foot）。這些只寫成提醒，沒有改題目。

## 結論

不採用整套流程，U6 照 PR #331 的做法。便宜主要來自讓 Haiku 寫題目和判斷別的答案，而這正是錯最多的地方。值得另外考慮的只有「先驗說明、再寫題目」的順序，要做的話另開一串，在新版的流程裡試。

延後的測試：無（實驗分支，不合併）。
