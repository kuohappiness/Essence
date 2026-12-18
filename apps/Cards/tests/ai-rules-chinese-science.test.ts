import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import { applyTaskOptions } from '../tools/rule-test/tasks.ts';
import { buildDeepenPrompt, buildPrompt, normalizeReply, deepenRulesOf, deepenSubjectOf, inspectReply, ruleText, RULE_SUBJECTS, taskSection, type CardForm, type ExistingTarget } from '../src/core/ai/index.ts';
import { embedRules } from '../tools/build.mjs';

// 國小國語與國中自然換三層（D-265，tasks/chinese-science-three-layer-plugin.md）。規則的字數與雜湊是字面值，
// 另外和 next/ 那一版切到製作送的部分逐字比（模組只改檔頭；next/ 之後會繼續改，所以釘住 commit）：國語 v1.0 是 838d0d52（施工時的 main），
// 自然 v1.1 是 839ab569（next/science.md v0.5，D-270、D-271）。

const subjectOf = (key: string) => RULE_SUBJECTS.find(each => each.key === key)!;
const chinese = subjectOf('chinese'), science = subjectOf('science');
const form = (subject: string, over: Partial<CardForm> = {}): CardForm => ({ subject, term: subject === 'chinese' ? '小五上' : '國二上', unit: subject === 'chinese' ? 'L8' : '3-1', purpose: '準備段考', supplement: true, pick: subject === 'chinese', adjust: '', material: '', ...over });

const chineseReply = [
  '<<<全貌>>>', '## 核心判斷', '- 這一課寫……', '## 字詞清單', '- 節｜p.82 節儉｜字形：新建；字義（省、不浪費）：新建；讀音：不用', '<<<架構>>>', '- 字詞篇：字形 1、字義 1、讀音 1、相似字 2；見字詞清單與卡組',
  '<<<卡組>>>',
  '小五上國語 L8 字詞', '', '## 第八課 測試',
  '### 字形', '- 節 字形', '    - 出處：p.83', '    - 端午ㄐㄧㄝˊ要吃粽子。 :: 節',
  '### 字義', '- 節（省、不浪費） 字義', '    - 出處：p.82', '    - 「夏天開冷氣要記得節電」的「節」是什麼意思？ :: **省**、不浪費', '        - 詳解：課文的「他生活很節儉」，節也是這個意思',
  '### 讀音', '- 長（ㄓㄤˇ、ㄔㄤˊ） 讀音', '    - 出處：p.84、[AI 補充]', '    - 記憶錨點：', '        - ㄓㄤˇ：長大、帶頭的人：成長、班長', '        - ㄔㄤˊ：距離或時間久 [AI 補充]：長短、很長',
  '    - 他長（＿＿）得比哥哥高。 :: ㄓㄤˇ', '    - 小樹苗慢慢長（＿＿）大了。 :: ㄓㄤˇ', '    - 他是我們班的班長（＿＿）。 :: ㄓㄤˇ', '    - 這條路很長（＿＿）。 :: ㄔㄤˊ', '    - 夏天的白天比較長（＿＿）。 :: ㄔㄤˊ', '    - 妹妹留著一頭長（＿＿）髮。 :: ㄔㄤˊ', '    - 這根繩子太長（＿＿）了。 :: ㄔㄤˊ',
  '### 相似字', '- 再（再、在） 相似字', '    - 出處：p.86、[AI 補充]', '    - 明天＿＿見。 :: 再', '    - 請你＿＿說一次。 :: 再', '    - 我們下次＿＿來玩。 :: 再', '    - 記憶錨點：再：**又一次**：再見、再來一次',
  '- 在（再、在） 相似字', '    - 出處：[AI 補充]', '    - 他＿＿家寫功課。 :: 在', '    - 小貓＿＿睡覺。 :: 在', '    - 書放＿＿桌上。 :: 在', '    - 記憶錨點：在：**位置、正在**：在家、正在寫',
  '',
  '小五上國語 L8 詩句', '', '## 第八課 測試', '### 鳥鳴澗',
  '- 鳥鳴澗 第 1 句 接句', '    - 出處：p.84', '    - ==人閒桂花落==，夜靜春山空。', '    - 記憶錨點：', '        - 人心清閒，桂花悄悄飄落；', '        - 夜晚寂靜，春山顯得空曠。',
  '- 鳥鳴澗 第 2 句 接句', '    - 出處：p.84', '    - 人閒桂花落，==夜靜春山空==。', '    - 記憶錨點：', '        - 人心清閒，桂花悄悄飄落；', '        - 夜晚寂靜，春山顯得空曠。',
  '- 鳥鳴澗 全詩 排序', '    - 出處：p.84', '    - ==人閒桂花落==，==夜靜春山空==。==月出驚山鳥==，==時鳴春澗中==。', '    - 記憶錨點：', '        - 人心清閒，桂花悄悄飄落；', '        - 夜晚寂靜，春山顯得空曠。', '        - 月亮升起，驚動了棲息的山鳥，', '        - 牠們不時在春天的山澗中鳴叫。', '        - 全詩：由靜寫到動。',
  '<<<完>>>',
].join('\n');

const repo = resolve(import.meta.dirname, '../../..');
const atBase = (commit: string, path: string): string => execFileSync('git', ['show', `${commit}:${path}`], { cwd: repo, encoding: 'utf8' });

void test('§1 國語、自然製作送的三份規則：核心、製作同社會，國語 v1.0、自然 v1.1 和 next/ 的 v0.1、v0.5 製作送的字相同；加深照舊', async () => {
  const rules = await embedRules();
  const shared = [
    ['共用核心', 'v1.0', 6807, '523b6b62588afe2f6674c569029bfff24d27ff34d89728fdb3e3d67179bcfbae'],
    ['製作', 'v1.0', 2781, '84311308cfc76c10a2bceffa07d5456ca7f0e906d3f686ed41a9bf26efe7de22'],
  ];
  assert.deepEqual(rules.chinese.map(rule => [rule.name, rule.version, rule.text.length, rule.sha256]), [...shared, ['國小國語', 'v1.0', 12616, '0582d78b299a9baaac68cbf69687b03359116d1e03415e548056810ff5ce16a9']]);
  assert.deepEqual(rules.science.map(rule => [rule.name, rule.version, rule.text.length, rule.sha256]), [...shared, ['國中自然', 'v1.1', 3279, 'ff123aa71b5bdff4187f37f9ecc718bb625c982af8b2c2542f7575732040facc']]);
  for (const [key, next, commit] of [['chinese', 'elementary-chinese', '838d0d52'], ['science', 'science', '839ab569']] as const) {
    const path = `apps/Cards/docs/card-rules/next/${next}.md`;
    assert.equal(rules[key][2].text, ruleText(atBase(commit, path), { path, marker: true }), `${key} 和 ${path} 製作送的字`);
    assert.ok(!rules[key][2].text.includes('以下只在'), `${key} 加深與錯題分析的段不送`);
  }
  // 國語的多音字點選（D-230 第 4 點）留在模組裡。
  assert.ok(rules.chinese[2].text.includes('**多音字是點選填空**'));
  assert.deepEqual(rules['chinese/加深'].map(rule => `${rule.name} ${rule.version}`), ['格式 R3 第二輪', '短規則 R3 第二輪', '判斷邊界 R3 第二輪', '五步 R3 第二輪', '國小國語 v0.12']);
  assert.deepEqual(rules['science/加深'].map(rule => `${rule.name} ${rule.version}`), ['格式 R3 第二輪', '短規則 R3 第二輪', '判斷邊界 R3 第二輪', '五步 R3 第二輪']);
  for (const subject of [chinese, science]) {
    assert.deepEqual([subject.r3, subject.core, deepenSubjectOf(subject).r3], [true, true, true], subject.key);
    const prompt = buildPrompt(form(subject.key), subject, rules[subject.key], []);
    assert.deepEqual(prompt.parts.map(part => `${part.name} ${part.version}`), [...rules[subject.key].map(rule => `${rule.name} ${rule.version}`), '任務段 提示 v7']);
    const deepen = buildDeepenPrompt({ form: form(subject.key), subject: deepenSubjectOf(subject), targets: [{ id: 'ccccc2', name: '甲', mastery: 'stable', first: 'Q :: A' }], siblings: [], map: null, gone: [], words: null }, deepenRulesOf(rules, subject.key));
    assert.ok(deepen.parts.every(part => !part.name.startsWith('共用核心')), `${subject.key} 加深不送核心`);
  }
  // 家長勾或沒勾點選填空的預設不變（D-182 第 3 點）。
  assert.deepEqual([chinese.pick, science.pick, chinese.supplement, science.supplement], [true, false, true, true]);
});

void test('§1 國語、自然的任務段＝社會那一套（不送點選填空說明、比對說明一行、精簡清單、三段）', () => {
  const existing: ExistingTarget[] = [
    { id: 'aaaaa2', name: '節 字形', source: '小五上 L7 p.83', path: 'a.md', first: '端午ㄐㄧㄝˊ要吃粽子。 :: 節', unit: '小五上 L7' },
    { id: 'bbbbb2', name: '能說出密度的意思', source: '國二上 1-3 p.30', path: 'b.md', unit: '國二上 1-3' },
  ];
  for (const subject of [chinese, science]) {
    const classic = { ...subject, core: false };
    for (const pick of [true, false]) {
      for (const ex of [[], existing]) {
        const task = taskSection(form(subject.key, { pick }), subject, ex);
        const candidate = applyTaskOptions(taskSection(form(subject.key, { pick }), classic, ex), { pickRules: false, existingRules: 'line', threeSections: true, existingList: 'lean' }, { subject: classic, existing: ex });
        assert.equal(task, candidate, `${subject.key} pick=${String(pick)} ex=${String(ex.length)}`);
        assert.ok(!task.includes('家長勾了點選填空') && !task.includes('家長沒勾點選填空'));
        assert.ok(task.split('\n').includes('- 照規則交三段，標記照抄（`<<<全貌>>>`、`<<<架構>>>`、`<<<卡組>>>`）。'));
      }
    }
  }
});

const issues = (reply: string, subject: typeof chinese): string[] => {
  const out = inspectReply(reply, form(subject.key), subject, [], () => ({ kind: 'none' }));
  return [...out.errors.map(each => `擋：${each.message}`), ...out.hints.map(each => `提示：${each.message}`)];
};

void test('§2 國語模組的範例照外掛讀得通：字形、字義、多音字 7 句、相似字、接句與全詩順序，三段沒有擋也沒有提示', () => {
  assert.deepEqual(issues(chineseReply, chinese), []);
  // 一般目標照核心最多 6 題：第 7 題才提示（多音字的句數照讀音，不算）。
  const seven = chineseReply.replace('    - 端午ㄐㄧㄝˊ要吃粽子。 :: 節', Array.from({ length: 7 }, (_, i) => `    - 第${String(i + 1)}個ㄐㄧㄝˊ日。 :: 節`).join('\n'));
  assert.ok(issues(seven, chinese).some(each => each.includes('7 題；最多 6 題')), issues(seven, chinese).join('\n'));
});

const scienceReply = [
  '<<<全貌>>>', '## 核心判斷', '- 這一節寫……', '<<<架構>>>', '- 需要其他練習：由質量與體積求密度，觀念出在「能說出密度的意思」',
  '<<<卡組>>>',
  '> [!note] 給家長的備註', '> - 課本可能印錯：p.31 表 1-2 的單位', '',
  '## 密度',
  '- 能說出密度的意思', '    - 出處：p.30', '    - 兩塊體積相同的物體，質量比較大的那一塊，密度怎麼比？為什麼？ :: 密度比較**大**；密度是**每單位體積的質量**', '        - 詳解：體積一樣、質量大，每單位體積的質量就大',
  '    - 什麼是密度？ :: 每單位體積的質量', '    - 密度的單位常用什麼？ :: g/cm³',
  '- 能判斷物質的變化屬於哪一類', '    - 出處：p.40',
  ...['冰熔化成水', '鐵生鏽', '紙燃燒', '水蒸發', '糖溶在水裡'].map(each => `    - ${each}是哪一種變化？ :: ${each.includes('生鏽') || each.includes('燃燒') ? '化學變化' : '物理變化'}`),
  '<<<完>>>',
].join('\n');

void test('§2 自然模組的範例照外掛讀得通：公式問意思、分類一個目標 5 題、核心的備註種類，三段沒有擋也沒有提示', () => {
  assert.deepEqual(issues(scienceReply, science), []);
  // 舊的科目設定（R3）照通用規則 3 題就提示，也照自然預設 v0.5 要理解型三分之一；三層的自然模組拿掉了這一條（核心前提 1）。
  const legacy = issues(scienceReply, { ...science, core: false });
  assert.ok(legacy.some(each => each.includes('5 題；')) && legacy.some(each => each.includes('理解型目標 0/2')), legacy.join('\n'));
});

void test('§4 小樣本找到的：框先收、`<<<完>>>` 寫在框外的下一行，照它在框裡讀；整份照常分三段', () => {
  const body = scienceReply.split('\n');
  const fenced = ['````markdown', ...body.slice(0, -1), '````', body.at(-1)!, ''].join('\n');
  assert.deepEqual(normalizeReply(fenced).lines, body);
  assert.deepEqual(normalizeReply(fenced).raw.at(-1), body.length + 2);
  assert.deepEqual(issues(fenced, science), []);
  // 框裡另外有一個一樣長的結尾（框已經在那裡結束）時不認，照舊擋。
  const early = ['````markdown', ...body.slice(0, 3), '````', ...body.slice(3, -1), '````', body.at(-1)!].join('\n');
  assert.ok(issues(early, science).some(each => each.startsWith('擋：')));
});
