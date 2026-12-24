import { readSourceParts, splitOutsideLinks, tracedSplit } from './sources.ts';
import type { TracedPiece } from './sources.ts';
import type { Item } from './markdown.ts';
import { withoutUnseen } from './visible.ts';
import type { DeckProps, FieldColon, FieldName, Fields, Problem, ProblemCode, SourceFieldLayout, Span, TargetLayout } from './types.ts';

// 資料欄位（syntax §2-4、§2-5、§12-4）：出處、狀態、備註這幾種，屬於整個目標（格式 2 是整筆）。兩種格式讀同一套，差別在 FieldRules。

/** 資料欄位那一項的開頭（syntax §2-4）：名稱加全形或半形冒號，冒號前可以有空白。 */
export const fieldStart = /^(出處|類型|重要性|狀態|備註|錯題補強)\s*[：:]/;
/** 同一行接別的欄位的分隔：`｜`，或半形的 `|` 後面接欄位名稱加冒號（D-170 第 12 點）；給 tracedSplit 用，連結裡的不算。 */
export const FIELD_SEPARATOR = /｜|\|(?=\s*(?:出處|類型|重要性|狀態|備註|錯題補強)\s*[：:])/;

export const defaultFields = (): Fields => ({ sources: [], type: null, importance: 'medium', paused: false, remarks: [], mistakes: [] });

/** 一種格式的資料欄位：有哪幾種、一項是不是資料、同一行怎麼接。bold：名稱可以加粗（`**出處**：`、`**出處：**`，§12-4）。 */
export interface FieldRules {
  names: readonly FieldName[];
  starts: (text: string) => boolean;
  separator: RegExp;
  bold: boolean;
}
export const FORMAT1_FIELDS: FieldRules = { names: ['出處', '類型', '重要性', '狀態', '備註', '錯題補強'], starts: text => fieldStart.test(text), separator: FIELD_SEPARATOR, bold: false };

export type ReportProblem = (node: Item, code: ProblemCode, message: string, level?: 'error' | 'hint', columns?: Problem['columns']) => void;

/** node.text 的 [from, to) 在原文的位置（§3-2）；跨了兩行或是空的是 null。 */
function textSpan(node: Item, from: number, to: number): Span | null {
  if (from >= to) return null;
  const textLines = node.text.split('\n');
  let k = 0, base = 0;
  while (k < textLines.length - 1 && from > base + textLines[k].length) { base += textLines[k].length + 1; k++; }
  const start = node.starts[k];
  if (!start || to > base + textLines[k].length) return null;
  return { line: start.line, from: start.column + from - base, to: start.column + to - base };
}

const IMPORTANCE = { 高: 'high', 中: 'medium', 低: 'low' } as const;

/**
 * 讀一個目標的資料欄位，放進 fields；read 一項一項遞迴讀（補充或多行答案裡的資料也屬於整個目標），layout 是出處的原文位置（§3-3）。
 * unknown：同一行裡不認得的那一段，已經提示過，舊格式另外看是不是選項行。
 */
export function createFieldReader(fields: Fields, report: ReportProblem, options: { rules?: FieldRules; unknown?: (node: Item, segment: string, columns: Problem['columns']) => void } = {}): {
  read: (node: Item) => void;
  layout: (props: DeckProps, end: number) => TargetLayout;
} {
  const rules = options.rules ?? FORMAT1_FIELDS;
  const seenFields = new Set<string>();
  // 出處的原文位置（§3-3）：和讀欄位同一次遞迴收集，順序和 fields.sources 一致。
  const sourceFields: SourceFieldLayout[] = [], entries: (Span | null)[] = [], fieldColons: FieldColon[] = [];
  /** piece 遮罩後的 [from, to) 照頓號切，每一項照順序加進出處，記原文位置；切不出連續的原文（私用區字元）是 null。 */
  function addSources(node: Item, piece: TracedPiece, from: number, to: number): void {
    let begin = from;
    for (let at = from; at <= to; at++) {
      if (at < to && piece.masked[at] !== '、') continue;
      let a = begin, b = at;
      begin = at + 1;
      while (a < b && /\s/.test(piece.masked[a])) a++;
      while (b > a && /\s/.test(piece.masked[b - 1])) b--;
      const range = piece.range(a, b);
      if (!range) continue;
      fields.sources.push(range.text);
      entries.push(node.text.slice(range.from, range.to) === range.text ? textSpan(node, range.from, range.to) : null);
    }
  }
  function read(node: Item): void {
    let values: string[] | null = null;
    let field: SourceFieldLayout | null = null;
    if (rules.starts(node.text)) {
      // 半形的 `|` 後面接欄位名稱加冒號也是分隔（D-170 第 12 點）；連結裡的不算（`[[筆記|類型：x]]`）。
      const pieces = tracedSplit(node.text, rules.separator);
      for (const piece of pieces) {
        const segment = piece.text;
        const match = /^\s*([^：:]+?)\s*[：:]\s*([\s\S]*?)\s*$/.exec(segment);
        const written = match?.[1] ?? '';
        // 位置看遮罩後的字（§1-2、§3-2）：連結藏成短字，分隔符號與私用區字元都對得回原文。名稱一定在連結前面，所以和 written 相同。
        const masked = /^\s*([^：:]+?)\s*([：:])\s*([\s\S]*?)\s*$/d.exec(piece.masked);
        const at = (from: number, to: number): Span | null => { const range = piece.range(from, to); return range && textSpan(node, range.from, range.to); };
        const group = (index: number): Span | null => { const found = masked?.indices?.[index]; return found ? at(found[0], found[1]) : null; };
        // 粗體把冒號包進去的（`**出處：**p.3`），值前面的 ** 是名稱的。
        const label = rules.bold ? boldLabel(withoutUnseen(written), match?.[2] ?? '') : { key: written, skip: 0 };
        const { key, skip } = label, value = (match?.[2] ?? '').slice(skip);
        if (!(rules.names as readonly string[]).includes(key)) {
          const columns = at(piece.masked.length - piece.masked.trimStart().length, piece.masked.trimEnd().length) ?? undefined;
          report(node, 'unknown-field', '資料中有不認得的欄位，已忽略這一段', 'hint', columns);
          options.unknown?.(node, segment, columns);
          continue;
        }
        const name = masked?.[1] === written ? group(1) : null, colon = masked?.[1] === written ? group(2) : null;
        if (name && colon) fieldColons.push({ field: key as FieldName, name, colon });
        const valueSpan = (): Problem['columns'] => { const found = masked?.indices?.[3]; return (found && at(found[0] + skip, found[1])) ?? undefined; };
        if (key === '出處') {
          const indices = masked?.indices?.[3];
          if (indices) addSources(node, piece, indices[0] + skip, indices[1]);
          if (name && colon) {
            // 值是冒號後面同一行的字，到這一段或這一行結束；那一行沒有字是 null（值寫在子項目，或沒有值）。
            const after = skip ? masked?.indices?.[3]?.[0] ?? piece.masked.length : masked?.indices?.[2]?.[1] ?? piece.masked.length;
            let a = after + skip;
            while (a < piece.masked.length && /[^\S\n]/.test(piece.masked[a])) a++;
            let b = piece.masked.indexOf('\n', a);
            if (b < 0) b = piece.masked.length;
            while (b > a && /\s/.test(piece.masked[b - 1])) b--;
            field = { line: node.line, name, colon, value: at(a, b), joined: pieces.length > 1, continued: node.starts.length > 1, children: [] };
            sourceFields.push(field);
          }
        } else if (key === '備註' || key === '錯題補強') {
          addValues(key === '備註' ? fields.remarks : fields.mistakes, value);
        } else {
          if (seenFields.has(key)) { report(node, 'duplicate-field', '「' + key + '」寫了兩次，使用第一個', 'hint', valueSpan()); continue; }
          seenFields.add(key);
          if (rules.names.includes('份量') && (key === '類型' || key === '重要性')) {
            report(node, 'unknown-field', `格式 2 不用「${key}」了，可以刪掉`, 'hint', valueSpan());
            continue;
          }
          if (key === '份量' && (value === '標準' || value === '完整')) fields.scope = value;
          else if (key === '份量') report(node, 'unknown-field-value', '份量只能寫「標準」或「完整」，沒寫就是必學；這一行先當作沒寫', 'hint', valueSpan());
          if (key === '類型') fields.type = value || null;
          if (key === '重要性') {
            const importance = Object.hasOwn(IMPORTANCE, value) ? IMPORTANCE[value as keyof typeof IMPORTANCE] : null;
            if (importance) fields.importance = importance;
            else report(node, 'unknown-field-value', '重要性的值認不得，先當作中', 'hint', valueSpan());
          }
          if (key === '狀態') {
            if (value === '暫停') fields.paused = true;
            else if (value !== '啟用') {
              fields.statusInvalid = true;
              report(node, 'unknown-field-value', '狀態的值認不得，先當作啟用', 'hint', valueSpan());
            }
          }
        }
      }
      values = fieldChildren(node, pieces.length > 1);
    }
    // 一項一項走，普通的子項目和帶欄位名稱的子項目混著寫時，順序照筆記（D-164 第 5 點）。
    for (const child of node.children) {
      if (values && !rules.starts(child.text)) {
        if (values === fields.sources) {
          // 出處的子項目：整項是一段，照頓號切；欄位那一項沒有 ｜，所以只有一個出處欄位（fieldChildren）。
          const [whole] = tracedSplit(child.text, /(?!)/);
          addSources(child, whole, 0, whole.masked.length);
          field?.children.push(child.line);
          // 子項目有接續行，和那一欄有接續行一樣（L2 第二輪 R13：寫回不寫進接續行，§8）。
          if (field && child.starts.length > 1) field.continued = true;
        } else addValues(values, child.text);
      }
      read(child);
    }
  }
  /** 頓號分隔的值，照順序加進去，重複的只留第一個（備註、錯題補強；出處用 addSources，讀完才去重，D-170 第 6 點）。 */
  function addValues(destination: string[], text: string): void {
    for (const entry of splitOutsideLinks(text, /、/).map(v => v.trim()).filter(Boolean)) if (!destination.includes(entry)) destination.push(entry);
  }
  /**
   * 資料欄位分行（§9-4、D-164 第 4 點）：出處、備註、錯題補強底下的子項目和寫在同一行相同，回傳要加到哪裡；開頭是欄位名稱的子項目是別的欄位（read 的遞迴）。
   * 其他欄位帶子項目、同一行有｜又帶子項目、子項目底下還有子項目：忽略並提示，不默默不見。一個欄位提示一次。
   */
  function fieldChildren(node: Item, joined: boolean): string[] | null {
    const values = node.children.filter(child => !rules.starts(child.text));
    if (!values.length) return null;
    const written = /^\s*([^：:]+?)\s*[：:]/.exec(node.text)?.[1] ?? '';
    const key = rules.bold ? boldLabel(withoutUnseen(written), '').key : written;
    const destination = key === '出處' ? fields.sources : key === '備註' ? fields.remarks : key === '錯題補強' ? fields.mistakes : null;
    if (joined || !destination) {
      report(values[0], 'field-children', joined ? '同一行有「｜」的資料，底下的子項目已忽略' : '「' + key + '」底下的子項目已忽略；這個欄位寫在同一行');
      return null;
    }
    const deeper = values.find(child => child.children.some(each => !rules.starts(each.text)));
    if (deeper) report(deeper, 'field-children', '「' + key + '」的子項目底下再分層的部分已忽略');
    return destination;
  }
  return {
    read,
    layout(props, end) {
      // 段的位置是在那一項原文裡的位置：那一項切不出原文時，它的段也沒有位置。
      const parts = readSourceParts(fields.sources, props).map(part => entries[part.entry] ? part : { ...part, from: null, to: null });
      return { fields: sourceFields, entries, parts, fieldColons, end };
    },
  };
}

/** 加粗的名稱去掉記號：`**出處**`，或把冒號一起包進去的 `**出處` 加值前面的 `**`（skip 是值前面要跳過幾個字）。 */
function boldLabel(written: string, value: string): { key: string; skip: number } {
  const closed = /^\*\*([^*]+)\*\*$/.exec(written);
  if (closed) return { key: closed[1].trim(), skip: 0 };
  const open = /^\*\*([^*]+)$/.exec(written);
  return open ? { key: open[1].trim(), skip: /^\*\*\s*/.exec(value)?.[0].length ?? 0 } : { key: written, skip: 0 };
}
