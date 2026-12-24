import test from 'node:test';
import assert from 'node:assert/strict';
import { addToNotes, entryText } from '../src/core/ai/index.ts';
import type { Addition } from '../src/core/ai/index.ts';
import { parseDeck } from '../src/core/deck/index.ts';

// 新格式的加深寫回筆記（tasks/deepen-format-2.md〈6〉）：改不回來的一段，只插入、不改寫。

const HEAD = '---\n年級學期: 國二上\n科目: 英文\n單元: U5\n狀態: 啟用\n格式: 2\n需要版本: 0.8.0\n---\n';
const NOTES = `${HEAD}
> [!note] 給家長的備註
> - 可能印錯：p.63 的 two year

## 說一件事持續多久

- 用 have 加過去分詞，說從以前到現在 ^k5t2rb
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 打字：I ==have lived== here since 2020. (live)

- for 還是 since，看是一段還是一點 ^w8n3fd
    - 選項：for;;since
    - They stayed ==for== three days.
        - 詳解：three days 是多長的一段
    - I have been here ==since== Monday.

自己寫的一句話。

## 以後再做

- have been to 和 have gone to 差在人回來了沒有 ^c4h7mz
- 倒裝句 ^d5j8na
`;
const WEAK: readonly string[] = ['- My brother has been sick ==since== last weekend.', '    - 詳解：last weekend 是開始生病的那一點', '- They have lived here ==for== half a year.'];
const LATER: readonly string[] = ['- 出處：p.64', '- 為什麼：gone 是人還在那裡，been 是已經回來了。', '- 要先會：[[國二上英文 U5 文法#^k5t2rb|用 have 加過去分詞]]', '- 選項：been;;gone', '- Where is Tom? He has ==gone== to the store.', '- I have ==been== to Japan twice.'];
const add = (text: string, id: string, lines: readonly string[], name: string | null = null): Addition => ({ id, name, lines, was: entryText(text, id)! });
const both = (text: string): Addition[] => [add(text, 'w8n3fd', WEAK), add(text, 'c4h7mz', LATER)];
function ready(text: string, additions: readonly Addition[]): string {
  const result = addToNotes(text, additions);
  assert.equal(result.kind, 'ready', JSON.stringify(result));
  return (result as { text: string }).text;
}

void test('常錯的加在那一筆最後，以後再做的寫在它那一行底下；別的字都不動', () => {
  const text = ready(NOTES, both(NOTES));
  const indent = (lines: readonly string[]): string => lines.map(line => `    ${line}\n`).join('');
  assert.equal(text, NOTES.replace('==since== Monday.\n', all => all + indent(WEAK)).replace('^c4h7mz\n', all => all + indent(LATER)));
  const [had, now] = [parseDeck(NOTES), parseDeck(text)];
  assert.deepEqual(now.targets.map(({ id, prompts }) => [id, prompts.length]), [['k5t2rb', 1], ['w8n3fd', 4], ['c4h7mz', 2]]);
  // 複習紀錄看的是鍵與每一題的指紋：原來的都在、順序照舊。
  assert.deepEqual(now.targets[1].prompts.slice(0, 2).map(prompt => prompt.fingerprint), had.targets[1].prompts.map(prompt => prompt.fingerprint));
  assert.deepEqual(now.problems.filter(({ level }) => level === 'error'), []);
});

void test('插入的拿掉和原來一字不差：換行、結尾、Tab、在中間與最後、底下原本沒有東西', () => {
  const variants: [string, string][] = [
    ['LF', NOTES], ['CRLF', NOTES.replaceAll('\n', '\r\n')], ['結尾沒有換行', NOTES.trimEnd()], ['結尾好幾行空白', NOTES + '\n  \n\n'], ['Tab', NOTES.replaceAll('    ', '\t')], ['兩格縮排', NOTES.replaceAll('    ', '  ')],
    ['星號', NOTES.replaceAll(/^(\s*)- /gm, '$1* ')], ['BOM', '\uFEFF' + NOTES], ['行尾有空白', NOTES.replace('Monday.', 'Monday.  ').replace('^c4h7mz', '^c4h7mz ')],
  ];
  for (const [name, text] of variants) for (const ids of [['w8n3fd', 'c4h7mz', 'd5j8na'], ['d5j8na'], ['w8n3fd']]) {
    const eol = text.includes('\r\n') ? '\r\n' : '\n', added = ids.map(id => add(text, id, id === 'w8n3fd' ? WEAK : LATER)), result = ready(text, added);
    let back = result;
    for (const { lines } of added) {
      const first = back.indexOf(lines[0]), last = back.indexOf(lines.at(-1)!, first) + lines.at(-1)!.length;
      assert.ok(first > 0 && last > first, name);
      back = back.slice(0, back.lastIndexOf(eol, first)) + back.slice(last);
    }
    assert.equal(back, text, name);
    assert.ok(!eol.includes('\r') || !/[^\r]\n/.test(result), name);
    assert.deepEqual(addToNotes(result, added), { kind: 'done' }, name);
    const [had, now] = [parseDeck(text), parseDeck(result)];
    for (const target of had.targets) assert.ok(now.targets.some(({ id, prompts }) => id === target.id && prompts.length >= target.prompts.length), name);
    assert.equal(now.targets.length, had.targets.length + ids.filter(id => id !== 'w8n3fd').length, name);
  }
});

void test('筆記裡有「比較」的一筆：它前面的、它自己、兩筆一起，都加得進去', () => {
  const group = (id: string, thing: string): string => `- 在裡面還是在上面 ${thing} ^${id}\n    - 比較：in;;on\n    - The ${thing} is ==in== the box.\n    - The ${thing} is ==on== the desk.\n\n`;
  const text = NOTES.replace('自己寫的一句話。\n\n', `${group('eeeeee', 'cat')}${group('ffffff', 'pen')}`), more = ['- The milk is ==in== the fridge.', '- The lamp is ==on== the wall.'];
  const keys = (deck: string): string[] => parseDeck(deck).targets.map(({ id }) => id!);
  for (const additions of [[add(text, 'w8n3fd', WEAK)], [add(text, 'eeeeee', more)], [add(text, 'w8n3fd', WEAK), add(text, 'eeeeee', more), add(text, 'ffffff', more)]]) assert.deepEqual(keys(ready(text, additions)), keys(text));
  // 選項真的變了還是擋。
  assert.equal(addToNotes(text, [add(text, 'eeeeee', ['- 比較：in;;on;;at', ...more])]).kind, 'not');
});

void test('同一批再寫一次不會多寫；別的筆改過不影響', () => {
  const added = both(NOTES), once = ready(NOTES, added);
  assert.deepEqual(addToNotes(once, added), { kind: 'done' });
  // 別的筆改字、前面多了一段、寫好之後家長又在後面加了自己的題目。
  assert.deepEqual(addToNotes(once.replace('倒裝句', '倒裝的句子').replace('half a year.', 'half a year.\n    - She has been sick ==for== a week.'), added), { kind: 'done' });
  const moved = NOTES.replace('從以前開始', '從那時候開始').replace('## 說一件事', '- 新的一筆 ^e6k9pq\n    - 甲？ :: 乙\n\n## 說一件事');
  assert.equal(ready(moved, added).replace('從那時候開始', '從以前開始').replace('- 新的一筆 ^e6k9pq\n    - 甲？ :: 乙\n\n', ''), once);
  // 寫了一筆、另一筆還沒：只補那一筆。
  assert.equal(ready(ready(NOTES, added.slice(0, 1)), added), once);
});

void test('那一筆改過、不見了、ID 重複：不寫，說是哪一筆', () => {
  const added = both(NOTES);
  assert.deepEqual(addToNotes(NOTES.replace('three days.', 'two weeks.'), added), { kind: 'not', why: 'changed', ids: ['w8n3fd'] });
  assert.deepEqual(addToNotes(NOTES.replace('差在人回來了沒有', '的差別'), added), { kind: 'not', why: 'changed', ids: ['c4h7mz'] });
  assert.deepEqual(addToNotes(NOTES.replace(/^- have been.*\n/m, ''), added), { kind: 'not', why: 'missing', ids: ['c4h7mz'] });
  assert.deepEqual(addToNotes(NOTES.replace('d5j8na', 'c4h7mz'), added), { kind: 'not', why: 'missing', ids: ['c4h7mz'] });
  // 寫好之後家長改了其中一行：不再補一份。
  assert.deepEqual(addToNotes(ready(NOTES, added).replace('half a year', 'a long time'), added), { kind: 'not', why: 'changed', ids: ['w8n3fd'] });
});

void test('會弄壞東西的不寫，只說是那一筆', () => {
  const bad: [string, string, readonly string[]][] = [
    ['沒關的程式碼區塊', 'w8n3fd', ['- I have been here ==since== noon.', '```']],
    ['又一行選項', 'w8n3fd', ['- 選項：in;;on', '- I have been here ==since== noon.']],
    ['改掉整筆的設定', 'w8n3fd', ['- 狀態：暫停', '- I have been here ==since== noon.']],
    ['只有說明、沒有題目', 'w8n3fd', ['- 怎麼記：看後面是不是一段']],
    ['題目的答案不在選項裡', 'w8n3fd', ['- I have been here ==in== noon.']],
    ['少了一層，變成新的一筆', 'c4h7mz', ['出處：p.64', '## 標題']],
    ['選項寫錯', 'c4h7mz', ['- 選項：been', '- He has ==been== there.']],
    ['空的一行', 'c4h7mz', ['- 甲？ :: 乙', '', '- 丙？ :: 丁']],
    ['一行裡有換行', 'c4h7mz', ['- 甲？ :: 乙\n- 又一筆']],
    ['什麼都沒有', 'c4h7mz', []],
  ];
  for (const [name, id, lines] of bad) {
    const good = id === 'w8n3fd' ? add(NOTES, 'c4h7mz', LATER) : add(NOTES, 'w8n3fd', WEAK);
    assert.deepEqual(addToNotes(NOTES, [good, add(NOTES, id, lines)]), { kind: 'not', why: 'verify', ids: [id] }, name);
  }
  // 筆記最後面本來就有沒關的程式碼區塊：加進去的會被吃掉，不寫。
  const open = NOTES.trimEnd() + '\n    ```\n    code\n';
  assert.deepEqual(addToNotes(open, [add(open, 'd5j8na', LATER)]), { kind: 'not', why: 'verify', ids: ['d5j8na'] });
});

void test('單字：以後再做的那一行換成「字｜詞性 意思」，ID 不動；常錯的加例句與拼字', () => {
  const text = `${HEAD.replace('格式: 2', '格式: 2\n新卡: 自己背')}\n- fly｜v. 飛 ^b7k4mc\n    - 動詞變化：fly / flew / flown\n    - 例句：Birds fly. 鳥會飛。\n    - 拼字：Birds can ==fly== high.\n    - 過去式：It ==flew== away.\n\n## 以後再做\n\n- flight（n. 班機） ^cccccc\n- trip（n. 旅行） ^dddddd\n`;
  const added = [
    add(text, 'b7k4mc', ['- 例句：Can you fly a kite? 你會放風箏嗎？', '- 拼字：I ==fly== to Tokyo every year.', '- 過去式：We ==flew== home last night.']),
    add(text, 'cccccc', ['- 例句：My flight is late. 我的班機誤點了。', '- 拼字：Our ==flight== leaves at ten.'], 'flight｜n. 班機'),
  ];
  const result = ready(text, added);
  assert.ok(result.includes('\n- flight｜n. 班機 ^cccccc\n    - 例句：My flight'));
  assert.deepEqual(parseDeck(result).targets.map(({ id, prompts, self }) => [id, prompts.length, self]), [['b7k4mc.read', 1, true], ['b7k4mc.spell', 2, true], ['b7k4mc.past', 2, undefined], ['cccccc.read', 1, true], ['cccccc.spell', 1, true]]);
  assert.deepEqual(addToNotes(result, added), { kind: 'done' });
  // 已經有題目的那一筆不換名稱。
  assert.deepEqual(addToNotes(text, [add(text, 'b7k4mc', ['- 拼字：I ==fly== a lot.'], 'fly｜v. 飛行')]), { kind: 'not', why: 'verify', ids: ['b7k4mc'] });
});
