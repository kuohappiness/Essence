// 開發進度白板：把各份 roadmap 的〈現在在哪裡〉與〈已完成〉換成手機好讀的單欄一頁（D-141、D-274：roadmap 手動維護、是唯一來源）；
// 下半頁接功能地圖（docs/progress-map.md），連到任務說明的列符號照任務的狀態行算（D-276）。
// 最上層的 docs/roadmap.md 是入口；外掛有自己的 roadmap（apps/<軟體>/docs/roadmap.md，D-208 第 4 點）時也讀，名稱前加外掛名。正式 vault 的版本從 Cards 的 roadmap 讀。
// main 上的 roadmap 一改，GitHub Actions（.github/workflows/progress-board.yml）就產生並發布到 GitHub Pages：https://kuohappiness.github.io/Essence/roadmap.html
// 本機預覽：node tools/roadmap-board.ts（要先在 tools/ 裝過相依），輸出 _site/roadmap.html（_site/ 在 .gitignore）；--out <檔案> 改輸出位置。
// --check：只讀、只解析每一份 roadmap 與功能地圖、查外掛還沒做完的任務都連進地圖、查會不會帶出私人資訊，不寫網頁（tools 的 npm run check 與 pre-commit 用；--staged 讀暫存區）。--root <資料夾> 給測試用。
// 找不到需要的節或欄時印出「檔案:行號  原因」並以 exit code 1 結束；表格內容怎麼改都照樣產生。
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import MarkdownIt, { type Token } from 'markdown-it';
import { BOARD_PAGE as CANVAS, LEGEND, MAP, MapError, TASK, TOKENS, bar, count, escape, fileLookup, itemsOf, parseMap, percent, tally, type Stage } from './progress-board-data.ts';
import { APPS_ROOT } from './apps.ts';

export const ROADMAP = 'docs/roadmap.md';
/** 外掛的 roadmap：存在的才讀（由外掛的第一個任務建，建了就自動出現在白板上）。 */
export const PLUGIN_ROADMAP = /^apps\/([^/]+)\/docs\/roadmap\.md$/;
/** 正式 vault 的版本從這份讀（現在只有 Cards 發布）。 */
export const RELEASE_ROADMAP = 'apps/Cards/docs/roadmap.md';
const REPO = 'https://github.com/kuohappiness/Essence';
const BLOB = `${REPO}/blob/main/`;
/** 發布在 GitHub Pages 同一站（https://kuohappiness.github.io/Essence/）的檔名。 */
export const BOARD_FILE = 'roadmap.html';

/** 連結的基準：相對連結以那份 roadmap 所在的資料夾為準，#錨點接到那份 roadmap 本身。 */
interface Base { dir: string; page: string }
const baseOf = (file: string): Base => ({ dir: `${BLOB}${posix.dirname(file)}/`, page: `${BLOB}${file}` });

/** html 是轉好的行內 HTML（連結改成 GitHub 網址）；text 是純文字，分組與摘要用。 */
export interface Cell { html: string; text: string }
export interface Work { name: Cell; status: Cell; next: Cell; waiting: Cell; entry: Cell }
export interface Done { date: string; work: Cell }
export interface Vault { version: string; date: string }
export interface Roadmap { works: Work[]; done: Done[]; vault: Vault | null }

export class RoadmapError extends Error {
  readonly line: number;
  constructor(line: number, reason: string) { super(reason); this.line = line; }
}

const markdown = new MarkdownIt({ html: false, linkify: false });
/** 只給 parseVault 用：認得 HTML 區塊，多行註解裡的字（含空行與 ##）不會被當成段落或標題（L2 第三輪）。白板輸出照舊不放原生 HTML。 */
const withHtml = new MarkdownIt({ html: true, linkify: false });

/** 相對連結以 roadmap 所在的資料夾為基準改成 GitHub 上 main 的網址；roadmap 內的錨點接到那份 roadmap 的網址；http(s) 不動；其他（file:、本機路徑）拿掉連結只留文字。 */
function fixLinks(tokens: Token[], base: Base): Token[] {
  const kept: Token[] = [];
  let dropped = 0;
  for (const token of tokens) {
    if (token.type === 'link_close' && dropped) { dropped--; continue; }
    if (token.type !== 'link_open') { kept.push(token); continue; }
    const href = token.attrGet('href') ?? '';
    let url: string | null = null;
    if (/^https?:\/\//i.test(href)) url = href;
    else if (href.startsWith('#')) url = base.page + href;
    else if (!/^[a-z][a-z0-9+.-]*:|^[/\\]/i.test(href)) url = new URL(href, base.dir).href;
    if (!url) { dropped++; continue; }
    token.attrSet('href', url);
    token.attrSet('target', '_blank');
    token.attrSet('rel', 'noopener');
    kept.push(token);
  }
  return kept;
}

function cell(token: Token | undefined, base: Base): Cell {
  const children = token?.children ?? [];
  const text = children.map(child => child.content).join('').trim();
  const html = markdown.renderer.renderInline(fixLinks(children, base), markdown.options, {}).trim();
  return { html, text };
}

interface Table { line: number; header: string[]; rows: Cell[][] }

/** 原始那一行有幾格：GFM 只認 `\|` 是格子裡的字，反引號裡的 | 也會切格，多出來的格會被默默丟掉，所以照原文數。 */
function cellsInLine(line: string): number {
  return line.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/).length;
}

/** 每個 `##` 底下的第一張表；同名的節只取第一個。 */
function tablesByHeading(tokens: Token[], lines: readonly string[], base: Base): Map<string, Table> {
  const tables = new Map<string, Table>();
  let heading = '';
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.type === 'heading_open' && token.tag === 'h2') heading = tokens[i + 1].content.trim();
    if (token.type !== 'table_open' || tables.has(heading)) continue;
    const table: Table = { line: (token.map?.[0] ?? 0) + 1, header: [], rows: [] };
    let row: Cell[] | null = null;
    let inHead = false;
    for (i++; tokens[i].type !== 'table_close'; i++) {
      const t = tokens[i];
      if (t.type === 'thead_open') inHead = true;
      else if (t.type === 'thead_close') inHead = false;
      else if (t.type === 'tr_open') {
        row = [];
        const at = t.map?.[0];
        if (!inHead && at !== undefined && cellsInLine(lines[at]) > table.header.length) {
          throw new RoadmapError(at + 1, `「${heading}」這一列比表頭多格：格子裡的 | 要寫成 \\|（反引號裡也是）`);
        }
      }
      else if (t.type === 'tr_close' && row) { if (!inHead) table.rows.push(row); row = null; }
      else if (t.type === 'inline' && row) {
        if (inHead) table.header.push(t.content.trim());
        else row.push(cell(t, base));
      }
    }
    tables.set(heading, table);
  }
  return tables;
}

function column(table: Table, section: string, name: string): number {
  const index = table.header.indexOf(name);
  if (index < 0) throw new RoadmapError(table.line, `「${section}」的表格少了「${name}」這一欄（現在的欄：${table.header.join('、')}）`);
  return index;
}

function need(tables: Map<string, Table>, section: string): Table {
  const table = tables.get(section);
  if (!table) throw new RoadmapError(0, `找不到「## ${section}」底下的表格`);
  return table;
}

const EMPTY: Cell = { html: '', text: '' };
/** 「最近完成」先列幾條，其餘收起來。 */
const RECENT = 5;

const tablesOf = (source: string, file: string) => tablesByHeading(markdown.parse(source, {}), source.split(/\r?\n/), baseOf(file));

function worksOf(tables: Map<string, Table>): Work[] {
  const now = need(tables, '現在在哪裡');
  const [name, status, next, waiting] = ['工作', '狀態', '下一步', '等誰'].map(n => column(now, '現在在哪裡', n));
  const entry = now.header.indexOf('入口');
  return now.rows.map(row => ({
    name: row[name] ?? EMPTY, status: row[status] ?? EMPTY, next: row[next] ?? EMPTY, waiting: row[waiting] ?? EMPTY,
    entry: entry >= 0 ? row[entry] ?? EMPTY : EMPTY,
  })).filter(work => work.name.text);
}

/** 最上層的入口只讀「現在在哪裡」：欄位照表頭的名稱找，欄的順序與列數怎麼變都可以。 */
export function parseTopWorks(source: string, file = ROADMAP): Work[] {
  return worksOf(tablesOf(source, file));
}

function doneOf(table: Table): Done[] {
  const [date, work] = ['日期', '工作'].map(n => column(table, '已完成', n));
  return table.rows.map(row => ({ date: row[date]?.text ?? '', work: row[work] ?? EMPTY })).filter(d => d.work.text);
}

/** 一份 roadmap 的「已完成」；沒有這一節或底下還沒有表時是空的（最上層一開始沒有列）。 */
export function parseDone(source: string, file: string): Done[] {
  const table = tablesOf(source, file).get('已完成');
  return table ? doneOf(table) : [];
}

/** 每份 roadmap 的「已完成」合在一起：照日期新到舊，同一天照 roadmap 的順序（最上層先）與原本的順序。 */
export function mergeDone(lists: readonly Done[][]): Done[] {
  return lists.flatMap((done, file) => done.map((d, row) => ({ d, file, row })))
    .sort((a, b) => (a.d.date < b.d.date ? 1 : a.d.date > b.d.date ? -1 : a.file - b.file || a.row - b.row))
    .map(({ d }) => d);
}

/** 外掛的 roadmap 只讀「現在在哪裡」，名稱前加外掛名（「Mindboard｜」）；連結以它自己所在的資料夾為準。 */
export function parsePluginWorks(source: string, file: string): Work[] {
  const folder = PLUGIN_ROADMAP.exec(file)?.[1] ?? '';
  const prefix = folder.charAt(0).toUpperCase() + folder.slice(1) + '｜';
  return worksOf(tablesOf(source, file)).map(work => ({
    ...work, name: { html: escape(prefix) + work.name.html, text: prefix + work.name.text },
  }));
}

/** 已完成那一句的開頭：到第一個「：」或「，」為止，最多 36 字。 */
export function headline(text: string): string {
  const cut = text.split(/[：，]/)[0];
  const chars = [...cut];
  return chars.length > 36 ? `${chars.slice(0, 35).join('')}…` : cut;
}

/**
 * 正式 vault 的版本：Cards roadmap〈現在在哪裡〉裡以「正式使用的（兩個）vault 現在是 `x`（日期」開頭的頂層段落；中間可以有量詞，版本可以帶 +commit。
 * 只認頂層的標題與段落（level 0）：引用框、清單、表格、程式碼區塊、HTML（含多行註解）與段落中間的同樣句型都不算；頂層的 # 或 ## 結束這一節（L2 第一～三輪 R2）。
 * 沒寫或寫法不同時是 null，白板顯示「roadmap 沒寫版本」。
 */
export function parseVault(source: string): Vault | null {
  const tokens = withHtml.parse(source, {});
  let inNow = false;
  for (let i = 0; i < tokens.length; i++) {
    const token = tokens[i];
    if (token.level !== 0) continue;
    if (token.type === 'heading_open' && (token.tag === 'h1' || token.tag === 'h2')) inNow = token.tag === 'h2' && tokens[i + 1].content.trim() === '現在在哪裡';
    if (!inNow || token.type !== 'paragraph_open') continue;
    const match = /^正式使用的[^`\n]{0,12}?vault 現在是\s*`v?(\d+\.\d+\.\d+[^`]*)`\s*[（(](\d{4}-\d{2}-\d{2})/.exec(tokens[i + 1].content);
    if (match) return { version: match[1], date: match[2] };
  }
  return null;
}

/** 等誰寫了「使用者」的排到最上面的「等你」。 */
export const isYours = (work: Work) => /使用者/.test(work.waiting.text);

function renderWork(work: Work, yours: boolean): string {
  const waiting = yours ? '' : `<span class="who">${escape(work.waiting.text.replace(/^等\s*/, '') || '沒寫')}</span>`;
  const entry = work.entry.html ? `<p class="entry">${work.entry.html}</p>` : '';
  const status = work.status.html ? `<p class="status">${work.status.html}</p>` : '';
  return `<article class="work${yours ? ' you' : ''}"><h3>${escape(work.name.text)}${waiting}</h3>
<p class="next">${work.next.html || '—'}</p><details><summary>狀態與入口</summary>${status}${entry}</details></article>`;
}

function renderDone(done: Done): string {
  return `<details class="done"><summary><time>${escape(done.date.slice(5))}</time><span>${escape(headline(done.work.text))}</span></summary><p>${done.work.html}</p></details>`;
}

/** 功能地圖：v1 完成度、每一段一個可以展開的區塊（D-276）。 */
export function renderMap(stages: readonly Stage[]): string {
  const all = count(stages.flatMap(itemsOf));
  const blocks = stages.map(stage => {
    const counts = count(itemsOf(stage));
    const value = percent(counts);
    const modules = stage.modules.map(module => `<h4>${escape(module.name)}</h4><ul>${module.items.map(item =>
      `<li class="item s-${item.status}"><i></i><span class="name">${item.name}</span>${item.note ? `<span class="note">${item.note}</span>` : ''}</li>`).join('')}</ul>`).join('');
    return `<details class="stage"><summary><span class="sn">${escape(stage.name)}</span>${bar(value)}<span class="pct">${value === null ? 'v1 之後' : `${value}%`}</span></summary><p class="desc">${stage.description}</p>${modules}</details>`;
  }).join('');
  const legend = LEGEND.map(([status, label]) => `<span class="s-${status}"><i></i>${label}</span>`).join('');
  return `<section class="list" id="map"><h2>功能地圖</h2><div class="total"><span class="big">${percent(all) ?? 0}<small>%</small></span><span>v1 完成度（用項目數算，不是工作量）</span>${bar(percent(all))}<span class="tallies">${tally(all)}</span></div>${blocks}<p class="legend">${legend}<a href="${CANVAS}">畫布</a></p></section>`;
}

/** generated：產生的時間；commit：GitHub Actions 的 GITHUB_SHA，本機預覽沒有；sources：讀了哪幾份 roadmap（頁尾的來源）；map：功能地圖，沒給就不畫。 */
export function renderBoard(roadmap: Roadmap, generated: string, commit?: string, sources: readonly string[] = [ROADMAP], map?: readonly Stage[]): string {
  const yours = roadmap.works.filter(isYours);
  const others = roadmap.works.filter(work => !isYours(work));
  const vault = roadmap.vault
    ? `<p class="vault">正式 vault <code>${escape(roadmap.vault.version)}</code><span>${escape(roadmap.vault.date)} 裝好</span></p>`
    : '<p class="vault">正式 vault <span>roadmap 沒寫版本</span></p>';
  const you = yours.length
    ? `<section id="you"><h2 class="you">等你<span class="n">${yours.length}</span></h2>${yours.map(work => renderWork(work, true)).join('\n')}</section>`
    : '<section id="you"><h2 class="you">等你<span class="n">0</span></h2><p class="empty">現在沒有要你決定或動手的事</p></section>';
  const rest = others.length ? `<section id="doing"><h2>進行中<span class="n">${others.length}</span></h2>${others.map(work => renderWork(work, false)).join('\n')}</section>` : '';
  const recent = roadmap.done.slice(0, RECENT).map(renderDone).join('');
  const older = roadmap.done.slice(RECENT);
  const more = older.length ? `<details class="more"><summary>再早的 ${older.length} 列</summary>${older.map(renderDone).join('')}</details>` : '';
  const done = roadmap.done.length ? `<section class="list" id="done"><h2>最近完成</h2>${recent}${more}</section>` : '';
  const source = commit ? ` · <a href="${REPO}/commit/${escape(commit)}" target="_blank" rel="noopener">${escape(commit.slice(0, 7))}</a>` : '';
  const from = sources.map(file => `<a href="${baseOf(file).page}" target="_blank" rel="noopener">${escape(file)}</a>`).join('、');
  return `<!doctype html>
<html lang="zh-Hant">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1,viewport-fit=cover">
<meta name="robots" content="noindex">
<title>Essence 進度白板</title>
<style>${CSS}</style>
</head>
<body>
<header class="top">
<h1>Essence 進度</h1>
<p class="sub">${escape(generated)} 從 roadmap 產生</p>
${vault}
</header>
<main>
${you}
${rest}
${done}
${map ? renderMap(map) : ''}
</main>
<footer>來源：${from}${map ? `、<a href="${BLOB}${MAP}" target="_blank" rel="noopener">${MAP}</a>` : ''}${source}</footer>
</body>
</html>
`;
}

// 白板不能帶出本機路徑與個人信箱：roadmap 寫進來了就停下，不產生。
const PRIVATE: [RegExp, string][] = [
  [/[A-Za-z]:[\\/](?:Users|程式開發)/, '本機路徑'],
  [/\/(?:Users|home)\/[^/\s"<]+/, '本機路徑'],
  [/[\w.+-]+@(?!users\.noreply\.github\.com)[\w-]+\.[\w.-]+/, '電子郵件'],
];

/** 查 HTML 原始碼與畫面上看得到的文字：行內格式（粗體、程式碼）切開的信箱，拿掉標籤後也查得到（第一輪 L2 R1）。 */
export function findPrivate(html: string): string | null {
  // 區塊標籤與白板自己的標籤（span）換成換行，相鄰兩欄不會接成一個假的信箱（L2 第二、三輪 R1）；粗體、程式碼這類行內標籤直接拿掉。
  const visible = html.replace(/<\/?(?:p|div|li|dd|dt|h[1-6]|summary|details|section|article|header|footer|main|br|time|span)\b[^>]*>/gi, '\n').replace(/<[^>]*>/g, '').replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name] ?? '');
  for (const text of [html, visible]) {
    for (const [pattern, kind] of PRIVATE) {
      const hit = pattern.exec(text);
      if (hit) return `${kind}「${hit[0]}」`;
    }
  }
  return null;
}

const CSS = `${TOKENS}
:root{--you:#c2603a;--you-bg:#fbe9e1;--accent:#3d7a5a}
@media (prefers-color-scheme:dark){:root:not([data-theme="light"]){--you:#e8916c;--you-bg:#3b2620;--accent:#7cbf8e;color-scheme:dark}}
*{box-sizing:border-box}
body{margin:0;background:var(--bg);color:var(--ink);font:15px/1.65 -apple-system,BlinkMacSystemFont,"Segoe UI","Noto Sans TC","PingFang TC",sans-serif;-webkit-text-size-adjust:100%}
.top,main,footer{max-width:640px;margin:0 auto;padding-left:max(16px,env(safe-area-inset-left,0px));padding-right:max(16px,env(safe-area-inset-right,0px))}
.top{padding-block:24px 4px}
h1{margin:0;font-size:22px;letter-spacing:.02em}
.sub{margin:2px 0 10px;color:var(--muted);font-size:13px}
.vault{margin:0;display:flex;align-items:baseline;flex-wrap:wrap;gap:8px;font-size:14px;color:var(--muted)}
.vault code{font:600 15px/1 ui-monospace,SFMono-Regular,Consolas,monospace;color:var(--ink)}
.vault span{font-size:12px}
a{color:var(--accent)}
code{font:13px/1 ui-monospace,SFMono-Regular,Consolas,monospace;background:var(--done-bg);padding:1px 5px;border-radius:4px}
main{display:grid;gap:26px;padding-block:18px 28px}
section{display:grid;gap:10px;min-width:0}
h2{margin:0;font-size:14px;display:flex;align-items:center;gap:8px;color:var(--muted);font-weight:600;letter-spacing:.06em}
h2.you{color:var(--you)}
.n{font-size:12px;font-weight:600;background:var(--line);color:var(--ink);border-radius:999px;padding:0 8px;font-variant-numeric:tabular-nums}
h2.you .n{background:var(--you);color:var(--card)}
.empty{margin:0;color:var(--muted);font-size:14px}
.work{background:var(--card);border-radius:12px;box-shadow:var(--shadow);padding:12px 14px 4px;min-width:0}
.work.you{box-shadow:inset 3px 0 0 var(--you),var(--shadow)}
.work h3{margin:0;font-size:15px;line-height:1.45;display:flex;flex-wrap:wrap;align-items:baseline;gap:4px 8px}
.who{font-size:12px;font-weight:500;color:var(--muted);background:var(--todo-bg);border-radius:999px;padding:0 8px}
.next{margin:4px 0 6px;font-size:14px;overflow-wrap:anywhere}
.work details>summary{font-size:12px;color:var(--muted)}
.work details p{margin:0 0 8px;font-size:13.5px;overflow-wrap:anywhere}
summary{list-style:none;cursor:pointer;display:flex;align-items:baseline;gap:10px;padding:6px 0}
summary::-webkit-details-marker{display:none}
summary::after{content:"";margin-left:auto;flex:none;width:6px;height:6px;border-right:1.5px solid var(--muted);border-bottom:1.5px solid var(--muted);transform:translateY(-2px) rotate(45deg);transition:transform .15s}
details[open]>summary::after{transform:translateY(2px) rotate(-135deg)}
summary:focus-visible{outline:2px solid var(--accent);outline-offset:2px}
.list{background:var(--card);border-radius:12px;box-shadow:var(--shadow);padding:12px 4px 6px;gap:0}
.list h2{padding:0 10px 6px}
details.done{border-top:1px solid var(--line)}
details.done summary{padding:8px 10px;font-size:14px}
details.done time{color:var(--muted);font-size:12px;font-variant-numeric:tabular-nums;flex:none}
details.done summary span{min-width:0}
details.done p{margin:0;padding:0 10px 10px 50px;font-size:13.5px;overflow-wrap:anywhere}
details.more>summary{font-size:13px;color:var(--muted);padding:8px 10px;border-top:1px solid var(--line)}
footer{padding-block:0 32px;font-size:12px;color:var(--muted)}
.total{display:grid;grid-template-columns:auto 1fr;align-items:center;gap:2px 10px;padding:0 10px 10px;font-size:13px;color:var(--muted)}
.big{font-size:30px;font-weight:700;color:var(--ink);line-height:1;grid-row:span 2}.big small{font-size:15px}
.bar{display:block;height:6px;border-radius:999px;background:var(--todo-bg);overflow:hidden}.bar span{display:block;height:100%;background:var(--done)}
.tallies{grid-column:1/-1;display:flex;gap:10px;font-size:12px}
.tally,.legend span{display:inline-flex;align-items:center;gap:4px}
.tally i,.legend i,.item i{width:9px;height:9px;border-radius:50%;flex:none;display:inline-block}
.s-done i{background:var(--done)}.s-part i{background:var(--part)}.s-todo i{background:var(--todo)}.s-later i{background:var(--later)}
details.stage{border-top:1px solid var(--line)}
details.stage>summary{padding:8px 10px;font-size:14px;display:grid;grid-template-columns:6em 1fr 3.6em 8px;align-items:center}
details.stage .pct{font-size:12px;color:var(--muted);text-align:right;font-variant-numeric:tabular-nums}
.desc{margin:0;padding:0 10px 4px;font-size:13px;color:var(--muted)}
details.stage h4{margin:8px 10px 2px;font-size:13px}
details.stage ul{list-style:none;margin:0;padding:0 10px 6px}
.item{display:grid;grid-template-columns:9px 1fr;column-gap:8px;padding:3px 0;font-size:13.5px}
.item i{margin-top:7px}.item .note{grid-column:2;color:var(--muted);font-size:12.5px;overflow-wrap:anywhere}
.item .note .next{display:block;color:var(--ink)}
.legend{display:flex;flex-wrap:wrap;gap:6px 12px;margin:6px 10px 4px;font-size:12px;color:var(--muted)}
@media (prefers-reduced-motion:reduce){summary::after{transition:none}}
`;

/** 讀 repo 的檔：staged 時清單與內容都讀暫存區。read 在檔不在時回傳 undefined。 */
function repoReader(root: string, staged: boolean): { files: () => string[]; read: (file: string) => string | undefined } {
  if (staged) {
    const listed = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(Boolean);
    const known = new Set(listed);
    return {
      files: () => listed,
      read: file => (known.has(file) ? execFileSync('git', ['show', `:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }) : undefined),
    };
  }
  return {
    // 工作樹只需要外掛的任務說明（unlinkedTasks 用），直接列資料夾，不用是 git repo。
    files: () => (existsSync(join(root, APPS_ROOT)) ? readdirSync(join(root, APPS_ROOT)) : []).flatMap(app => {
      const dir = `${APPS_ROOT}${app}/docs/tasks`;
      return existsSync(join(root, dir)) ? readdirSync(join(root, dir)).map(name => `${dir}/${name}`) : [];
    }),
    read: file => (existsSync(join(root, file)) ? readFileSync(join(root, file), 'utf8') : undefined),
  };
}

/** 外掛的任務說明（不含審查請求與清單）：還沒做完的都要連進功能地圖，地圖才不會落後（D-276）。 */
export const FEATURE_TASK = /^apps\/[^/]+\/docs\/tasks\/(?![^/]*(?:review|l2|inventory))[^/]+\.md$/;

/** 還沒做完、又沒連進地圖的外掛任務說明。 */
export function unlinkedTasks(stages: readonly Stage[], files: readonly string[], lookup: (file: string) => { done: boolean } | undefined): string[] {
  const linked = new Set(stages.flatMap(itemsOf).flatMap(item => item.tasks));
  return files.filter(file => FEATURE_TASK.test(file) && TASK.test(file) && !linked.has(file) && lookup(file)?.done === false).sort();
}

/** 最上層與存在的外掛 roadmap，最上層排第一；staged 時清單與內容都讀暫存區。 */
function readRoadmaps(root: string, staged: boolean): { file: string; text: string }[] {
  const wanted = (file: string) => file === ROADMAP || PLUGIN_ROADMAP.test(file);
  let files: string[];
  let read: (file: string) => string;
  if (staged) {
    files = execFileSync('git', ['-c', 'core.quotepath=false', 'ls-files', '-z'], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 }).split('\0').filter(wanted);
    read = file => execFileSync('git', ['show', `:${file}`], { cwd: root, encoding: 'utf8', maxBuffer: 1 << 28 });
  } else {
    const plugins = existsSync(join(root, APPS_ROOT)) ? readdirSync(join(root, APPS_ROOT)).map(name => `${APPS_ROOT}${name}/docs/roadmap.md`) : [];
    files = [ROADMAP, ...plugins].filter(file => wanted(file) && existsSync(join(root, file)));
    read = file => readFileSync(join(root, file), 'utf8');
  }
  return [...new Set(files)].sort((a, b) => Number(b === ROADMAP) - Number(a === ROADMAP) || (a < b ? -1 : a > b ? 1 : 0))
    .map(file => ({ file, text: read(file) }));
}

function main(): void {
  const args = process.argv.slice(2);
  const at = args.indexOf('--out');
  const rootAt = args.indexOf('--root');
  const root = rootAt >= 0 ? resolve(args[rootAt + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const check = args.includes('--check');
  const staged = args.includes('--staged');
  const roadmaps = readRoadmaps(root, staged);
  if (roadmaps[0]?.file !== ROADMAP) {
    console.error(`${ROADMAP}  找不到這份檔`);
    process.exit(1);
  }
  if (!roadmaps.some(r => r.file === RELEASE_ROADMAP)) {
    console.error(`${RELEASE_ROADMAP}  找不到這份檔（正式 vault 的版本從這裡讀）`);
    process.exit(1);
  }
  let vault: Vault | null = null;
  const works: Work[] = [];
  const doneLists: Done[][] = [];
  let failed = false;
  for (const { file, text } of roadmaps) {
    try {
      if (file === ROADMAP) works.push(...parseTopWorks(text, file));
      else works.push(...parsePluginWorks(text, file));
      doneLists.push(parseDone(text, file));
      if (file === RELEASE_ROADMAP) vault = parseVault(text);
    } catch (error) {
      if (!(error instanceof RoadmapError)) throw error;
      console.error(`${file}${error.line ? `:${error.line}` : ''}  ${error.message}`);
      failed = true;
    }
  }
  const repo = repoReader(root, staged);
  const lookup = fileLookup(repo.read);
  let map: Stage[] | undefined;
  const mapText = repo.read(MAP);
  if (mapText === undefined) {
    console.error(`${MAP}  找不到這份檔`);
    failed = true;
  } else {
    try {
      map = parseMap(mapText, lookup);
      for (const file of unlinkedTasks(map, repo.files(), lookup)) {
        console.error(`${file}  還沒做完、沒連進功能地圖：在 ${MAP} 對應的列連過去（符號欄留空），或加一列（D-276）`);
        failed = true;
      }
    } catch (error) {
      if (!(error instanceof MapError)) throw error;
      console.error(`${MAP}${error.line ? `:${error.line}` : ''}  ${error.message}`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  const files = roadmaps.map(r => r.file);
  const roadmap: Roadmap = { works, done: mergeDone(doneLists), vault };
  const generated = new Intl.DateTimeFormat('zh-TW', { timeZone: 'Asia/Taipei', dateStyle: 'medium', timeStyle: 'short', hourCycle: 'h23' }).format(new Date());
  const html = renderBoard(roadmap, generated, process.env.GITHUB_SHA, files, map);
  // --check 也查：會帶出私人資訊時 Pages 一樣產生不了，commit 就擋。
  const leak = findPrivate(html);
  if (leak) {
    console.error(`${files.join('、')}  白板會帶出${leak}，先從 roadmap 拿掉再產生`);
    process.exit(1);
  }
  if (check) {
    console.log(`進度白板讀得出來：${files.join('、')}、${MAP}`);
    return;
  }
  const out = resolve(root, at >= 0 ? args[at + 1] : `_site/${BOARD_FILE}`);
  mkdirSync(dirname(out), { recursive: true });
  writeFileSync(out, html);
  console.log(`進度白板：${out}（進行中 ${roadmap.works.length} 件、等你 ${roadmap.works.filter(isYours).length} 件、正式 vault ${roadmap.vault?.version ?? '沒寫'}）`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) main();
