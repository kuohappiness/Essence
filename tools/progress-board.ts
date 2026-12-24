// 開發進度畫板：把 docs/progress-map.md 轉成畫布網頁，由 GitHub Actions 發布到 GitHub Pages；清單併進進度白板（roadmap.html）的下半頁（D-276）。
// md 是唯一來源；連到任務說明的列，符號由任務的狀態行算。網頁不進 repo（_site/ 在 .gitignore），數字、進度條與連線都由程式算。
// 輸出：progress-map-board.html（畫布）；index.html 與舊的清單頁 progress-map-list.html 轉到白板。
// 用法：node tools/progress-board.ts [--out <資料夾>]（預設 _site）
// 格式寫錯（不認得的符號、表格不在模組底下、空的段或模組、找不到任務說明）時印出「行號  原因」並以 exit code 1 結束。
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { BOARD_PAGE, LIST_PAGE, MAP, MapError, count, fileLookup, itemsOf, parseMap, percent, type Stage } from './progress-board-data.ts';
import { DEFERRED_BACKLOGS, countDeferred } from './check-docs.ts';
import { renderCanvas } from './progress-board-canvas.ts';

/** 白板的檔名（tools/roadmap-board.ts 的 BOARD_FILE；這裡不 import，免得兩支互相引用）。 */
const BOARD = 'roadmap.html';

/** 轉到白板：根網址轉到白板最上面，舊的清單頁轉到白板的功能地圖；加到主畫面的捷徑照樣能用。 */
export function redirect(to: string): string {
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="robots" content="noindex">
<meta http-equiv="refresh" content="0; url=${to}">
<title>Essence 開發進度</title>
<script>location.replace('${to}');</script>
</head>
<body><p><a href="${to}">Essence 開發進度</a>｜<a href="${BOARD_PAGE}">畫布</a></p></body>
</html>
`;
}

export const REDIRECT = redirect(BOARD);
export const LIST_REDIRECT = redirect(`${BOARD}#map`);

function main(): void {
  const args = process.argv.slice(2);
  const at = args.indexOf('--out');
  const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const out = resolve(root, at >= 0 ? args[at + 1] : '_site');
  const read = (path: string) => (existsSync(join(root, path)) ? readFileSync(join(root, path), 'utf8') : undefined);
  let stages: Stage[];
  try {
    stages = parseMap(readFileSync(resolve(root, MAP), 'utf8'), fileLookup(read));
  } catch (error) {
    if (!(error instanceof MapError)) throw error;
    console.error(`${MAP}${error.line ? `:${error.line}` : ''}  ${error.message}`);
    process.exit(1);
  }
  const updated = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' }).format(new Date());
  const meta = { updated, commit: process.env.GITHUB_SHA, deferred: DEFERRED_BACKLOGS.reduce((sum, file) => sum + countDeferred(readFileSync(resolve(root, file), 'utf8')), 0) };
  mkdirSync(out, { recursive: true });
  writeFileSync(join(out, BOARD_PAGE), renderCanvas(stages, meta));
  writeFileSync(join(out, LIST_PAGE), LIST_REDIRECT);
  writeFileSync(join(out, 'index.html'), REDIRECT);
  console.log(`進度畫板：${out}（${stages.length} 段、v1 ${percent(count(stages.flatMap(itemsOf))) ?? 0}%、待補測與補做 ${meta.deferred} 列）`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
