# history：結束的文件

狀態：說明｜下一步：—｜等誰：—

這裡放已經結束的任務說明、Claude 與 Codex 的討論稿、舊的封存區（原本的 `docs/archive/`）、Cards 的參考軟體研究，與 backlog 的〈已轉出〉（[D-274](../docs/decisions.md#d-274-roadmap-手動維護文件檢查只查連結)）。

- **照原路徑放**：`apps/Cards/docs/tasks/x.md` 搬來後是 `history/apps/Cards/docs/tasks/x.md`，知道舊路徑就找得到。
- **不當規格、不當依據**：規格以 `docs/`、`apps/*/docs/` 裡現行的文件與 [決策紀錄](../docs/decisions.md) 為準。
- **平常搜尋看不到**：整個資料夾列在 `.ignore`，`rg` 與編輯器的搜尋預設略過；要查舊事時直接讀或用 `rg --no-ignore`。
- **還在 git 裡**：第一次搬家前的 `main` 是 `b114957e`（2026-12-24）。

## 什麼時候搬

- 任務說明與討論稿的狀態行寫成已完成、已合併、已結案之後搬，不急著一個一個搬，累積一批再搬，少和開著的 PR 撞。
- 還在進行、等觸發點，或程式、測試、工具裡還寫著它的檔名的，留在原處（程式的註解以它為規格）。
- 開著的 PR 改到或新連到的檔，等那個 PR 合併再搬（`node tools/in-flight.ts` 看）。
- backlog 一項轉出時，直接搬到這裡同路徑那份 backlog 的〈已轉出〉最上面。

## 怎麼搬

在 repo 根目錄：

1. `git mv <舊路徑> history/<舊路徑>`（一次可以好幾個）。
2. `node experiments/tools/move-links.mjs <舊路徑>=history/<舊路徑> …`：repo 裡連到它們的連結、它們自己往外的連結一起改；再跑一次應該改 0 個。
3. `cd tools && node check-docs.ts` 通過再 commit。
