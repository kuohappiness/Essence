import test from 'node:test';
import assert from 'node:assert/strict';
import { readdirSync, readFileSync } from 'node:fs';
import { linesOf, listTree, parseDeck, readProperties, refsOf, writeNotes } from '../src/core/deck/index.ts';
import type { Item, Note, NoteSection } from '../src/core/deck/index.ts';

// 寫成格式 2 的文字（tasks/english-cards-v2.md PR 3）：規則、規範與測試裡的例子讀進來再寫出去，一個字都不變。

const read = (path: string): string => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n');
/** 讀成一筆一筆；標題與清單以外的字（備註框、句子）不在這裡面。 */
function sectionsOf(body: string): NoteSection[] {
  const lines = linesOf(body), noteOf = ({ text, children }: Item): Note => ({ text, children: children.map(noteOf) });
  const roots = listTree(lines, 0);
  const starts = lines.flatMap(({ raw }, line) => /^## /.test(raw) ? [{ line, heading: raw.slice(3) }] : []);
  const blocks = [{ line: -1, heading: null }, ...starts].map(({ line, heading }, i, all) => ({ heading, notes: roots.filter(root => root.line > line && root.line < (all[i + 1]?.line ?? lines.length)).map(noteOf) }));
  return blocks.filter(({ heading, notes }) => heading !== null || notes.length);
}
/** 只留標題與清單；規範裡有的例子筆與筆之間沒有空行，照寫出來的樣子補上。 */
const listOnly = (body: string): string => body.split('\n').filter(line => /^(?:## |\s*- |\s+\S)/.test(line)).map((line, i) => (i && /^(?:## |- )/.test(line) ? '\n' : '') + line).join('\n') + '\n';
const fences = (text: string): string[] => [...text.matchAll(/^```(?:markdown)?\n([\s\S]*?)^```/gm)].map(match => match[1].replace(/^---\n[\s\S]*?\n---\n/, ''));

void test('四份規則、syntax §12 與第 3 步測試的卡組：讀進來再寫出去，一個字都不變', () => {
  const syntax = read('../docs/syntax.md');
  const rules = ['why.md', 'english.md', 'words.md', 'science-examples.md'].flatMap(file => fences(read('../docs/card-rules/next/v2/' + file)));
  // 第 3 步的測試卡組寫在字串裡，換行是 \n 兩個字。
  const tests = readdirSync(new URL('.', import.meta.url)).filter(file => /^format2-.*\.test\.ts$/.test(file) && file !== 'format2-write.test.ts')
    .flatMap(file => [...read(file).matchAll(/'(- (?:[^'\\\n]|\\n|\\')+)'/g)].map(match => match[1].replaceAll('\\n', '\n').replaceAll("\\'", "'")));
  let entries = 0;
  for (const body of [...fences(syntax.slice(syntax.indexOf('\n## 12. '))), ...rules, ...tests]) {
    if (!/^- /m.test(body)) continue;
    const sections = sectionsOf(body);
    assert.equal(writeNotes(sections), listOnly(body));
    entries += sections.reduce((sum, { notes }) => sum + notes.length, 0);
  }
  assert.ok(entries > 100, String(entries));
});

void test('換行接著寫的照項目縮排；沒有標題的寫在最前面', () => {
  const text = writeNotes([{ heading: null, notes: [{ text: '甲\n乙', children: [{ text: '丙？ :: 丁\n戊' }] }] }, { heading: '枝', notes: [{ text: '己' }] }]);
  assert.equal(text, '- 甲\n  乙\n    - 丙？ :: 丁\n      戊\n\n## 枝\n\n- 己\n');
});

void test('refsOf：最上層的沿用與一筆底下的連結，位置是開頭詞後面那一段；題目、說明與更深的不算', () => {
  const text = '---\n科目: 英文\n格式: 2\n---\n- 沿用：r4j7bw 過去式 ^aaaaaa\n    - 打字：We ==met==.\n- 甲\n    - **要先會**： 乙\n        - 要先會：丙\n    - 為什麼：要先會：丁\n    - 同一個道理：[[檔#^k7m2qa|戊]]\n        - 問？ :: 答\n    - 容易搞混：\n';
  const lines = text.split('\n');
  assert.deepEqual(refsOf(text).map(ref => [ref.line, ref.root, ref.carry, lines[ref.line].slice(ref.from, ref.to), ref.body, ref.id]), [
    [4, 4, true, 'r4j7bw 過去式', 'r4j7bw 過去式', ''], [7, 6, false, '乙', '乙', ''], [10, 6, false, '[[檔#^k7m2qa|戊]]', '[[檔#^k7m2qa|戊]]', 'k7m2qa'], [12, 6, false, '', '', ''],
  ]);
  assert.equal(parseDeck(text).carries?.length, 1);
  assert.equal(readProperties(linesOf(text)).start, 4);
});
