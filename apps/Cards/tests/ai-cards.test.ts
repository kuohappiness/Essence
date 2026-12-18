import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck } from '../src/core/deck/index.ts';
import { activationCounts, buildPrompt, check, existingTargets, groupHints, inspectReply, normalizeReply, planDraft, readJobs, RULE_SUBJECTS, sha256Hex, studentOf, taskSection } from '../src/core/ai/index.ts';
import type { CardForm, EmbeddedRule, ExistingNow, ExistingTarget, RuleSubject } from '../src/core/ai/index.ts';

// tasks/ai-cards-mvp.md §3、§4、§5 的核心（不寫檔的部分）。只用自編的內容。

// 英文 2026-12-09 換三層（english-three-layer-plugin §1）；這份測的是單段的貼回與拆篇，英文照換之前的單段（換之前存的工作也照這樣讀）。
const subject = (key: string): RuleSubject => {
  const found = RULE_SUBJECTS.find(each => each.key === key)!;
  return key === 'english' ? { ...found, r3: false, core: false } : found;
};
const rule = (name: string, version: string, text: string): EmbeddedRule => ({ name, version, text, sha256: sha256Hex(text) });
const form = (over: Partial<CardForm> = {}): CardForm => ({ subject: 'science', term: '國二上', unit: '2-2 水溶液', purpose: '準備段考', supplement: true, adjust: '', material: '', ...over });
const nobody = (): ExistingNow => ({ kind: 'none' });
/** 照順序給 ID 的假配號。 */
const counter = (): (() => string) => { let n = 0; const ids = ['aaaaa2', 'bbbbb2', 'ccccc2', 'ddddd2', 'eeeee2', 'fffff2', 'ggggg2', 'hhhhh2']; return () => ids[n++]; };

void test('§3 提示：同樣的表單、規則與已有目標組出的文字一字不差、雜湊相同；部分照規則組 → 任務段', () => {
  const rules = [rule('通用', 'v0.15', '# 通用'), rule('英文', 'v0.14', '# 英文')];
  const english = subject('english');
  const existing: ExistingTarget[] = [{ id: 'k3m9qa', name: 'borrow 英翻中', source: '國二上 L1 p.12', path: 'Essence Cards/學業/國二上/英文/L1.md', first: 'borrow :: 借入' }];
  const a =buildPrompt(form({ subject: 'english', unit: 'L3 Sports', pick: true }), english, rules, existing, ['borrow']);
  const b = buildPrompt(form({ subject: 'english', unit: 'L3 Sports', pick: true }), english, rules, existing, ['borrow']);
  assert.equal(a.text, b.text);
  assert.equal(a.sha256, b.sha256);
  assert.equal(a.sha256, sha256Hex(a.text));
  assert.deepEqual(a.parts.map(part => `${part.name} ${part.version}`), ['通用 v0.15', '英文 v0.14', '任務段 提示 v6']);
  assert.equal(a.text, ['# 通用', '# 英文', a.parts[2].text].join('\n\n'));
  assert.equal(a.parts[2].text, [
    '## 這一次的任務',
    '',
    '- 學生：國中二年級（國二上）',
    '- 科目：英文',
    '- 單元：L3 Sports',
    '- 學習目的：準備段考',
    '- 允許 AI 補充：是',
    '- 點選填空：要',
    '- 家長調整：無',
    '- 教材：附件的課本頁面',
    '- 學生已有的學習目標：',
    '  - k3m9qa borrow 英翻中｜國二上 L1 p.12｜第一題：borrow :: 借入',
    '- 孩子已有的英文單字（只用來挑記憶錨點的連結，不用來判斷加題）：borrow',
    '',
    '另外：',
    '',
    '- 教材在附件。附件沒有圖檔可以連，**不要寫 `![[…]]`**；要提到課本的圖，在出處寫圖號（例如 `p.42、圖 2`）。',
    '- 家長勾了點選填空：容易混淆的一組字、詞或觀念（說得出這一課容易錯在哪），寫成點選填空的比較：',
    '  - 組裡每一個一個學習目標，名稱寫 `<這一個>（<整組，用頓號隔開>） 比較`，例如 `borrow（borrow、lend） 比較`、`質量（質量、重量） 比較`；國語的相似字結尾寫「相似字」、詞寫「相似詞」。',
    '  - 題目是一句話，要考的那一個寫成 ＿＿，答案只有組裡的那一個；每一個至少兩句，只有兩個的組至少三句。試填組裡的每一個，有兩個說得通就改句子。',
    '  - 每一個都寫分辨的線索，放在自己目標底下的記憶錨點。',
    '  - 規則寫得更細的（例如英文介系詞的組用整個片語當名稱）照規則。',
    '- 「學生已有的學習目標」每一項寫 `ID 名稱｜出處｜第一題`，第一題是那個目標現在的第一題。這次的內容和它們比對：',
    '  - 換了情境，答題靠的還是同一個判準：加題，寫在「加進已有的學習目標」。例如兩題都要用「地勢平坦、交通方便」解釋人口分布，換了地點也是加題。',
    '  - 要用新的機制才答得對：另立新的學習目標。例如新題要用「工作機會吸引人口」才答得對，就另立。',
    '  - 拿不準是不是同一個（第一題和名稱對不上、只涵蓋一部分、要看圖才答得出、合起來仍確認不了）：寫成完整的新目標放進候選卡片，理由那一行寫 `理由：可能重複 <ID>｜<哪裡拿不準>`。這種不算進候選卡片最多 5 個的上限，上限只算其他的候選。',
    '  - 提到已有的學習目標一律用這份清單的 ID，不要自己編。',
    '  - 兩個引言框的寫法與順序（加進已有的放在學習目標之後，候選卡片放在最後）：',
    '',
    '    ```markdown',
    '    > [!note] 加進已有的學習目標',
    '    > - <ID> <已有的名稱>',
    '    >     - 出處：<這次的頁碼>',
    '    >     - <新的題目> :: <答案>',
    '',
    '    > [!note]- 候選卡片',
    '    > - <新目標的名稱>',
    '    >     - 理由：可能重複 <ID>｜<哪裡拿不準>',
    '    >     - 出處：<這次的頁碼>',
    '    >     - <題目> :: <答案>',
    '    ```',
    '',
    '- 一課分成幾篇時，篇名照 `國二上英文 L3 <篇名>` 寫，例如 `國二上英文 L3 單字`，單獨一行、前面不加 `#`。',
    '- 不要寫學習目標 ID 與屬性區，程式會加。',
    '- 回覆的最後單獨一行寫 `<<<完>>>`。',
    '- 整段回覆放進**一個**程式碼區塊：第一行寫 ````markdown（四個反引號），最後一行寫 ````，`<<<完>>>` 是框裡的最後一行。家長會按程式碼區塊的「複製」把它貼回來，框外不用寫說明。',
  ].join('\n'));
  // R3 的科目多一句三段的標記；沒有已有目標寫「無」；家長調整與教材照填。
  const science = taskSection(form({ adjust: '這次最多 8 個目標', material: '課本 p.40～51 的照片' }), subject('science'), []);
  assert.ok(science.includes('- 家長調整：這次最多 8 個目標\n- 教材：附件（課本 p.40～51 的照片）\n- 學生已有的學習目標：無\n'));
  assert.ok(science.includes('- 照規則交三段，標記照抄（`<<<全貌>>>`、`<<<架構>>>`、`<<<卡組>>>`）。'));
  assert.ok(!taskSection(form({ subject: 'general', unit: '睡眠講座' }), subject('general'), []).includes('篇名'));
});

void test('§3 學生由年級學期換算；認不得的照原字', () => {
  assert.deepEqual(['國二上', '小五上', '高三下', '八上', '五年級'].map(studentOf), ['國中二年級（國二上）', '國小五年級（小五上）', '高中三年級（高三下）', '國中二年級（國二上）', '五年級']);
});

void test('§2 已有目標：同科、之前或相同的年級學期，草稿與轉錄稿不算，認不得的年級學期只算相同的；照年級學期、單元、筆記順序', () => {
  const deck = (term: string, subjectName: string, unit: string, status: string, body: string) =>
    parseDeck(`---\n年級學期: ${term}\n科目: ${subjectName}\n單元: ${unit}\n狀態: ${status}\n---\n\n${body}`);
  const decks = [
    { path: 'b.md', deck: deck('國二上', '自然', '2-1 溶液', '暫停', '- 能說出溶質 ^bbbbb2\n    - 出處：p.40\n    - 溶質是什麼？ :: 被溶解的物質\n- 能說出溶劑 ^ccccc2\n    - 溶劑是什麼？ :: 溶解別人的物質') },
    { path: 'a.md', deck: deck('國一下', '自然', '3-1 酵素', '啟用', '- 能說出酵素的作用 ^aaaaa2\n    - 酵素有什麼作用？ :: 加快反應') },
    { path: 'c.md', deck: deck('國二下', '自然', '1-1 力', '啟用', '- 能說出力 ^ddddd2\n    - 力是什麼？ :: 推或拉') },
    { path: 'd.md', deck: deck('國二上', '自然', '2-3 草稿', '草稿', '- 能說出草稿 ^eeeee2\n    - 草稿？ :: 是') },
    { path: 'e.md', deck: deck('國二上', '英文', 'L1 Hi', '啟用', '- hi 英翻中 ^fffff2\n    - hi :: 嗨') },
    { path: 'f.md', deck: deck('補習班', '自然', '1 浮力', '啟用', '- 能說出浮力 ^ggggg2\n    - 浮力？ :: 向上的力') },
    { path: 'g.md', deck: deck('國二上', '自然', '2-2 沒有 ID', '啟用', '- 能說出沒有 ID\n    - 問？ :: 答') },
  ];
  assert.deepEqual(existingTargets(decks, '自然', '國二上').map(each => `${each.id} ${each.name}｜${each.source}｜${each.first ?? ''}`), [
    'aaaaa2 能說出酵素的作用｜國一下 3-1｜酵素有什麼作用？ :: 加快反應',
    'bbbbb2 能說出溶質｜國二上 2-1 p.40｜溶質是什麼？ :: 被溶解的物質',
    'ccccc2 能說出溶劑｜國二上 2-1｜溶劑是什麼？ :: 溶解別人的物質',
  ]);
  assert.deepEqual(existingTargets(decks, '自然', '補習班').map(each => each.id), ['ggggg2']);
  assert.deepEqual(existingTargets(decks, '自然', '國二上', new Set(['bbbbb2'])).map(each => each.id), ['aaaaa2', 'ccccc2']);
});

void test('§5 已有目標的第一題：問答、填空整行、多行答案用「／」接、圖寫［圖］、比較卡寫第一句、不送記憶錨點；沒有題目不寫', () => {
  const deck = (body: string) => parseDeck(`---\n年級學期: 國二上\n科目: 自然\n單元: 2-1 密度\n狀態: 啟用\n---\n\n${body}`);
  const firstOf = (body: string): string | undefined => existingTargets([{ path: 'a.md', deck: deck(body) }], '自然', '國二上')[0]?.first;
  assert.equal(firstOf('- 能甲 ^aaaaa2\n    - 記憶錨點：先記這個\n    - 密度是==質量==除以體積'), '密度是==質量==除以體積');
  assert.equal(firstOf('- 能甲 ^aaaaa2\n    - 夏天的昆蟲 ::\n        - 蚱蜢\n        - ![[蚱蜢.png]]'), '夏天的昆蟲 :: 蚱蜢／［圖］');
  assert.equal(firstOf('- 能甲 ^aaaaa2\n    - 看 ![圖](a.png) 這是什麼？ :: 甲'), '看 ［圖］ 這是什麼？ :: 甲');
  assert.equal(firstOf('- 寨（寨、塞） 相似字 ^aaaaa2\n    - 山＿＿。 :: 寨\n    - 村＿＿。 :: 寨'), '山＿＿。 :: 寨');
  assert.equal(firstOf('- 能甲 ^aaaaa2\n    - 記憶錨點：只有錨點'), undefined);
  const task = taskSection(form(), subject('science'), [{ id: 'aaaaa2', name: '能甲', source: '國二上 2-1', path: 'a.md' }]);
  assert.ok(task.includes('  - aaaaa2 能甲｜國二上 2-1\n'));
});

const R3_REPLY = [
  '<<<全貌>>>',
  '## 知識塊',
  '',
  '- 擴散：粒子不停運動',
  '<<<架構>>>',
  '## 學習目標',
  '',
  '- T01｜①｜能用粒子運動說明擴散現象',
  '<<<卡組>>>',
  '> [!note] 給家長的備註',
  '> - 例題 2-3 的濃度計算建議另外練習',
  '',
  '## 2 擴散現象',
  '',
  '- 能用粒子運動說明擴散現象',
  '    - 出處：p.44｜類型：因果',
  '    - 黑糖放進水裡，不攪拌也會慢慢變甜，為什麼？ :: 粒子**不停運動**，從**濃度高**的地方散到**濃度低**的地方',
  '',
  '> [!note] 加進已有的學習目標',
  '> - q8z3ka 能用密度判斷物體的浮沉',
  '>     - 出處：p.46',
  '>     - 雞蛋在濃鹽水裡為什麼浮起來？ :: 鹽水的**密度變大**',
  '',
  '> [!note]- 候選卡片',
  '> - 能說明溫度對溶解度的影響',
  '>     - 理由：知識快遞的內容，段考不一定考',
  '>     - 出處：p.45｜類型：因果',
  '>     - 水溫升高時，糖的溶解度會怎麼變？ :: 變**大**',
  '<<<完>>>',
  '',
].join('\n');

void test('§4 整理：CRLF、BOM、最外層圍欄一起出現；行號照原文', () => {
  const raw = '﻿\r\n```markdown\r\n<<<卡組>>>\r\n- 一\r\n```\r\n\r\n';
  const normalized = normalizeReply(raw);
  assert.deepEqual(normalized.lines, ['<<<卡組>>>', '- 一']);
  assert.deepEqual(normalized.raw, [3, 4]);
  // 四個反引號包著三個反引號：只拿掉外面那一對。
  const four = normalizeReply('````\n- 一\n```\n程式\n```\n````');
  assert.deepEqual(four.lines, ['- 一', '```', '程式', '```']);
  // 裡面有一樣長的圍欄：不算被一對包起來。
  assert.deepEqual(normalizeReply('```\n- 一\n```\n- 二\n```').lines.length, 5);
  assert.deepEqual(normalizeReply('~~~md\n- 一\n~~~').lines, ['- 一']);
});

void test('§4 分段：R3 三段齊全、少一段、卡組段空白、標記寫錯、開場白；<<<完>>> 在引言框或程式碼裡不算', () => {
  const science = subject('science');
  const ok = inspectReply(R3_REPLY, form(), science, [], nobody);
  assert.deepEqual(ok.errors, []);
  assert.equal(ok.ended, true);
  assert.equal(ok.pieces.length, 1);
  assert.deepEqual([ok.pieces[0].targets, ok.pieces[0].prompts, ok.pieces[0].candidates, ok.pieces[0].adds.length], [1, 1, 1, 1]);
  const messages = (reply: string, key = 'science', over: Partial<CardForm> = {}) => inspectReply(reply, form({ subject: key, ...over }), subject(key), [], nobody).errors.map(each => `${String(each.line)} ${each.message}`);
  assert.match(messages(R3_REPLY.replace('<<<架構>>>\n', ''))[0], /^0 少了 <<<架構>>> 那一段/);
  assert.match(messages('<<<全貌>>>\n<<<架構>>>\n<<<卡組>>>\n\n<<<完>>>\n')[0], /^3 <<<卡組>>> 這一段是空的/);
  // 三段的回覆外框只少結尾那一行（2026-12-18 國二上自然 5-1）：只說沒複製完整，不報三段都少了；整份收好就照常讀。
  assert.deepEqual(messages('````markdown\n' + R3_REPLY), ['1 回覆開頭有 ```` 的框，結尾那一行沒有複製到（或 AI 還沒寫完）：請把回覆完整複製（到最後一行 ```` 為止）再貼一次']);
  assert.deepEqual(messages('````markdown\n' + R3_REPLY + '\n````\n'), []);
  assert.match(messages(R3_REPLY.replace('<<<架構>>>', '<<<架構段>>>')).join('\n'), /5 認不得的標記 <<<架構段>>>/);
  assert.match(messages('好的，以下是：\n' + R3_REPLY)[0], /^1 第一個標記前面有其他文字/);
  assert.match(messages('好的，以下是卡組：\n\n## 2\n\n- 能說出一\n    - 一？ :: 一\n<<<完>>>', 'english', { unit: 'L3' })[0], /^1 第一行「好的，以下是卡組：」不是卡組的內容/);
  assert.match(messages(R3_REPLY + '希望有幫助\n').join('\n'), /30 <<<完>>> 後面還有文字/);
  // 尾段少貼：標記與題目都合法，但沒有 <<<完>>>；引言框或程式碼裡的 <<<完>>> 不算。
  const cut = inspectReply(R3_REPLY.replace('<<<完>>>\n', ''), form(), science, [], nobody);
  assert.deepEqual([cut.errors, cut.ended], [[], false]);
  // 指到最後一行、寫出它的原文（真人測試 2026-11-08：還沒寫完就複製，家長看不出少了 <<<完>>>）。
  const end = cut.hints.find(each => each.message.startsWith('最後一行不是 <<<完>>>'));
  assert.deepEqual([end?.line, end?.quote], [28, '> - 水溫升高時，糖的溶解度會怎麼變？ :: 變**大**']);
  const quoted = inspectReply(R3_REPLY.replace('<<<完>>>\n', '> <<<完>>>\n'), form(), science, [], nobody);
  assert.equal(quoted.ended, false);
  const english = inspectReply('## 單字\n\n- borrow 英翻中\n    - 出處：p.40\n    - borrow :: 借入\n\n```\n<<<完>>>\n```\n', form({ subject: 'english', unit: 'L3' }), subject('english'), [], nobody);
  assert.equal(english.ended, false);
  assert.deepEqual(english.errors, []);
});

const ENGLISH = [
  '國二上英文 L3 單字',
  '',
  '## 單字',
  '',
  '- borrow 英翻中',
  '    - 出處：p.40',
  '    - borrow :: 借入',
  '',
  '國二上英文 L3 文法',
  '',
  '## 文法',
  '',
  '- 能用 be going to 說未來的計畫',
  '    - 出處：p.42',
  '    - 我明天要去游泳。I ＿＿ swim tomorrow. :: am going to',
  '<<<完>>>',
].join('\n');
const englishForm = form({ subject: 'english', unit: 'L3 Sports: Week 1', supplement: false });
const inspectEnglish = (reply: string) => inspectReply(reply, englishForm, subject('english'), [], nobody);
const errorsOf = (reply: string) => inspectEnglish(reply).errors.map(each => `${String(each.line)} ${each.message}`);

void test('§4 拆篇：沒有篇名行是一篇（檔名照 D-081）；兩篇照篇名；篇名重複、空篇、只有候選框的一篇都擋', () => {
  const whole = inspectReply(R3_REPLY, form(), subject('science'), [], nobody);
  assert.equal(whole.pieces[0].name, '國二上自然 2-2 水溶液（卡片）');
  const two = inspectEnglish(ENGLISH);
  assert.deepEqual(two.errors, []);
  assert.deepEqual(two.pieces.map(piece => [piece.name, piece.targets]), [['國二上英文 L3 單字', 1], ['國二上英文 L3 文法', 1]]);
  assert.match(errorsOf(ENGLISH.replace('國二上英文 L3 文法', '國二上英文 L3 單字')).join('\n'), /9 篇名「國二上英文 L3 單字」出現了兩次/);
  assert.match(errorsOf('國二上英文 L3 單字\n\n國二上英文 L3 文法\n\n- 能說出一\n    - 一？ :: 一\n<<<完>>>').join('\n'), /1 「國二上英文 L3 單字」沒有任何學習目標/);
  const onlyCandidates = '國二上英文 L3 單字\n\n- borrow 英翻中\n    - borrow :: 借入\n\n國二上英文 L3 補充\n\n> [!note]- 候選卡片\n> - lend 英翻中\n>     - 理由：課本沒有\n>     - lend :: 借出\n<<<完>>>';
  assert.match(errorsOf(onlyCandidates).join('\n'), /6 「國二上英文 L3 補充」沒有任何學習目標/);
});

// tasks/existing-only-piece.md：一篇只有「加進已有的學習目標」時併進相鄰的一篇，不擋整份（2026-11-23 試用的英文短例）。
const ADD_BOX = ['> [!note] 加進已有的學習目標', '> - k3m9x2 borrow 英翻中', '>     - 出處：p.42', '>     - I borrowed a pen from Amy. 句中 borrowed 的意思？ :: 借入'];
const WORD = ['## 單字', '', '- lend 英翻中', '    - 出處：p.40', '    - lend :: 借出'];
const CANDIDATE = ['> [!note]- 候選卡片', '> - loan 英翻中', '>     - 理由：課本沒有', '>     - 出處：p.40', '>     - loan :: 貸款'];
const englishReply = (...pieces: [string, string[]][]): string => [...pieces.flatMap(([title, body]) => [`國二上英文 L3 ${title}`, '', ...body, '']), '<<<完>>>'].join('\n');
const sentBorrow: ExistingTarget[] = [{ id: 'k3m9x2', name: 'borrow 英翻中', source: 'L2 p.30', path: 'Essence Cards/學業/國二上/英文/L2.md' }];
const nowBorrow = (): ExistingNow => ({ kind: 'one', path: sentBorrow[0].path, name: 'borrow 英翻中' });
const mergeHint = /「國二上英文 L3 (\S+)」只有加進已有的學習目標：併進「國二上英文 L3 (\S+)」一起存/;

void test('§4 拆篇：只有加進已有的一篇併進上一篇，不擋整份；存草稿只有一份、ID 照舊轉成連結', () => {
  const reply = englishReply(['單字', WORD], ['文法', ADD_BOX]);
  const read = inspectReply(reply, englishForm, subject('english'), sentBorrow, nowBorrow);
  assert.deepEqual(read.errors, []);
  assert.deepEqual(read.pieces.map(piece => [piece.name, piece.targets, piece.adds.map(add => add.id)]), [['國二上英文 L3 單字', 1, ['k3m9x2']]]);
  const hint = read.hints.find(each => mergeHint.test(each.message));
  assert.ok(hint, JSON.stringify(read.hints));
  assert.equal(hint.line, reply.split('\n').indexOf('國二上英文 L3 文法') + 1);
  assert.deepEqual(mergeHint.exec(hint.message)!.slice(1), ['文法', '單字']);
  const plan = planDraft(read, englishForm, subject('english'), sentBorrow, nowBorrow, counter(), new Set(), '2026-12-10');
  assert.equal(plan.decks.length, 1);
  assert.ok(plan.decks[0].text.endsWith('\n    - lend :: 借出\n\n> [!note] 加進已有的學習目標\n> - [[L2#^k3m9x2|borrow 英翻中]]\n>     - 出處：p.42\n>     - I borrowed a pen from Amy. 句中 borrowed 的意思？ :: 借入\n'), plan.decks[0].text);
  assert.ok(!plan.decks[0].text.includes('國二上英文 L3 文法'));
});

void test('§4 拆篇：只有加進已有的一篇在最前面時併進下一篇；有小標題也併', () => {
  const read = inspectEnglish(englishReply(['文法', ['## 文法', '', ...ADD_BOX]], ['單字', WORD]));
  assert.deepEqual(read.errors, []);
  assert.deepEqual(read.pieces.map(piece => [piece.name, piece.targets, piece.adds.length]), [['國二上英文 L3 單字', 1, 1]]);
  assert.deepEqual(mergeHint.exec(read.hints.map(each => each.message).join('\n'))!.slice(1), ['文法', '單字']);
});

void test('§4 拆篇：收的那一篇有候選卡片時，加題的框放在候選之前、中間隔空行；檢查不多出位置的提示', () => {
  const reply = englishReply(['單字', [...WORD, '', ...CANDIDATE]], ['文法', ADD_BOX]);
  const read = inspectEnglish(reply);
  assert.deepEqual(read.errors, []);
  assert.ok(!read.hints.some(each => /放在學習目標之後|候選卡片只有一段/.test(each.message)), JSON.stringify(read.hints));
  const plan = planDraft(read, englishForm, subject('english'), [], nobody, counter(), new Set(), '2026-12-10');
  const text = plan.decks[0].text;
  assert.ok(text.includes('\n>     - I borrowed a pen from Amy. 句中 borrowed 的意思？ :: 借入\n\n> [!note]- 候選卡片\n'), text);
  assert.ok(text.indexOf('> [!note] 加進已有的學習目標') > text.indexOf('    - lend :: 借出'));
});

void test('§4 拆篇：只有加題、另外有備註或候選的一篇，或每一篇都沒有目標，照舊擋', () => {
  const note = ['> [!note] 給家長的備註', '> - 課本這一頁的例句和習作不同'];
  assert.match(errorsOf(englishReply(['單字', WORD], ['文法', [...note, '', ...ADD_BOX]])).join('\n'), /「國二上英文 L3 文法」沒有任何學習目標/);
  assert.match(errorsOf(englishReply(['單字', WORD], ['文法', [...ADD_BOX, '', ...CANDIDATE]])).join('\n'), /「國二上英文 L3 文法」沒有任何學習目標/);
  const none = errorsOf(englishReply(['文法', ADD_BOX], ['補充', ADD_BOX.map(line => line.replace('k3m9x2', 'p4n8w6'))])).join('\n');
  assert.match(none, /「國二上英文 L3 文法」沒有任何學習目標/);
  assert.match(none, /「國二上英文 L3 補充」沒有任何學習目標/);
});

void test('§4 拆篇：篇與篇之間的分隔線（L2 第四輪 1）：頂格的分隔線結束清單，下一行的篇名照認；整類：五種分隔線 × 前後有沒有空行', () => {
  const lines = ENGLISH.split('\n'), at = lines.indexOf('國二上英文 L3 文法');
  for (const rule of ['---', '***', '- - -', '___', '* * *']) for (const around of [['', rule], [rule], ['', rule, ''], [rule, '']]) {
    const reply = [...lines.slice(0, at - 1), ...around, ...lines.slice(at)].join('\n');
    const read = inspectEnglish(reply);
    assert.deepEqual([read.errors, read.pieces.map(piece => [piece.name, piece.targets])], [[], [['國二上英文 L3 單字', 1], ['國二上英文 L3 文法', 1]]], JSON.stringify(around));
  }
  // 分隔線後面少了清單符號的題目不會悄悄接在上一項：和沒有分隔線時一樣是多出的段落（不符），列在檢查結果裡。
  const lost = [...lines.slice(0, at - 1), '', '---', '這個字是什麼意思？ :: 借入', '', ...lines.slice(at)];
  const no = lost.indexOf('這個字是什麼意思？ :: 借入') + 1;
  assert.ok(check(lost.join('\n'), { subject: '英文' }).issues.some(each => each.level === '不符' && each.code === 'para' && each.line === no), String(no));
});

// Codex 契約查核 2026-12-10 F1：篇名行前面少了空行，被讀成上一項的接續，兩篇悄悄存成一篇。
void test('§4 拆篇：頂格的篇名行緊接在清單後面也照篇名拆，存的卡組在篇名前後照分開的寫法', () => {
  const glued = ENGLISH.replace('    - borrow :: 借入\n\n國二上英文 L3 文法', '    - borrow :: 借入\n國二上英文 L3 文法');
  assert.notEqual(glued, ENGLISH);
  const read = inspectEnglish(glued);
  assert.deepEqual(read.errors, []);
  assert.deepEqual(read.pieces.map(piece => [piece.name, piece.targets]), [['國二上英文 L3 單字', 1], ['國二上英文 L3 文法', 1]]);
  const plan = planDraft(read, englishForm, subject('english'), [], nobody, counter(), new Set(), '2026-12-10');
  assert.ok(plan.decks[0].text.endsWith('    - borrow :: 借入\n'), plan.decks[0].text);
  assert.ok(plan.decks[1].text.includes('- 能用 be going to 說未來的計畫'), plan.decks[1].text);
  // 縮排的、在程式碼區塊裡的、和篇名只有開頭相同的，照舊是內容。
  const indented = ENGLISH.replace('    - borrow :: 借入\n\n國二上英文 L3 文法', '    - borrow :: 借入\n      國二上英文 L3 文法\n\n國二上英文 L3 文法');
  assert.deepEqual(inspectEnglish(indented).pieces.map(piece => piece.name), ['國二上英文 L3 單字', '國二上英文 L3 文法']);
  const other = ENGLISH.replace('    - borrow :: 借入\n\n國二上英文 L3 文法', '    - borrow :: 借入\n國二上英文 L3文法課\n\n國二上英文 L3 文法');
  assert.deepEqual(inspectEnglish(other).pieces.map(piece => piece.name), ['國二上英文 L3 單字', '國二上英文 L3 文法']);
});

// Codex 契約查核 2026-12-10 F2：兩個框中間少了空行，併成一個框，候選變成加進已有。
void test('§4 拆篇：引言框的標題行緊接在另一個框後面也分成兩個框，候選照候選、加題照加題', () => {
  const reply = englishReply(['單字', [...WORD, '', ...ADD_BOX, ...CANDIDATE]]);
  const read = inspectReply(reply, englishForm, subject('english'), sentBorrow, nowBorrow);
  assert.deepEqual(read.errors, []);
  assert.deepEqual(read.pieces.map(piece => [piece.targets, piece.adds.map(add => add.id), piece.candidates]), [[1, ['k3m9x2'], 1]]);
  const plan = planDraft(read, englishForm, subject('english'), sentBorrow, nowBorrow, counter(), new Set(), '2026-12-10');
  assert.ok(plan.decks[0].text.includes('>     - I borrowed a pen from Amy. 句中 borrowed 的意思？ :: 借入\n\n> [!note]- 候選卡片\n'), plan.decks[0].text);
  // 框裡程式碼區塊示範的標題行是內容，不拆（PR #217 Codex P2）：存的卡組照原文。
  const fenced = englishReply(['單字', [...WORD, '', '> [!note] 給家長的備註', '> - 引言框的標題這樣寫：', '>', '> ```', '> [!note]- 候選卡片', '> ```', '>', '> - 寫在最後']]);
  const kept = inspectEnglish(fenced);
  assert.deepEqual([kept.errors, kept.pieces.map(piece => piece.candidates)], [[], [0]]);
  assert.ok(planDraft(kept, englishForm, subject('english'), [], nobody, counter(), new Set(), '2026-12-10').decks[0].text.includes('> ```\n> [!note]- 候選卡片\n> ```\n'));
  // L2 R1：框的第一行就開程式碼區塊、清單項目那一行開程式碼區塊（範例的標題行用 Tab 縮排），範例照樣是內容。
  const example = ['> [!note]- 候選卡片', '> - lend 英翻中', '>     - 理由：範例', '>     - lend :: 借出', '> ```'];
  for (const box of [['> ```markdown', ...example], ['> - ```markdown', '>\t[!note]- 候選卡片', '>\t- lend 英翻中', '> ```']]) {
    const read = inspectEnglish(englishReply(['單字', [...WORD, '', ...box]]));
    assert.deepEqual(read.pieces.map(piece => piece.candidates), [0], box[0]);
    assert.ok(planDraft(read, englishForm, subject('english'), [], nobody, counter(), new Set(), '2026-12-10').decks[0].text.includes(box.join('\n') + '\n'), box[0]);
  }
  // 錯誤的行號照原文：補的空行不讓後面的行號往後移。
  const bad = englishReply(['單字', [...WORD, '', ...ADD_BOX, ...CANDIDATE, '', '國二上英文 L3 單字', '', ...WORD]]);
  const twice = inspectReply(bad, englishForm, subject('english'), sentBorrow, nowBorrow).errors.find(each => each.message.includes('出現了兩次'));
  assert.equal(twice?.line, bad.split('\n').lastIndexOf('國二上英文 L3 單字') + 1);
});

void test('§4 拆篇：分隔線只歸還開著的項目（L2 第五輪）：前一項被後面的項目結束了就不算；整類：頂格的篇名行一律拆篇', () => {
  const tail = ['國二上英文 L3 文法', '', '- 能用 be going to 說未來的計畫', '    - 我明天要去游泳。I ＿＿ swim tomorrow. :: am going to', '<<<完>>>'];
  const draft = (g1: number, g2: number, fence: boolean, blank: boolean, rule: string): string[] => {
    const under = ' '.repeat(1 + g2);
    return [
      '國二上英文 L3 單字', '',
      `-${' '.repeat(g1)}borrow 英翻中`, `${' '.repeat(1 + g1)}- borrow :: 借入`,
      `-${' '.repeat(g2)}lend 英翻中`, `${under}- lend :: 借出`,
      ...(fence ? [`${under}\`\`\``, `${under}x`, `${under}\`\`\``] : []),
      ...(blank ? [''] : []), rule, ...tail,
    ];
  };
  // 第五輪的例子：lend 的文字從第 4 欄開始，縮 2 欄的分隔線已經在它外面；borrow 被 lend 結束了，不算還開著。項目裡的圍欄之後也一樣。
  for (const fence of [false, true]) {
    const read = inspectEnglish(draft(1, 3, fence, true, '  ---').join('\n'));
    assert.deepEqual([read.errors, read.pieces.map(piece => [piece.name, piece.targets])], [[], [['國二上英文 L3 單字', 2], ['國二上英文 L3 文法', 1]]], String(fence));
  }
  // 整類：清單符號後面空 1～4 格 × 有沒有圍欄 × 前面有沒有空行 × 分隔線縮 0～7 欄。沒有擋下來的，頂格的篇名行一律拆篇（Codex 契約查核 2026-12-10 F1：
  // 筆記會把它讀成上一項的接續，存成一篇就悄悄把下一篇併進來）；拆開的兩篇各自讀得回同樣的目標數。
  for (const g1 of [1, 2, 3, 4]) for (const g2 of [1, 2, 3, 4]) for (const fence of [false, true]) for (const blank of [false, true]) for (let k = 0; k < 8; k++) {
    const read = inspectEnglish(draft(g1, g2, fence, blank, ' '.repeat(k) + '---').join('\n'));
    if (read.errors.length === 0) assert.deepEqual(read.pieces.map(piece => [piece.name, piece.targets]), [['國二上英文 L3 單字', 2], ['國二上英文 L3 文法', 1]], JSON.stringify({ g1, g2, fence, blank, k }));
  }
  // 項目裡先有標題或備註框、再接分隔線：草稿在下一行的篇名拆開（listTree 會把篇名留在項目裡）。拆開之後每一篇各自寫成一個檔、各自重讀，
  // 目標照樣各在自己那一篇；不拆的話第二篇的目標會寫進第一篇的檔，篇名藏在項目裡。
  for (const inside of [['  ## 補充'], ['  > [!note] 給家長的備註', '  > 課本 p.40'], ['  > [!note] 給家長的備註', '  > 課本 p.40', '']]) {
    const lines = ['國二上英文 L3 單字', '', '- borrow 英翻中', '    - borrow :: 借入', ...inside, '  ---', ...tail];
    const read = inspectEnglish(lines.join('\n'));
    assert.deepEqual([read.errors, read.pieces.map(piece => [piece.name, piece.targets])], [[], [['國二上英文 L3 單字', 1], ['國二上英文 L3 文法', 1]]], inside.join('|'));
    for (const piece of read.pieces) assert.equal(parseDeck(piece.lines.map(line => lines[line]).join('\n')).targets.length, piece.targets, piece.name);
  }
});

void test('§4 拆篇：篇名字串在答案的接續行、引言框、程式碼裡不拆；第一篇前的備註框併入、候選框擋；檔名不能用的字換成全形', () => {
  const inside = [
    '國二上英文 L3 單字', '', '- borrow 英翻中', '    - borrow :: 借入', '    國二上英文 L3 文法', '',
    '> [!note] 給家長的備註', '> 國二上英文 L3 文法', '', '```', '國二上英文 L3 文法', '```', '<<<完>>>',
  ].join('\n');
  assert.deepEqual(inspectEnglish(inside).pieces.map(piece => piece.name), ['國二上英文 L3 單字']);
  const noteFirst = inspectEnglish('> [!note] 給家長的備註\n> - 課本 p.40 可能印錯\n\n' + ENGLISH);
  assert.deepEqual(noteFirst.errors, []);
  assert.equal(noteFirst.pieces[0].lines[0], 0);
  assert.match(errorsOf('> [!note]- 候選卡片\n> - lend 英翻中\n>     - 理由：x\n>     - lend :: 借出\n\n' + ENGLISH).join('\n'), /^1 第一個篇名前面還有內容：請移到它所屬的那一篇/);
  const odd = inspectReply('國二上英文 L3 A/B: "c"?\n\n- borrow 英翻中\n    - borrow :: 借入\n<<<完>>>', form({ subject: 'english', unit: 'L3' }), subject('english'), [], nobody);
  assert.equal(odd.pieces[0].name, '國二上英文 L3 A／B： ＂c＂？');
});

void test('§4 疑似篇名（R2-5）：年級學期、科目、編號不同的純文字與 ## 都擋；相同但寫成 ## 擋；## 2 擴散現象不受影響', () => {
  const body = '\n\n- borrow 英翻中\n    - borrow :: 借入\n<<<完>>>';
  assert.deepEqual(errorsOf('國二上英文 L3 單字' + body), []);
  assert.match(errorsOf('## 國二上英文 L3 單字' + body)[0], /^1 篇名請另起一行，不加 #/);
  for (const wrong of ['國二下英文 L3 單字', '國二上自然 L3 單字', '國二上英文 L4 單字', '## 國二上英文 L4 單字', '### 國一上國語 2 課文']) {
    assert.match(errorsOf(wrong + body)[0], /^1 這一行像篇名，但和這次填的單元不同/, wrong);
  }
  assert.deepEqual(errorsOf('## 2 擴散現象' + body), []);
});

void test('§4 檢查：check-syntax 算錯誤的擋（缺答案、pick-mixed、比較卡認不出來）、行號照原文；不符的提示；AI 寫的屬性區擋', () => {
  const science = subject('science');
  // 候選框裡缺答案：擋，行號是原文的第 24 行（題目那一行）。
  const missing = inspectReply(R3_REPLY.replace('>     - 水溫升高時，糖的溶解度會怎麼變？ :: 變**大**', '>     - 水溫升高時，糖的溶解度會怎麼變？ ::'), form(), science, [], nobody);
  assert.deepEqual(missing.errors.map(each => each.line), [28]);
  // 開頭包了一層圍欄、前面有兩行空行：行號照貼上的原文。
  const fenced = inspectReply('\n\n```markdown\n' + R3_REPLY.replace('>     - 水溫升高時，糖的溶解度會怎麼變？ :: 變**大**', '>     - 水溫升高時，糖的溶解度會怎麼變？ ::') + '```\n', form(), science, [], nobody);
  assert.deepEqual(fenced.errors.map(each => each.line), [31]);
  const chinese = subject('chinese');
  const pick = '<<<全貌>>>\n無\n<<<架構>>>\n無\n<<<卡組>>>\n## 相似字\n\n- 寨（寨、塞） 相似字\n    - 出處：p.1\n    - 山＿＿。 :: 寨\n    - 寨是什麼？ :: 防守的地方\n<<<完>>>';
  const mixed = inspectReply(pick, form({ subject: 'chinese', term: '小五上', unit: 'L7 詩' }), chinese, [], nobody);
  // pick-mixed 指在不是比較句的那一題（原文第 11 行），直接說答案該是哪個字（真人測試 2026-11-08）。
  assert.deepEqual(mixed.errors.map(each => [each.line, each.quote, each.message]), [[11, '- 寨是什麼？ :: 防守的地方', '比較題的每一題都要是「題目裡一個 ＿＿，答案是 寨」：這一題不是，請改成這樣的句子，或刪掉這一題']]);
  const yaml = inspectEnglish('---\n狀態: 啟用\n---\n## 單字\n\n- borrow 英翻中\n    - borrow :: 借入\n<<<完>>>');
  assert.match(yaml.errors.map(each => `${String(each.line)} ${each.message}`).join('\n'), /1 AI 寫了屬性區/);
  // 不符：每個字少於兩句、自然的「能……」以外的名稱照樣提示；英文的名稱不提示。
  const few = inspectReply(pick.replace('    - 寨是什麼？ :: 防守的地方\n', ''), form({ subject: 'chinese', term: '小五上', unit: 'L7 詩' }), chinese, [], nobody);
  assert.deepEqual(few.errors, []);
  assert.ok(few.hints.some(each => each.message.includes('每個字至少兩句')));
  assert.ok(!inspectEnglish(ENGLISH).hints.some(each => each.message.includes('「能……」')));
  // 英文預設：出處沒寫就是這一課，不提示（english.md）。自然照樣提示。
  const noSource = ENGLISH.split('\n').filter(line => !line.includes('出處：')).join('\n');
  assert.ok(!inspectEnglish(noSource).hints.some(each => each.message.startsWith('沒有出處')));
  assert.ok(inspectReply(R3_REPLY.replace('出處：p.44｜類型：因果', '類型：因果'), form(), science, [], nobody).hints.some(each => each.message.startsWith('沒有出處')));
});

void test('§4 正式解析器判成錯誤的目標要擋（L2-3）：中翻英答案方向錯、多行、連結，本文、候選框都一樣，行號與原文對得上；合法的單行與多個答案不擋', () => {
  const english = subject('english');
  const f = form({ subject: 'english', unit: 'L3 Sports' });
  const body = (lines: string[]) => ['## 單字', '', '- borrow 中翻英', '    - 出處：p.40', ...lines, '<<<完>>>'].join('\n');
  const invalid = /中翻英的答案只能是單行英文/;
  for (const lines of [['    - 借入 :: 借'], ['    - 借入 ::', '        - borrow', '        - lend'], ['    - 借入 :: [[borrow]]']]) {
    const result = inspectReply(body(lines), f, english, [], nobody);
    assert.equal(result.errors.filter(each => invalid.test(each.message)).length, 1, JSON.stringify(result.errors));
    assert.equal(result.errors[0].line, 5);
    assert.equal(result.errors[0].quote, lines[0].trim());
  }
  for (const answer of ['borrow', 'borrow | lend', 'borrow from']) assert.deepEqual(inspectReply(body([`    - 借入 :: ${answer}`]), f, english, [], nobody).errors, [], answer);
  // 候選卡片與加進已有的學習目標：之後會被搬出去出題，同一類的錯誤也要擋，行號指原文。
  const boxed = (title: string, name: string) => ['## 單字', '', '- borrow 英翻中', '    - 出處：p.40', '    - borrow :: 借入', '', `> [!note]- ${title}`, `> - ${name}`, ...title === '候選卡片' ? ['>     - 理由：課本只出現一次'] : ['>     - 出處：p.41'], '>     - 借出 :: 借', '<<<完>>>'].join('\n');
  for (const [title, name] of [['候選卡片', 'lend 中翻英'], ['加進已有的學習目標', 'k3m9qa lend 中翻英']]) {
    const result = inspectReply(boxed(title, name), f, english, [], nobody);
    assert.equal(result.errors.filter(each => invalid.test(each.message)).length, 1, title + JSON.stringify(result.errors));
    assert.equal(result.errors.find(each => invalid.test(each.message))!.line, 10, title);
  }
  // 不重複回報：缺答案、一行兩個 ID 這些原本就擋的，各只有一項。
  const noAnswer = inspectReply(['## 單字', '', '- 能說出 A', '    - 出處：p.40', '    - A？ ::', '<<<完>>>'].join('\n'), f, english, [], nobody);
  assert.equal(noAnswer.errors.length, 1, JSON.stringify(noAnswer.errors));
  const twoIds = inspectReply(['## 單字', '', '- 能說出 ^aaaaaa A ^bbbbbb', '    - 出處：p.40', '    - A？ :: 是', '<<<完>>>'].join('\n'), f, english, [], nobody);
  assert.equal(twoIds.errors.length, 1, JSON.stringify(twoIds.errors));
});

void test('§4 候選卡片的比較組和本文同一套擋法（R2-6）：混了別種題目、認不出來都擋，行號對得上；合法的候選不擋', () => {
  const english = subject('english');
  const f = form({ subject: 'english', unit: 'L3 Sports' });
  const box = (lines: string[]) => ['## 單字', '', '- borrow 英翻中', '    - 出處：p.40', '    - borrow :: 借入', '', '> [!note]- 候選卡片', ...lines, '<<<完>>>'].join('\n');
  const mixed = inspectReply(box(['> - lend（borrow、lend） 比較', '>     - 理由：課本只出現一次', '>     - Can you ＿＿ me a pen? :: lend', '>     - lend 是什麼？ :: 借出']), f, english, [], nobody);
  assert.equal(mixed.errors.length, 1, JSON.stringify(mixed.errors));
  assert.equal(mixed.errors[0].line, 11);
  assert.match(mixed.errors[0].message, /比較題的每一題都要是/);
  const unknown = inspectReply(box(['> - lend 比較', '>     - 理由：課本只出現一次', '>     - Can you ＿＿ me a pen? :: lend']), f, english, [], nobody);
  assert.equal(unknown.errors.length, 1, JSON.stringify(unknown.errors));
  assert.equal(unknown.errors[0].line, 8);
  const legal = inspectReply(box(['> - lend（borrow、lend） 比較', '>     - 理由：課本只出現一次', '>     - Can you ＿＿ me a pen? :: lend', '>     - Please ＿＿ him your book. :: lend']), f, english, [], nobody);
  assert.deepEqual(legal.errors, []);
});

void test('§4 複製時清單結構跑掉（真人測試 2026-11-07）：縮排被壓平、清單符號被跳脫都擋，一篇一個原因、指到第一處、寫出處數；程式碼區塊照常讀', () => {
  const broken = (reply: string) => inspectEnglish(reply).errors.map(each => `${String(each.line)} ${each.message}`);
  // Gemini 的複製按鈕：每一行都變成最上層的 `* `，縮排全部不見。
  const flat = ['國二上英文 L3 單字', '', '* borrow 英翻中', '* borrow :: 借入', '* 例句：I borrow a pen. 我借了一支筆。', '', '* lend 英翻中', '* lend :: 借出', '<<<完>>>'].join('\n');
  assert.deepEqual(broken(flat), ['3 回覆的縮排或清單符號在複製時跑掉了（這一篇共 5 處）：請按 AI 回覆裡程式碼區塊右上角的「複製」，再整段貼一次']);
  // ChatGPT 的複製按鈕：縮排留著，但有的清單符號被跳脫成 `\-`，讀成一般段落；底下的題目變成最上層的題目。
  const escaped = ENGLISH.replace('- 能用 be going to 說未來的計畫', '\\- 能用 be going to 說未來的計畫').replace('    - 出處：p.42\n', '')
    .replace('<<<完>>>', '- 能用 will 說未來\n    - 我會幫你。I ＿＿ help you. :: will\n<<<完>>>');
  assert.deepEqual(broken(escaped), ['13 回覆的縮排或清單符號在複製時跑掉了（這一篇共 2 處）：請按 AI 回覆裡程式碼區塊右上角的「複製」，再整段貼一次']);
  // 照新的提示放進四個反引號的程式碼區塊、整段（含框）貼回：拿掉框照常讀，<<<完>>> 認得。
  const fenced = inspectEnglish('````markdown\n' + ENGLISH + '\n````\n');
  assert.deepEqual([fenced.errors, fenced.ended, fenced.pieces.length], [[], true, 2]);
  // 出處與類型分兩行（data-position）不是複製造成的，卡組照樣讀得懂：照舊只提示。
  const twoData = inspectEnglish(ENGLISH.replace('    - 出處：p.40\n', '    - 出處：p.40\n    - 類型：記憶\n'));
  assert.deepEqual(twoData.errors, []);
  assert.ok(twoData.hints.some(each => each.message.startsWith('AI 把資料寫成一行')));
});

void test('§4 <<<完>>> 後面的圍欄與引用標記（真人測試 2026-11-08）：Gemini 的框沒收好、接著 [cite: …] 時略過；別的文字照樣擋；每項寫出那一行的原文', () => {
  // 按程式碼區塊的「複製」：框的結尾符號後面接了引用標記，框沒收好，那一行一起被複製。
  const cite = inspectEnglish(ENGLISH + '\n````[cite: 1, 2, 36]\n');
  assert.deepEqual([cite.errors, cite.ended, cite.pieces.length], [[], true, 2]);
  assert.equal(cite.normalized.lines.at(-1), '<<<完>>>');
  // 整段連框一起複製：開頭的 ````markdown 和結尾那一行照樣配成一對拿掉；只剩引用標記的行、空行也略過。
  const whole = inspectEnglish('````markdown\n' + ENGLISH + '\n````[cite: 1]\n[cite_start][cite: 3]\n\n');
  assert.deepEqual([whole.errors, whole.ended, whole.normalized.lines[0]], [[], true, '國二上英文 L3 單字']);
  // 結尾符號和開頭配不起來（比較短）：開頭的圍欄留著，照舊擋第一行。
  assert.match(errorsOf('````markdown\n' + ENGLISH + '\n```[cite: 1]\n')[0], /^1 第一行「````markdown」不是卡組的內容/);
  // 外框只少複製結尾那一行（2026-12-18 國二上自然 5-1）：照樣擋下，只說這一件，不報三段都少了。
  for (const mark of ['````', '~~~']) {
    assert.deepEqual(errorsOf(`${mark}markdown\n` + ENGLISH + '\n'), [`1 回覆開頭有 ${mark} 的框，結尾那一行沒有複製到（或 AI 還沒寫完）：請把回覆完整複製（到最後一行 ${mark} 為止）再貼一次`]);
  }
  // 引用標記以外還有字：照舊擋，寫出那一行。
  const talk = inspectEnglish(ENGLISH + '\n希望這些卡片有幫助 [cite: 1]\n');
  assert.deepEqual(talk.errors.map(each => [each.line, each.quote, each.message.split('：')[0]]), [[17, '希望這些卡片有幫助 [cite: 1]', '<<<完>>> 後面還有文字']]);
  // 太長的一行截到 80 個字，連續空白併成一個。
  const long = inspectEnglish(ENGLISH.replace('    - borrow :: 借入', '    - borrow :: 借入\n    - 他向我借了一支筆，因為他忘了帶自己的筆來學校上課，所以下課後還給我。下次他再忘記帶筆，我還是會借給他，因為我們是好朋友。He ＿＿ a pen from me. ::'));
  const quote = long.errors.find(each => each.line === 8)?.quote;
  assert.equal(quote, '- 他向我借了一支筆，因為他忘了帶自己的筆來學校上課，所以下課後還給我。下次他再忘記帶筆，我還是會借給他，因為我們是好朋友。He ＿＿ a pen from m…');
  // lend 那一組混了一題過去式（真人測試的原句）：說答案該是 lend，寫出那一題。
  const lend = ENGLISH.replace('<<<完>>>', ['### 比較', '- lend（borrow、lend） 比較', '    - Could you ＿＿ me your pen? :: lend', '    - My brother will ＿＿ his bike to me. :: lend',
    '    - The clerk ＿＿ his jacket to the cold man yesterday. :: lent', '    - 記憶錨點：**lend** A **to** B：把東西借出去給別人', '<<<完>>>'].join('\n'));
  assert.deepEqual(inspectEnglish(lend).errors.map(each => [each.line, each.quote, each.message]),
    [[20, '- The clerk ＿＿ his jacket to the cold man yesterday. :: lent', '比較題的每一題都要是「題目裡一個 ＿＿，答案是 lend」：這一題不是，請改成這樣的句子，或刪掉這一題']]);
});

void test('§4 整理、分段、拆篇用同一套區塊邊界（L2-7）：縮排在清單裡的 <<<完>>> 不算；多重結尾不拿掉；內層圍欄長度不同時框裡的字不算', () => {
  const english = subject('english');
  const f = form({ subject: 'english', unit: 'L3' });
  const list = ['國二上英文 L3 單字', '', '## 單字', '', '- borrow 英翻中', '    - 出處：p.40', '    - borrow :: 借入'];
  // 縮排在清單裡：不是最外層的結束標記，要家長確認。
  for (const end of ['  <<<完>>>', '    <<<完>>>']) assert.equal(inspectReply([...list, end].join('\n'), f, english, [], nobody).ended, false, end);
  assert.equal(inspectReply([...list, '', '      <<<完>>>'].join('\n'), f, english, [], nobody).ended, false);
  // 頂格接在最後一題下一行、隔空行頂格：是結束標記。
  for (const lines of [[...list, '<<<完>>>'], [...list, '', '<<<完>>>']]) {
    const result = inspectReply(lines.join('\n'), f, english, [], nobody);
    assert.equal(result.ended, true);
    assert.deepEqual(result.errors, []);
  }
  // 結尾只認一個結尾符號：多重尾巴不拿掉，擋下。
  const frame = (tail: string[]) => ['````', ...list, '<<<完>>>', ...tail].join('\n');
  assert.deepEqual(inspectReply(frame(['````[cite: 1]']), f, english, [], nobody).errors, []);
  assert.ok(inspectReply(frame(['````[cite: 1]', '~~~']), f, english, [], nobody).errors.length > 0);
  assert.ok(inspectReply(frame(['````', '````']), f, english, [], nobody).errors.length > 0);
  // 結尾符號和開頭的圍欄配不起來：不當成一對。
  assert.ok(inspectReply(frame(['~~~~']), f, english, [], nobody).errors.length > 0);
  // 「複製程式碼」沒有開頭、帶回單一結尾（Gemini 實測）：照樣通過。
  assert.deepEqual(inspectReply([...list, '<<<完>>>', '````[cite: 1, 2]'].join('\n'), f, english, [], nobody).errors, []);
  // 沒有外框的回覆裡，四個反引號的程式碼框內有三個反引號與篇名：框裡的字不拆篇。
  const code = [...list, '    - 寫法', '', '````', '```', '國二上英文 L3 文法', '```', '````', '', '<<<完>>>'].join('\n');
  const nested = inspectReply(code, f, english, [], nobody);
  assert.equal(nested.pieces.length, 1, JSON.stringify(nested.pieces.map(each => each.name)));
  assert.equal(nested.ended, true);
  // 框裡的 <<<完>>> 不算（長度不同的內層圍欄也一樣）。
  const inner = inspectReply([...list, '', '````', '```', '<<<完>>>', '```', '````'].join('\n'), f, english, [], nobody);
  assert.equal(inner.ended, false);
});

void test('§4 同一句提示合成一列時，每一行的原文都留著（L2-10），超過五處也一樣', () => {
  const hints = [2, 4, 6, 8, 10, 12].map(line => ({ line, message: '附件沒有圖檔，這張圖不會顯示', quote: `- 第 ${String(line)} 行的圖 ![[a.png]]` }));
  assert.deepEqual(groupHints([...hints, { line: 20, message: '只有一處', quote: '- 別的' }]), [
    { text: '附件沒有圖檔，這張圖不會顯示（共 6 處）', lines: hints.map(each => `第 ${String(each.line)} 行「${each.quote}」`) },
    { text: '第 20 行「- 別的」：只有一處', lines: [] },
  ]);
  // 從檢查一路接過來：兩張圖各自的原文都在。
  const reply = ['## 單字', '', '- borrow 英翻中', '    - borrow :: 借入 ![[a.png]]', '- lend 英翻中', '    - lend :: 借出 ![[b.png]]', '<<<完>>>'].join('\n');
  const grouped = groupHints(inspectReply(reply, form({ subject: 'english', unit: 'L3' }), subject('english'), [], nobody).hints).find(each => each.text.startsWith('附件沒有圖檔'))!;
  assert.deepEqual(grouped.lines, ['第 4 行「- borrow :: 借入 ![[a.png]]」', '第 6 行「- lend :: 借出 ![[b.png]]」']);
});

void test('§4 清單裡沒關的圍欄不會吃到清單外面（R2-9）；最外層沒關的圍欄裡的標記照舊不算', () => {
  const english = subject('english');
  const f = form({ subject: 'english', unit: 'L3' });
  const first = ['## 單字', '', '- borrow 英翻中', '  - 出處：p.40', '  - borrow :: 借入', '  ```js', '  const a = 1;'];
  const second = ['- lend 英翻中', '  - 出處：p.41', '  - lend :: 借出'];
  const result = inspectReply([...first, ...second, '<<<完>>>'].join('\n'), f, english, [], nobody);
  assert.equal(result.ended, true);
  assert.equal(result.pieces[0].targets, 2);
  // 清單裡有關好的圍欄：照舊。
  assert.equal(inspectReply([...first, '  ```', ...second, '<<<完>>>'].join('\n'), f, english, [], nobody).ended, true);
  // 最外層沒關的圍欄：標記在框裡，不算。
  assert.equal(inspectReply(['## 單字', '', '- borrow 英翻中', '  - 出處：p.40', '  - borrow :: 借入', '', '```js', 'x', '<<<完>>>'].join('\n'), f, english, [], nobody).ended, false);
});

void test('§4 清單內的圍欄照清單裡的相對縮排認（R3-7）：四格、Tab、更深一層的範例不算壞題目；和正式解析器同一個邊界', () => {
  const english = subject('english');
  const f = form({ subject: 'english', unit: 'L3' });
  const first = ['## 單字', '', '- borrow 英翻中', '    - 出處：p.40', '    - borrow :: 借入'];
  const second = ['- lend 英翻中', '    - 出處：p.41', '    - lend :: 借出'];
  const clean = (lines: string[]) => {
    const text = lines.join('\n');
    const result = inspectReply(text, f, english, [], nobody);
    assert.deepEqual(result.errors, [], text);
    assert.equal(result.ended, true, text);
    assert.equal(result.pieces[0].targets, 2, text);
    assert.equal(parseDeck(text.replace('<<<完>>>', '')).targets.length, 2, text);
  };
  // 四格、成對，框裡有長得像清單的字。
  clean([...first, '    ```', '    - ::', '    ```', ...second, '<<<完>>>']);
  // 結束符號縮排不同、框比較長、波浪號。
  clean([...first, '    ````js', '    - ::', '      ````', ...second, '<<<完>>>']);
  clean([...first, '    ~~~', '    - ::', '    ~~~', ...second, '<<<完>>>']);
  // 沒關：清單項目結束就結束，不吃到第二個目標與 <<<完>>>。
  clean([...first, '    ```', '    - ::', ...second, '<<<完>>>']);
  // Tab 縮排，以及更深一層的項目底下。
  clean([...first, '\t```', '\t- ::', '\t```', ...second, '<<<完>>>']);
  clean([...first, '        ```', '        - ::', '        ```', ...second, '<<<完>>>']);
  // 框裡的結束標記不算。
  clean([...first, '    ```', '    <<<完>>>', '    ```', ...second, '<<<完>>>']);
  // 圍欄後面還有同一個目標的題目（R4-3）：第二題不是頂格的壞題目，兩題都算。
  for (const fence of [['    ```', '    x', '    ```'], ['    ~~~', '    <<<完>>>', '    國二上英文 L3 文法', '    ~~~'], ['  ```', '  x', '  ```']]) {
    const lines = [...first, ...fence, '    - borrowed :: 借了', ...second, '<<<完>>>'];
    clean(lines);
    assert.equal(parseDeck(lines.join('\n').replace('<<<完>>>', '')).targets[0].prompts.length, 2, lines.join('\n'));
  }
  // 頂格的圍欄照舊結束清單：後面的縮排題目沒有目標可以掛，要擋。
  assert.notDeepEqual(inspectReply([...first, '```', 'x', '```', '    - borrowed :: 借了', ...second, '<<<完>>>'].join('\n'), f, english, [], nobody).errors, []);
  // 不在清單裡的四格不是圍欄：不會吃掉後面的目標。
  const top = inspectReply(['## 單字', '', '    ```', '', ...first.slice(2), '<<<完>>>'].join('\n'), f, english, [], nobody);
  assert.equal(top.ended, true);
  assert.equal(top.pieces[0].targets, 1);
});

void test('§4 AI 自己寫的 ID：只拿掉新目標與候選名稱行行尾的（不限 6 碼）；行中、一行兩個擋；題目、答案、加進已有的不動', () => {
  const science = subject('science');
  const withIds = R3_REPLY
    .replace('- 能用粒子運動說明擴散現象\n', '- 能用粒子運動說明擴散現象 ^k3m9x2\n')
    .replace('> - 能說明溫度對溶解度的影響', '> - 能說明溫度對溶解度的影響 ^my-own-id')
    .replace('從**濃度低**的地方', '從**濃度低**的地方 ^abc234');
  const result = inspectReply(withIds, form(), science, [], nobody);
  assert.deepEqual(result.errors, []);
  assert.deepEqual(result.removed.map(each => [result.normalized.raw[each.line], each.text]), [[15, '^k3m9x2'], [25, '^my-own-id']]);
  const middle = inspectReply(R3_REPLY.replace('- 能用粒子運動說明擴散現象\n', '- 能用 ^k3m9x2 粒子運動說明擴散現象\n'), form(), science, [], nobody);
  assert.match(middle.errors.map(each => `${String(each.line)} ${each.message}`).join('\n'), /15 學習目標名稱那一行中間有 ID/);
  const two = inspectReply(R3_REPLY.replace('- 能用粒子運動說明擴散現象\n', '- 能用粒子運動 ^k3m9x2 說明擴散現象 ^p7q2w8\n'), form(), science, [], nobody);
  assert.equal(two.errors.length, 1);
});

void test('§4 加進已有的學習目標：ID 不在送出的清單裡、找不到、重複或需要新版、不在同一篇都只提示，照原文留著', () => {
  const sent: ExistingTarget[] = [{ id: 'q8z3ka', name: '能用密度判斷物體的浮沉', source: '國二上 2-1 p.46', path: 'Essence Cards/學業/國二上/自然/2-1.md' }];
  const science = subject('science');
  const hints = (now: (id: string) => ExistingNow, list = sent) => inspectReply(R3_REPLY, form(), science, list, now).hints.filter(each => each.line === 20).map(each => each.message);
  assert.deepEqual(hints(() => ({ kind: 'one', path: sent[0].path, name: '能用密度判斷浮沉' })), []);
  assert.match(hints(nobody, [])[0], /不在這次送出的已有學習目標裡/);
  assert.match(hints(nobody)[0], /找不到學習目標/);
  assert.match(hints(() => ({ kind: 'unusable' }))[0], /重複或需要新版/);
  assert.match(hints(() => ({ kind: 'one', path: 'Essence Cards/別篇.md', name: 'x' }))[0], /已經不在送出時的那一篇/);
});

void test('§5 存草稿的全文：屬性用 YAML 序列化（L3 Sports: Week 1 讀回來仍是草稿）、新目標與候選配 ID、快照本文同一組 ID、加進已有的轉成連結', () => {
  const sent: ExistingTarget[] = [{ id: 'q8z3ka', name: '能用密度判斷物體的浮沉', source: '國二上 2-1 p.46', path: 'Essence Cards/學業/國二上/自然/國二上自然 2-1 密度（卡片）.md' }];
  const now = (): ExistingNow => ({ kind: 'one', path: sent[0].path, name: '能用密度判斷浮沉' });
  const withId = R3_REPLY.replace('- 能用粒子運動說明擴散現象\n', '- 能用粒子運動說明擴散現象 ^k3m9x2\n');
  const inspection = inspectReply(withId, form({ unit: '2-2 水溶液: 濃度' }), subject('science'), sent, now);
  const plan = planDraft(inspection, form({ unit: '2-2 水溶液: 濃度' }), subject('science'), sent, now, counter(), new Set(), '2026-11-07');
  assert.equal(plan.decks.length, 1);
  const [deck] = plan.decks;
  assert.equal(deck.path, 'Essence Cards/學業/國二上/自然/國二上自然 2-2 水溶液： 濃度（卡片）.md');
  assert.ok(deck.text.startsWith('---\n年級學期: 國二上\n科目: 自然\n單元: "2-2 水溶液: 濃度"\n狀態: 草稿\n---\n\n> [!note] 給家長的備註\n'));
  const parsed = parseDeck(deck.text);
  assert.equal(parsed.props.status, 'draft');
  assert.deepEqual(parsed.props.unit, { code: '2-2', name: '水溶液: 濃度' });
  assert.deepEqual(deck.ids, ['aaaaa2', 'bbbbb2']);
  assert.ok(deck.text.includes('\n- 能用粒子運動說明擴散現象 ^aaaaa2\n'));
  assert.ok(deck.text.includes('\n> - 能說明溫度對溶解度的影響 ^bbbbb2\n'));
  assert.ok(deck.text.includes('\n> - [[國二上自然 2-1 密度（卡片）#^q8z3ka|能用密度判斷浮沉]]\n'));
  assert.ok(!deck.text.includes('<<<'));
  assert.equal(deck.sha256, sha256Hex(deck.text));
  // 快照本文：三段與 <<<完>>> 照原文，名稱行多了同一組 ID、少了 AI 的 ID；加進已有的照原文。
  assert.ok(plan.snapshotBody.startsWith('<<<全貌>>>\n'));
  assert.ok(plan.snapshotBody.includes('\n- 能用粒子運動說明擴散現象 ^aaaaa2\n') && plan.snapshotBody.includes('\n> - 能說明溫度對溶解度的影響 ^bbbbb2\n'));
  assert.ok(plan.snapshotBody.includes('\n> - q8z3ka 能用密度判斷物體的浮沉\n') && plan.snapshotBody.endsWith('<<<完>>>\n'));
  assert.deepEqual(plan.edits, ['第 15 行 拿掉 ^k3m9x2']);
  assert.equal(plan.snapshotPath, 'Essence Cards/紀錄/AI 輸出/2026-11-07 國二上自然 2-2 水溶液： 濃度.md');
});

void test('§5 疑似重複的理由：存草稿時 ID 照加題的同一套核對轉成連結；核對不到的照原文、提示', () => {
  const sent: ExistingTarget[] = [{ id: 'q8z3ka', name: '能用密度判斷物體的浮沉', source: '國二上 2-1 p.46', path: 'Essence Cards/學業/國二上/自然/2-1.md' }];
  const reply = R3_REPLY.replace('>     - 理由：知識快遞的內容，段考不一定考', '>     - 理由：可能重複 q8z3ka｜第一題要看圖');
  const science = subject('science');
  const now = (): ExistingNow => ({ kind: 'one', path: sent[0].path, name: '能用密度判斷浮沉' });
  const ok = inspectReply(reply, form(), science, sent, now);
  const plan = planDraft(ok, form(), science, sent, now, counter(), new Set(), '2026-11-16');
  assert.ok(plan.decks[0].text.includes('\n>     - 理由：可能重複 [[2-1#^q8z3ka|能用密度判斷浮沉]]｜第一題要看圖\n'), plan.decks[0].text);
  assert.ok(plan.snapshotBody.includes('\n>     - 理由：可能重複 q8z3ka｜第一題要看圖\n'));
  const missing = inspectReply(reply, form(), science, sent, nobody);
  assert.ok(missing.hints.some(each => /找不到學習目標「q8z3ka」：理由裡的 ID 照原文留著/.test(each.message)), JSON.stringify(missing.hints));
  const kept = planDraft(missing, form(), science, sent, nobody, counter(), new Set(), '2026-11-16');
  assert.ok(kept.decks[0].text.includes('\n>     - 理由：可能重複 q8z3ka｜第一題要看圖\n'));
});

// 題型模組 A1（任務說明 §1-5）：草稿寫的需要版本改用 needsOf，比原本多算答案是組裡別的字（pick-answer-invalid）的目標。
// 那是錯誤：草稿的檢查退件（check.ts 的 pick-answer-invalid → reply.ts 的錯誤 → planDraft 丟錯），存不進去，所以存得進去的草稿寫的需要版本不變。
void test('§5 比較句的答案是組裡別的字：草稿的檢查退件、planDraft 不存', () => {
  const pick = '<<<全貌>>>\n無\n<<<架構>>>\n無\n<<<卡組>>>\n## 相似字\n\n- 寨（寨、塞） 相似字\n    - 出處：p.1\n    - 山＿＿。 :: 寨\n    - 大＿＿車。 :: 塞\n<<<完>>>';
  const chineseForm = form({ subject: 'chinese', term: '小五上', unit: 'L7 詩兩首' });
  const inspected = inspectReply(pick, chineseForm, subject('chinese'), [], nobody);
  assert.deepEqual(inspected.errors.map(each => [each.line, each.quote]), [[11, '- 大＿＿車。 :: 塞']]);
  assert.throws(() => planDraft(inspected, chineseForm, subject('chinese'), [], nobody, counter(), new Set(), '2026-11-07'), /還有擋住的錯誤/);
});

void test('§5 有比較卡的篇寫需要版本；一般知識只寫狀態；檔名撞名往後加（同資料夾、別的資料夾、大小寫不同、 2 已經有人用）', () => {
  const pick = '<<<全貌>>>\n無\n<<<架構>>>\n無\n<<<卡組>>>\n## 相似字\n\n- 寨（寨、塞） 相似字\n    - 出處：p.1\n    - 山＿＿。 :: 寨\n    - 木＿＿。 :: 寨\n    - 記憶錨點：下面是**木**\n- 塞（寨、塞） 相似字\n    - 出處：p.1\n    - ＿＿車。 :: 塞\n    - ＿＿住。 :: 塞\n    - 記憶錨點：下面是**土**\n<<<完>>>';
  const chineseForm = form({ subject: 'chinese', term: '小五上', unit: 'L7 詩兩首' });
  const inspected = inspectReply(pick, chineseForm, subject('chinese'), [], nobody);
  assert.deepEqual(inspected.errors, []);
  const taken = new Set(['小五上國語 l7 詩兩首（卡片）', '小五上國語 l7 詩兩首（卡片） 2']);
  const plan = planDraft(inspected, chineseForm, subject('chinese'), [], nobody, counter(), taken, '2026-11-07');
  assert.equal(plan.decks[0].path, 'Essence Cards/學業/小五上/國語/小五上國語 L7 詩兩首（卡片） 3.md');
  assert.match(plan.decks[0].text, /^---\n年級學期: 小五上\n科目: 國語\n單元: L7 詩兩首\n狀態: 草稿\n需要版本: 0\.4\.0\n---\n/);
  assert.equal(parseDeck(plan.decks[0].text).props.need, '0.4.0');
  const general = inspectReply('## 睡眠\n\n- 能說出睡眠的階段\n    - 出處：[[睡眠講座]]\n    - 睡眠分哪幾個階段？ :: 淺睡、深睡、快速動眼\n<<<完>>>', form({ subject: 'general', unit: '睡眠講座' }), subject('general'), [], nobody);
  const generalPlan = planDraft(general, form({ subject: 'general', unit: '睡眠講座' }), subject('general'), [], nobody, counter(), new Set(), '2026-11-07');
  assert.equal(generalPlan.decks[0].path, 'Essence Cards/睡眠講座（卡片）.md');
  assert.ok(generalPlan.decks[0].text.startsWith('---\n狀態: 草稿\n---\n\n## 睡眠\n'));
  assert.equal(generalPlan.snapshotPath, 'Essence Cards/紀錄/AI 輸出/2026-11-07 睡眠講座.md');
  // 同一次的兩篇不互撞；配號照篇的順序。
  const two = planDraft(inspectEnglish(ENGLISH), englishForm, subject('english'), [], nobody, counter(), new Set(['國二上英文 l3 單字']), '2026-11-07');
  assert.deepEqual(two.decks.map(deck => [deck.path.split('/').pop(), deck.ids]), [['國二上英文 L3 單字 2.md', ['aaaaa2']], ['國二上英文 L3 文法.md', ['bbbbb2']]]);
  assert.ok(two.decks[0].text.startsWith('---\n年級學期: 國二上\n科目: 英文\n單元: "L3 Sports: Week 1"\n狀態: 草稿\n---\n\n## 單字\n'));
});

void test('§7 啟用確認的計數照啟用後實際排得進去的（L2-11）：暫停、寫法有問題、ID 重複、還沒有 ID 的都不算', () => {
  const text = ['---', '狀態: 草稿', '---', '',
    '- 能說出 A ^aaaaa2', '    - A？ :: 是',
    '- 能說出 B ^bbbbb2', '    - 狀態：暫停', '    - B？ :: 是',
    '- 能說出 C ^ccccc2', '    - C？ ::',
    '- 能說出 D ^ddddd2', '    - D？ :: 是',
    '- 能說出 E', '    - E？ :: 是', ''].join('\n');
  assert.deepEqual(activationCounts(text, target => target.id === 'ddddd2'), { ready: 1, malformed: 1, paused: 1, stopped: 1, noId: 1 });
  assert.deepEqual(activationCounts('---\n狀態: 草稿\n---\n\n- 能說出 A ^aaaaa2\n    - 狀態：暫停\n    - A？ :: 是\n', () => false), { ready: 0, malformed: 0, paused: 1, stopped: 0, noId: 0 });
});

void test('§3 待貼回的工作：最多 5 個、14 天；過期的只丟還沒開始存草稿的；缺欄位的不能用', () => {
  const day = 86_400_000;
  const job = (id: string, ms: number, saved = false) => ({
    id, copiedAt: 'x', copiedMs: ms, form: form(), subject: { key: 'science', label: '自然', subject: '自然', r3: true },
    parts: [{ name: '任務段', version: '提示 v1', text: 't', sha256: sha256Hex('t') }], promptSha: 'p', existing: [],
    save: saved ? { reply: 'r', replySha: 's', service: null, startedAt: 'x', decks: [], snapshotPath: 'p', snapshotBase: 'p', snapshotBody: 'b', edits: [], published: null } : null,
  });
  const now = 100 * day;
  const read = readJobs([job('a', now - 15 * day), job('b', now - 15 * day, true), ...['c', 'd', 'e', 'f', 'g', 'h'].map((id, i) => job(id, now - i * day)), { id: 'broken' }], now);
  assert.deepEqual(read.jobs.map(each => each.id), ['b', 'c', 'd', 'e', 'f', 'g']);
  assert.deepEqual([read.broken, read.expired], [1, 2]);
  assert.deepEqual(readJobs('not a list', now), { jobs: [], broken: 0, expired: 0 });
});

void test('§5 疑似重複只認候選名稱底下第一個直接一層的理由：題目底下、程式圍欄裡、第二個理由的同樣字樣照原文（L2 R7）', () => {
  const sent: ExistingTarget[] = [{ id: 'q8z3ka', name: '能用密度判斷物體的浮沉', source: '國二上 2-1 p.46', path: 'Essence Cards/學業/國二上/自然/2-1.md' }];
  const now = (): ExistingNow => ({ kind: 'one', path: sent[0].path, name: '能用密度判斷浮沉' });
  const science = subject('science');
  const lookalike = [
    '>         - 理由：可能重複 q8z3ka｜巢狀的一行',
    '>         ```',
    '>         - 理由：可能重複 q8z3ka｜這是一行測試文字',
    '>         ```',
    '>     - 理由：可能重複 q8z3ka｜第二個理由',
  ];
  const reply = R3_REPLY.replace('>     - 理由：知識快遞的內容，段考不一定考', '>     - 理由：補充')
    .replace('>     - 水溫升高時，糖的溶解度會怎麼變？ :: 變**大**', ['>     - 水溫升高時，糖的溶解度會怎麼變？ :: 變**大**', ...lookalike].join('\n'));
  const inspected = inspectReply(reply, form(), science, sent, now);
  assert.deepEqual(inspected.errors, []);
  assert.ok(!inspected.hints.some(each => each.message.includes('理由裡的 ID')), JSON.stringify(inspected.hints));
  const plan = planDraft(inspected, form(), science, sent, now, counter(), new Set(), '2026-11-16');
  for (const line of lookalike) assert.ok(plan.decks[0].text.includes('\n' + line + '\n'), line);
});

void test('0.7.1 貼回的出處讀法有問題（位置前面有一句話）：貼上時就提示，和存檔、啟用同一句；[AI 補充]、位置後面接說明的不提示（2026-12-16 國語 L10～L12）', () => {
  const reply = (sources: string) => R3_REPLY.replace('    - 出處：p.44｜類型：因果', `    - 出處：${sources}｜類型：因果`);
  const hints = (sources: string) => inspectReply(reply(sources), form(), subject('science'), [], nobody).hints.map(each => each.message).filter(each => each.includes('的出處'));
  assert.deepEqual(hints('教師用書 備課資源庫 p.107'), ['〈能用粒子運動說明擴散現象〉的出處「教師用書 備課資源庫 p.107」：位置前面有一句話，不確定是不是出處']);
  assert.equal(hints('p.112、教師用書 備課資源庫 p.106').length, 1);
  // L2 T1：照表單的年級學期、科目、單元讀，和存成草稿之後一樣。
  assert.equal(hints('p.44 2-2').length, 1, '和存檔後一樣是 leftover');
  assert.equal(hints('國二上 p.44、p.45').length, 1, '和存檔後一樣只報一個');
  for (const fine of ['[AI 補充]', 'p.84、[AI 補充]', 'p.100（教師用書形近字）', 'p.95 語詞放大鏡', 'p.44', '2-2 p.44', '2-2 水溶液 p.44', '自然 國二上 1-3 p.20']) assert.deepEqual(hints(fine), [], fine);
});
