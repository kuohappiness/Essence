import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { checkNotes, checkWords, compareWords, planNotes, readList, readWords, verbForms, writeWords } from '../src/core/ai/index.ts';
import type { CardForm } from '../src/core/ai/index.ts';
import { parseDeck } from '../src/core/deck/index.ts';

// 單字表變成筆記（tasks/english-cards-v2.md PR 4）。例子用規則 words.md〈交什麼〉那一份，其他是自編的。

const FORM: CardForm = { subject: 'english', term: '國二上', unit: 'U9 Time', purpose: '準備段考', supplement: false, adjust: '', material: '' };
const rule = readFileSync(new URL('../docs/card-rules/next/v2/words.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n');
const example = /```\n(<<<單字>>>[\s\S]*?)\n```/.exec(rule)![1];
const part = (name: string): string => new RegExp(`<<<${name}>>>\\n([\\s\\S]*?)(?=\\n<<<|$)`).exec(example)![1];
/** 做成一篇卡組再讀回來。 */
function deckOf(body: string) {
  let n = 0;
  const known = [{ id: 'b7k4mc', name: 'quit（停止）｜v. 停止', word: 'quit（停止）', path: 'Essence Cards/國一下英文 U2 單字.md' }];
  const draft = planNotes([{ title: '單字', body, selfPaced: true }], FORM, { subject: '英文', r3: true, core: true }, known, () => 'n' + String(n++).padStart(5, '2'), new Set(), '2027-02-01');
  return { draft, text: draft.decks[0].text, deck: parseDeck(draft.decks[0].text) };
}

void test('規則的例子：讀進來、組成一篇，每個字考對的幾份，檢查沒有問題', () => {
  const { words, issues } = readWords(part('單字'));
  assert.deepEqual([issues, checkWords(words)], [[], []]);
  const body = writeWords(words, readList(part('以後再做')).list, part('備註'));
  assert.equal(body.slice(0, body.indexOf('- light')), `> [!note] 給家長的備註
> - 可能印錯：p.40 的 mathmatics 少了一個 e，卡片用 mathematics

- borrow｜v. 借入、向別人借
    - 動詞變化：borrow - borrowed - borrowed
    - 例句：Tom borrowed my umbrella yesterday. 湯姆昨天跟我借了雨傘。
    - 拼字：I forgot my pen. Can I ==borrow== yours?
    - 怎麼記：borrow A from B，從別人那裡借進來；相反是 lend（借出去）

- fly｜v. 飛
    - 動詞變化：fly - flew - flown
    - 例句：Birds fly south in winter. 鳥兒冬天飛往南方。
    - 拼字：Penguins are birds, but they can't ==fly==.
    - 過去式：The bird saw me and ==flew== away.
        - 詳解：看到 saw，是過去的事
    - 怎麼記：過去式 flew（飛）和 grew（長大）、knew（知道）一樣，都是 -ew

`);
  assert.match(body, /\n- light（輕的）｜adj\. 輕的\n/);
  assert.ok(body.endsWith('\n\n## 以後再做\n\n- borrow trouble（phr. 自找麻煩）\n\n- flight（n. 班機）\n'));
  const { draft, text, deck } = deckOf(body);
  assert.deepEqual([draft.waiting, checkNotes(text, deck)], [[], []]);
  assert.deepEqual(deck.points.map(({ name, faces }) => [name.split('｜')[0], faces.map(({ id, prompts }) => id!.split('.')[1] + String(prompts.length)).join(' ')]), [
    ['borrow', 'read1 spell1'], ['fly', 'read1 spell1 past1'], ['light（輕的）', 'read1 spell1'], ['interested', 'read1 spell1'], ["make up one's mind", 'read1 spell2'],
    ['brochure', 'read1'], ['look after', 'read1'], ['borrow trouble（phr. 自找麻煩）', ''], ['flight（n. 班機）', ''],
  ]);
  assert.deepEqual(deck.carries?.map(({ id, rows }) => [id, rows.length]), [['b7k4mc', 1]]);
});

void test('分枝照第一次出現的先後；沒有標題的在最前面；三種標記可以一起寫；同一個字又出現，自己補上括號', () => {
  const { words, issues } = readWords('play｜v.｜玩\n\n## 枝一\n**fly**｜v.｜飛（鳥）｜不拼、第二個意思\n- 例句：Birds fly. 鳥會飛。\n\n## 枝二\nplay｜n.｜戲劇（舞台上的）\n\n## 枝一\nquit | v. | 停止 | 沿用 b7k4mc、不拼\n');
  assert.deepEqual(issues, []);
  assert.deepEqual(words.map(({ word, branch, noSpell, second, carry }) => [word, branch, noSpell, second, carry]), [['play', null, false, false, null], ['fly', '枝一', true, true, null], ['play', '枝二', false, false, null], ['quit', '枝一', true, false, 'b7k4mc']]);
  assert.equal(writeWords(words, [], '無'), '- play｜v. 玩\n    - 動詞變化：play - played - played\n\n## 枝一\n\n- fly（飛）｜v. 飛（鳥）\n    - 動詞變化：fly - flew - flown\n    - 例句：Birds fly. 鳥會飛。\n\n- 沿用：b7k4mc quit\n\n## 枝二\n\n- play（戲劇）｜n. 戲劇（舞台上的）\n');
});

void test('讀不懂的行說出是哪一行', () => {
  assert.deepEqual(readWords('例句：沒有字\nbrochure｜小冊子\nfly｜v.｜飛｜會拼\n例句：Birds fly. 鳥會飛。\n詳解：放錯\n隨便寫\n').issues.map(({ line, word, message }) => [line, word, message.slice(0, 12)]), [
    [0, null, '這一行不在任何一個字底下'], [1, null, '看不懂這一行：「broc'], [2, 'fly', '看不懂標記「會拼」：只有'], [4, 'fly', '「詳解」要寫在它說明的那'], [5, 'fly', '看不懂這一行：「隨便寫」'],
  ]);
  assert.deepEqual([readWords('無'), readList('無')], [{ words: [], issues: [] }, { list: [], unread: [] }]);
  assert.deepEqual(readList('- fly｜v.｜飛\n看不懂\n'), { list: [{ word: 'fly', pos: 'v.', meaning: '飛' }], unread: ['看不懂'] });
});

/** 一個字的問題；沒寫的行補上沒有問題的。 */
const problems = (text: string): string[] => checkWords(readWords(text).words).map(({ word, message }) => `${word}：${message}`);
void test('擋下：同一句用兩次、答案在題目裡、答案就是括號的原形、拼的不是那個字、少了該有的', () => {
  assert.deepEqual(problems('fly｜v.｜飛\n例句：Birds can fly. 鳥會飛。\n拼字：Birds can ==fly==.\n'), ['fly：「Birds can ==fly==.」和這個字的另一句句子相同，換一句']);
  assert.deepEqual(problems('fly｜v.｜飛\n例句：Birds fly. 鳥會飛。\n拼字：I can ==fly==.\n\nswim｜v.｜游\n例句：I can fly. 我會飛。\n拼字：Can you ==swim==?\n'), ['swim：「I can fly. 我會飛。」和「fly」的句子相同，換一句']);
  assert.deepEqual(problems('fly｜v.｜飛\n例句：Birds fly. 鳥會飛。\n拼字：Fly, bird, ==fly==!\n'), ['fly：「拼字」的題目裡看得到答案「fly」']);
  assert.deepEqual(problems('cut｜v.｜切\n例句：Cut it. 切它。\n拼字：Please ==cut== the cake.\n過去式：He ==cut== it yesterday. (cut)\n'), ['cut：「過去式」的題目裡看得到答案「cut」']);
  assert.deepEqual(problems('fly｜v.｜飛\n例句：Birds fly. 鳥會飛。\n拼字：It ==flew== away.\n'), ['fly：「拼字」要打的是「flew」，不是「fly」的原形']);
  assert.deepEqual(problems('fly｜v.｜飛\n'), ['fly：少了「例句」', 'fly：少了「拼字」；只要認得的字要標「不拼」']);
  assert.deepEqual(problems('fly｜v.｜飛｜不拼\n例句：Birds fly. 鳥會飛。\n拼字：I can ==fly==.\n\nfly｜v.｜飛｜不拼\n例句：I fly. 我飛。\n'), ['fly：標了「不拼」，又寫了「拼字」', 'fly：同一個字、同一個意思寫了兩次']);
});

void test('不擋：連介系詞一起拼的、片語、大小寫、答案只是別的字的一部分、兩種說法', () => {
  assert.deepEqual(problems('listen｜v.｜聽\n例句：Listen! 聽！\n拼字：我喜歡聽音樂。I like to ==listen to== music.\n\nlend｜v.｜借出\n例句：Lend me one. 借我一個。\n拼字：Put it in the blender and ==lend== me a cup.\n\nget up｜phr.｜起床\n例句：Get up! 起床！\n拼字：我六點起床。I ==got up | woke up== at six.\n\nMonday｜n.｜星期一\n例句：Today is Monday. 今天星期一。\n拼字：See you next ==Monday==.\n\ncolor｜n.｜顏色\n例句：I like this color. 我喜歡這個顏色。\n拼字：Red is a ==color | colour==.\n'), []);
});

void test('和另外抄的那一份比：少字、多字、拼法不同、意思不同', () => {
  const made = readWords('fly｜v.｜飛\n\nmathmatics｜n.｜數學\n\nlight｜n.｜光\n\nlight｜adj.｜輕的｜第二個意思\n\nspend｜v.｜度過\n\nlook after｜phr.｜照顧｜不拼\n\nmetro｜n.｜捷運\n').words;
  const copied = readList('fly｜v.｜飛行；飛\nmathematics｜n.｜數學\nLight｜adj.｜輕\nspend｜v.｜花（錢）\nborrow｜v.｜借入\nflight｜n.｜班機\n').list;
  assert.deepEqual(compareWords(made, [{ word: 'flight', pos: 'n.', meaning: '班機' }], copied), {
    missing: [{ word: 'borrow', pos: 'v.', meaning: '借入' }], extra: ['metro'], spelling: [{ made: 'mathmatics', copied: 'mathematics' }], meaning: [{ word: 'spend', made: ['度過'], copied: '花（錢）' }],
  });
  assert.deepEqual(compareWords(made, [], []).missing, []);
});

void test('動詞變化：不規則查表、規則照拼法；拿不準的不顯示', () => {
  const shown: Record<string, string | null> = {
    break: 'break - broke - broken', get: 'get - got - got/gotten', Quit: 'quit - quit - quit', understand: 'understand - understood - understood',
    play: 'play - played - played', like: 'like - liked - liked', study: 'study - studied - studied', stop: 'stop - stopped - stopped', rain: 'rain - rained - rained', fix: 'fix - fixed - fixed', show: 'show - showed - shown', agree: 'agree - agreed - agreed', want: 'want - wanted - wanted', welcome: 'welcome - welcomed - welcomed', belong: 'belong - belonged - belonged', behave: 'behave - behaved - behaved',
    visit: null, prefer: null, rewrite: null, undo: null, lie: null, can: null, need: 'need - needed - needed', focus: null, pass: 'pass - passed - passed',
  };
  for (const [word, forms] of Object.entries(shown)) assert.equal(verbForms(word, 'v.'), forms, word);
  assert.deepEqual([verbForms('play', 'n.'), verbForms('look after', 'phr.'), verbForms('adverb', 'adv.'), verbForms('play', 'n./v.'), verbForms('fly', 'vi.')], [null, null, null, 'play - played - played', 'fly - flew - flown']);
  // 課本單字表會直接列變化後的字：不照規則再變一次。
  for (const word of 'am is are was were has does did went ate eaten bought took made got gotten running tried goes'.split(' ')) assert.equal(verbForms(word, 'v.'), null, word);
});
