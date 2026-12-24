import test from 'node:test';
import assert from 'node:assert/strict';
import { parseDeck } from '../src/core/deck/index.ts';
import { dueAt, masteryOf, memoryColors, mergeHistory, nextCard, planToday, replay, retiredTo, scopeCount, selfLeft, selfRound, weakTargets } from '../src/core/study/index.ts';
import type { DeckEntry, ExamScope, Rating, TodayInput } from '../src/core/study/index.ts';

// 背單字、學字詞的規則（D-273、tasks/self-study-words.md §2）。預期值照任務說明手寫。

const MINUTE = 60_000, DAY = 86_400_000;
const NOW = Date.parse('2026-11-15T19:00:00.000+08:00');
const ENGLISH = 'Essence Cards/英文/L3 單字.md', WORDS = 'Essence Cards/國語/L10 字詞.md', IDIOMS = 'Essence Cards/國語/L10 成語.md';
const deck = (path: string, subject: string, body: string, props = ''): DeckEntry => ({ path, deck: parseDeck(`---\n科目: ${subject}\n${props}---\n${body}`) });
const english = (body: string, path = ENGLISH): DeckEntry => deck(path, '英文', body);
const chinese = (body: string, path = WORDS): DeckEntry => deck(path, '國語', body);

const stamp = (at: number): string => new Date(at + 480 * MINUTE).toISOString().replace('Z', '+08:00');
let tick = 0;
/** 一筆作答；at 是距離現在幾天前（負的是之後），同一次呼叫的順序照寫的先後。 */
const answer = (lt: string, r: Rating, daysAgo = 1, extra: object = {}): string => JSON.stringify({ t: stamp(NOW - daysAgo * DAY + (tick++ % 1000) * 1000), lt, r, v: '12345678', ...extra });
function inputOf(decks: readonly DeckEntry[], lines: readonly string[] = [], more: Partial<TodayInput> = {}): TodayInput {
  const history = mergeHistory([{ path: 'Essence Cards/紀錄/2026-11 PC-test.jsonl', text: lines.join('\n') }]);
  return { decks, history, settings: { capMinutes: 60, retention: 0.8, filter: [] }, exam: null, now: NOW, offset: 480, ...more };
}
/** 今天的份，連放不下的。 */
function share(decks: readonly DeckEntry[], lines: readonly string[] = [], more: Partial<TodayInput> = {}): string[] {
  const today = planToday(inputOf(decks, lines, more));
  return [...today.share, ...today.more].map(item => item.lt);
}
const left = (decks: readonly DeckEntry[], lines: readonly string[] = [], more: Partial<TodayInput> = {}): number => selfLeft(inputOf(decks, lines, more)).reduce((sum, row) => sum + row.left, 0);
const EXAM: ExamScope = { contains: () => true, hasPeriod: true };

/** 一個英文字的兩個方向：ID 是 `<字>e`、`<字>z`。 */
const both = (word: string, name = word): string => `- ${name} 英翻中 ^${word}e0000\n    - ${word} :: 意思\n- ${name} 中翻英 ^${word}z0000\n    - 題目 ＿＿ :: ${word}\n`;
const GO = both('go');

// ── 今天的份 ──

void test('還沒會過的字一個都不排，考試範圍裡也一樣', () => {
  const decks = [english(GO), chinese('- 銳 字形 ^ruixing\n    - ㄖㄨㄟˋ利 :: 銳\n')];
  assert.deepEqual(share(decks), []);
  assert.deepEqual(share(decks, [], { exam: EXAM }), []);
  assert.equal(left(decks), 2);
});

void test('拼對過一次：照 FSRS 隔幾天才出現，英翻中不再出', () => {
  const lines = [answer('goe0000', 'good', 0), answer('goz0000', 'good', 0)];
  const history = mergeHistory([{ path: 'Essence Cards/紀錄/2026-11 PC-test.jsonl', text: lines.join('\n') }]);
  const memory = replay(history.reviews).get('goz0000');
  assert.ok(memory);
  const days = Math.floor((dueAt(memory, 0.8) - NOW) / DAY);
  assert.ok(days >= 3, `第一次記住了，${String(days)} 天後`);
  assert.deepEqual(share([english(GO)], lines, { now: NOW + DAY }), [], '明天還沒到期');
  assert.deepEqual(share([english(GO)], lines, { now: NOW + (days + 1) * DAY }), ['goz0000'], '到期那天只有拼字');
  assert.deepEqual(share([english(GO)], lines, { now: NOW + 60 * DAY, exam: EXAM }), ['goz0000']);
});

void test('背到一半答錯、認得了還沒拼對：隔天、到期那天、考前都不出現', () => {
  for (const lines of [[answer('goe0000', 'miss', 0)], [answer('goe0000', 'good', 0)], [answer('goe0000', 'good', 0), answer('goz0000', 'miss', 0)], [answer('goe0000', 'easy', 0), answer('goz0000', 'near', 0)]]) {
    for (const days of [1, 9, 60]) for (const exam of [null, EXAM]) assert.deepEqual(share([english(GO)], lines, { now: NOW + days * DAY, exam }), [], `${lines.join()} ${String(days)}`);
    assert.equal(left([english(GO)], lines), 1);
  }
});

void test('國語一個字三項：會過的各自排進每天的複習，三項都會過才少一個', () => {
  const rui = chinese('- 銳 字形 ^ruixing\n    - 題 :: 銳\n- 銳（銳利） 字義 ^ruiyi00\n    - 題 :: 利\n- 銳 讀音 ^ruiyin0\n    - 題 :: ㄖㄨㄟˋ\n');
  const two = [answer('ruixing', 'good'), answer('ruiyi00', 'easy'), answer('ruiyin0', 'miss')];
  assert.equal(left([rui], two), 1);
  assert.deepEqual(share([rui], two, { now: NOW + 60 * DAY }).sort(), ['ruixing', 'ruiyi00']);
  const three = [...two, answer('ruiyin0', 'good', 0)];
  assert.equal(left([rui], three), 0);
  assert.deepEqual(share([rui], three, { now: NOW + 60 * DAY }).sort(), ['ruixing', 'ruiyi00', 'ruiyin0']);
});

void test('會過之後答錯：照舊每天的複習重出，不退回背單字', () => {
  const lines = [answer('goz0000', 'good', 5), answer('goz0000', 'miss', 1)];
  assert.deepEqual(share([english(GO)], lines), ['goz0000']);
  assert.equal(left([english(GO)], lines), 0);
});

void test('抽測、錯題匯入不算會過', () => {
  for (const src of ['check', 'mistake']) {
    const lines = [answer('goz0000', src === 'check' ? 'good' : 'miss', 1, { src })];
    assert.deepEqual(share([english(GO)], lines, { now: NOW + 60 * DAY }), [], src);
    assert.equal(left([english(GO)], lines), 1, src);
  }
});

void test('撤回那一次答對：回到還沒會過', () => {
  const pass = answer('goz0000', 'good', 1);
  const undo = JSON.stringify({ t: stamp(NOW - DAY + 5 * MINUTE), undo: (JSON.parse(pass) as { t: string }).t });
  const later = { now: NOW + 60 * DAY };
  assert.deepEqual(share([english(GO)], [pass], later), ['goz0000']);
  assert.deepEqual(share([english(GO)], [pass, undo], later), []);
  assert.equal(left([english(GO)], [pass, undo]), 1);
});

void test('有別的意思的字：拼對之後英翻中留著；名稱有括號、別篇有另一個意思都算', () => {
  const light = both('light'), other = both('lightx', 'light（輕的）').replace(/:: lightx/g, ':: light');
  const passed = (word: string): string[] => [answer(word + 'e0000', 'good', 40), answer(word + 'z0000', 'good', 30)];
  assert.deepEqual(share([english(light)], passed('light')), ['lightz0000']);
  assert.deepEqual(share([english(other)], passed('lightx')).length, 1, '兩個方向都到期，同一天只出一個');
  const kept = [...passed('light'), answer('lightz0000', 'easy', 0.8)];
  assert.deepEqual(share([english(light)], kept), [], '沒有別的意思：英翻中退場，到期也不出');
  assert.deepEqual(share([english(light), english(other, 'Essence Cards/英文/L5 單字.md')], kept), ['lighte0000'], '別篇有另一個意思：到期的英翻中照出');
  assert.equal(retiredTo(inputOf([english(light)], kept)).get('lighte0000'), 'lightz0000');
  assert.equal(retiredTo(inputOf([english(light), english(other, 'Essence Cards/英文/L5 單字.md')], kept)).size, 0);
});

void test('有別的意思、拼對了但英翻中那次沒答對：這個字算會過，兩份都交給每天的複習', () => {
  const other = both('light', 'light（輕的）');
  const lines = [answer('lighte0000', 'miss'), answer('lightz0000', 'easy', 0.8)];
  assert.equal(left([english(other)], lines), 0);
  assert.deepEqual(share([english(other)], lines), ['lighte0000']);
});

void test('只有英翻中的字認得一次就排；只有中翻英的拼對一次就排', () => {
  const read = '- go 英翻中 ^goe0000\n    - go :: 去\n', spell = '- go 中翻英 ^goz0000\n    - 題 ＿＿ :: go\n';
  const later = { now: NOW + 60 * DAY };
  assert.deepEqual(share([english(read)], [answer('goe0000', 'good')], later), ['goe0000']);
  assert.deepEqual(share([english(spell)], [answer('goz0000', 'good')], later), ['goz0000']);
});

// 今天的份、背單字與全部卡要用同一個鍵認「同一個字」（L2 R2）：名稱原文不同、正規化後相同的，都是一對。
void test('兩個方向的名稱大小寫、全半形、空白、粗體不同：照樣是一對，先認得再拼、同一天只出一個', () => {
  for (const name of ['Light (輕的)', 'light  （ 輕的 ）', 'ＬＩＧＨＴ（輕的）', '**light**（輕的）']) {
    const body = `- light（輕的） 中翻英 ^lightz0000\n    - 題目 ＿＿ :: light\n- ${name} 英翻中 ^lighte0000\n    - light :: 輕的\n`;
    const decks = [english(body)], since = NOW;
    assert.equal(left(decks), 1, name);
    for (const targets of [selfRound(inputOf(decks), [ENGLISH], since).targets, ['lightz0000', 'lighte0000']]) {
      const input = inputOf(decks, [], { now: NOW + MINUTE });
      const next = nextCard(planToday(input), input, { targets, since });
      assert.equal(next.kind === 'card' && next.card.lt, 'lighte0000', name + '：先認得');
    }
    assert.equal(share(decks, [answer('lighte0000', 'good', 60), answer('lightz0000', 'good', 60)]).length, 1, name + '：同一天到期只出一個');
  }
});

void test('同一個字有兩個中翻英：會過的那一個照自己的時間排，還沒會過的留在背單字；另一個停掉時也一樣', () => {
  const decks = [english(GO + '- go 中翻英 ^goz1111\n    - 另一題 ＿＿ :: go\n')];
  const lines = [answer('goz0000', 'good', 60)];
  assert.deepEqual(share(decks, lines), ['goz0000']);
  assert.equal(left(decks, lines), 1);
  assert.deepEqual(selfRound(inputOf(decks, lines), [ENGLISH], NOW).targets, ['goe0000', 'goz1111']);
  const held = [...lines, answer('goe0000', 'good', 50), JSON.stringify({ t: stamp(NOW - DAY), lt: 'goz1111', r: 'easy', v: '12345678', need: ['不認得的功能'] })];
  assert.equal(left(decks, held), 0, '剩下的現在練不了');
  assert.deepEqual(share(decks, held), ['goz0000']);
  assert.deepEqual([...retiredTo(inputOf(decks, held))], [['goe0000', 'goz0000']], '英翻中交給還能練的那一個，不會兩邊都找不到');
  assert.deepEqual(share(decks, [...lines, answer('goz1111', 'good', 60)]).sort(), ['goz0000', 'goz1111'], '都會過：各自到期');
});

void test('停掉的目標讀得懂的紀錄照樣算開始了：同組、變化照常出，停掉的自己不出', () => {
  const held = (lt: string): string => JSON.stringify({ t: stamp(NOW - DAY / 2), lt, r: 'easy', v: '12345678', need: '99.0.0' });
  const group = [chinese(shape('銳', 'ruixing') + GROUP)];
  assert.deepEqual(share(group, [answer('simyue00', 'miss'), held('simyue00')]).sort(), ['simrui00', 'simshui00']);
  assert.deepEqual(share(group, [held('simyue00')]), [], '只有讀不懂的那一筆：不知道，當還沒開始');
  // 家長暫停、濾網篩掉的也一樣：整組已經開始了（L2 第二輪）。
  const line = '- 悅（銳、悅、稅） 相似字 ^simyue00\n';
  const off = [chinese(shape('銳', 'ruixing') + GROUP.replace(line, line + '    - 狀態：暫停\n'))], low = [chinese(shape('銳', 'ruixing') + GROUP.replace(line, line + '    - 重要性：低\n'))];
  assert.deepEqual(share(off, [answer('simyue00', 'miss')]).sort(), ['simrui00', 'simshui00']);
  assert.deepEqual(share(off), []);
  assert.deepEqual(share(low, [answer('simyue00', 'miss')], { settings: { capMinutes: 60, retention: 0.8, filter: ['重要性：低'] } }).sort(), ['simrui00', 'simshui00']);
});

void test('暫停、濾網：中翻英不能排時，英翻中照只要認得的字算', () => {
  const later = { now: NOW + 60 * DAY };
  const paused = english(GO.replace('    - 題目', '    - 狀態：暫停\n    - 題目'));
  assert.deepEqual(share([paused], [answer('goe0000', 'good')], later), ['goe0000']);
  assert.equal(left([paused], [answer('goe0000', 'good')]), 0);
  const low = english(GO.replace('    - 題目', '    - 重要性：低\n    - 題目'));
  assert.deepEqual(share([low], [answer('goe0000', 'good')], { ...later, settings: { capMinutes: 60, retention: 0.8, filter: ['重要性：低'] } }), ['goe0000']);
});

void test('紀錄讀不懂停掉的中翻英：不算進還剩幾個，英翻中也不當成只要認得', () => {
  const unreadable = JSON.stringify({ t: stamp(NOW - DAY), lt: 'goz0000', r: 'easy', v: '12345678', need: ['不認得的功能'] });
  const lines = [answer('goe0000', 'good', 2), unreadable];
  assert.equal(left([english(GO)], lines), 0);
  assert.deepEqual(share([english(GO)], lines, { now: NOW + 60 * DAY }), []);
  assert.equal(left([english(GO)], [unreadable]), 1, '還有認得的那一份可以背');
});

void test('重複 ID：這些目標都不出，也不算進還剩幾個', () => {
  const again = english(GO, 'Essence Cards/英文/L4 單字.md');
  assert.deepEqual(share([english(GO), again], [answer('goz0000', 'good', 60)]), []);
  assert.equal(left([english(GO), again]), 0);
});

void test('草稿、暫停的卡組不算；別科、國語的課文篇照舊啟用就出', () => {
  assert.equal(left([deck(ENGLISH, '英文', GO, '狀態: 草稿\n')]), 0);
  const body = '- 銳 字形 ^ruixing\n    - 題 :: 銳\n';
  assert.deepEqual(share([deck('Essence Cards/國語/L10 課文.md', '國語', body)]), ['ruixing']);
  assert.deepEqual(share([deck('Essence Cards/國文/L10 字詞.md', '國文', body)]), ['ruixing']);
  assert.deepEqual(share([chinese('- 石破天驚 成語 ^chengyu\n    - 題 :: 石破天驚\n', IDIOMS)]), []);
});

void test('一篇的字照名稱切：同一個字的幾項算一個，成語、多音字、沒有空格的括號', () => {
  const names = ['銳 字形', '銳（銳利） 字義', '銳(銳氣)字義', '長（ㄔㄤˊ、ㄓㄤˇ） 讀音', '長 字形', '石破天驚 成語', '**敏銳** 詞義', '敏銳（反應快） 詞義'];
  const body = names.map((name, i) => `- ${name} ^goal0${String(i)}0\n    - 題 :: 答\n`).join('');
  assert.equal(left([chinese(body)]), 4, '銳、長、石破天驚、敏銳');
});

// ── 相似字、相似詞 ──

const member = (word: string): string => `- ${word}（銳、悅、稅） 相似字 ^sim${({ 銳: 'rui', 悅: 'yue', 稅: 'shui' } as Record<string, string>)[word]}00\n    - 這把刀很＿＿。 :: ${word}\n`;
const GROUP = member('銳') + member('悅') + member('稅');
const shape = (word: string, id: string): string => `- ${word} 字形 ^${id}\n    - 題 :: ${word}\n`;

void test('相似字：組裡要學的字差一個就整組不出，都會過才整組出；不算進還剩幾個', () => {
  const decks = [chinese(shape('銳', 'ruixing') + shape('悅', 'yuexing') + GROUP)];
  assert.equal(left(decks), 2, '只算銳和悅；稅只是拿來比');
  assert.deepEqual(share(decks), []);
  assert.deepEqual(share(decks, [answer('ruixing', 'easy')]), []);
  assert.deepEqual(share(decks, [answer('ruixing', 'easy'), answer('yuexing', 'easy')]), ['simrui00', 'simyue00', 'simshui00']);
});

void test('相似字：同一篇沒有要學的字，或只在別篇學：照常出；已經開始的整組照常', () => {
  assert.deepEqual(share([chinese(GROUP)]), ['simrui00', 'simyue00', 'simshui00']);
  assert.deepEqual(share([chinese(GROUP), chinese(shape('銳', 'ruixing'), 'Essence Cards/國語/L9 字詞.md')]), ['simrui00', 'simyue00', 'simshui00']);
  assert.deepEqual(share([chinese(shape('銳', 'ruixing') + GROUP)], [answer('simyue00', 'miss')]).sort(), ['simrui00', 'simshui00', 'simyue00']);
});

// 組寫在哪裡、怎麼寫都要認得出整組（L2 R1）：只認得自己的字，組裡別的字還沒學就會提早出題。
void test('翻面作答的辨字、辨詞：題目最後的括號是整組，差一個就整組不出；讀不出整組時等自己的那個字', () => {
  const flip = (word: string, id: string, question: string, name = `${word} 辨字`): string => `- ${name} ^${id}\n    - ${question}${question.includes('==') ? '' : ` :: ${word}`}\n`;
  const pairs: [string, string, string][] = [
    ['規則的寫法', flip('銳', 'bianrui', '刀很＿＿。（銳、悅）'), flip('悅', 'bianyue', '很喜＿＿。（銳、悅）')],
    ['半形括號、逗號、後面還有標點', flip('銳', 'bianrui', '刀很＿＿ (銳, 悅)。'), flip('悅', 'bianyue', '很喜＿＿ (悅, 銳)。')],
    ['粗體、填空、別的括號在前面', flip('銳', 'bianrui', '讀「銳」時（銳、稅）容易看錯，刀很==銳==。（**銳**、悅）'), flip('悅', 'bianyue', '很==悅==。（銳、悅）')],
    ['組寫在名稱、題目不是點選填空', flip('銳', 'bianrui', '哪一個是刀很利？', '銳（銳、悅） 相似字'), flip('悅', 'bianyue', '哪一個是高興？', '悅（銳、悅） 相似字')],
    ['好幾題，只有一題寫了組', flip('銳', 'bianrui', '刀很＿＿。') + '    - 筆尖很＿＿。（銳、悅） :: 銳\n', flip('悅', 'bianyue', '很喜＿＿。（銳、悅）')],
  ];
  for (const [name, first, second] of pairs) {
    const decks = [chinese(shape('銳', 'ruixing') + first + second)];
    assert.equal(left(decks), 1, name);
    assert.deepEqual(share(decks), [], name);
    assert.deepEqual(share(decks, [answer('ruixing', 'easy')]).sort(), ['bianrui', 'bianyue'], name);
    assert.deepEqual(share(decks, [answer('bianyue', 'miss')]).sort(), ['bianrui', 'bianyue'], name + '：已經開始的整組照常');
  }
  const words = [chinese('- 反映 詞義 ^fanying\n    - 題 :: 說出來\n' + flip('反映', 'bianfan', '＿＿意見（反映、反應）', '反映 辨詞') + flip('反應', 'bianyin', '＿＿很快（反映、反應）', '反應 辨詞'))];
  assert.deepEqual(share(words), []);
  assert.deepEqual(share(words, [answer('fanying', 'easy')]), ['bianfan', 'bianyin']);
  // 題目中間的括號是補充說明，不算組員：稅還沒學，不擋這一組（L2 第二輪）。
  const noted = [chinese(shape('稅', 'shuixing') + flip('銳', 'bianrui', '讀「銳」時（銳、稅）容易看錯，刀很＿＿。（銳、悅）') + flip('悅', 'bianyue', '很喜＿＿。（銳、悅）'))];
  assert.deepEqual(share(noted).sort(), ['bianrui', 'bianyue']);
  // 同一張有好幾題、每題列的字不一樣：每一題都會出，列到的字都要會（L2 第三輪）。
  const several = [chinese(shape('稅', 'shuixing') + flip('悅', 'bianyue', '很喜＿＿。（悅、銳）') + '    - 心情愉＿＿。（悅、稅） :: 悅\n')];
  assert.deepEqual(share(several), []);
  assert.deepEqual(share(several, [answer('shuixing', 'easy')]), ['bianyue']);
  const alone = [chinese(shape('銳', 'ruixing') + flip('銳', 'bianrui', '刀很＿＿。') + flip('悅', 'bianyue', '很喜＿＿。（高興、快樂）'))];
  assert.deepEqual(share(alone), ['bianyue'], '讀不出整組');
  assert.deepEqual(share([chinese(shape('稅', 'shuixing') + flip('銳', 'bianrui', '刀很＿＿。（銳、悅）'))]), ['bianrui'], '組裡沒有要學的字');
});

void test('字詞篇的配對：會過的那幾項到期才出，還沒會過的不跟著出', () => {
  const item = (word: string, id: string): string => `- ${word} 詞義 ^${id}\n    - 選項：快、慢、好\n    - ${word}是？ :: ${word === '敏捷' ? '快' : '慢'}\n`;
  const decks = [chinese(item('敏捷', 'minjie0') + item('遲緩', 'chihuan'))];
  assert.deepEqual(share(decks, [answer('minjie0', 'good')], { now: NOW + 60 * DAY }), ['minjie0']);
});

// ── 換日與同一天連續按 ──

void test('清晨 4 點換日：今天拼對的明天才由每天的複習接手，還剩幾個馬上少', () => {
  const lines = [answer('goz0000', 'near', 0), answer('goz0000', 'good', 0)];
  assert.equal(left([english(GO)], lines), 0);
  assert.deepEqual(share([english(GO)], lines), []);
  assert.deepEqual(share([english(GO)], lines, { now: Date.parse('2026-11-16T03:59:00.000+08:00') }), [], '還是 11/15');
  assert.deepEqual(share([english(GO)], lines, { now: NOW + 60 * DAY }), ['goz0000']);
});

/** 現在的樣子，不是決定要這樣：以後改了會知道（計畫〈八〉第 1 點）。 */
void test('同一天連按記住了間隔不變，連按太簡單會變長', () => {
  const days = (r: Rating, times: number): number => {
    const history = mergeHistory([{ path: 'Essence Cards/紀錄/2026-11 PC-test.jsonl', text: Array.from({ length: times }, (_, i) => JSON.stringify({ t: stamp(NOW + i * MINUTE), lt: 'goz0000', r, v: '12345678' })).join('\n') }]);
    const memory = replay(history.reviews).get('goz0000');
    assert.ok(memory);
    return (dueAt(memory, 0.8) - memory.last.at) / DAY;
  };
  const good = [1, 2, 3].map(times => days('good', times)), easy = [1, 2, 3].map(times => days('easy', times));
  assert.ok(Math.max(...good) - Math.min(...good) < 0.5, good.join());
  assert.ok(easy[1] > easy[0] * 1.3 && easy[2] > easy[1] * 1.3, easy.join());
});

// ── 背單字的一批 ──

const many = (count: number): string => Array.from({ length: count }, (_, i) => both('word' + String.fromCharCode(97 + i))).join('');
const wordId = (i: number, side: 'e' | 'z'): string => 'word' + String.fromCharCode(97 + i) + side + '0000';

void test('一批是筆記順序前 10 個還沒會過的字，兩個方向都放；會過的跳過', () => {
  const round = selfRound(inputOf([english(many(14))], [answer(wordId(0, 'z'), 'good'), answer(wordId(3, 'z'), 'easy')]), [ENGLISH], NOW);
  assert.equal(round.words.length, 10);
  assert.deepEqual(round.targets, [1, 2, 4, 5, 6, 7, 8, 9, 10, 11].flatMap(i => [wordId(i, 'e'), wordId(i, 'z')]));
});

void test('認得過、還沒到期的英翻中不再問；到期或最後一次答錯的先問意思', () => {
  const decks = [english(many(3))];
  const lines = [answer(wordId(0, 'e'), 'easy', 0.1), answer(wordId(1, 'e'), 'good', 60), answer(wordId(2, 'e'), 'good', 3), answer(wordId(2, 'e'), 'miss', 0.1)];
  assert.deepEqual(selfRound(inputOf(decks, lines), [ENGLISH], NOW).targets, [wordId(0, 'z'), wordId(1, 'e'), wordId(1, 'z'), wordId(2, 'e'), wordId(2, 'z')]);
});

void test('一批中間不會換：這一輪答對的還在同一批；下一次再按才換', () => {
  const decks = [english(many(12))];
  const before = selfRound(inputOf(decks), [ENGLISH], NOW);
  const during = Array.from({ length: 10 }, (_, i) => answer(wordId(i, 'z'), 'good', -0.01));
  assert.deepEqual(selfRound(inputOf(decks, during, { now: NOW + DAY / 24 }), [ENGLISH], NOW), before);
  const next = selfRound(inputOf(decks, during, { now: NOW + DAY / 2 }), [ENGLISH], NOW + DAY / 2);
  assert.deepEqual([next.words.length, next.targets], [2, [wordId(10, 'e'), wordId(10, 'z'), wordId(11, 'e'), wordId(11, 'z')]]);
});

void test('同一課的字詞與成語合成一批，別課的不進來', () => {
  const decks = [chinese(shape('銳', 'ruixing') + GROUP), chinese('- 石破天驚 成語 ^chengyu\n    - 題 :: 石破天驚\n', IDIOMS), chinese(shape('悅', 'yuexing'), 'Essence Cards/國語/L9 字詞.md')];
  const round = selfRound(inputOf(decks), [WORDS, IDIOMS], NOW);
  assert.deepEqual([round.targets, round.words.map(word => word.parts.map(part => part.id))], [['ruixing', 'chengyu'], [['ruixing'], ['chengyu']]]);
});

/** 照孩子的做法走一輪：每次拿下一張、答，直到這一批做完或答滿 limit 張。回傳出題的順序。 */
function walk(decks: readonly DeckEntry[], lines: string[], since: number, rate: (lt: string, nth: number) => Rating, limit = 200): { shown: string[]; at: number; done: boolean } {
  const shown: string[] = [];
  let at = since;
  while (shown.length < limit) {
    at += 20_000;
    const input = inputOf(decks, lines, { now: at });
    const pick = { targets: selfRound(input, [ENGLISH], since).targets, since };
    const next = nextCard(planToday(input), input, pick);
    if (next.kind !== 'card') {
      assert.equal(next.kind, 'done');
      const count = scopeCount(planToday(input), input, pick);
      assert.ok(count && count.done === count.total);
      return { shown, at, done: true };
    }
    const { lt } = next.card;
    shown.push(lt);
    lines.push(JSON.stringify({ t: stamp(at), lt, r: rate(lt, shown.filter(each => each === lt).length), v: '12345678' }));
  }
  return { shown, at, done: false };
}

void test('走一批：每個字先認得再拼、中間隔開；答錯的這一批裡再出，全部答對才做完，還剩幾個少 10', () => {
  const decks = [english(many(12))], lines: string[] = [];
  const { shown, done } = walk(decks, lines, NOW, (lt, nth) => lt === wordId(3, 'z') && nth === 1 ? 'miss' : 'good');
  assert.ok(done);
  assert.equal(shown.length, 21);
  for (let i = 0; i < 10; i++) assert.ok(shown.indexOf(wordId(i, 'z')) - shown.indexOf(wordId(i, 'e')) >= 9, '第 ' + String(i) + ' 個字');
  assert.equal(shown.filter(lt => lt === wordId(3, 'z')).length, 2);
  assert.equal(left(decks, lines, { now: NOW + DAY / 24 }), 2);
});

void test('背到一半離開再進來：新的一批只拿還沒會過的，認得過的直接拼', () => {
  const decks = [english(many(12))], lines: string[] = [];
  const { shown, at } = walk(decks, lines, NOW, () => 'good', 14);
  const spelled = shown.filter(lt => lt.includes('z0'));
  assert.equal(spelled.length, 4);
  assert.equal(left(decks, lines, { now: at }), 8);
  const again = selfRound(inputOf(decks, lines, { now: at + MINUTE }), [ENGLISH], at + MINUTE);
  assert.equal(again.words.length, 8);
  assert.deepEqual(again.targets.filter(lt => spelled.includes(lt)), []);
  assert.deepEqual(again.targets, [...[4, 5, 6, 7, 8, 9].map(i => wordId(i, 'z')), wordId(10, 'e'), wordId(10, 'z'), wordId(11, 'e'), wordId(11, 'z')]);
});

void test('兩台裝置各背一半：合起來算', () => {
  const decks = [english(many(4))];
  const history = mergeHistory([
    { path: 'Essence Cards/紀錄/2026-11 PC-test.jsonl', text: [answer(wordId(0, 'z'), 'good'), answer(wordId(1, 'e'), 'good')].join('\n') },
    { path: 'Essence Cards/紀錄/2026-11 Phone-test.jsonl', text: [answer(wordId(1, 'z'), 'good'), answer(wordId(2, 'z'), 'good')].join('\n') },
  ]);
  assert.equal(left(decks, [], { history }), 1);
});

// ── 首頁的一列、目錄的顏色、加深 ──

void test('最近背的是哪一篇：只看還沒交給每天的複習時的作答', () => {
  const L5 = 'Essence Cards/英文/L5 單字.md', decks = [english(both('light', 'light（輕的）') + both('lighx', 'light（光）') + both('cat')), english(both('dog') + both('pig'), L5)];
  const recent = (lines: readonly string[]): Record<string, boolean> => Object.fromEntries(selfLeft(inputOf(decks, lines)).map(row => [row.path, row.recent !== null]));
  assert.deepEqual(recent([answer('lightz0000', 'good', 3)]), { [ENGLISH]: true, [L5]: false });
  const at = (lines: readonly string[]): (number | null)[] => selfLeft(inputOf(decks, lines)).map(row => row.recent);
  const lines = [answer('lightz0000', 'good', 3), answer('doge0000', 'miss', 2)];
  assert.deepEqual(at([...lines, answer('lighte0000', 'good', 1), answer('lightz0000', 'miss', 0.5)]), at(lines), '拼對之後的英翻中、中翻英都是每天的複習');
  assert.ok((at([...lines, answer('cate0000', 'good', 1), answer('cate0000', 'good', 0.5)])[0] ?? 0) > NOW - DAY * 0.6, '認得過、還沒拼對：這時的英翻中還算在背');
});

void test('每一篇還剩幾個與最近一次背的時間：會過之後的作答是每天的複習，不算在背', () => {
  const other = 'Essence Cards/英文/L4 單字.md';
  const decks = [english(many(2)), english(GO, other)];
  const lines = [answer('goe0000', 'good', 3), answer(wordId(0, 'z'), 'good', 9), answer(wordId(0, 'z'), 'good', 0)];
  const rows = selfLeft(inputOf(decks, lines));
  assert.deepEqual(rows.map(row => [row.path, row.english, row.left]), [[ENGLISH, true, 1], [other, true, 1]]);
  assert.deepEqual(rows.map(row => Math.round((NOW - (row.recent ?? 0)) / DAY)), [9, 3]);
  assert.equal(selfLeft(inputOf([english(GO)]))[0].recent, null);
});

void test('退場的英翻中：顏色跟著中翻英，不會一直是到期；加深也看中翻英', () => {
  const lines = [answer('goe0000', 'good', 60), ...[40, 30, 15, 0.1].map(days => answer('goz0000', 'good', days))];
  const input = inputOf([english(GO)], lines);
  const colors = memoryColors(input);
  assert.equal(colors.get('goe0000'), colors.get('goz0000'));
  assert.notEqual(colors.get('goz0000'), 'near');
  const to = retiredTo(input).get('goe0000');
  assert.equal(to, 'goz0000');
  assert.equal(masteryOf([to], input.history.reviews).get('goz0000'), 'stable');
});

// ── 背不熟的（§2-5）──

const weak = (decks: readonly DeckEntry[], lines: readonly string[] = []): string[] => { const input = inputOf(decks, lines); return [...weakTargets(input, memoryColors(input)).values()].flatMap(each => each.ids); };

void test('背不熟的：還沒背、到期、剛答錯的；記得的與退場的英翻中不算，變化照算', () => {
  const past = '- go 過去式 ^gopast\n    - （過去式） ＿＿ :: went\n';
  const decks = [english(GO + past + both('eat') + both('run') + both('sit'))];
  assert.equal(weak(decks).length, 9, '都還沒背');
  const lines = [
    // go：很久以前會過，中翻英到期；eat：剛會過；run：剛會過之後又答錯；sit：只認得。
    answer('goe0000', 'good', 60), answer('goz0000', 'good', 60),
    answer('eate0000', 'good', 1), answer('eatz0000', 'good', 1),
    answer('rune0000', 'good', 2), answer('runz0000', 'good', 2), answer('runz0000', 'miss', 0.01),
    answer('site0000', 'good', 1),
  ];
  assert.deepEqual(weak(decks, lines), ['goz0000', 'gopast', 'runz0000', 'sitz0000']);
  // 有別的意思的，英翻中留著：自己到期就算。
  const meaning = [english(both('light', 'light（輕的）'))];
  assert.deepEqual(weak(meaning, [answer('lighte0000', 'good', 60), answer('lightz0000', 'good', 1)]), ['lighte0000']);
});

void test('背不熟的：只看有要自己背的字的那幾篇；暫停的、紀錄讀不懂停掉的不算', () => {
  const grammar = deck('Essence Cards/英文/L3 文法.md', '英文', '- 能說出現在式 ^grammar0\n    - 問 :: 答\n');
  const compare = '- 銳 辨字 ^bianrui\n    - 刀很＿＿。（銳、悅） :: 銳\n';
  assert.deepEqual(weak([english(GO), grammar, chinese('- 銳 字形 ^ruixing\n    - 題 :: 銳\n' + compare), chinese(compare.replace('bianrui', 'bianke1'), 'Essence Cards/國語/L10 課文.md')]), ['ruixing', 'bianrui', 'goe0000', 'goz0000']);
  const paused = [english(GO.replace('^goe0000\n', '^goe0000\n    - 狀態：暫停\n') + both('eat'))];
  assert.deepEqual(weak(paused, [answer('eatz0000', 'good', 1, { need: '99.0.0' })]), ['goz0000', 'eate0000']);
});

// ── 沒有一張卡掉在中間 ──

/**
 * 找不到的目標：可以練、沒停掉，卻不在每天的複習（以後到期也不會）、不在背單字、沒退場。以下三種是等著，不算找不到：
 * 變化與比較在等同一篇還沒會過的字；認得過的英翻中在等同一個字拼對，或拼字的那幾份全部停掉（等它們恢復）。
 */
function lost(decks: readonly DeckEntry[], lines: readonly string[], now: number): string[] {
  const endless = { settings: { capMinutes: 1e6, retention: 0.8, filter: [] } }, input = inputOf(decks, lines, { now, ...endless });
  const shown = new Set(share(decks, lines, { now: now + 3000 * DAY, ...endless })), retired = retiredTo(input), held = new Set(input.history.held);
  return decks.flatMap(({ path, deck: { targets } }) => {
    const round = selfRound(input, [path], now), studying = new Set(round.targets);
    const usable = targets.filter(target => target.id !== null && !target.fields.paused);
    const blocked = round.words.length > 0 || usable.some(target => held.has(target.id ?? ''));
    return usable.filter(target => {
      const id = target.id ?? '';
      if (held.has(id) || shown.has(id) || retired.has(id) || studying.has(id)) return false;
      const other = usable.filter(each => target.direction !== null && each.direction !== null && each.direction !== target.direction && each.word?.exact === target.word?.exact);
      // 同一個字兩個方向都排、同一天到期只留一個（D-069）：英翻中只有這個字有別的意思時才會，不然要退場或還在背。
      const waiting = other.some(each => studying.has(each.id ?? ''));
      const several = target.word?.exact !== target.word?.base || decks.some(each => each.deck.targets.some(({ direction, word }) => direction !== null && word?.base === target.word?.base && word?.exact !== target.word?.exact));
      if (other.some(each => shown.has(each.id ?? ''))) return target.direction === 'en-zh' && !waiting && !several;
      if (target.direction === 'en-zh') return !waiting && !(other.length > 0 && other.every(each => held.has(each.id ?? '')));
      return target.direction === 'zh-en' || !(target.kind?.id === 'typing' || target.word?.group) || !blocked;
    }).map(target => `${target.name} ${target.id ?? ''}`);
  });
}

interface Sample { round: number; decks: DeckEntry[]; ids: string[]; lines: string[]; pick: <T>(list: readonly T[]) => T; random: () => number }
/** 隨機的英文、國語卡組與一堆紀錄。paused 是每個目標暫停的機率，twice 是同一個字多一份中翻英的機率。 */
function* samples(rounds: number, paused = 0, twice = 0.15): Generator<Sample> {
  let seed = 7;
  const random = (): number => { seed = (seed * 1103515245 + 12345) & 0x7fffffff; return seed / 0x7fffffff; };
  const pick = <T>(list: readonly T[]): T => list[Math.floor(random() * list.length)];
  const maybe = (chance: number, text: () => string): string => random() < chance ? text() : '';
  for (let round = 0; round < rounds; round++) {
    const ids: string[] = [];
    const head = (name: string): string => { ids.push(`r${String(round)}t${String(ids.length)}`); return `- ${name} ^${ids[ids.length - 1]}\n${maybe(paused, () => '    - 狀態：暫停\n')}`; };
    const english = (): string => ['go', 'eat', 'light（輕的）', 'light（燈）', 'light', 'take care of'].map(word => maybe(0.7, () => {
      const bare = word.replace(/（.*/, '');
      // 兩個方向的寫法不一定一樣，同一個方向也可能有兩份（L2 R2、R3）。
      const written = (): string => pick([word, word.toUpperCase(), word.replace('（', ' (').replace('）', ')')]);
      const spell = (): string => `${head(`${written()} 中翻英`)}    - 意思 ＿＿ :: ${bare}\n`;
      return maybe(0.9, () => `${head(`${written()} 英翻中`)}    - ${bare} :: 意思\n`) + maybe(0.7, spell) + maybe(twice, spell)
        + maybe(0.4, () => `${head(`${pick([word, bare])} 過去式`)}    - （過去式） ＿＿ :: ${bare}ed\n`);
    })).join('');
    // 一個目標一到三題，題目最後列的字各題不一定一樣，中間也可能有括號（L2 第二、三輪）。
    const all = ['銳', '攀', '崖', '一鳴驚人'], list = (word: string): string => pick(['', `（${word}、${pick(all.filter(each => each !== word))}）`, `（${word}、${pick(all.filter(each => each !== word))}）`, '（攀、崖）']);
    const asked = (word: string): string => `    - 問${list(word)}什麼${list(word)} :: 答\n`;
    const phrases = (): string => all.map(word => ['字形', '讀音', '字義', '辨字'].map(side => maybe(0.4, () => `${head(`${word === '攀' ? '攀（ㄆㄢ）' : word} ${side}`)}${asked(word)}${maybe(0.6, () => asked(word))}${maybe(0.3, () => asked(word))}`)).join('')).join('');
    const decks = [deck('Essence Cards/a.md', '英文', english()), deck('Essence Cards/b.md', '英文', english()), ...['L1 字詞', 'L1 成語', 'L1 課文'].map(name => deck(`Essence Cards/${name}.md`, '國語', phrases()))];
    if (!ids.length) continue;
    const lines = Array.from({ length: Math.floor(random() * 50) }, () => answer(pick(ids), pick(['miss', 'near', 'good', 'good', 'easy']), 1 + random() * 60, random() < 0.1 ? { src: pick(['mistake', 'check']) } : {}));
    yield { round, decks, ids, lines, pick, random };
  }
}

void test('任意的卡組與紀錄，有些暫停、有些紀錄讀不懂：沒有一個能練的目標找不到', () => {
  let held = 0;
  for (const { round, decks, ids, lines, pick, random } of samples(300, 0.15, 0.5)) {
    for (let i = Math.floor(random() * 10); i > 0; i--) { held++; lines.push(answer(pick(ids), 'easy', random() * 60, { need: '99.0.0' })); }
    assert.deepEqual(lost(decks, lines, NOW), [], `第 ${String(round)} 組`);
  }
  assert.ok(held > 1000, String(held));
});

void test('任意的卡組與紀錄：沒答過的辨字排得到時，它每一題最後列的字，要自己背的都會過了', () => {
  let shownFresh = 0, waiting = 0;
  for (const { round, decks, lines, random } of samples(300)) {
    // 要自己背的字各有一半的機會先會過，不然多半整組都還沒學。
    for (const target of decks.flatMap(each => each.deck.targets)) if (!target.name.endsWith('辨字') && random() < 0.5) lines.push(answer(target.id ?? '', 'good'));
    const later = { now: NOW + 3000 * DAY, settings: { capMinutes: 1e6, retention: 0.8, filter: [] } }, shown = new Set(share(decks, lines, later));
    const answered = new Set(inputOf(decks, lines).history.reviews.map(entry => entry.lt));
    const passed = new Set(inputOf(decks, lines).history.reviews.filter(entry => (entry.r === 'good' || entry.r === 'easy') && entry.src === null).map(entry => entry.lt));
    for (const { path, deck: { targets } } of decks) {
      if (!/(字詞|成語)\.md$/.test(path)) continue;
      const compares = targets.filter(target => target.name.endsWith('辨字'));
      if (compares.some(target => answered.has(target.id ?? ''))) continue; // 組裡有開始的照常出，另外測
      const unlearned = new Set(targets.filter(target => !compares.includes(target) && !passed.has(target.id ?? '')).map(target => target.name.replace(/[（ ].*/, '')));
      for (const target of compares) {
        const own = target.name.replace(/[（ ].*/, '');
        // 沒列到自己的那一題不算整組，只看自己。
        const listed = target.prompts.map(prompt => /（([^（）]*)）$/.exec(prompt.kind === 'qa' ? prompt.question : '')?.[1].split('、') ?? []);
        const needs = [own, ...listed.filter(words => words.includes(own)).flat()];
        const blocked = needs.some(word => unlearned.has(word));
        assert.equal(shown.has(target.id ?? ''), !blocked, `第 ${String(round)} 組：${target.name}（${needs.join('、')}）`);
        if (blocked) waiting++; else shownFresh++;
      }
    }
  }
  assert.ok(shownFresh > 50 && waiting > 200, `${String(shownFresh)}、${String(waiting)}`);
});

void test('任意的卡組與紀錄：每一批都讓剩的數字變少，背完之後每個目標不是排得到就是退場', () => {
  for (const { round, decks, lines } of samples(60)) {
    const targets = decks.flatMap(each => each.deck.targets);
    assert.deepEqual(lost(decks, lines, NOW), [], `第 ${String(round)} 組背到一半`);
    let now = NOW;
    for (let remaining = left(decks, lines, { now }); remaining > 0;) {
      const batch = selfRound(inputOf(decks, lines, { now }), decks.map(each => each.path), now);
      assert.equal(batch.words.length, Math.min(10, remaining));
      for (const lt of batch.targets) { now += 1000; lines.push(JSON.stringify({ t: stamp(now), lt, r: 'good', v: '12345678' })); }
      now += 1000;
      const after = left(decks, lines, { now });
      assert.equal(after, remaining - batch.words.length, `第 ${String(round)} 組`);
      remaining = after;
    }
    const later = { now: now + 3000 * DAY, settings: { capMinutes: 1e6, retention: 0.8, filter: [] } };
    const shown = new Set(share(decks, lines, later)), retired = retiredTo(inputOf(decks, lines, later));
    for (const target of targets) {
      const lt = target.id ?? '';
      // 同一個字兩個方向同一天到期只留一個（D-069）。
      const other = targets.some(each => target.direction !== null && each.word?.exact === target.word?.exact && each.direction !== target.direction && shown.has(each.id ?? ''));
      assert.notEqual(shown.has(lt), retired.has(lt) || other && !shown.has(lt), `第 ${String(round)} 組：${target.name}`);
    }
  }
});
