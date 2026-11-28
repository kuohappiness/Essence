import test from 'node:test';
import assert from 'node:assert/strict';
import { check, EXISTING_WHY, planExisting } from '../src/core/ai/index.ts';
import type { ExistingInput } from '../src/core/ai/index.ts';
import { parseDeck } from '../src/core/deck/index.ts';
import { kindSingle } from './helpers/kinds.ts';

// 一列好幾個答案的 AI 草稿檢查（tasks/matching-many.md §7）：選項頭尾是分號、一題的答案是全部的選項、題目寫出其中一個答案，
// 草稿算錯誤；加進已有的目標在和筆記合起來之後再擋一次。預期值手算（行號從 1 算）。
type Found = [level: string, line: number, code: string];
const CODES = ['options-invalid', 'single-all-answers', 'single-leak'];
const found = (text: string): Found[] => check(text, { subject: '社會' }).issues
  .filter(each => CODES.includes(each.code))
  .map(each => [each.level, each.line, each.code]);
const OPTIONS = '    - 選項：牛舌餅;;鴨賞;;芋頭;;鳳眼糕;;三星蔥';
/** 一份稿：小標題（第 1 行）、名稱（第 3 行）、出處（第 4 行）、題目（第 5 行）、選項行（第 6 行）、第二個目標從第 7 行起。 */
const draft = (question: string, options = OPTIONS, ...rest: string[]): string =>
  ['## 家鄉的特產', '', '- 能說出鹿港的名產', '    - 出處：p.42', question, options, ...rest].join('\n') + '\n';
const OTHER = ['- 能說出大甲的名產', '    - 出處：p.43', '    - 大甲的名產有哪些？ :: 芋頭', OPTIONS];

void test('照規則寫的：一組裡大部分一個、只有一列好幾個，照認、沒有發現', () => {
  const text = draft('    - 鹿港的名產有哪些？ :: 牛舌餅;;鳳眼糕', OPTIONS, ...OTHER);
  assert.deepEqual(found(text), []);
  assert.deepEqual(parseDeck(text.slice(text.indexOf('- 能說出'))).targets.map(target => kindSingle(target)?.many), [true, true]);
});

void test('options-invalid（錯誤）：選項的頭尾是分號；本文、候選框都擋', () => {
  assert.deepEqual(found(draft('    - 鹿港的名產有哪些？ :: 牛舌餅', '    - 選項：牛舌餅;;鴨賞;;芋頭；')), [['錯誤', 6, 'options-invalid']]);
  const candidate = draft('    - 鹿港的名產有哪些？ :: 牛舌餅', OPTIONS) + ['', '> [!note]- 候選卡片', '> - 能說出大甲的名產', '>     - 理由：x', '>     - 出處：p.43', '>     - 大甲的名產有哪些？ :: 芋頭', '>     - 選項：;芋頭;;鴨賞;;牛舌餅', ''].join('\n');
  assert.deepEqual(found(candidate), [['錯誤', 13, 'options-invalid']]);
  // 加進已有的框：選項行在第 12 行。
  const existing = draft('    - 鹿港的名產有哪些？ :: 牛舌餅', OPTIONS) + ['', '> [!note] 加進已有的學習目標', '> - q8z3ka 能說出大甲的名產', '>     - 出處：p.43', '>     - 大甲的名產有哪些？ :: 芋頭', '>     - 選項：**芋頭;**;;鴨賞;;牛舌餅', ''].join('\n');
  assert.deepEqual(found(existing), [['錯誤', 12, 'options-invalid']]);
});

void test('single-all-answers（錯誤）：一題的答案是全部的選項；照比對鍵（粗體、全半形）；少一個就不算', () => {
  assert.deepEqual(found(draft('    - 鹿港的名產有哪些？ :: 牛舌餅;;鴨賞;;芋頭;;鳳眼糕;;三星蔥')), [['錯誤', 5, 'single-all-answers']]);
  assert.deepEqual(found(draft('    - 鹿港的名產有哪些？ :: 三星蔥;;**鴨賞**;;芋頭；；鳳眼糕;;牛舌餅')), [['錯誤', 5, 'single-all-answers']]);
  assert.deepEqual(found(draft('    - 鹿港的名產有哪些？ :: 牛舌餅;;鴨賞;;芋頭;;鳳眼糕')), []);
  // 候選框也擋：框從第 8 行起，題目在第 12 行。
  const candidate = draft('    - 鹿港的名產有哪些？ :: 牛舌餅') + ['', '> [!note]- 候選卡片', '> - 能說出大甲的名產', '>     - 理由：x', '>     - 出處：p.43', '>     - 大甲的名產有哪些？ :: 芋頭;;鴨賞;;牛舌餅', '>     - 選項：芋頭;;鴨賞;;牛舌餅', ''].join('\n');
  assert.deepEqual(found(candidate), [['錯誤', 12, 'single-all-answers']]);
});

void test('single-leak（錯誤）：題目寫出好幾個答案的其中一個；一個字的答案、只寫在註解裡的不算', () => {
  assert.deepEqual(found(draft('    - 鹿港除了鳳眼糕，名產還有哪些？ :: 牛舌餅;;鳳眼糕')), [['錯誤', 5, 'single-leak']]);
  assert.deepEqual(found(draft('    - 鹿港除了**鳳眼糕**，名產還有哪些？ :: 牛舌餅;;鳳眼糕')), [['錯誤', 5, 'single-leak']]);
  assert.deepEqual(found(draft('    - 鹿港的名產有哪些？ %%鳳眼糕%% :: 牛舌餅;;鳳眼糕')), []);
  // 寫到別的選項不算（洩漏只算這一題自己的答案）。
  assert.deepEqual(found(draft('    - 鹿港沒有三星蔥，名產有哪些？ :: 牛舌餅;;鳳眼糕')), []);
  // 候選框也擋：題目在第 12 行。
  const candidate = draft('    - 鹿港的名產有哪些？ :: 牛舌餅') + ['', '> [!note]- 候選卡片', '> - 能說出大甲的名產', '>     - 理由：x', '>     - 出處：p.43', '>     - 大甲除了芋頭還有哪些名產？ :: 芋頭;;鴨賞', '>     - 選項：芋頭;;鴨賞;;牛舌餅', ''].join('\n');
  assert.deepEqual(found(candidate), [['錯誤', 12, 'single-leak']]);
  // 一個字的答案常是別的詞的一部分：不算。
  assert.deepEqual(found(draft('    - 這裡的米和茶，哪個是名產？ :: 米;;茶', '    - 選項：米;;茶;;鹽;;糖')), []);
});

// ── 加進已有的學習目標（R8）：草稿看不到筆記裡的選項行，和筆記合起來之後查。 ──
const SRC = 'Essence Cards/學業/四下/社會/2-2.md';
const DEST = 'Essence Cards/學業/四下/社會/2-1.md';
const head = (unit: string): string => `---\n年級學期: 四下\n科目: 社會\n單元: "${unit}"\n---\n`;
const srcProps = parseDeck(head('2-1 家鄉')).props;
const NOTE_OPTIONS = '    - 選項：甲地;;乙地;;丙地';
const Q1 = '    - 米的產地在哪裡？ :: 甲地';
const dest = (...body: string[]): string => head('2-1 家鄉') + ['- 能說出米的產地 ^q8z3ka', '    - 出處：p.42', ...body].join('\n') + '\n';
const item = (...body: string[]): string => ['- [[四下社會 2-1#^q8z3ka|能說出米的產地]]', ...body].join('\n');
const input = (original: string, text: string): ExistingInput => ({ original, id: 'q8z3ka', source: { path: SRC, props: srcProps }, dest: { path: DEST, text }, version: '0.5.0' });
const plan = (original: string, text: string) => planExisting(input(original, text));

void test('加進已有（筆記有選項行 甲地;;乙地;;丙地）：加的題答案三個全選、題幹寫出其中一個答案，各擋一次', () => {
  const before = dest(Q1, NOTE_OPTIONS);
  assert.deepEqual(plan(item('    - 茶的產地在哪裡？ :: 甲地;;乙地;;丙地'), before), { kind: 'leave', why: EXISTING_WHY.singleAllAnswers });
  assert.deepEqual(plan(item('    - 除了甲地，米還產在哪裡？ :: 甲地;;乙地'), before), { kind: 'leave', why: EXISTING_WHY.singleLeak });
  // 照規則寫的：照常加。
  const ok = plan(item('    - 茶的產地在哪裡？ :: 甲地;;乙地'), before);
  assert.ok(ok.kind === 'plan' && ok.text !== null);
  assert.deepEqual(kindSingle(parseDeck(ok.text).targets[0])?.answers, [[0], [0, 1]]);
});

void test('加進已有：只補選項行、把舊題變成點選的，舊題的答案是全部的選項也擋', () => {
  assert.deepEqual(plan(item(NOTE_OPTIONS), dest('    - 米的產地在哪裡？ :: 甲地;;乙地;;丙地')), { kind: 'leave', why: EXISTING_WHY.singleAllAnswers });
});

void test('加進已有：AI 加的選項行頭尾是分號，加完認不成點選，不寫', () => {
  assert.deepEqual(plan(item('    - 選項：甲地;;乙地;;丙地；'), dest(Q1)), { kind: 'leave', why: EXISTING_WHY.singleLost });
});

void test('加進已有：給一組的一個目標加第一題答案好幾個的，整組跟著變成一列好幾個，照常加（verify 不比別的目標的 many）', () => {
  const two = (...body: string[]): string => head('2-1 家鄉') + [
    '- 能說出鹿港的名產 ^q8z3ka', '    - 出處：p.42', '    - 鹿港的名產是什麼？ :: A', ...body, '    - 選項：A;;B;;C',
    '- 能說出大甲的名產 ^dajab2', '    - 出處：p.43', '    - 大甲的名產是什麼？ :: C', '    - 選項：A;;B;;C',
  ].join('\n') + '\n';
  const before = two();
  assert.deepEqual(parseDeck(before).targets.map(target => kindSingle(target)?.many), [false, false]);
  const added = '    - 鹿港的名產有哪些？ :: A;;B';
  const out = plan(['- [[四下社會 2-1#^q8z3ka|能說出鹿港的名產]]', added].join('\n'), before);
  assert.deepEqual(out, { kind: 'plan', text: two(added) });
  assert.deepEqual(parseDeck(two(added)).targets.map(target => kindSingle(target)?.many), [true, true]);
});
