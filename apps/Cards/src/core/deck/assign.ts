import { expandTabs, linesOf, listTree, nameIds, questionSyntax, removeMiddle, TRAILING_ID } from './markdown.ts';
import { parseDeck, readProperties } from './parse.ts';
import type { AssignOptions, AssignResult, Deck } from './types.ts';

const alphabet = 'abcdefghjkmnpqrstuvwxyz23456789';
const letters = alphabet.replace(/\d/g, '');

/**
 * D-135：有題目的明確目標底下第一層的項目，清單符號比目標的內容欄多 4 欄以上（Obsidian 當成目標那一行的接續文字）時，
 * 改回一層，底下的行跟著移同樣的欄數，照原本的縮排字元寫。改完任何知識點的解析結果不同就不改（題目、指紋與 ID 必須相同）。
 */
function fixIndent(text: string, deck: Deck, skip: ReadonlySet<number> | undefined): string {
  const lines = linesOf(text);
  const roots = new Map(listTree(lines, readProperties(lines).start).map(root => [root.line, root]));
  const output = lines.map(line => line.raw);
  let changed = false;
  for (const point of deck.points) {
    if (point.implicit || point.idCandidates || skip?.has(point.line)) continue;
    const root = roots.get(point.line);
    if (!root) continue;
    // 有正常縮排的兄弟項目時對齊它，後面的題目才不會變成改過那一項的子項目。
    const normal = root.children.find(child => child.indent - root.contentColumn < 4);
    for (const child of root.children) {
      if (child.indent - root.contentColumn < 4) continue;
      const tabs = /^[ \t]*/.exec(lines[child.line].raw)![0].includes('\t');
      const column = normal ? normal.indent : tabs ? Math.ceil(root.contentColumn / 4) * 4 : root.contentColumn;
      const shift = child.indent - column;
      for (let i = child.line; i < child.end; i++) {
        const raw = output[i];
        if (!raw.trim()) continue;
        const indent = /^[ \t]*/.exec(raw)![0];
        const width = Math.max(0, expandTabs(indent).length - shift);
        output[i] = (indent.includes('\t') ? '\t'.repeat(Math.floor(width / 4)) + ' '.repeat(width % 4) : ' '.repeat(width)) + raw.slice(indent.length);
        changed = true;
      }
    }
  }
  if (!changed) return text;
  const fixed = output.map((raw, i) => raw + lines[i].eol).join('');
  return JSON.stringify(parseDeck(fixed).points) === JSON.stringify(deck.points) ? fixed : text;
}

/**
 * 新的 ID（6 個字元，D-115）：抽到用過的就依字母表順序找下一個，固定 random 也會終止。
 * letterFirst：第一個字只用字母。考試範圍的識別碼寫在屬性區，像數字的字（`2e2345`）別的工具可能讀成數字或改寫（使用者 2026-11-04）。
 */
export function newId(random: () => number, used: ReadonlySet<string>, options: { letterFirst?: boolean } = {}): string {
  const first = options.letterFirst ? letters : alphabet;
  const charsAt = (position: number): string => position === 0 ? first : alphabet;
  let id = '';
  for (let i = 0; i < 6; i++) {
    const value = random();
    if (!(value >= 0 && value < 1)) throw Error('random 必須回傳 0（含）到 1（不含）');
    const allowed = charsAt(i);
    id += allowed[Math.floor(value * allowed.length)];
  }
  const space = first.length * alphabet.length ** 5;
  for (let attempts = 0; used.has(id); attempts++) {
    if (attempts >= space) throw Error('沒有可用的學習目標 ID');
    const chars = [...id];
    for (let i = 5; i >= 0; i--) {
      const allowed = charsAt(i);
      const next = (allowed.indexOf(chars[i]) + 1) % allowed.length;
      chars[i] = allowed[next];
      if (next) break;
    }
    id = chars.join('');
  }
  return id;
}

/** 一篇的知識點占用的 ID：認得的，加上 ambiguous-id 的候選（D-134）。同一行寫兩次的只算一次；不同知識點重複的照列。 */
export function occupiedIds(deck: Deck): string[] {
  return deck.points.flatMap(point => [...new Set([...point.id === null ? [] : [point.id], ...point.idCandidates ?? []])]);
}

/** 一個知識點補一個 ID，行中的 ID 移回行尾，縮太多的題目改回一層。讀不懂格式的一篇不動；格式 2 看得出是少縮了一層的不補（noId）。 */
export function assignIds(text: string, options: AssignOptions): AssignResult {
  const before = parseDeck(text);
  if (before.props.format === false) return { text, assigned: [] };
  // 縮排改正不增減行，skip 的行號照樣對得上。
  const source = fixIndent(text, before, options.skip);
  const deck = source === text ? before : parseDeck(source);
  const lines = linesOf(source);
  const start = readProperties(lines).start;
  const roots = new Map(listTree(lines, start).map(root => [root.line, root]));
  const existing = lines.flatMap(line => {
    const match = TRAILING_ID.exec(line.raw);
    return match ? [match[1]] : [];
  });
  // 行中被認得的 ID 與 ambiguous-id 的候選也不能配給別的知識點。
  const used = new Set([...options.taken, ...existing, ...occupiedIds(deck)]);
  const random = options.random ?? Math.random;
  function nextId(): string {
    const id = newId(random, used);
    used.add(id);
    return id;
  }
  const assigned: AssignResult['assigned'] = [];
  const output = lines.map(line => ({ ...line }));
  const insertions = new Map<number, { raw: string; eol: string }>();
  // 有使用 Tab 縮排的清單或接續行時，這篇筆記沿用 Tab。
  const unit = lines.some(line => /^[ \t]*\t/.test(line.raw)) ? '\t' : '    ';
  const fallbackEol = lines.find(line => line.eol)?.eol ?? '\n';
  let added = 0, moved = false;
  for (const point of deck.points) {
    // 待處理的不補、不移動。ambiguous-id 不動，等家長選（D-134）。
    if (options.skip?.has(point.line)) continue;
    if (point.idCandidates || point.noId) continue;
    if (point.implicit) {
      const syntax = questionSyntax(point.name);
      if (!point.name || syntax.colon >= 0 || syntax.blanks.length) continue;
    }
    // 已經有 ID 的一律不換：重複的由家長選（D-157），不靠呼叫端記得傳 skip。
    if (point.id) {
      // 歸位：行中的 ID 移回行尾，其他字一字不動。
      const raw = output[point.line].raw;
      const found = nameIds(raw);
      if (found.middle.length) {
        output[point.line].raw = removeMiddle(raw, found.middle) + (found.trailing ? '' : ' ^' + point.id);
        moved = true;
      }
      continue;
    }
    const id = nextId();
    assigned.push({ line: point.line + added, id });
    if (point.implicit) {
      const root = roots.get(point.line)!;
      const indent = lines[point.line].raw.match(/^[ \t]*/)![0];
      // 題目裡像 ID 的字不帶進新的名稱那一行，否則它會變成 ambiguous-id。
      const name = removeMiddle(point.name, nameIds(point.name).middle).trim();
      insertions.set(point.line, { raw: indent + '- ' + name + ' ^' + id, eol: lines[point.line].eol || fallbackEol });
      for (let i = root.line; i < root.end; i++) if (output[i].raw.trim()) output[i].raw = unit + output[i].raw;
      added++;
    } else {
      const raw = removeMiddle(output[point.line].raw, nameIds(output[point.line].raw).middle);
      output[point.line].raw = TRAILING_ID.test(raw) ? raw.replace(/\^[A-Za-z0-9-]+(?=[ \t]*$)/, '^' + id) : raw + ' ^' + id;
    }
  }
  if (!assigned.length && !moved) return { text: source, assigned };
  return { text: output.map((line, index) => {
    const inserted = insertions.get(index);
    return (inserted ? inserted.raw + inserted.eol : '') + line.raw + line.eol;
  }).join(''), assigned };
}
