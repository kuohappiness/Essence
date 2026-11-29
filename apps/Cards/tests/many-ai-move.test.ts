import test from 'node:test';
import assert from 'node:assert/strict';
import { introBoxes, moveItems, refOf } from '../src/core/ai/index.ts';
import { parseDeck } from '../src/core/deck/index.ts';
import { kindSingle } from './helpers/kinds.ts';

// 一列好幾個的組搬進本文（L2 第一輪 R1，tasks/matching-many.md §7）：many 是整組算的，搬進來讓同一組的 many 改變是預期的，
// 寫前核對不比它。整類：本文那一組（沒有／一列一個／一列好幾個）× 搬的那一項（答案一個／好幾個）× 候選或加深的學習目標，
// 再加一次搬兩項的兩種。預期值手寫：都搬得進去、答案那一行逐字不變、整組的 many 照搬完的答案、再按一次不改任何字。
const HEAD = '---\n科目: 社會\n---\n\n';
const OPTIONS = '選項：A;;B;;C;;D;;E';
const OTHER = '- 能說出北部的海岸 ^coasx2\n    - 北部的海岸是哪一種？ :: 岩岸\n';
const BODY = {
  none: OTHER,
  one: OTHER + `- 能說出鹿港的名產 ^rukab2\n    - 鹿港的名產有哪些？ :: A\n    - ${OPTIONS}\n`,
  many: OTHER + `- 能說出鹿港的名產 ^rukab2\n    - 鹿港的名產有哪些？ :: A;;D;;E\n    - ${OPTIONS}\n`,
} as const;
const ANSWERS = { one: 'B', many: 'C;;D' } as const;
type Where = 'candidate' | 'deepen';
const TITLE: Record<Where, string> = { candidate: '> [!note]- 候選卡片', deepen: '> [!note] 加深的學習目標' };
/** 框裡的一項：名稱、ID、題目與選項行（候選多一行理由）。 */
const item = (where: Where, name: string, id: string, question: string): string[] => [
  `> - ${name} ^${id}`, ...where === 'candidate' ? ['>     - 理由：x'] : [], `>     - ${question}`, `>     - ${OPTIONS}`,
];
const boxed = (where: Where, ...items: string[][]): string => '\n' + [TITLE[where], ...items.flat()].join('\n') + '\n';
const dajia = (where: Where, answer: string): string[] => item(where, '能說出大甲的名產', 'dajab2', `大甲的名產有哪些？ :: ${answer}`);
const refsOf = (text: string) => introBoxes(text).flatMap(each => each.items.map(refOf));
const add = (text: string, refs = refsOf(text)) => moveItems(text, refs, { elsewhere: () => false });
/** 搬得進去、答案那一行逐字不變、同一組的 many 都是 want、拿搬之前的那幾項再按一次不改任何字（L2 第二輪 R6：框已經拿掉，重新找框一定是空的）。 */
function movesIn(text: string, answers: readonly string[], want: boolean, label: string): void {
  const refs = refsOf(text);
  assert.ok(refs.length > 0, label);
  const plan = add(text, refs);
  assert.deepEqual(plan.left, [], label);
  assert.ok(plan.text !== null, label);
  for (const answer of answers) assert.ok(plan.text.includes(` :: ${answer}\n`), `${label}｜${answer}`);
  const singles = parseDeck(plan.text).targets.flatMap(target => { const single = kindSingle(target); return single ? [single.many] : []; });
  assert.ok(singles.length >= 2 || label.includes('none'), label);
  assert.ok(singles.every(many => many === want), `${label}｜${JSON.stringify(singles)}`);
  const again = add(plan.text, refs);
  assert.deepEqual([again.text, again.left.length], [null, refs.length], label);
}

void test('R1 整類：本文那一組 × 搬的那一項答案一個或好幾個 × 候選或加深，都搬得進去，整組的 many 照搬完的答案', () => {
  for (const where of ['candidate', 'deepen'] as const) {
    for (const body of ['none', 'one', 'many'] as const) {
      for (const moved of ['one', 'many'] as const) {
        const text = HEAD + BODY[body] + boxed(where, dajia(where, ANSWERS[moved]));
        movesIn(text, [ANSWERS[moved]], body === 'many' || moved === 'many', `${where} ${body} ${moved}`);
      }
    }
  }
});

void test('R1 一次搬兩項：同一組一項好幾個一項一個；不相干的一題和同一組的一項，都搬得進去', () => {
  for (const where of ['candidate', 'deepen'] as const) {
    const waipu = item(where, '能說出外埔的名產', 'wapub2', '外埔的名產有哪些？ :: C;;D');
    movesIn(HEAD + BODY.none + boxed(where, waipu, dajia(where, 'B')), ['C;;D', 'B'], true, `${where} none pair`);
    const plain = [`> - 能說出南部的海岸 ^soutx2`, ...where === 'candidate' ? ['>     - 理由：x'] : [], '>     - 南部的海岸是哪一種？ :: 珊瑚礁海岸'];
    movesIn(HEAD + BODY.many + boxed(where, plain, dajia(where, 'B')), ['珊瑚礁海岸', 'B'], true, `${where} many unrelated`);
  }
});
