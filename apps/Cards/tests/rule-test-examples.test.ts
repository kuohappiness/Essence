// 比較測試工具的固定驗證集，第一批：課的狀態與例子比對（tasks/rule-test-validation-set.md §2、§3、§6-1）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { compareExamples, exampleSource, examples, guardsOf, hitLine, type ExampleSource } from '../tools/rule-test/examples.ts';
import { openFolder } from '../tools/rule-test/folder.ts';
import { freezeFolder, readLock } from '../tools/rule-test/freeze.ts';
import { lessonOf, lessons, listLessons, markUsed, parseUsage, reserve } from '../tools/rule-test/lessons.ts';
import { APP_ROOT } from '../tools/rule-test/prompts.ts';
import { acceptRubric } from '../tools/rule-test/rubric-chat.ts';

const HEADER = '| 列 | 類別 | 要考的知識或判準 | 頁碼 | 可以接受的等價做法 | 跨單元 |\n|---|---|---|---|---|---|\n';
const rubric = (...rows: [string, string, string?][]): string => HEADER + rows.map(([id, what, same = '']) => `| ${id} | 必備 | ${what} | p.1 | ${same} | |`).join('\n') + '\n';

/** 一個暫存的課庫：每課有 教材.pdf，另外照給的寫評分表、保護字與使用紀錄。 */
function library(lessonsOf: Record<string, { rubric?: string; rubricV2?: string; words?: string; usage?: string }>): string {
  const root = mkdtempSync(join(tmpdir(), 'rule-test-library-'));
  for (const [code, files] of Object.entries(lessonsOf)) {
    const dir = join(root, code);
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, '教材.pdf'), '%PDF-1.4 假的');
    if (files.rubric) writeFileSync(join(dir, '評分表.md'), files.rubric);
    if (files.rubricV2) writeFileSync(join(dir, '評分表 v2.md'), files.rubricV2);
    if (files.words) writeFileSync(join(dir, '保護字.txt'), files.words);
    if (files.usage) writeFileSync(join(dir, '使用紀錄.md'), files.usage);
  }
  return root;
}

const source = (text: string, name = 'rule.md'): ExampleSource => exampleSource(name, `# 規則\n\n<!-- 以下送給 AI -->\n\n${text}\n`);
const run = (lib: string, sources: ExampleSource[], extra: string[] = []) => {
  const { guards, background } = guardsOf(lib, extra);
  return compareExamples(sources, guards, background);
};
const spansOf = (hits: { span: string }[]): string[] => hits.map(hit => hit.span);

void test('使用紀錄：每一種行照開頭認，認不得的與原因裡的 commit 字樣不算；狀態照 §2-3', () => {
  const usage = [
    '- 2026-12-05「U3 比較」批 1 解開，commit 1a2b3c4d（組：現行、三層）',
    '- 2026-11-30 用過：調過三層，commit abcdef1 那一次',
    '- 2026-12-01 預留：留給第三次段考',
    '- 2026-12-02 解除預留：改用別課',
    '- 2026-12-05 人評「b1」切半：這一課 30 張，開發半 15、封存半 15，照目標整組分，分半 0123abcd',
    '- 2026-12-06 人評「b1」匯入：開發半 14 張有評、封存半 13 張有評',
    '- 2026-12-07 人評「b1」開發半讀過，commit 2b3c4d5e，評分說明 89abcdef：改評分說明 v2',
    '- 2026-12-10 人評「b1」封存半讀過（使用者同意），commit 3c4d5e6f，評分說明 89abcdef，評審結果 fedcba98：驗 v2；之後只當回歸',
    '手寫的備註，commit 9999999',
  ].join('\r\n');
  assert.deepEqual(parseUsage(usage), [
    { kind: '解開', commit: '1a2b3c4d' },
    { kind: '用過', reason: '調過三層，commit abcdef1 那一次' },
    { kind: '預留', reason: '留給第三次段考' },
    { kind: '解除預留', reason: '改用別課' },
    { kind: '切半', batch: 'b1', split: '目標整組' },
    { kind: '匯入', batch: 'b1' },
    { kind: '開發半讀過', batch: 'b1', commit: '2b3c4d5e' },
    { kind: '封存半讀過', batch: 'b1', commit: '3c4d5e6f' },
  ]);
  const lib = library({
    A: { usage: '- 2026-12-01 預留：一\n- 2026-12-02 解除預留：二\n- 2026-12-03 預留：三\n' },
    B: { usage: '- 2026-12-01 預留：一\n- 2026-12-02 解除預留：二\n' },
    C: { usage: '- 2026-11-30 用過：調過 commit abc1234\n' },
    D: { usage: '- 2026-12-05 人評「b1」切半：這一課 10 張，開發半 5、封存半 5，照課分，分半 0123abcd\n' },
    E: { usage: usage },
    F: {},
  });
  const [a, b, c, d, e, f] = ['A', 'B', 'C', 'D', 'E', 'F'].map(code => lessonOf(lib, code));
  assert.deepEqual([a.state, b.state, c.state, d.state, e.state, f.state], ['預留', '沒用過', '用過', '沒用過', '用過', '沒用過']);
  assert.deepEqual([c.commits, c.marked], [[], ['調過 commit abc1234']]);
  assert.deepEqual(e.commits, ['1a2b3c4d', '2b3c4d5e', '3c4d5e6f']);
  assert.deepEqual([d.batches, e.batches], [[{ name: 'b1', split: '課', sealed: true }], [{ name: 'b1', split: '目標整組', sealed: false }]]);
});

void test('什麼算一課：有 教材.pdf 的資料夾；_ 開頭與沒有教材的不算；評分表的每一版都列', () => {
  const lib = library({ L1: { rubric: rubric(['R1', '甲']), rubricV2: rubric(['R1', '乙']) }, L2: {} });
  mkdirSync(join(lib, '_人評批', 'b1'), { recursive: true });
  mkdirSync(join(lib, '沒有教材'));
  assert.deepEqual(listLessons(lib).map(lesson => [lesson.code, lesson.rubrics]), [['L1', ['評分表 v2.md', '評分表.md']], ['L2', []]]);
});

void test('reserve、mark-used、lessons：只往後加行；用過的課不能預留；原因空白停下；課庫在 repo 裡停下', () => {
  const lib = library({ A: {}, B: { usage: '- 2026-12-05「x」批 1 解開，commit 1a2b3c4d（組：甲）' } });
  const out: string[] = [];
  const now = new Date(2026, 11, 1, 9, 0);
  reserve([lib, 'A', '留給', '第三次段考'], line => out.push(line), now);
  assert.equal(readFileSync(join(lib, 'A', '使用紀錄.md'), 'utf8'), '- 2026-12-01 預留：留給 第三次段考\n');
  assert.ok(out.some(line => line.includes('例子比對比不到')));
  assert.throws(() => reserve([lib, 'A', '再一次'], () => {}, now), /已經是預留課/);
  assert.throws(() => reserve([lib, 'B', '原因'], () => {}, now), /已經用過/);
  assert.throws(() => reserve([lib, 'A', ' \n '], () => {}, now), /原因不能是空的/);
  assert.throws(() => reserve([lib, 'Z', '原因'], () => {}, now), /課庫裡沒有課「Z」/);
  reserve([lib, 'A', '改用別課', '--release'], () => {}, now);
  markUsed([lib, 'A', '工具之外調過\n規則'], () => {}, now);
  // B 的檔最後沒有換行：加的那一行另起一行。
  markUsed([lib, 'B', '又調過'], () => {}, now);
  assert.equal(readFileSync(join(lib, 'A', '使用紀錄.md'), 'utf8'), '- 2026-12-01 預留：留給 第三次段考\n- 2026-12-01 解除預留：改用別課\n- 2026-12-01 用過：工具之外調過 規則\n');
  assert.equal(readFileSync(join(lib, 'B', '使用紀錄.md'), 'utf8'), '- 2026-12-05「x」批 1 解開，commit 1a2b3c4d（組：甲）\n- 2026-12-01 用過：又調過\n');
  const listed: string[] = [];
  lessons([lib], line => listed.push(line));
  assert.deepEqual(listed, ['A：用過（工具之外調過 規則）｜沒有評分表', 'B：用過｜沒有評分表']);
  const inside = join(APP_ROOT, 'tests');
  for (const call of [() => lessons([inside], () => {}), () => reserve([inside, 'A', '原因'], () => {}), () => markUsed([inside, 'A', '原因'], () => {}), () => examples([inside, 'x.md'], () => {})]) {
    assert.throws(call, /課庫在 repo 裡/);
  }
});

void test('例子比對，英文：3 個字相同就撞到，寫在說明文字裡也算；兩個字不算；單獨的單字 4 個字母以上、剛好兩個字的片語、不在背景才算', () => {
  const lib = library({ A: { rubric: rubric(['R1', 'borrowed a pen from 的用法', 'zorblax、cat'], ['R2', 'wake up：醒來']) } });
  const hits = run(lib, [source('```\n- He borrowed a pen from me. :: 借\n```\n說明裡也有 she borrowed a pen from him。\n只共用 a pen 兩個字，from 單獨不算。\n- The zorblax sat on the cat.\n- I wake up early; wake alone is fine.')]);
  assert.deepEqual(hits.map(hit => [hit.where, hit.line, hit.span]), [
    ['評分表.md 列 R1', 6, 'borrowed a pen from'],
    ['評分表.md 列 R1', 8, 'borrowed a pen from'],
    ['評分表.md 列 R1', 10, 'zorblax'],
    ['評分表.md 列 R2', 11, 'wake up'],
  ]);
  // 背景（已有目標快照）有的字不算。
  assert.deepEqual(spansOf(run(lib, [source('- The zorblax sat.')], ['zorblax 英翻中'])), []);
});

void test('例子比對，中文：只比例子的段落；4 個漢字以上，或 2～3 個在那一課出現 3 次以上', () => {
  const lib = library({ A: { rubric: rubric(['R1', '體積與密度的關係', '密度'], ['R2', '密度的單位；浮力']) }, B: { rubric: rubric(['R1', '浮力的方向', '浮力']) } });
  const hits = run(lib, [source([
    '說明文字裡的度的關係不比。',
    '- 例如：體積與密度的換算',
    '- 寫成（密度）這樣',
    '- 浮力只出現兩次，不比：「浮力」',
    '常見的例子：',
    '- 質量除以體積就是密度',
    '',
    '空行之後的度的關係也不比。',
  ].join('\n'))]);
  assert.deepEqual(hits.map(hit => [hit.lesson, hit.line, hit.span]), [['A', 6, '體積與密度的'], ['A', 7, '密度'], ['A', 10, '密度']]);
  // 觸發詞本身不是例子（§7 P4 第一次：評分表「例如」出現 3 次以上的課，括號、清單裡的「例如」整片撞到）。
  const trigger = library({ C: { rubric: rubric(['R1', '例如地形', '比如河流'], ['R2', '例如氣候', '像是比如'], ['R3', '例如', '比如、像是']) } });
  assert.deepEqual(run(trigger, [source('- 寫成（例如：火山）或「比如湖泊」\n常見的例子：\n- 像是海洋，例：沙漠')]), []);
});

void test('例子比對的雜訊（§7 P4 第二次）：全是功能字的單字與片語不比；規則自己在例子段落以外用的 2～3 個漢字詞當背景', () => {
  const lib = library({ A: { rubric: rubric(['R1', 'have', 'would'], ['R2', 'have been', 'used to'], ['R3', 'one of the', 'look after']) } });
  assert.deepEqual(run(lib, [source('- I have been here and would stay; one of the cats used to look after me.')]).map(hit => hit.span), ['used to look after']);
  const han = library({ B: { rubric: rubric(['R1', '過去式、照顧'], ['R2', '過去式；照顧'], ['R3', '過去式 照顧']) } });
  // 「過去式」也寫在第 1 行的說明裡（規則自己的用語）→ 不算；「照顧」只在例子裡 → 算。
  assert.deepEqual(run(han, [source('說明過去式怎麼考。\n- 寫成「過去式」或「照顧」')]).map(hit => [hit.line, hit.span]), [[6, '照顧']]);
  // 4 個字以上：只有一份檔的說明寫到 → 照樣比；兩份以上的檔的說明都用（規則與評分表的共通用語，§7 P4 第三次）→ 背景。
  const long = library({ C: { rubric: rubric(['R1', '體積與密度'], ['R2', '已有目標']) } });
  const one = source('說明體積與密度怎麼考，已有目標怎麼用。\n- 寫成「體積與密度」「已有目標」');
  assert.deepEqual(run(long, [one]).map(hit => [hit.line, hit.span]), [[6, '體積與密度'], [6, '已有目標']]);
  assert.deepEqual(run(long, [one, source('評分時先看已有目標。', 'template.md')]).map(hit => [hit.line, hit.span]), [[6, '體積與密度']]);
  // 英文的記號與所有格代名詞也是功能字。
  const marks = library({ D: { rubric: rubric(['R1', "one's", 'v-ing'], ['R2', 'someone', 'something']) } });
  assert.deepEqual(run(marks, [source("- make up one's mind; enjoy v-ing; ask someone something")]), []);
});

void test('例子比對：檔頭（送給 AI 的標記之前）不比；保護字會比到；評分表每一版都比；用過的課不比、當背景；還封存著人評批的用過的課不當背景（G1）', () => {
  const lib = library({
    A: { words: 'quintrex\n\nvorpal blade sings\n' },
    B: { rubric: rubric(['R1', 'snicker snack 與 vorpal blade sings']), usage: '- 2026-11-30 用過：調過\n' },
  });
  const header = exampleSource('rule.md', '# 版本說明提到 quintrex\n\n<!-- 以下送給 AI -->\n\n- the quintrex said vorpal blade sings\n');
  assert.deepEqual(run(lib, [header]).map(hit => [hit.lesson, hit.where, hit.span]), [['A', '保護字.txt 第 1 行', 'quintrex']]);
  // B 還有封存著的人評批：它的評分表不當背景，A 的保護字撞到照樣算。
  writeFileSync(join(lib, 'B', '使用紀錄.md'), '- 2026-11-30 用過：調過\n- 2026-12-05 人評「b1」切半：這一課 10 張，開發半 5、封存半 5，照目標整組分，分半 0123abcd\n');
  assert.deepEqual(run(lib, [header]).map(hit => [hit.lesson, hit.where, hit.span]), [['A', '保護字.txt 第 1 行', 'quintrex'], ['A', '保護字.txt 第 3 行', 'vorpal blade sings']]);
  // 評分表的每一版都比：舊版才有的字照樣撞到。
  const versions = library({ C: { rubric: rubric(['R1', 'zorblax']), rubricV2: rubric(['R1', 'snarkhunt']) } });
  assert.deepEqual(run(versions, [source('- zorblax and snarkhunt')]).map(hit => [hit.where, hit.span]), [['評分表.md 列 R1', 'zorblax'], ['評分表 v2.md 列 R1', 'snarkhunt']]);
});

void test('停下的一行：課、出處、檔與行號、撞到的那一段，沒有受保護那一方的其他字', () => {
  const lib = library({ A: { rubric: rubric(['R7', 'zorblax 和 secretword 一起考', 'hiddenalso']) } });
  const [hit] = run(lib, [source('- zorblax')]);
  assert.equal(hitLine(hit), '- A｜評分表.md 列 R7｜rule.md:5｜「zorblax」');
  assert.ok(!hitLine(hit).includes('secretword') && !hitLine(hit).includes('hiddenalso'));
});

/** 一個只有這次要用的檔的 git repo：規則檔兩個 commit（舊的、新的）。 */
function fixtureRepo(): { root: string; old: string; now: string } {
  const root = mkdtempSync(join(tmpdir(), 'rule-test-repo-'));
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8' }).trim();
  mkdirSync(join(root, 'rules'));
  writeFileSync(join(root, 'rules', 'r.md'), '# r\n\n<!-- 以下送給 AI -->\n\n- 舊的規則\n');
  git('init', '-q'); git('add', '.'); git('commit', '-q', '-m', 'old');
  const old = git('rev-parse', 'HEAD');
  writeFileSync(join(root, 'rules', 'r.md'), '# r\n\n<!-- 以下送給 AI -->\n\n- 新的規則\n');
  git('add', '.'); git('commit', '-q', '-m', 'new');
  return { root, old, now: git('rev-parse', 'HEAD') };
}

/** 測試資料夾：一課 L3（課庫在資料夾裡的 課/），一組自備規則。 */
function testFolder(own: string, extraLessons: Record<string, { rubric?: string; usage?: string }> = {}, rules = '{ 自備: { L3: 甲.md } }'): string {
  const root = mkdtempSync(join(tmpdir(), 'rule-test-folder-'));
  const all: Record<string, { rubric?: string; usage?: string }> = { L3: {}, ...extraLessons };
  for (const [code, files] of Object.entries(all)) {
    mkdirSync(join(root, '課', code), { recursive: true });
    writeFileSync(join(root, '課', code, '教材.pdf'), '%PDF-1.4 假的');
    if (files.rubric) writeFileSync(join(root, '課', code, '評分表.md'), files.rubric);
    if (files.usage) writeFileSync(join(root, '課', code, '使用紀錄.md'), files.usage);
  }
  mkdirSync(join(root, '提示'));
  writeFileSync(join(root, '提示', '甲.md'), `${own}\n\n{{任務段}}\n`);
  writeFileSync(join(root, '測試.yaml'), `
名稱: 例子比對
課庫: 課
課: [{ 代號: L3, 表單: { 科目: english, 年級學期: 國二上, 單元: L3 Going Places } }]
組: [{ 名稱: 甲, 規則: ${rules} }]
生成: [{ 生成器: claude, 模型: claude-opus-5-5, 份數: 1 }]
評審: [{ 評審: codex, 模型: gpt-6.2-sol }, { 評審: claude, 模型: claude-fable-5-2 }]
門檻: { 基準: 甲, 候選: [甲], 生成器: [claude], 收益: [{ 指標: 傷到學習, 至少: 1% }] }
`);
  return root;
}

void test('freeze：例子撞到沒用過的課就停下、什麼都不寫；接受後寫進 凍結/例子比對.md、雜湊進鎖；凍結過的只核對鎖', async () => {
  const { root } = fixtureRepo();
  const folder = testFolder('- 例句：the zorblax quintrex vorpal', { U9: { rubric: rubric(['R2', 'zorblax quintrex vorpal 整句']) } });
  await assert.rejects(freezeFolder(openFolder(folder), { root, log: () => {} }), error => {
    const message = (error as Error).message;
    return message.includes('例子比對撞到 1 筆') && message.includes('- U9｜評分表.md 列 R2｜提示/甲.md:1｜「zorblax quintrex vorpal」');
  });
  assert.ok(!existsSync(join(folder, '凍結')));
  const lines: string[] = [];
  const lock = await freezeFolder(openFolder(folder), { root, acceptExamples: true, log: line => lines.push(line) });
  assert.ok(Object.keys(lock.files).includes('凍結/例子比對.md'));
  assert.match(readFileSync(join(folder, '凍結', '例子比對.md'), 'utf8'), /- U9｜評分表\.md 列 R2｜提示\/甲\.md:1｜「zorblax quintrex vorpal」/);
  assert.ok(lines.some(line => line.includes('例子比對：比了 1 課（U9），接受了 1 筆')));
  // 凍結過的再跑：只核對鎖，不重比、不停下。
  const again: string[] = [];
  await freezeFolder(openFolder(folder), { root, log: line => again.push(line) });
  assert.match(again.join('\n'), /已經凍結/);
});

void test('freeze：這個功能之前就凍結的（鎖裡沒有例子比對），之後課庫多了撞到的評分表，照舊只核對鎖', async () => {
  const { root } = fixtureRepo();
  const folder = testFolder('- the zorblax quintrex vorpal');
  const lines: string[] = [];
  const lock = await freezeFolder(openFolder(folder), { root, log: line => lines.push(line) });
  assert.ok(!Object.keys(lock.files).includes('凍結/例子比對.md'));
  assert.ok(lines.some(line => line.includes('例子比對：比了 0 課（沒有），沒有撞到')));
  mkdirSync(join(folder, '課', 'U9'));
  writeFileSync(join(folder, '課', 'U9', '教材.pdf'), '%PDF');
  writeFileSync(join(folder, '課', 'U9', '評分表.md'), rubric(['R1', 'zorblax quintrex vorpal']));
  await freezeFolder(openFolder(folder), { root, log: () => {} });
  assert.deepEqual(readLock(openFolder(folder)), lock);
});

void test('例子那一方照實際送出的段：檔案來源到第一個「以下只在…送」為止，加深再加上加深那一段；外掛來源、examples 比全部', async () => {
  const raw = '# r\n\n<!-- 以下送給 AI -->\n\n- normal rule\n\n<!-- 以下只在加深時送 -->\n\n- deepen zorblax\n\n<!-- 以下只在錯題分析時送 -->\n\n- analysis quintrex vorpal\n';
  const texts = (sections?: 'sent' | 'deepen'): string[] => exampleSource('r.md', raw, sections).lines.filter(line => line.text.trim()).map(line => `${String(line.no)}:${line.text}`);
  assert.deepEqual(texts('sent'), ['5:- normal rule']);
  assert.deepEqual(texts('deepen'), ['5:- normal rule', '9:- deepen zorblax']);
  assert.deepEqual(texts(), ['5:- normal rule', '7:<!-- 以下只在加深時送 -->', '9:- deepen zorblax', '11:<!-- 以下只在錯題分析時送 -->', '13:- analysis quintrex vorpal']);
  // 凍結：受保護的字只在錯題分析那一段（這一輪不送）→ 不停。
  const root = mkdtempSync(join(tmpdir(), 'rule-test-repo-'));
  const git = (...args: string[]): string => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...args], { cwd: root, encoding: 'utf8' }).trim();
  mkdirSync(join(root, 'rules'));
  writeFileSync(join(root, 'rules', 'r.md'), raw);
  git('init', '-q'); git('add', '.'); git('commit', '-q', '-m', 'sections');
  const folder = testFolder('', { U9: { rubric: rubric(['R1', 'analysis quintrex vorpal']) } }, `{ commit: ${git('rev-parse', 'HEAD')}, 檔案: [rules/r.md] }`);
  const lines: string[] = [];
  await freezeFolder(openFolder(folder), { root, log: line => lines.push(line) });
  assert.ok(lines.some(line => line.includes('例子比對：比了 1 課（U9），沒有撞到')), lines.join('\n'));
});

void test('freeze 的 F15：解開、讀過一半的 commit 比候選規則舊就警告；用過那一行一律警告；原因裡的 commit 字樣不算', async () => {
  const { root, old, now } = fixtureRepo();
  const rules = `{ commit: ${now}, 檔案: [rules/r.md] }`;
  const usage = `- 2026-12-07 人評「b1」開發半讀過，commit ${old}，評分說明 89abcdef：改評分說明\n- 2026-11-30 用過：手調，commit ${now} 那一次\n`;
  const folder = testFolder('', { L3: { usage } }, rules);
  const lines: string[] = [];
  await freezeFolder(openFolder(folder), { root, log: line => lines.push(line) });
  assert.ok(lines.includes(`警告：課「L3」用過 1 次（手調，commit ${now} 那一次），規則（${now}）比最後一次用時新：這一課只能當回歸，不算新課`), lines.join('\n'));
  const marked = testFolder('', { L3: { usage: '- 2026-11-30 用過：工具之外調過\n' } }, rules);
  const out: string[] = [];
  await freezeFolder(openFolder(marked), { root, log: line => out.push(line) });
  assert.ok(out.includes('警告：課「L3」用過（工具之外調過）：這一課只能當回歸，不算新課'), out.join('\n'));
});

void test('評分表存進課庫：沒用過的課撞到就停下、不存；接受後存並寫例子比對；用過的課不比', async () => {
  const { root } = fixtureRepo();
  const draft = rubric(['R1', '考 zorblax quintrex vorpal']);
  const make = async (usage?: string) => {
    const folder = testFolder('- the zorblax quintrex vorpal', usage ? { L3: { usage } } : {});
    await freezeFolder(openFolder(folder), { root, log: () => {} });
    mkdirSync(join(folder, '評分表', 'L3'), { recursive: true });
    writeFileSync(join(folder, '評分表', 'L3', '評分表.md'), draft);
    return openFolder(folder);
  };
  const fresh = await make();
  assert.throws(() => acceptRubric(fresh, 'L3', { root }), /例子比對撞到 1 筆[\s\S]*- L3｜評分表\.md 列 R1｜提示\/甲\.md:1｜「zorblax quintrex vorpal」/);
  assert.ok(!existsSync(join(fresh.root, '課', 'L3', '評分表.md')));
  acceptRubric(fresh, 'L3', { root, acceptExamples: true });
  assert.equal(readFileSync(join(fresh.root, '課', 'L3', '評分表.md'), 'utf8'), draft);
  assert.match(readFileSync(join(fresh.root, '課', 'L3', '例子比對 評分表.md'), 'utf8'), /「zorblax quintrex vorpal」/);
  const used = await make('- 2026-11-30 用過：調過\n');
  acceptRubric(used, 'L3', { root });
  assert.ok(!existsSync(join(used.root, '課', 'L3', '例子比對 評分表.md')));
});

void test('examples：只印不寫；--lesson 給了用過的課也比；--from 借測試資料夾的已有目標快照當背景；中文另印比全文的筆數', async () => {
  const lib = library({ A: { rubric: rubric(['R1', 'zorblax'], ['R2', 'quintrex']) }, B: { rubric: rubric(['R1', 'snarkhunt']), usage: '- 2026-11-30 用過：調過\n' } });
  const rule = join(mkdtempSync(join(tmpdir(), 'rule-test-rule-')), 'r.md');
  writeFileSync(rule, '- zorblax quintrex snarkhunt\n');
  const listing = (): string[] => readdirSync(lib).flatMap(code => readdirSync(join(lib, code)).map(name => `${code}/${name}`));
  const before = listing();
  const out: string[] = [];
  examples([lib, rule], line => out.push(line));
  assert.deepEqual(out, [`- A｜評分表.md 列 R1｜${rule}:1｜「zorblax quintrex」`, '比了 1 課（A），撞到 1 筆。']);
  assert.deepEqual(listing(), before);
  const only: string[] = [];
  examples([lib, rule, '--lesson', 'B'], line => only.push(line));
  assert.deepEqual(only, [`- B｜評分表.md 列 R1｜${rule}:1｜「snarkhunt」`, '比了 1 課（B），撞到 1 筆。']);
  // --from：快照裡有 zorblax，就不再撞（quintrex 照樣撞）。
  const { root } = fixtureRepo();
  const folder = testFolder('- 無關');
  await freezeFolder(openFolder(folder), { root, log: () => {} });
  mkdirSync(join(folder, '凍結', '已有目標'), { recursive: true });
  writeFileSync(join(folder, '凍結', '已有目標', 'L3.json'), JSON.stringify({ version: '0.7.0', subject: '英文', term: '國二上', targets: [], words: ['zorblax'], pool: [], skipped: { duplicateIds: [], newerDecks: [] } }));
  const borrowed: string[] = [];
  examples([lib, rule, '--from', folder], line => borrowed.push(line));
  assert.deepEqual(borrowed, [`- A｜評分表.md 列 R2｜${rule}:1｜「quintrex」`, '比了 1 課（A），撞到 1 筆。']);
  // 中文另印比全文的筆數（§7 P4）：說明文字裡的那一次只算在全文。
  const han = library({ H: { rubric: rubric(['R1', '光合作用的原料']) } });
  const hanRule = join(mkdtempSync(join(tmpdir(), 'rule-test-rule-')), 'r.md');
  writeFileSync(hanRule, '說明光合作用怎麼出題。\n例如「光合作用」。\n');
  const both: string[] = [];
  examples([han, hanRule], line => both.push(line));
  assert.deepEqual(both, [`- H｜評分表.md 列 R1｜${hanRule}:2｜「光合作用」`, '比了 1 課（H），撞到 1 筆。', '中文比全文時撞到 2 筆（只供調門檻，§7 P4；停下照上面的筆數）。']);
});
