import test from 'node:test';
import assert from 'node:assert/strict';
import { buildDeepenPrompt, buildPrompt, check, deepenRulesOf, deepenSubjectOf, inspectReply, LEAN_LINE, readJobs, RULE_SUBJECTS, sha256Hex, taskSection, type CardForm, type ExistingTarget } from '../src/core/ai/index.ts';
import { embedRules } from '../tools/build.mjs';
import { buildFor } from '../tools/rule-test/prompts.ts';
import { applyTaskOptions } from '../tools/rule-test/tasks.ts';

// 國小社會接上三層（D-259，tasks/rule-restructure-plugin.md §5-3）。預期值是字面值：規則的字數與雜湊從 main 57ae898f 的 next/ 算
// （比較測試工具的 sectionText），其他科與社會加深的提示雜湊是施工前（同一個 commit 的外掛）用同樣的輸入算的。

const social = RULE_SUBJECTS.find(each => each.key === 'social')!;
const form = (over: Partial<CardForm> = {}): CardForm => ({ subject: 'social', term: '五上', unit: '3-1 史前文化', purpose: '準備段考', supplement: true, pick: true, adjust: '', material: '', ...over });

void test('§5-1 社會製作送的三份規則：字數與 SHA-256 等於 next/ 那一版（核心 v0.11、製作 v0.5、社會 v0.3）', async () => {
  const rules = await embedRules();
  assert.deepEqual(rules.social.map(rule => [rule.name, rule.version, rule.text.length, rule.sha256]), [
    ['共用核心', 'v1.0', 6807, '523b6b62588afe2f6674c569029bfff24d27ff34d89728fdb3e3d67179bcfbae'],
    ['製作', 'v1.0', 2781, '84311308cfc76c10a2bceffa07d5456ca7f0e906d3f686ed41a9bf26efe7de22'],
    ['國小社會', 'v1.0', 2741, 'ed0c60809e277caf716c42c929c7afb9be3b16688288ec3363ba9006a14fcaea'],
  ]);
  // 加深的 v0.9 和施工前的 elementary-social.md 送出的字相同。
  const v09 = rules['social/加深'].at(-1)!;
  assert.deepEqual([v09.name, v09.version, v09.text.length, v09.sha256], ['國小社會', 'v0.9', 6339, 'bd64d4e0bc10fd65b3cbd8ec03088c86b63a1ed1e1eaf899ace063608d7e4ed1']);
});

void test('english-three-layer-plugin §1 英文製作送的三份規則：核心、製作同社會，英文 v1.0 等於 next/english.md v0.10（dc7d4abc）切到加深之前，決策紀錄的相對連結少一層', async () => {
  const rules = await embedRules();
  assert.deepEqual(rules.english.map(rule => [rule.name, rule.version, rule.text.length, rule.sha256]), [
    ['共用核心', 'v1.0', 6807, '523b6b62588afe2f6674c569029bfff24d27ff34d89728fdb3e3d67179bcfbae'],
    ['製作', 'v1.0', 2781, '84311308cfc76c10a2bceffa07d5456ca7f0e906d3f686ed41a9bf26efe7de22'],
    ['英文', 'v1.0', 13101, 'abeb476246542d51ace33de66313b5601e81db13e0f829859316c9206bc2c2af'],
  ]);
  assert.ok(!rules.english[2].text.includes('以下只在'), '加深與錯題分析兩段不送');
  assert.deepEqual(rules['english/加深'].map(rule => `${rule.name} ${rule.version}`), ['通用 v0.16', '英文 v0.18']);
  const english = RULE_SUBJECTS.find(each => each.key === 'english')!;
  assert.deepEqual([english.r3, english.core, deepenSubjectOf(english).r3], [true, true, false]);
});

void test('english-three-layer-plugin §4 第 4 點 英文的任務段照 next/README：沒有點選填空說明、精簡清單、交三段', () => {
  const english = RULE_SUBJECTS.find(each => each.key === 'english')!;
  const en = (pick: boolean): CardForm => ({ subject: 'english', term: '國二上', unit: 'L3 Busy Days', purpose: '準備段考', supplement: false, pick, adjust: '', material: '' });
  const words: ExistingTarget[] = [
    { id: 'aaaaa2', name: 'borrow 英翻中', source: '國二上 L2 p.3', path: 'a.md', first: 'borrow :: v. 借入' },
    { id: 'bbbbb2', name: 'borrow 中翻英', source: '國二上 L2 p.3', path: 'a.md', first: '我可以借你的筆嗎？ Can I ＿＿ your pen? :: borrow' },
    { id: 'ccccc2', name: '過去進行式 文法', source: '國二上 L2 p.9', path: 'b.md' },
  ];
  for (const pick of [true, false]) {
    for (const existing of [[], words]) {
      const lines = taskSection(en(pick), english, existing, ['borrow']).split('\n');
      assert.ok(lines.includes('- 照規則交三段，標記照抄（`<<<全貌>>>`、`<<<架構>>>`、`<<<卡組>>>`）。'));
      assert.ok(lines.includes(`- 點選填空：${pick ? '要' : '不要'}`));
      assert.ok(!lines.some(line => line.includes('家長沒勾點選填空') || line.includes('拿不準是不是同一個')));
      assert.equal(lines.includes(LEAN_LINE), existing.length > 0);
    }
  }
  const lines = taskSection(en(true), english, words, ['borrow']).split('\n');
  const head = lines.indexOf('- 學生已有的學習目標：');
  assert.deepEqual(lines.slice(head, head + 3), [
    '- 學生已有的學習目標：',
    '  - borrow｜英翻中 aaaaa2、中翻英 bbbbb2｜v. 借入｜國二上 L2',
    '  - ccccc2 過去進行式 文法｜國二上 L2',
  ]);
});

// 施工前的提示雜湊：make 是 null 的（社會的製作、英文的製作，english-three-layer-plugin §1）這次本來就要變。
const BEFORE = new Map<string, { make: string | null; deepen: string }>([
  ['chinese pick=true ex=0', { make: '511614b7e4a5e83fb37db7f44780662458e3a01d55181d3364ae50d93d51bdaf', deepen: '80128623b95212bb8e79efdda78d0f64bd46ba4d9c5f9af73c32ae72fce94d45' }],
  ['chinese pick=true ex=2', { make: '7be52998d888cb0ab5f433c10dd1bcfe3ed5816987b91d8f4da635474cfbec96', deepen: '80128623b95212bb8e79efdda78d0f64bd46ba4d9c5f9af73c32ae72fce94d45' }],
  ['chinese pick=false ex=0', { make: '3a15696b229b1e90fd1f818a59ab564c74320f10f7451f139b23ef4f2cef7768', deepen: 'c6affd8a7f95cb097739efb37c61c7241edced4c8ea82a90eab927b9365a0a92' }],
  ['chinese pick=false ex=2', { make: '527ed19db76ded1316e0aac29202028c83e856b78b924e952beafe2239053bd6', deepen: 'c6affd8a7f95cb097739efb37c61c7241edced4c8ea82a90eab927b9365a0a92' }],
  ['english pick=true ex=0', { make: null, deepen: 'b70c99dd10fbb36241d9ebdf2483a14bae2cd8e8f4618cee382d0ad00abc45d1' }],
  ['english pick=true ex=2', { make: null, deepen: 'b70c99dd10fbb36241d9ebdf2483a14bae2cd8e8f4618cee382d0ad00abc45d1' }],
  ['english pick=false ex=0', { make: null, deepen: '977a73b3859fbea9b1119a8d39a0bc6032a14f5c36c779951ed4fe011060c020' }],
  ['english pick=false ex=2', { make: null, deepen: '977a73b3859fbea9b1119a8d39a0bc6032a14f5c36c779951ed4fe011060c020' }],
  ['science pick=true ex=0', { make: '8ddbc78d860ee23d3833def6c813f451976380df3b179ddd7570b5d13790056b', deepen: 'aab44cb0da12988c60a5804e1f3202c04f96a200e8ae4e747f9796e07eaea570' }],
  ['science pick=true ex=2', { make: '1059a9a2a5725575bc3f06241d1982edb62b596afb3463564deb83370f51f380', deepen: 'aab44cb0da12988c60a5804e1f3202c04f96a200e8ae4e747f9796e07eaea570' }],
  ['science pick=false ex=0', { make: 'ed143b1c6d84c587eab088b10a60244a2ce68bfe13db283d45c9129a2bf01ebc', deepen: '42c913bd48c9417956822f11970f39d1413910ca675b296f394ac87a144396e3' }],
  ['science pick=false ex=2', { make: '4ba738881424adcb839d6e7feca801161ec24e3ab68e54f8daafa069a283ac3f', deepen: '42c913bd48c9417956822f11970f39d1413910ca675b296f394ac87a144396e3' }],
  ['social pick=true ex=0', { make: null, deepen: '4fcda47fa170098596df0c3db73891c3c40b819542f647f76cf23ab9e07b6d1a' }],
  ['social pick=true ex=2', { make: null, deepen: '4fcda47fa170098596df0c3db73891c3c40b819542f647f76cf23ab9e07b6d1a' }],
  ['social pick=false ex=0', { make: null, deepen: '4200fe60ca3aea7b445413d28a492f2b4c9cb98a964d4ca719c1c1606c6490cc' }],
  ['social pick=false ex=2', { make: null, deepen: '4200fe60ca3aea7b445413d28a492f2b4c9cb98a964d4ca719c1c1606c6490cc' }],
  ['general pick=true ex=0', { make: '13e9f1aaa14a300cea2df544d70982ab9642d403f2c27c92063f37acb75c01dd', deepen: '343c96eb3ad89431838c144bbfd33a49b3d7d861e8f0ba440b44f9737a920dd4' }],
  ['general pick=true ex=2', { make: '5b81a9f70b578a7d4bcdb4e06c06521e428feee4911d0bbba224d70d7b9cd06c', deepen: '343c96eb3ad89431838c144bbfd33a49b3d7d861e8f0ba440b44f9737a920dd4' }],
  ['general pick=false ex=0', { make: 'b08a8e28c0f4dc8a016adf0c2cfc7bb64212e76b7bfe869371c7fc2a489f7dcd', deepen: '45bdcb8559bf93e532463a4cd7b4027175f1b926828eb09f105bff3c5e69b33e' }],
  ['general pick=false ex=2', { make: 'bedeb5e6eb242458c1b65a959b3f71d55b6a922a079b0ddd0923b66b3019ec69', deepen: '45bdcb8559bf93e532463a4cd7b4027175f1b926828eb09f105bff3c5e69b33e' }],
]);

void test('§5-3 其他四科的製作與加深、社會的加深：提示和施工前逐字相同', async () => {
  const rules = await embedRules();
  const existing: ExistingTarget[] = [
    { id: 'aaaaa2', name: 'borrow 英翻中', source: '國一下 L5 p.3', path: 'a.md', first: 'borrow :: v. 借入' },
    { id: 'bbbbb2', name: '能說出臺灣北部海岸的地形', source: '五上 2-1 p.42', path: 'b.md', first: 'Q :: 岩岸', options: '岩岸 ;; 沙岸' },
  ];
  let seen = 0;
  for (const subject of RULE_SUBJECTS) {
    for (const pick of [true, false]) {
      for (const ex of [[], existing]) {
        const each: CardForm = { subject: subject.key, term: '五上', unit: '2-1 海岸', purpose: '準備段考', supplement: true, pick, adjust: '', material: '' };
        const words = subject.subject === '英文' ? ['borrow'] : null;
        const expected = BEFORE.get(`${subject.key} pick=${String(pick)} ex=${String(ex.length)}`)!;
        if (expected.make !== null) assert.equal(buildPrompt(each, subject, rules[subject.key], ex, words).sha256, expected.make, `${subject.key} 製作`);
        const deepen = buildDeepenPrompt({ form: each, subject: deepenSubjectOf({ subject: subject.subject, r3: subject.r3, deepenR3: subject.deepenR3 }), targets: [{ id: 'ccccc2', name: '甲', mastery: 'stable', first: 'Q :: A' }], siblings: [], map: null, gone: [], words }, deepenRulesOf(rules, subject.key));
        assert.equal(deepen.sha256, expected.deepen, `${subject.key} 加深`);
        seen++;
      }
    }
  }
  assert.equal(seen, BEFORE.size);
});

void test('§5-2 社會的任務段＝比較測試的候選組（不送點選填空說明、比對說明一行、精簡清單、三段），版號提示 v7', async () => {
  const rules = await embedRules();
  const existing: ExistingTarget[] = [
    { id: 'aaaaa2', name: '能說出臺灣北部海岸的地形', source: '五上 2-1 p.42', path: 'a.md', first: 'Q :: 岩岸', options: '岩岸 ;; 沙岸 ;; 斷層海岸', unit: '五上 2-1' },
    { id: 'bbbbb2', name: '能說出史前文化的分期', source: '五上 3-1 p.70、p.71', path: 'b.md', unit: '五上 3-1' },
  ];
  const classic = { ...social, core: false };
  for (const pick of [true, false]) {
    for (const ex of [[], existing]) {
      const task = taskSection(form({ pick }), social, ex);
      const candidate = applyTaskOptions(taskSection(form({ pick }), classic, ex), { pickRules: false, existingRules: 'line', threeSections: true, existingList: 'lean' }, { subject: classic, existing: ex });
      assert.equal(task, candidate, `pick=${String(pick)} ex=${String(ex.length)}`);
    }
  }
  const prompt = buildPrompt(form(), social, rules.social, existing);
  assert.deepEqual(prompt.parts.map(part => `${part.name} ${part.version}`), ['共用核心 v1.0', '製作 v1.0', '國小社會 v1.0', '任務段 提示 v7']);
  assert.equal(buildPrompt(form(), RULE_SUBJECTS.find(each => each.key === 'chinese')!, rules.chinese, []).parts.at(-1)!.version, '提示 v6');
});

void test('§5-3 社會的任務段字面值：沒有已有目標；有已有目標（英文單字名稱的目標照精簡清單併成一行）', () => {
  assert.equal(taskSection(form(), social, []), [
    '## 這一次的任務',
    '',
    '- 學生：五上',
    '- 科目：社會',
    '- 單元：3-1 史前文化',
    '- 學習目的：準備段考',
    '- 允許 AI 補充：是',
    '- 點選填空：要',
    '- 家長調整：無',
    '- 教材：附件的課本頁面',
    '- 學生已有的學習目標：無',
    '',
    '另外：',
    '',
    '- 教材在附件。附件沒有圖檔可以連，**不要寫 `![[…]]`**；要提到課本的圖，在出處寫圖號（例如 `p.42、圖 2`）。',
    '- 一課分成幾篇時，篇名照 `五上社會 3-1 <篇名>` 寫，單獨一行、前面不加 `#`。',
    '- 不要寫學習目標 ID 與屬性區，程式會加。',
    '- 照規則交三段，標記照抄（`<<<全貌>>>`、`<<<架構>>>`、`<<<卡組>>>`）。',
    '- 回覆的最後單獨一行寫 `<<<完>>>`。',
    '- 整段回覆放進**一個**程式碼區塊：第一行寫 ````markdown（四個反引號），最後一行寫 ````，`<<<完>>>` 是框裡的最後一行。家長會按程式碼區塊的「複製」把它貼回來，框外不用寫說明。',
  ].join('\n'));
  const existing: ExistingTarget[] = [
    { id: 'aaaaa2', name: '能說出臺灣北部海岸的地形', source: '五上 2-1 p.42', path: 'a.md', first: '臺灣北部是哪一種海岸？ :: 岩岸', unit: '五上 2-1' },
    { id: 'ccccc2', name: 'Taiwan 英翻中', source: '五上 2-1 p.40', path: 'a.md', first: 'Taiwan :: 臺灣', unit: '五上 2-1' },
    { id: 'ddddd2', name: '能說出史前文化的分期', source: '五上 3-1 p.70', path: 'b.md', unit: '五上 3-1' },
  ];
  const lines = taskSection(form({ pick: false }), social, existing).split('\n');
  const head = lines.indexOf('- 學生已有的學習目標：');
  assert.deepEqual(lines.slice(head, head + 4), [
    '- 學生已有的學習目標：',
    '  - aaaaa2 能說出臺灣北部海岸的地形｜五上 2-1｜臺灣北部是哪一種海岸？ :: 岩岸',
    '  - Taiwan｜英翻中 ccccc2｜臺灣｜五上 2-1',
    '  - ddddd2 能說出史前文化的分期｜五上 3-1',
  ]);
  assert.ok(lines.includes(LEAN_LINE) && lines.includes('- 點選填空：不要'));
  assert.ok(!lines.some(line => line.includes('家長沒勾點選填空') || line.includes('拿不準是不是同一個')));
});

void test('§5-2 題數上限：三層核心的科目 6 題（只提示），其他照舊 3 題；給家長的備註照核心的三種', () => {
  const deck = (n: number, note: string): string => [
    '> [!note] 給家長的備註', `> - ${note}`, '',
    '- 能說出甲', '    - 出處：p.1', ...Array.from({ length: n }, (_, i) => `    - 問題${String(i + 1)}？ :: 答案${String(i + 1)}`), '',
  ].join('\n');
  const codes = (text: string, core: boolean): string[] => check(text, { subject: '社會', unit: '3-1', core }).issues.map(each => each.code);
  const note = '課文和圖不一致：p.3 的圖寫的是另一年';
  assert.ok(!codes(deck(6, note), true).includes('too-many-questions'));
  assert.ok(codes(deck(7, note), true).includes('too-many-questions'));
  assert.ok(codes(deck(4, note), false).includes('too-many-questions'));
  assert.ok(!codes(deck(3, note), false).includes('too-many-questions'));
  // 共用核心不寫「建議另外練習」（v0.3），舊的規則照舊收。
  assert.ok(codes(deck(1, '建議另外練習地圖判讀'), true).includes('note-kind'));
  assert.ok(!codes(deck(1, '建議另外練習地圖判讀'), false).includes('note-kind'));
  assert.ok(!codes(deck(1, '課本可能印錯：p.5 的年代'), true).includes('note-kind'));
  // L2 F2、F3：核心前提 5 的說法「對不上」也認；圖文不一致的備註碰到「開放、放在」不當成附圖。
  assert.ok(!codes(deck(1, '圖 3-4 的年代和課文對不上'), true).includes('note-kind'));
  const opened = codes(deck(1, '課文和圖不一致：p.52 課文寫清朝開放通商，圖 3-4 標的年代不同'), true);
  assert.ok(!opened.includes('note-kind') && !opened.includes('note-image'), opened.join());
  assert.ok(codes(deck(1, '課本可能印錯，請附上圖'), true).includes('note-image'));
  assert.ok(codes(deck(1, '課文和圖不一致，請附上圖'), false).includes('note-image'));
});

void test('english-three-layer-plugin §3：英文模組另有的三種備註（AI 補的比較組理由、分不開的組、加深要另一篇）只在英文認', () => {
  const deck = (note: string): string => ['> [!note] 給家長的備註', `> - ${note}`, '', '- 能說出甲', '    - 出處：p.1', '    - 問題？ :: 答案', ''].join('\n');
  const kinds = (text: string, subject: string): boolean => check(text, { subject, unit: subject === '英文' ? 'L3' : '3-1', core: true }).issues.some(each => each.code === 'note-kind');
  for (const note of ['AI 補的比較組 borrow／lend：國中常考、這一課正在學 borrow', 'sorry 和 excuse me 分不開，沒有建比較組，分辨寫在記憶錨點', '需要文法的目標時，請從文法篇再發起加深']) {
    assert.equal(kinds(deck(note), '英文'), false, note);
    assert.equal(kinds(deck(note), '社會'), true, `社會不認：${note}`);
  }
  assert.equal(kinds(deck('建議另外練習拼字'), '英文'), true, '英文也不寫建議另外練習');
});

void test('§5-2 存著的工作：科目多記 core、已有目標多記 unit；之前存的沒有這兩欄也讀得回來，寫錯型別的不讀', () => {
  const job = (id: string, subject: Record<string, unknown>, existing: unknown[]) => ({
    id, copiedAt: 'x', copiedMs: 0, form: form(), subject: { key: 'social', label: '社會（國小）', subject: '社會', r3: true, ...subject },
    parts: [{ name: '任務段', version: '提示 v7', text: 't', sha256: sha256Hex('t') }], promptSha: 'p', existing, save: null,
  });
  const one = { id: 'aaaaa2', name: '能甲', source: '五上 2-1 p.3', path: 'a.md' };
  const read = readJobs([
    job('old', {}, [one]), job('new', { core: true }, [{ ...one, unit: '五上 2-1' }]),
    job('bad-core', { core: 'yes' }, [one]), job('bad-unit', { core: true }, [{ ...one, unit: 3 }]),
  ], 0);
  assert.deepEqual(read.jobs.map(each => each.id), ['old', 'new']);
  assert.equal(read.broken, 2);
});

void test('§5-2 貼回檢查照工作記的 core：三層的社會 4～6 題不提示，之前存的工作（沒有 core）照舊提示', () => {
  const reply = ['<<<全貌>>>', '無', '<<<架構>>>', '無', '<<<卡組>>>', '- 能說出甲', '    - 出處：p.1',
    ...Array.from({ length: 5 }, (_, i) => `    - 問題${String(i + 1)}？ :: 答案${String(i + 1)}`), '<<<完>>>'].join('\n');
  const hints = (subject: { subject: string; r3: boolean; core?: boolean }): string[] => inspectReply(reply, form(), subject, [], () => ({ kind: 'none' })).hints.map(each => each.message);
  assert.ok(!hints({ subject: '社會', r3: true, core: true }).some(each => each.includes('題；')), hints({ subject: '社會', r3: true, core: true }).join('\n'));
  assert.ok(hints({ subject: '社會', r3: true }).some(each => each.includes('5 題；初次製卡基本題之外最多 2 題')));
});

void test('L2 F1 比較測試工具的檔案來源：社會的任務段從原本的寫法改起，候選組與外掛逐字相同、外掛原文照原寫法', () => {
  const files = ['core', 'make', 'elementary-social'].map(name => `apps/Cards/docs/card-rules/next/${name}.md`);
  const lesson = { code: '3-1', subjectKey: 'social', form: form(), existing: null };
  const input = { lesson, snapshot: null, testFolder: '' };
  const candidate = buildFor({ kind: 'files', commit: 'HEAD', files, task: { pickRules: false, existingRules: 'line', threeSections: true, existingList: 'lean' } }, input);
  assert.ok(candidate.text.endsWith(taskSection(form(), social, [])));
  const plain = buildFor({ kind: 'files', commit: 'HEAD', files, task: { pickRules: true, existingRules: 'plugin', threeSections: false, existingList: 'plugin' } }, input);
  assert.ok(plain.text.endsWith(taskSection(form(), { ...social, core: false }, [])));
});

void test('英文加深照舊單段：快照有地圖照原文當參考、不用段標記（PR #204 L2）；三層的社會照段標記放', () => {
  const map = { whole: '全貌內容', structure: '架構內容' };
  const input = (key: string) => {
    const found = RULE_SUBJECTS.find(each => each.key === key)!;
    return { form: form({ subject: key }), subject: deepenSubjectOf(found), targets: [{ id: 'ccccc2', name: '甲', mastery: 'stable' as const, first: 'Q :: A' }], siblings: [], map, gone: [], words: null };
  };
  const englishPrompt = buildDeepenPrompt(input('english'), []);
  assert.equal(englishPrompt.parts.at(-1)?.version, '加深 v5');
  const english = englishPrompt.text;
  assert.ok(!english.includes('<<<全貌>>>') && !english.includes('<<<架構>>>'));
  assert.ok(english.includes('全貌：\n全貌內容') && english.includes('架構：\n架構內容') && english.includes('不交地圖、不寫段標記'));
  assert.ok(!english.includes('最新的學習地圖：無'));
  const socialPrompt = buildDeepenPrompt(input('social'), []);
  assert.equal(socialPrompt.parts.at(-1)?.version, '加深 v4');
  const social = socialPrompt.text;
  assert.ok(social.includes('<<<全貌>>>') && social.includes('全貌內容'));
});
