// Step 1 規則段落組裝器與策略型別測試（plans/lesson-v3-parallel.md §三-2、§三-3、§七 Step 1）：
// 驗證 next/v2/ 四份規則檔的指定 ## 標題皆可正確抽出、略過程式碼框內的 ##、缺少標題時明確報錯。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { extractSections, sectionHeadings } from '../src/core/ai/index.ts';
import type { Role, StepMessage, StepTask, StrategyNext, StrategyOptions, StrategyReplies } from '../src/core/ai/index.ts';

const V2_DIR = join(import.meta.dirname, '..', 'docs', 'card-rules', 'next', 'v2');
const readV2 = (name: string): string => readFileSync(join(V2_DIR, name), 'utf8');

const REQUIRED_SECTIONS: Readonly<Record<string, readonly string[]>> = {
  'why.md': [
    '孩子怎麼用這些卡',
    '六條底線',
    '第一步：列必學清單，畫出全貌',
    '第二步：每一枝找出「為什麼」',
    '第三步：寫題目',
    '說明怎麼寫',
    '份量',
    '和學過的連起來',
    '寫法',
    '交什麼',
  ],
  'english.md': [
    '英文：這一份要做什麼',
    '一個用法，一個「為什麼」',
    '打字題',
    '只有一個答案',
    '容易搞混的',
    '排順序',
    '一課的樣子',
  ],
  'words.md': [
    '你要做的事',
    '哪些字要做',
    '每個字怎麼寫',
    '例句',
    '拼字的句子',
    '只有一個答案',
    '變化',
    '詳解和怎麼記',
    '交什麼',
  ],
  'counter.md': [
    '你要做的事',
    '一、說明（代號 W）',
    '二、題目（代號 Q）',
    '三、連結（代號 L）',
    '怎麼回答',
  ],
};

void test('next/v2/ 四份規則檔的指定標題皆可抽出，且不會誤把程式碼框內的 ## 當標題', () => {
  for (const [file, headings] of Object.entries(REQUIRED_SECTIONS)) {
    const raw = readV2(file);
    assert.deepEqual(sectionHeadings(raw), [...headings], `${file} 的標題清單應與預期一致`);
    const combined = extractSections(raw, headings, file);
    for (const heading of headings) {
      assert.ok(combined.includes(`## ${heading}`), `${file} 應包含 ## ${heading}`);
    }
    assert.ok(!combined.includes('<!-- 以下送給 AI -->'), `${file} 不應包含標記本身`);
  }
  // 特別確認 english.md 範例程式碼框裡的 ## 標題沒有被切散。
  const sample = extractSections(readV2('english.md'), ['一課的樣子'], 'english.md');
  assert.ok(sample.includes('## 說一件事持續多久'));
  assert.ok(sample.includes('## 以後再做'));
});

void test('依呼叫端指定順序抽出子集段落，缺少標題或空陣列時明確報錯', () => {
  const why = readV2('why.md');
  const subset = extractSections(why, ['份量', '六條底線'], 'why.md');
  assert.ok(subset.indexOf('## 份量') < subset.indexOf('## 六條底線'));
  assert.ok(!subset.includes('## 第三步：寫題目'));

  assert.throws(
    () => extractSections(why, ['六條底線', '不存在的標題'], 'why.md'),
    /why\.md 找不到標題：「不存在的標題」/,
  );
  assert.throws(
    () => extractSections(why, [], 'why.md'),
    /未指定要抽取的標題/,
  );
});

void test('strategy 契約型別只使用四種抽象角色且可表達平行任務', () => {
  const roles: Role[] = ['ingest', 'core', 'counter', 'bulk'];
  const msg: StepMessage = { role: 'user', text: '測試' };
  const task: StepTask = { id: 'step-1', label: '測試步驟', role: roles[0], messages: [msg], attachMaterial: false, optional: false };
  const opts: StrategyOptions = { skipIngest: true, materialPages: null, sourceText: '純文字教材' };
  const replies: StrategyReplies = { 'step-1': 'ok' };
  const next: StrategyNext = { kind: 'run', tasks: [task] };
  assert.equal(next.tasks.length, 1);
  assert.equal(opts.skipIngest, true);
  assert.equal(replies['step-1'], 'ok');
});
