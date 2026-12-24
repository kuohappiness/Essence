// 文件檢查（D-141，D-274 縮成只查連結）：Git 追蹤的 Markdown 裡本機可判定的連結與錨點，找不到的檔案、錨點、大小寫不符與指到 repo 外的連結。
// 狀態行、「來自」與「→」、roadmap 與 backlog 的節、「延後的測試：」這些寫法照 docs/agents/workflow.md，不再由這支擋（D-274）。
// 用法：node tools/check-docs.ts [--staged] [--root <repo>]（--root 給測試用）
//   預設：檔案清單取 Git 追蹤的檔案，內容讀工作樹（npm run check 與 CI 用）。
//   --staged：清單與內容都讀暫存區（pre-commit 用）。
// 有問題時每個一行「檔案:行號  目標  原因」並以 exit code 1 結束。不發網路請求，不修改、不 stage 任何檔案。
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, posix, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import MarkdownIt, { type Token } from 'markdown-it';
import GithubSlugger from 'github-slugger';

const BACKLOG = 'docs/backlog.md';
/** 「待補測與補做」算哪幾份 backlog 的技術債表（進度畫板也用）：最上層與 Cards（D-208 第二步 §B3）。 */
export const DEFERRED_BACKLOGS = [BACKLOG, 'apps/Cards/docs/backlog.md'];

export interface Exception { file: string; target: string; reason: string }

// 確實改不了的連結，逐項寫原因。target 是解碼後的連結目標，和輸出的「目標」一欄相同。
export const EXCEPTIONS: Exception[] = [
  ...['decisions.md#d-066-作答方式', '#2-3-學習目標', 'decisions.md#d-116-打字卡的沒印象與自動朗讀', 'decisions.md#d-120-今天的佇列的細節', 'decisions.md#d-121-打字卡答錯時的三步流程']
    .map(target => ({ file: 'apps/Cards/docs/tasks/w6-format-review-fixes.md', target, reason: '引用框與表格是貼進 syntax.md 的原文，以 docs/ 為基準' })),
  { file: 'docs/tasks/docs-architecture.md', target: 'docs/decisions.md#d-141-文件架構入口只放狀態同一類資訊只維護一份', reason: '要貼進 AGENTS.md 的原文，以根目錄為基準' },
  { file: 'docs/tasks/docs-architecture.md', target: '../../tasks/objective-architecture-r2-connection.md', reason: '要貼進 experiments/t4/README.md 的原文' },
  { file: 'docs/tasks/docs-architecture.md', target: 'decisions.md#d-141-文件架構入口只放狀態同一類資訊只維護一份', reason: 'roadmap 已完成那一列的範例，以 docs/ 為基準' },
  {
    file: 'apps/Cards/docs/card-rules/core.md', target: '../../../../../docs/decisions.md#d-253-北極星理解知識全貌更輕鬆地學會不貼近每一份考卷',
    reason: '送給 AI 的部分和 next/core.md 逐字相同（D-259，外掛測試釘住雜湊），連結照 next/ 的位置寫；next/ 改成不用相對連結或下次複製時一起改',
  },
  {
    file: 'apps/Cards/docs/card-rules/elementary-social-v0.9.md', target: '../../Claude Codex Discussion/2026-11-02-elementary-social-trial-fixes.md',
    reason: '送給 AI 的部分不改（FROZEN_RULES），這份討論稿第二步 B 搬到 apps/Cards/docs/，搬家前的位置也找不到；v0.9 只給加深用（D-259），加深換掉時一起拿掉',
  },
];

/**
 * 製卡規則送給 AI 的部分（標記以下）嵌進外掛、算雜湊，改一個字就是新版本（D-151）：第二步 B 搬家時不改這一段，
 * 裡面的連結照搬家前的位置（docs/card-rules/）解得到也算數；下次改那份規則的版本時再改成新位置（Cards 的技術債）。
 * 只放過搬家時就在的檔與連結路徑（B 的 L2 R3）：新的規則檔、表上沒有的路徑照常查；改好了沒用到的要從表上刪掉。
 */
export const FROZEN_RULES = {
  before: 'docs/card-rules/',
  marker: '<!-- 以下送給 AI -->',
  links: {
    'apps/Cards/docs/card-rules/elementary-social-v0.9.md': ['../../experiments/t4/arch/短規則.md', '../../experiments/t4/arch/第二輪/判斷邊界.md', '../../experiments/t4/arch/第二輪/五步.md', '../../experiments/t4/arch/第二輪/格式.md', '../decisions.md'],
    'apps/Cards/docs/card-rules/english.md': ['../decisions.md'],
  } as Record<string, string[]>,
};

/** 標記那一行的行號（1 起算）；不是表上的規則檔或沒有標記時是 undefined。 */
function frozenFrom(doc: Doc): number | undefined {
  if (!Object.hasOwn(FROZEN_RULES.links, doc.file)) return undefined;
  const at = doc.lines.findIndex(line => line.includes(FROZEN_RULES.marker));
  return at < 0 ? undefined : at + 1;
}

/** 連結的路徑部分（去掉錨點與查詢字串），和 FROZEN_RULES.links 比。 */
const linkPath = (href: string) => {
  const path = href.replace(/[?#].*$/, '');
  try {
    return decodeURIComponent(path);
  } catch {
    return path;
  }
};

export interface Problem { file: string; line: number; target: string; reason: string }

interface Heading { line: number; level: number; slug: string; title: string }
interface Doc { file: string; lines: string[]; tokens: Token[]; anchors: Set<string>; headings: Heading[] }
const markdown = new MarkdownIt({ html: true });

function git(root: string, args: string[], input?: string): Buffer {
  return execFileSync('git', ['-c', 'core.quotepath=false', ...args], { cwd: root, input, stdio: 'pipe', maxBuffer: 1 << 28 });
}

const isMarkdown = (path: string) => path.toLowerCase().endsWith('.md');

// 回傳追蹤的檔案清單與其中 Markdown 的內容。
function loadTree(root: string, staged: boolean): { files: string[]; texts: Map<string, string> } {
  const texts = new Map<string, string>();
  if (!staged) {
    const files = [...new Set(git(root, ['ls-files', '-z']).toString('utf8').split('\0').filter(Boolean))]
      .filter(path => existsSync(join(root, path)));
    for (const path of files.filter(isMarkdown)) texts.set(path, readFileSync(join(root, path), 'utf8'));
    return { files, texts };
  }
  // 每一筆是「<mode> <object> <stage>\t<path>」；內容等同 git show :<path>，一次用 cat-file 讀完。
  const objects = new Map<string, string>();
  for (const entry of git(root, ['ls-files', '-s', '-z']).toString('utf8').split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t');
    const path = entry.slice(tab + 1);
    if (!objects.has(path)) objects.set(path, entry.slice(0, tab).split(' ')[1]);
  }
  const files = [...objects.keys()];
  const wanted = files.filter(isMarkdown);
  if (wanted.length) {
    const out = git(root, ['cat-file', '--batch'], wanted.map(path => objects.get(path)).join('\n') + '\n');
    let at = 0;
    for (const path of wanted) {
      const end = out.indexOf(0x0a, at);
      const size = Number(out.subarray(at, end).toString('latin1').split(' ')[2]);
      texts.set(path, out.subarray(end + 1, end + 1 + size).toString('utf8'));
      at = end + 1 + size + 1;
    }
  }
  return { files, texts };
}

// 換行統一成 LF；開頭的 YAML front matter 換成同樣行數的空行，行號不變。
function normalize(text: string): string {
  const lf = text.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const front = /^---\n[\s\S]*?\n---(?:\n|$)/.exec(lf);
  return front ? front[0].replace(/[^\n]/g, '') + lf.slice(front[0].length) : lf;
}

// 標題與表格儲存格的純文字：行內程式碼取內容、連結取連結文字、HTML 不算。
function plainText(children: Token[]): string {
  return children.map(child => {
    if (child.type === 'text' || child.type === 'code_inline') return child.content;
    if (child.type === 'softbreak' || child.type === 'hardbreak') return ' ';
    if (child.type === 'image') return plainText(child.children ?? []);
    return '';
  }).join('');
}

function htmlIds(html: string, anchors: Set<string>) {
  for (const [, id] of html.matchAll(/\b(?:id|name)\s*=\s*["']([^"']+)["']/g)) anchors.add(id);
}

function parse(file: string, text: string): Doc {
  const source = normalize(text);
  const tokens = markdown.parse(source, {});
  const anchors = new Set<string>();
  const headings: Heading[] = [];
  const slugger = new GithubSlugger();
  tokens.forEach((token, i) => {
    if (token.type === 'heading_open') {
      const title = plainText(tokens[i + 1].children ?? []);
      const slug = slugger.slug(title);
      anchors.add(slug);
      headings.push({ line: token.map![0] + 1, level: Number(token.tag.slice(1)), slug, title: title.trim() });
    } else if (token.type === 'html_block') htmlIds(token.content, anchors);
    else if (token.type === 'inline') for (const child of token.children ?? []) if (child.type === 'html_inline') htmlIds(child.content, anchors);
  });
  return { file, lines: source.split('\n'), tokens, anchors, headings };
}

// 連結與圖片的目的地，行號取所在區塊的第一行；原生 HTML 的 href、src 也算（第一輪 L2 R3）。
function linksOf(doc: Doc): { line: number; href: string }[] {
  const links: { line: number; href: string }[] = [];
  const fromHtml = (html: string, line: number) => {
    for (const [, , href] of html.matchAll(/\b(href|src)\s*=\s*["']([^"']*)["']/gi)) links.push({ line, href: decodeEntities(href) });
  };
  let line = 1;
  for (const token of doc.tokens) {
    if (token.map) line = token.map[0] + 1;
    if (token.type === 'html_block') { fromHtml(token.content, line); continue; }
    if (token.type !== 'inline') continue;
    for (const child of token.children ?? []) {
      const href = child.type === 'link_open' ? child.attrGet('href') : child.type === 'image' ? child.attrGet('src') : null;
      if (href !== null) links.push({ line, href });
      else if (child.type === 'html_inline') fromHtml(child.content, line);
    }
  }
  return links;
}

const decodeEntities = (text: string) => text.replace(/&(amp|lt|gt|quot|#39);/g, (_, name: string) => ({ amp: '&', lt: '<', gt: '>', quot: '"', '#39': "'" })[name] ?? '');

const isExternal = (href: string) => href === '' || /^[a-z][a-z0-9+.-]*:/i.test(href) || href.startsWith('//');

function decode(part: string): string | undefined {
  try {
    return decodeURIComponent(part);
  } catch {
    return undefined;
  }
}

class Tree {
  readonly paths = new Set<string>();
  readonly folded = new Map<string, string>();

  constructor(files: string[]) {
    for (const file of files) {
      const parts = file.split('/');
      for (let i = 1; i <= parts.length; i++) this.paths.add(parts.slice(0, i).join('/'));
    }
    for (const path of this.paths) this.folded.set(path.toLowerCase(), path);
  }
}

// target 是解碼後的目標；有問題時 reason 寫原因。
function checkLink(from: string, href: string, tree: Tree, docs: Map<string, Doc>): { target: string; reason?: string } {
  const hash = href.indexOf('#');
  const path = decode((hash < 0 ? href : href.slice(0, hash)).split('?')[0]);
  const fragment = hash < 0 ? '' : decode(href.slice(hash + 1));
  if (path === undefined || fragment === undefined) return { target: href, reason: '無法解碼' };
  const target = hash < 0 ? path : `${path}#${fragment}`;
  let file = from;
  if (path) {
    file = posix.normalize(path.startsWith('/') ? path.slice(1) : posix.join(posix.dirname(from), path)).replace(/\/+$/, '');
    if (file === '..' || file.startsWith('../')) return { target, reason: '指到 repo 外' };
    if (file !== '.' && !tree.paths.has(file)) {
      const actual = tree.folded.get(file.toLowerCase());
      return { target, reason: actual ? `大小寫不符（實際是 ${actual}）` : '找不到檔案' };
    }
  }
  const doc = docs.get(file);
  if (fragment && doc && !doc.anchors.has(fragment) && !doc.anchors.has(fragment.toLowerCase())) return { target, reason: '找不到錨點' };
  return { target };
}

// 標題的層級與純文字。
const headingAt = (doc: Doc, i: number) => ({ level: Number(doc.tokens[i].tag.slice(1)), title: plainText(doc.tokens[i + 1].children ?? []).trim() });

// 從標題 i 到下一個同層或更高層標題之間的 token 索引。
function under(doc: Doc, i: number): [number, number] {
  const { level } = headingAt(doc, i);
  const end = doc.tokens.findIndex((token, j) => j > i && token.type === 'heading_open' && Number(token.tag.slice(1)) <= level);
  return [i, end < 0 ? doc.tokens.length : end];
}

// 技術債表每一列第一格的純文字（D-195 的計數與對照共用）。
export const debtRows = (doc: Doc | undefined): string[] => debtTable(doc) ?? [];

// 同上；沒有這份檔或沒有〈技術債〉一節時是 undefined（外掛的 backlog 可能還沒有技術債表）。
function debtTable(doc: Doc | undefined): string[] | undefined {
  if (!doc) return undefined;
  const at = doc.tokens.findIndex((token, i) => token.type === 'heading_open' && headingAt(doc, i).title === '技術債');
  if (at < 0) return undefined;
  const [from, to] = under(doc, at);
  const rows: string[] = [];
  for (let i = from; i < to; i++) {
    if (doc.tokens[i].type !== 'tr_open' || doc.tokens[i + 1]?.type !== 'td_open') continue;
    rows.push(plainText(doc.tokens[i + 2].children ?? []).trim());
  }
  return rows;
}

const isDeferredRow = (row: string) => /^(?:補測|補做)：/.test(row);

/** 一份 backlog 的技術債表還有幾列「補測：」「補做：」（進度畫板也用）。 */
export const countDeferred = (backlog: string) => debtRows(parse(BACKLOG, backlog)).filter(isDeferredRow).length;

/** 只查連結與錨點；回傳問題、檔數、連結數與「待補測與補做」的列數（最上層與 Cards 的 backlog 技術債，D-195）。 */
export function checkDocs(root: string, { staged = false, exceptions = EXCEPTIONS }: { staged?: boolean; exceptions?: Exception[] } = {}) {
  const { files, texts } = loadTree(root, staged);
  const tree = new Tree(files);
  const docs = new Map([...texts].sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)).map(([file, text]) => [file, parse(file, text)]));
  const problems: Problem[] = [];
  const used = new Set<Exception>();
  const usedFrozen = new Set<string>();
  let links = 0;
  for (const doc of docs.values()) {
    const frozen = frozenFrom(doc);
    for (const { line, href } of linksOf(doc)) {
      if (isExternal(href)) continue;
      links++;
      const { target, reason } = checkLink(doc.file, href, tree, docs);
      if (!reason) continue;
      if (frozen !== undefined && line > frozen && FROZEN_RULES.links[doc.file]?.includes(linkPath(href))
        && !checkLink(FROZEN_RULES.before + posix.basename(doc.file), href, tree, docs).reason) {
        usedFrozen.add(doc.file + '\0' + linkPath(href));
        continue;
      }
      const exception = exceptions.find(e => e.file === doc.file && e.target === target);
      if (exception) used.add(exception);
      else problems.push({ file: doc.file, line, target, reason });
    }
  }
  for (const e of exceptions.filter(e => !used.has(e))) problems.push({ file: e.file, line: 0, target: e.target, reason: '例外表的這一項沒有用到，請刪掉' });
  // 規則檔整份拿掉或改名（連整個資料夾一起搬也算）也要刪那一列，不然之後同名的新檔會被放過（第二、三輪）。
  // 只看 Cards 外掛在的 repo（有 manifest）：測試的暫存 repo 沒有，不看。
  const rulesHere = tree.paths.has('apps/Cards/manifest.json');
  for (const [file, paths] of Object.entries(FROZEN_RULES.links)) {
    if (!docs.has(file)) {
      if (rulesHere) problems.push({ file, line: 0, target: file, reason: 'FROZEN_RULES 的這一列的檔不在了（拿掉或改名），請刪掉這一列' });
      continue;
    }
    for (const path of paths.filter(path => !usedFrozen.has(file + '\0' + path))) {
      problems.push({ file, line: 0, target: path, reason: 'FROZEN_RULES 的這一項沒有用到（連結改好了或拿掉了），請刪掉' });
    }
  }
  const deferred = DEFERRED_BACKLOGS.reduce((sum, file) => sum + debtRows(docs.get(file)).filter(isDeferredRow).length, 0);
  return { problems, files: docs.size, links, deferred };
}

export const formatProblem = (p: Problem) => `${p.file}${p.line ? `:${p.line}` : ''}  ${p.target}  ${p.reason}`;

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const at = args.indexOf('--root');
  const root = at >= 0 ? resolve(args[at + 1]) : resolve(dirname(fileURLToPath(import.meta.url)), '..');
  const staged = args.includes('--staged');
  // --root 給測試用，別的 repo 不套用這裡的例外表。
  const { problems, files, links, deferred } = checkDocs(root, { staged, exceptions: at >= 0 ? [] : EXCEPTIONS });
  if (problems.length) {
    console.error(`文件檢查有 ${problems.length} 個問題（${staged ? '暫存區' : '工作樹'}）：`);
    for (const problem of problems) console.error(formatProblem(problem));
    process.exit(1);
  }
  console.log(`文件檢查通過（${staged ? '暫存區' : '工作樹'}）：${files} 個 Markdown 檔、${links} 個連結；待補測與補做 ${deferred} 列（最上層與 Cards 的 backlog 技術債，D-195）`);
}
