// 外掛英文換三層之後的比較測試工具（tasks/english-three-layer-plugin.md §4，D-263）：外掛來源的英文製作送核心＋製作＋英文 v1.0、交三段；
// 加深照外掛照舊送通用＋英文 v0.18（不交三段）；對照的設定差別照這兩組檔列。其他工具測試用 helpers/legacy-english.ts 的單段英文。
import test from 'node:test';
import assert from 'node:assert/strict';
import { readConfig } from '../tools/rule-test/config.ts';
import { groupDifferences } from '../tools/rule-test/contrast.ts';
import { buildFor, deepenRulesFor } from '../tools/rule-test/prompts.ts';

const config = () => readConfig(`
名稱: 外掛三層
課庫: 課
課: [{ 代號: L3, 表單: { 科目: english, 年級學期: 國二上, 單元: L3 } }]
組:
  - { 名稱: 外掛, 規則: { 外掛: english } }
  - 名稱: 舊英文
    規則: { commit: HEAD, 檔案: [apps/Cards/docs/card-rules/common.md, apps/Cards/docs/card-rules/english.md] }
    加深規則: { commit: HEAD, 檔案: [apps/Cards/docs/card-rules/common.md, apps/Cards/docs/card-rules/english.md] }
生成: [{ 生成器: claude, 模型: claude-sonnet-5-5, 份數: 2 }]
評審: [{ 評審: codex, 模型: gpt-6.2-sol }, { 評審: claude, 模型: claude-fable-5-2 }]
門檻: { 基準: 舊英文, 候選: [外掛], 生成器: [claude], 收益: [{ 指標: 傷到學習, 至少: 20% }] }
`);

void test('外掛來源的英文：製作送三層的三份、任務段交三段；加深送通用＋英文 v0.18', () => {
  const { groups, lessons } = config();
  const plugin = groups[0];
  const built = buildFor(plugin.steps[0].rules, { lesson: lessons[0], snapshot: null, testFolder: '' });
  assert.deepEqual(built.parts.map(part => [part.name, part.version]), [['共用核心', 'v1.0'], ['製作', 'v1.0'], ['英文', 'v1.0']]);
  assert.ok(built.text.includes('<<<卡組>>>'), '任務段要交三段');
  assert.deepEqual(deepenRulesFor(plugin).map(rule => [rule.name, rule.version]), [['通用', 'v0.16'], ['英文', 'v0.18']]);
});

// 已知缺口（backlog 技術債「比較測試工具…不認三層核心」）：外掛英文的任務段其實也不送點選填空說明、用精簡清單，對照還沒列這兩項。
void test('對照的設定差別：外掛英文的規則檔是三層的三份、任務段三段是要；加深規則檔和舊英文相同', () => {
  const [plugin, old] = config().groups;
  assert.deepEqual(groupDifferences(plugin, old), [
    '規則來源：甲 外掛 english（凍結時的工作樹）、乙 檔案（commit HEAD）',
    '規則檔：只有甲有 apps/Cards/docs/card-rules/core.md、apps/Cards/docs/card-rules/make.md、apps/Cards/docs/card-rules/english-v1.md；只有乙有 apps/Cards/docs/card-rules/common.md、apps/Cards/docs/card-rules/english.md',
    '任務段 三段：甲 要、乙 不要',
    '加深規則來源：甲 外掛 english（凍結時的工作樹）、乙 檔案（commit HEAD）',
  ]);
});

void test('檔案來源的英文照這一組的「三段」：沒寫是不要，任務段不交三段；寫了要才交（PR #204 Codex P2）', () => {
  const { groups, lessons } = config();
  const source = groups[1].steps[0].rules;
  if (source.kind !== 'files') throw Error('舊英文應該是檔案來源');
  assert.equal(source.task.threeSections, false);
  assert.ok(!buildFor(source, { lesson: lessons[0], snapshot: null, testFolder: '' }).text.includes('<<<卡組>>>'), '三段不要時任務段不該交三段');
  const three = { ...source, task: { ...source.task, threeSections: true } };
  assert.ok(buildFor(three, { lesson: lessons[0], snapshot: null, testFolder: '' }).text.includes('<<<卡組>>>'));
});
