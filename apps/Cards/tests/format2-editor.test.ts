import test from 'node:test';
import assert from 'node:assert/strict';
import { EditorState } from '@codemirror/state';
import { editSource, fieldFixes, fixField, parseDeck, sourceHolders } from '../src/core/deck/index.ts';
import type { SourceEditAction } from '../src/core/deck/index.ts';
import { scanTokens } from '../src/obsidian/lock.ts';
import { markup, sourceFieldTarget, targetAt } from '../src/obsidian/markup.ts';

// 格式 2 在編輯器裡（tasks/format-2-reader.md §5 PR 5）：標示、填出處、鎖 ID。位置與改完的全文寫死。

const DECK = `---
年級學期: 國二上
科目: 英文
單元: U5
格式: 2
---

## 選交通工具

- break｜v. 打破 ^aaaaaa
    - 出處：p.40
    - 例句：Who broke my cup? 誰打破了我的杯子？
    - 拼字：Don't ==break== the window.
    - 過去式：打破 :: broke
    - 過去分詞：The cup is broken.
- 上車用 on 還是 in ^bbbbbb
    - 比較：on;;in
    - Get ==on== the bus.
    - Get ＿＿ the taxi. :: in
- 沿用：[[國一下英文 U2#^cccccc|quit]]
    - 出處：p.41
    - 拼字：戒菸 :: quit
- 只是筆記
`;
const lineOf = (text: string, start: string): number => text.split('\n').findIndex(line => line.startsWith(start));
const parse = (text: string) => parseDeck(text, { layout: true });

void test('標示：一項一條左線（好幾份進度也是一條，沿用也有）；有開頭詞的 :: 也變淡紫；錯誤標在寫錯的那一行', () => {
  const m = markup({ isDeck: () => true });
  const state = EditorState.create({ doc: DECK, extensions: [m.extension] });
  const text = (from: number, to = state.doc.lineAt(from).to): string => state.sliceDoc(from, to);
  const at = (kind: string) => m.marks(state).filter(mark => mark.kind === kind);
  assert.deepEqual(at('target').map(mark => text(mark.from)), ['- break｜v. 打破 ^aaaaaa', '- 上車用 on 還是 in ^bbbbbb', '- 沿用：[[國一下英文 U2#^cccccc|quit]]']);
  assert.deepEqual(at('separator').map(mark => state.doc.lineAt(mark.from).text.slice(0, mark.from - state.doc.lineAt(mark.from).from).trim()), ['- 過去式：打破', '- Get ＿＿ the taxi.', '- 拼字：戒菸']);
  assert.deepEqual(at('error').map(mark => [text(mark.from, mark.to), mark.tip]), [['過去分詞：The cup is broken.', '「過去分詞」這一行沒有答案：寫成 ==答案==，或「題目 :: 答案」']]);
  assert.deepEqual(at('hint'), []);
  assert.deepEqual(scanTokens(state.doc).map(token => token.id), ['aaaaaa', 'bbbbbb']);
});

void test('填出處：游標在一筆或沿用的任何一行都找得到那一項；一般筆記沒有', () => {
  const deck = parse(DECK), at = (start: string) => targetAt(deck, lineOf(DECK, start) + 1)?.name;
  assert.deepEqual(['- break', '    - 拼字：Don', '    - 過去分詞', '    - Get ＿', '- 沿用', '    - 拼字：戒菸', '- 只是筆記'].map(at), ['break｜v. 打破', 'break｜v. 打破', 'break｜v. 打破', '上車用 on 還是 in', '沿用：quit', '沿用：quit', undefined]);
  assert.deepEqual(['    - 出處：p.40', '    - 出處：p.41', '    - 例句'].map(start => sourceFieldTarget(deck, lineOf(DECK, start) + 1)?.name), ['break｜v. 打破', '沿用：quit', undefined]);
});

void test('填出處寫回：只多那一段，後面的比較組、沿用與每一份進度都不變；沿用那一項也能填', () => {
  const write = (start: string, action: SourceEditAction, version = '0.8.0') => editSource({ text: DECK, target: lineOf(DECK, start), action, version });
  const cases: [string, SourceEditAction, string][] = [
    ['- break', { kind: 'add', text: 'p.42', own: true }, DECK.replace('出處：p.40', '出處：p.40、p.42')],
    ['- break', { kind: 'replace', part: 0, text: 'p.9', own: true }, DECK.replace('出處：p.40', '出處：p.9')],
    ['- 上車', { kind: 'add', text: 'p.42', own: true }, DECK.replace('    - 比較', '    - 出處：p.42\n    - 比較')],
    ['- 沿用', { kind: 'add', text: 'p.42', own: true }, DECK.replace('出處：p.41', '出處：p.41、p.42')],
  ];
  for (const [start, action, want] of cases) {
    const result = write(start, action);
    assert.ok(result.ok, JSON.stringify(result));
    assert.equal(result.text, want);
  }
  assert.deepEqual(write('- break', cases[0][1], '0.7.1'), { ok: false, reason: '這篇需要新版的外掛才能改', failure: null });
});

void test('半形冒號一次改完，沿用底下的也改，每一筆只算一次；寫成別的字的不猜是出處', () => {
  const half = DECK.replaceAll('出處：', '出處:').replace('    - 例句', '    - 來源：p.9\n    - 例句');
  assert.deepEqual(fieldFixes(half).map(fix => [fix.kind, fix.line]), [['colon', lineOf(half, '    - 出處:p.40')], ['colon', lineOf(half, '    - 出處:p.41')]]);
  const fixed = fixField({ text: half, fix: { kind: 'colon' }, version: '0.8.0' });
  assert.ok(fixed.ok);
  assert.equal(fixed.text, half.replaceAll('出處:', '出處：'));
});

void test('sourceHolders：照行號，沿用帶著自己的出處', () => {
  assert.deepEqual(sourceHolders(parse(DECK)).map(({ name, fields }) => [name, fields.sources]), [['break｜v. 打破', ['p.40']], ['上車用 on 還是 in', []], ['沿用：quit', ['p.41']]]);
});
