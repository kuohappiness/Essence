import test from 'node:test';
import assert from 'node:assert/strict';
import { readdir, readFile } from 'node:fs/promises';
import ts from 'typescript';
import { compareKey, plainOr, stripEmphasis, visibleText, withoutComments } from '../src/core/deck/index.ts';

// 去格式一處（tasks/question-type-modules.md §3-5）：src/core/deck/visible.ts 開頭的兩張規格表，每一格至少一個例子；
// 預期值照規格表手寫，是合併前各處的寫法（§3-3 的差分量過新舊逐字相同）。

const Z = '\0';
/** 同一個結果寫 n 次（好幾欄一樣時）。 */
const times = (n: number, text: string): string[] => Array.from({ length: n }, () => text);
type Use = 'blanks' | 'starts' | 'speech' | 'paired' | 'marks' | 'bold' | 'typed' | 'block' | 'wrapped';
const USES: readonly Use[] = ['blanks', 'starts', 'speech', 'paired', 'marks', 'bold', 'typed', 'block', 'wrapped'];
const apply = (use: Use, text: string): string =>
  use === 'blanks' || use === 'starts' || use === 'speech' ? visibleText(text, use) : stripEmphasis(text, use);

/** 規格表一：寫法、例子、每一欄的結果（順序同 USES）。 */
const TABLE_ONE: [string, string, readonly string[]][] = [
  ['粗體（成對）', 'a**粗**b', ['a**粗**b', 'a粗b', 'a粗b', 'a粗b', 'a粗b', 'a粗b', 'a粗b', 'a粗b', 'a**粗**b']],
  ['粗體（不成對）', 'a**粗', ['a**粗', 'a粗', 'a粗', 'a**粗', 'a粗', 'a粗', 'a粗', 'a**粗', 'a**粗']],
  ['粗體（整段）', '**粗**', ['**粗**', '粗', '粗', '粗', '粗', '粗', '粗', '粗', '粗']],
  ['斜體 *', 'a*斜*b', ['a*斜*b', 'a*斜*b', 'a斜b', 'a*斜*b', 'a*斜*b', 'a*斜*b', 'a斜b', 'a斜b', 'a*斜*b']],
  ['斜體 _（前後是空白）', 'a _斜_ b', ['a _斜_ b', 'a _斜_ b', 'a _斜_ b', 'a _斜_ b', 'a _斜_ b', 'a _斜_ b', 'a 斜 b', 'a 斜 b', 'a _斜_ b']],
  ['斜體 _（前面接字）', 'a_斜_ b', ['a_斜_ b', 'a_斜_ b', 'a_斜_ b', 'a_斜_ b', 'a_斜_ b', 'a_斜_ b', 'a斜 b', 'a_斜_ b', 'a_斜_ b']],
  ['斜體 _（後面接字）', 'a _斜_b', ['a _斜_b', 'a _斜_b', 'a _斜_b', 'a _斜_b', 'a _斜_b', 'a _斜_b', 'a 斜b', 'a _斜_b', 'a _斜_b']],
  ['粗體 __', 'a__粗__b', ['a__粗__b', 'a粗b', 'a粗b', 'a__粗__b', 'a__粗__b', 'a__粗__b', 'a粗b', 'a粗b', 'a__粗__b']],
  ['螢光筆', 'a==亮==b', ['a==亮==b', 'a亮b', 'a亮b', 'a亮b', 'a亮b', 'a==亮==b', 'a亮b', 'a==亮==b', 'a==亮==b']],
  ['刪除線', 'a~~刪~~b', times(9, 'a~~刪~~b')],
  ['行內程式碼', 'a`碼`b', ['a' + Z.repeat(3) + 'b', 'a碼b', 'a碼b', 'a`碼`b', 'a`碼`b', 'a`碼`b', 'a`碼`b', 'a`碼`b', 'a`碼`b']],
  ['公式', 'a$x$b', ['a' + Z.repeat(3) + 'b', ...times(8, 'a$x$b')]],
  ['連結（有顯示的字）', 'a[[頁|字]]b', [`a${Z}字${Z}b`, 'a字b', 'a字b', ...times(6, 'a[[頁|字]]b')]],
  ['連結（只有頁名）', 'a[[頁]]b', ['a[[頁]]b', 'a頁b', 'a頁b', ...times(6, 'a[[頁]]b')]],
  ['Markdown 連結', 'a[字](網址)b', [`a${Z}字${Z}b`, 'a字b', ...times(7, 'a[字](網址)b')]],
  ['嵌入', 'a![[圖]]b', [`a${Z}b`, 'a圖b', 'a b', ...times(6, 'a![[圖]]b')]],
  ['圖片', 'a![說明](圖)b', [`a${Z}b`, 'a說明b', ...times(7, 'a![說明](圖)b')]],
  ['HTML 標籤', 'a<b>字</b>b', [`a${Z}字${Z}b`, ...times(8, 'a<b>字</b>b')]],
  ['註解', 'a%%註%%b', ['ab', ...times(8, 'a%%註%%b')]],
  ['跳脫', 'a\\*b', ['a\\*b', 'a\\*b', 'a\\b', 'a\\*b', 'a\\*b', 'a\\*b', 'a\\b', 'a\\*b', 'a\\*b']],
  ['字元參照', 'a&#65343;&amp;b', times(9, 'a&#65343;&amp;b')],
  ['看不見的格式字元', 'a​b', times(9, 'a​b')],
  ['全形的記號', 'a＊＊粗＊＊＝＝亮＝＝b', times(9, 'a＊＊粗＊＊＝＝亮＝＝b')],
];

void test('規格表一：每一種寫法在每一種用法的結果', () => {
  for (const [name, text, expected] of TABLE_ONE) {
    assert.equal(expected.length, USES.length, name);
    USES.forEach((use, i) => assert.equal(apply(use, text), expected[i], `${name}｜${use}`));
  }
});

type Kind = 'block' | 'sentence' | 'couplet' | 'extras';
const KINDS: readonly Kind[] = ['block', 'sentence', 'couplet', 'extras'];
/** 規格表二：寫法、例子、四種 plainOr 的結果（null 是不收）。 */
const TABLE_TWO: [string, string, readonly (string | null)[]][] = [
  ['成對的 **', 'a**粗**b', ['a粗b', 'a粗b', null, 'ab']],
  ['** 頭尾是空白', 'a** 粗**b', ['a 粗b', 'a 粗b', null, null]],
  ['成對的 *', 'a*斜*b', ['a斜b', null, null, 'ab']],
  ['成對的 _', 'a _斜_ b', ['a 斜 b', null, null, null]],
  ['成對的 __', 'a__粗__b', ['a粗b', null, null, null]],
  ['_ 前面接字', 'snake_case_ x', [null, null, null, null]],
  ['成對的 ==', 'a==亮==b', ['a==亮==b', 'a亮b', 'a亮b', 'ab']],
  ['不成對的 ==', 'a==b', ['a==b', 'a==b', 'ab', null]],
  ['~~', 'a~~刪~~b', [null, null, null, 'ab']],
  ['行內程式碼', 'a`碼`b', [null, null, null, 'ab']],
  ['公式', 'a$x$b', [null, null, null, 'a$x$b']],
  ['連結', 'a[[頁|字]]b', [null, null, null, 'a[[頁|字]]b']],
  ['HTML', 'a<b>字</b>b', [null, null, null, 'a<b>字</b>b']],
  ['% 註解', 'a%%註%%b', ['a%%註%%b', null, null, 'a%%註%%b']],
  ['跳脫', 'a\\b', [null, null, null, 'a\\b']],
  ['字元參照', 'a&amp;b', [null, null, null, 'a&amp;b']],
  ['|', 'a|b', [null, 'a|b', null, 'a|b']],
  ['#', 'a#b', ['a#b', null, 'a#b', 'a#b']],
  ['^', 'a^b', ['a^b', null, null, 'a^b']],
  ['看不見的格式字元', 'a​b', ['a​b', null, 'a​b', 'a​b']],
  ['全形的記號', 'a＊＊粗＊＊b', ['a＊＊粗＊＊b', 'a＊＊粗＊＊b', 'a＊＊粗＊＊b', 'a＊＊粗＊＊b']],
];

void test('規格表二：只收純文字的四種用法', () => {
  for (const [name, text, expected] of TABLE_TWO) KINDS.forEach((kind, i) => assert.equal(plainOr(text, kind), expected[i], `${name}｜${kind}`));
});

void test('compareKey：成對的記號、全半形、空白、大小寫；unpaired 連不成對的也拿；全形的記號先拿後折', () => {
  assert.equal(compareKey('  **Go**  ＡＢ　c '), 'go ab c');
  assert.equal(compareKey('Ｇｏ ==to=='), 'go to');
  assert.equal(compareKey('**go'), '**go');
  assert.equal(compareKey('**go', { unpaired: true }), 'go');
  assert.equal(compareKey('==a'), '==a');
  assert.equal(compareKey('==a', { unpaired: true }), 'a');
  assert.equal(compareKey('＊＊粗＊＊'), '**粗**');
});

// C 的 L2 第一輪 F1：改壞其中一行、其他測試照樣全過的地方，各釘一個字面的例子（預期值是審查者分別載入現在與改壞的版本算的）。
void test('compareKey 的邊界：先拿 ** 再拿 ==、** 裡可以有單一的 *、不換行空白與換行都算空白', () => {
  assert.equal(compareKey('**==**a=='), 'a');
  assert.equal(compareKey('**a*b**'), 'a*b');
  assert.equal(compareKey('ice\u00a0cream'), 'ice cream');
  assert.equal(compareKey('ice\ncream'), 'ice cream');
});

void test('其他用法的邊界：整個字的粗體只看頭尾、註解與嵌入跨不跨行、詞塊與補充只收純文字', () => {
  assert.equal(stripEmphasis('塞**外**', 'wrapped'), '塞**外**');
  assert.equal(withoutComments('甲%%註\n解%%乙'), '甲乙');
  assert.equal(plainOr('2*3', 'block'), null);
  assert.equal(plainOr('1_st_ x', 'block'), null);
  assert.equal(visibleText('![[＿\n＿]]', 'blanks'), '![[＿\n＿]]', '嵌入不跨行：兩格照算');
  assert.equal(visibleText('%%＿\n%%', 'blanks'), '', '註解跨行：沒有格');
  assert.equal(visibleText('![[a\nb]] go', 'speech'), '  go');
  assert.equal(plainOr('**She left. **', 'extras'), null, '結尾是空白的不是成對的粗體');
});

void test('回歸：多音字 L2 四輪的例子（多音字句只收純文字、同一句的鍵）', () => {
  // 第一輪 1：粗體的字照樣是多音字句；第一輪 3、第二輪：註解、連結、HTML 不收。第三輪：斜體、HTML 屬性、連結不收。
  assert.equal(plainOr('他**長**（＿＿）得比哥哥高。', 'sentence'), '他長（＿＿）得比哥哥高。');
  for (const text of ['他＿得比哥哥高。%% 長（＿＿） %%', '他[[x|長]]（＿＿）得比哥哥高。', '他<span>長</span>（＿＿）得比哥哥高。', '他行（＿＿）走得*很快*。',
    '他行（＿＿）<br title="<">走得很快。', '[行（＿＿）](https://example.com)', '他長（＿＿）得比哥哥高。​']) assert.equal(plainOr(text, 'sentence'), null, text);
  // 第四輪 2：清單的記號由多音字自己看（polyphone.ts 的 BLOCK_START），這裡照字元收。
  assert.equal(plainOr('1.     這條路很長（＿＿）。', 'sentence'), '1.     這條路很長（＿＿）。');
  const stem = (text: string): string => compareKey(text, { stem: true });
  // 第四輪 1：只差 Unicode 編碼的是同一句；第二輪 1：註解、底線數不同也是同一句；康熙部首照 NFKC。
  assert.equal(stem('例 café，同學說他長（＿＿）得比哥哥高。'), stem('例 café，同學說他長（＿＿）得比哥哥高。'));
  assert.equal(stem('這條路很長（＿＿）。%% 家長備註 %%'), '這條路很長(_)。');
  assert.equal(stem('這條路很長（＿＿＿）。'), '這條路很長(_)。');
  assert.equal(stem('這條路很長（＿）。'), '這條路很長(_)。');
  assert.equal(stem('他⼭（＿＿）'), '他山(_)');
  assert.equal(stem('他長（＿＿）得比**哥哥**高。'), '他長(_)得比哥哥高。');
  // 第四輪 4：大小寫、全半形、全形空格不同算同一句（照 compareKey，整個目標照翻面出，任務說明記為接受）。
  assert.equal(stem('他長（＿＿）得比哥哥高。Do'), stem('他長（＿＿）得比哥哥高。do'));
  assert.equal(stem('他長（＿＿）得比哥哥高。！'), '他長(_)得比哥哥高。!');
  assert.equal(stem('他長（＿＿）得比哥哥高。甲　乙'), '他長(_)得比哥哥高。甲 乙');
});

void test('回歸：英文打字與排序 L2 R6 的例子（詞塊只收純文字、句首看得到的字）', () => {
  const block = (text: string): string | null => plainOr(text, 'block');
  // R6：成對的粗體、斜體拿掉；R6 修正引入：A_B、字元參照、連結、程式碼、跳脫不收。
  assert.equal(block('**where**'), 'where');
  assert.equal(block('**the**'), 'the');
  assert.equal(block('_where_'), 'where');
  assert.equal(block('__he__'), 'he');
  assert.equal(block('*did*'), 'did');
  assert.equal(block('AB'), 'AB');
  for (const text of ['A_B', 'R&amp;D', '[turn](turn.md)', '`go`', 'A\\*B']) assert.equal(block(text), null, text);
  // 延續 R6（第 3 代）：兩個字面星號之間只有空白時照強調拿掉（已知限制，L2 接受：英文預設詞塊只寫純文字）。
  assert.equal(block('A* *B'), 'A B');
  // 句首（L2 第二輪）：連結與嵌入換成顯示的字，反引號拿掉；註解照原文（§3〈可以不一樣〉沒有採用，照合併前）。
  assert.equal(visibleText('[[頁|He said]]: ', 'starts'), 'He said: ');
  assert.equal(visibleText('![[圖一]] ', 'starts'), '圖一 ');
  assert.equal(visibleText('`中文` ', 'starts'), '中文 ');
  assert.equal(visibleText('我不知道。%%註%% ', 'starts'), '我不知道。%%註%% ');
});

// 拿掉 Markdown 記號的 regex 只在 visible.ts（§3-5，code-quality 原則 1）：掃 src/ 裡每一個 .replace、.replaceAll，
// 第一個參數（regex、字串，或同一檔裡的 regex 常數）含強調、註解、連結、程式碼的記號，就要在下面的允許清單裡。
// 已知看不到的寫法（C 的 L2 第一輪 F2，記成限制）：字元類別（`[*_]`）、量詞（`={2}`）、單一底線的成對、單一字元的字串、樣板字串、
// split().join()、new RegExp、物件裡或別檔匯入的 regex；允許清單照檔名加 pattern 裡的一段字比，同一檔再寫一個同樣的 pattern 也會過。
const MARKUP = /\\\*|==|__|%%|\\\[|~~|`|^\*\*$/;
const ALLOWED: readonly { file: string; has: string; why: string }[] = [
  { file: 'core/ai/check.ts', has: '`[^`]*`|\\$\\$', why: '遮住程式碼與公式、長度不變（找粗體與填空的位置）' },
  { file: 'core/ai/check.ts', has: '==[^=\\n]*==', why: 'AI 草稿的填空換成［＿］（題目的樣子，不是去格式）' },
  { file: 'core/ai/prompt.ts', has: '!\\[\\[', why: '送給 AI 的第一題，圖換成［圖］' },
  { file: 'core/ai/deepen-snapshot.ts', has: '\\[\\[([^\\]|#]+)', why: '搬檔後把連結換成新位置' },
  { file: 'core/ai/reply.ts', has: '\\[cite', why: 'AI 回覆的引用標記' },
  { file: 'core/catalog/scope.ts', has: '(?:\\[[ xX]\\] )?', why: '清單符號與核取方塊（找範圍的標題）' },
  { file: 'core/catalog/source-guess.ts', has: '^\\[\\[|\\]\\]$', why: '寫回筆記連結的外框' },
  { file: 'core/deck/format2/keys.ts', has: '\\*\\*([^]+?)\\*\\*', why: '選項變成紀錄的鍵，凍結（syntax §12-3），不能跟著 visible.ts 改' },
  { file: 'core/deck/format2/lines.ts', has: '%%[^]*?%%', why: '選項切開後會變成鍵，同上；另一處是遮成 \\0、長度不變（找分號與冒號的位置）' },
  { file: 'core/deck/format2/read.ts', has: '\\[\\[[^\\]\\n]*\\]\\]', why: '遮住連結、長度不變（找 ｜ 的位置）' },
  { file: 'core/deck/kinds/order.ts', has: '%%[^]*?%%', why: '另一種排法：註解遮成 \\0、長度不變（找行首的位置）' },
  { file: 'core/deck/markdown.ts', has: '\\[\\[[^\\]\\n]*\\]\\]|', why: '遮住連結、長度不變（找名稱的 ID）' },
  { file: 'dev/compare.ts', has: '(`+)[\\s\\S]*?\\1', why: '開發命令找像題目的行：先拿掉行內程式碼' },
  { file: 'obsidian/intro-run.ts', has: '\\[\\[[^\\]|]*\\|', why: '通知裡的項目名稱（不是卡片上的字）' },
  { file: 'obsidian/intro-run.ts', has: '\\[\\[([^\\]]*)\\]\\]', why: '同上' },
  { file: 'ui/sources.ts', has: '^\\[\\[|\\]\\]$', why: '出處連結的路徑' },
];

void test('拿掉 Markdown 記號的 regex 只在 visible.ts，其他的在允許清單', async () => {
  const root = new URL('../src/', import.meta.url);
  const paths = (await readdir(root, { recursive: true })).map(path => path.replaceAll('\\', '/')).filter(path => /\.tsx?$/.test(path) && path !== 'core/deck/visible.ts');
  const found: string[] = [];
  const used = new Set<number>();
  for (const path of paths) {
    const source = ts.createSourceFile(path, await readFile(new URL(path, root), 'utf8'), ts.ScriptTarget.Latest, true);
    const constants = new Map<string, string>();
    const collect = (node: ts.Node): void => {
      if (ts.isVariableDeclaration(node) && ts.isIdentifier(node.name) && node.initializer && ts.isRegularExpressionLiteral(node.initializer)) constants.set(node.name.text, node.initializer.text);
      ts.forEachChild(node, collect);
    };
    collect(source);
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && /^replace(All)?$/.test(node.expression.name.text) && node.arguments.length) {
        const first = node.arguments[0];
        const pattern = ts.isRegularExpressionLiteral(first) ? first.text : ts.isStringLiteral(first) ? first.text : ts.isIdentifier(first) ? constants.get(first.text) : undefined;
        if (pattern !== undefined && MARKUP.test(pattern)) {
          const at = ALLOWED.findIndex(each => each.file === path && pattern.includes(each.has));
          if (at < 0) found.push(`${path}:${String(source.getLineAndCharacterOfPosition(node.getStart()).line + 1)} ${pattern}`);
          else used.add(at);
        }
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  assert.deepEqual(found, [], '去格式改用 core/deck/visible.ts；用途不同的加進允許清單並寫原因');
  assert.deepEqual(ALLOWED.filter((_, i) => !used.has(i)).map(each => each.file + ' ' + each.has), [], '允許清單裡沒用到的拿掉');
});
