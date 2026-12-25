import { RULE_MARKER } from './rules.ts';

// 從既有規則 Markdown 依 `##` 標題抽取教學段落（plans/lesson-v3-parallel.md §三-3）：
// 不複製貼上 next/v2/ 正文，由單元測試釘住每個段落標題存在，改名時立刻報錯。

const FENCE = /^\s*(`{3,}|~{3,})/;
const HEADING = /^(#{1,6})\s+(.+?)\s*$/;

/** 解析 Markdown 的 `##` 段落（略過程式碼區塊與標記之前的說明文字）。 */
function parseH2Sections(markdown: string): Map<string, string> {
  const lines = markdown.replace(/^\uFEFF/, '').replace(/\r\n?/g, '\n').split('\n');
  let start = 0;
  let fence: string | null = null;
  for (let i = 0; i < lines.length; i++) {
    const trimmed = lines[i].trim();
    const fenceMatch = FENCE.exec(lines[i]);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (fence === null) fence = fenceMatch[1];
      else if (fence[0] === marker && fenceMatch[1].length >= fence.length && trimmed.replace(new RegExp(`^${marker}+`), '').trim() === '') fence = null;
      continue;
    }
    if (fence === null && trimmed === RULE_MARKER) {
      start = i + 1;
      break;
    }
  }

  const sections = new Map<string, string>();
  let current: string | null = null;
  let body: string[] = [];
  fence = null;

  const flush = (): void => {
    if (current === null) return;
    const text = body.join('\n').replace(/\s+$/, '');
    if (!sections.has(current)) sections.set(current, text);
  };

  for (let i = start; i < lines.length; i++) {
    const line = lines[i];
    const fenceMatch = FENCE.exec(line);
    if (fenceMatch) {
      const marker = fenceMatch[1][0];
      if (fence === null) fence = fenceMatch[1];
      else if (fence[0] === marker && fenceMatch[1].length >= fence.length && line.trim().replace(new RegExp(`^${marker}+`), '').trim() === '') fence = null;
      if (current !== null) body.push(line);
      continue;
    }
    if (fence === null) {
      const heading = HEADING.exec(line);
      if (heading && heading[1].length <= 2) {
        flush();
        if (heading[1].length === 2) {
          current = heading[2].trim();
          body = [line];
        } else {
          current = null;
          body = [];
        }
        continue;
      }
    }
    if (current !== null) body.push(line);
  }
  flush();
  return sections;
}

/** 依指定 `##` 標題順序抽出段落並以空行接成一段；缺少任何標題即明確報錯。 */
export function extractSections(markdown: string, headings: readonly string[], source = '規則檔'): string {
  if (!headings.length) throw Error(`${source} 未指定要抽取的標題`);
  const parsed = parseH2Sections(markdown);
  const missing = headings.filter(title => !parsed.has(title.trim()));
  if (missing.length) {
    const available = [...parsed.keys()].join('、') || '（無）';
    throw Error(`${source} 找不到標題：${missing.map(title => `「${title}」`).join('、')}（現有：${available}）`);
  }
  return headings.map(title => parsed.get(title.trim())!).join('\n\n');
}

/** 列出這份規則送給 AI 的部分裡全部的 `##` 標題（供測試或檢查）。 */
export function sectionHeadings(markdown: string): string[] {
  return [...parseH2Sections(markdown).keys()];
}
