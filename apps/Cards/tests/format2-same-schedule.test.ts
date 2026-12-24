import test from 'node:test';
import assert from 'node:assert/strict';
import { buildIndex, compareCode, compareTerm } from '../src/core/catalog/index.ts';
import { parseDeck, relate } from '../src/core/deck/index.ts';
import type { Deck } from '../src/core/deck/index.ts';
import { appendLine, encodeEntry, formatTime, mergeHistory, nextCard, planToday, retiredTo, selfLeft, selfRound } from '../src/core/study/index.ts';
import type { Card, DeckEntry, History, Next, Pick, Rating, TodayInput } from '../src/core/study/index.ts';
import { seeded } from './helpers/seeded.ts';

// 同樣的內容各寫一篇舊格式、一篇格式 2，餵同一串作答，30 天每天的份、順序、題目都相同（tasks/format-2-reader.md §5 PR 3）。
// 兩個選項的組是已知的不同，下面另外寫預期值；大小測試各跑好幾種作答。

const MINUTE = 60_000, DAY = 86_400_000;
const START = Date.parse('2026-11-15T19:00:00.000+08:00');
const PATHS = { words: 'Essence Cards/英文/L3 單字.md', grammar: 'Essence Cards/英文/L3 句型.md', chars: 'Essence Cards/國語/L10 字詞.md', text: 'Essence Cards/國語/L10 課文.md', science: 'Essence Cards/自然/2-1.md' };
const head = (subject: string, extra = '') => `---\n年級學期: 國二上\n科目: ${subject}\n${extra}---\n`;

/** 舊格式與格式 2，題目照寫一樣；map 是格式 2 的鍵對到舊的 ID。 */
interface Pair { path: string; old: string; next: string; map: Record<string, string> }
const code = (at: number, letter: string): string => letter.repeat(5) + 'abcdefghij'[at];

function words(): Pair {
  const list: [name: string, read: string, spell: string[], past: string | null][] = [
    ['quit', 'v. 戒掉', ['My dad ＿＿ his job.（辭掉）', 'They ＿＿ early.（離開）'], 'He ＿＿ last year.（戒掉）'],
    ['light', 'n. 光', ['Turn on the ＿＿.（燈）'], null],
    ['light（輕的）', 'adj. 輕的', ['It is ＿＿.（輕的）'], null],
    ['go', 'v. 去', ['I ＿＿ to school.（去）'], 'Yesterday I ＿＿ home.（去）'],
    ['metro', 'n. 捷運', [], null],
    ['brochure', 'n. 小冊子', ['Take a ＿＿.（小冊子）', 'a travel ＿＿（小冊子）', 'this ＿＿（小冊子）'], null],
  ];
  const past: Record<string, string> = { quit: 'quit', go: 'went' };
  let old = '', next = '';
  const map: Record<string, string> = {};
  for (const [at, [name, read, spell, change]] of list.entries()) {
    const word = name.replace(/（.*/, ''), id = code(at, 'w');
    old += `- ${name} 英翻中 ^${id}r\n    - ${name} :: ${read}\n` + (spell.length ? `- ${name} 中翻英 ^${id}s\n${spell.map(line => `    - ${line} :: ${word}\n`).join('')}` : '') + (change ? `- ${name} 過去式 ^${id}p\n    - ${change} :: ${past[word]}\n` : '');
    next += `- ${name}｜${read} ^${id}\n` + spell.map(line => `    - 拼字：${line} :: ${word}\n`).join('') + (change ? `    - 過去式：${change} :: ${past[word]}\n` : '');
    Object.assign(map, { [id + '.read']: id + 'r', [id + '.spell']: id + 's', [id + '.past']: id + 'p' });
  }
  return { path: PATHS.words, old: head('英文') + old, next: head('英文', '格式: 2\n新卡: 自己背\n') + next, map };
}

function chars(): Pair {
  const list: [name: string, form: string, mean: string, sound: string][] = [['寨', '山ㄓㄞˋ', '山寨的寨', '山寨'], ['塞', 'ㄙㄞ車', '塞車的塞', '塞住'], ['寒', 'ㄏㄢˊ冷', '寒冷的寒', '寒假'], ['銳', '尖ㄖㄨㄟˋ', '尖銳的銳', '銳利']];
  let old = '', next = '';
  const map: Record<string, string> = {};
  for (const [at, [name, form, mean, sound]] of list.entries()) {
    const id = code(at, 'c');
    old += `- ${name} 字形 ^${id}f\n    - ${form} :: ${name}\n- ${name} 字義 ^${id}m\n    - ${mean} :: 意思${at}\n- ${name} 讀音 ^${id}s\n    - ${sound} :: 音${at}\n`;
    next += `- ${name} ^${id}\n    - 字形：${form} :: ${name}\n    - 字義：${mean} :: 意思${at}\n    - 讀音：${sound} :: 音${at}\n`;
    Object.assign(map, { [id + '.form']: id + 'f', [id + '.mean']: id + 'm', [id + '.sound']: id + 's' });
  }
  const group = ['寨', '塞', '寒'], lines: Record<string, string[]> = { 寨: ['盜匪躲在山＿＿裡。', '這座＿＿子很老。'], 塞: ['下班＿＿車。', '水管＿＿住了。', '＿＿進書包。'], 寒: ['冬天很＿＿冷。', '＿＿假到了。'] };
  next += '- 寨塞寒 ^dddddd\n    - 比較：寨;;塞;;寒\n';
  for (const [at, char] of group.entries()) {
    old += `- ${char}（寨、塞、寒） 相似字 ^ddddd${at}\n${lines[char].map(line => `    - ${line} :: ${char}\n`).join('')}`;
    next += lines[char].map(line => `    - ${line} :: ${char}\n`).join('');
    map['dddddd:' + char] = 'ddddd' + String(at);
  }
  return { path: PATHS.chars, old: head('國語') + old, next: head('國語', '格式: 2\n新卡: 自己背\n') + next, map };
}

function grammar(): Pair {
  const map: Record<string, string> = {};
  let old = '', next = '';
  for (const [at, [name, ...cells]] of [['現在完成式', '==I== ==have== ==gone==.', '==She== ==has== ==eaten==.'], ['被動', '==It== ==was== ==made==.']].entries()) {
    const id = code(at, 'g');
    old += `- ${name} 排序 ^${id}\n${cells.map(cell => `    - ${cell}\n`).join('')}`;
    next += `- ${name} ^${id}\n${cells.map(cell => `    - 排序：${cell}\n`).join('')}`;
    map[id] = id;
  }
  old += '- 比較級 文法 ^hhhhhh\n    - 他比較高。（tall） :: taller\n    - 他比較快。（fast） :: faster\n';
  next += '- 比較級 ^hhhhhh\n    - 打字：他比較高。（tall） :: taller\n    - 打字：他比較快。（fast） :: faster\n';
  map.hhhhhh = 'hhhhhh';
  return { path: PATHS.grammar, old: head('英文') + old, next: head('英文', '格式: 2\n') + next, map };
}

function text(): Pair {
  const map: Record<string, string> = {};
  let old = '## 登鸛雀樓\n', next = '## 登鸛雀樓\n';
  for (const [at, [upper, lower]] of [['白日依山盡，', '黃河入海流。'], ['欲窮千里目，', '更上一層樓。']].entries()) {
    const id = code(at, 'p'), mark = (line: string) => '==' + line.slice(0, -1) + '==' + line.slice(-1);
    old += `- 第 ${at * 2 + 1} 句 接句 ^${id}1\n    - ${mark(upper)}${lower}\n- 第 ${at * 2 + 2} 句 接句 ^${id}2\n    - ${upper}${mark(lower)}\n`;
    next += `- ${upper} ^${id}\n    - 接句：${mark(upper)}${lower}\n    - 接句：${upper}${mark(lower)}\n`;
    Object.assign(map, { [id + '.1']: id + '1', [id + '.2']: id + '2' });
  }
  return { path: PATHS.text, old: head('國語') + old, next: head('國語', '格式: 2\n') + next, map };
}

function science(): Pair {
  const map: Record<string, string> = {};
  let body = '';
  const options = '選項：上升;;下降;;不變';
  for (const [at, rows] of [['熱空氣會怎樣？ :: 上升', '煙會怎樣？ :: 上升'], ['冷空氣會怎樣？ :: 下降'], ['密度會怎樣？ :: 不變']].entries()) {
    const id = code(at, 's');
    body += `- 目標 ${at} ^${id}\n    - ${options}\n${rows.map(row => `    - ${row}\n`).join('')}`;
    map[id] = id;
  }
  for (const [at, rows] of [['為什麼會有風？ :: 冷熱不同', '海風從哪裡來？ :: 海上', '陸風從哪裡來？ :: 陸地'], ['水的沸點是 ==一百== 度'], ['蒸發要 ==熱==、凝結放 ==熱==', '結冰是放熱還是吸熱？ :: 放熱']].entries()) {
    const id = code(at, 't');
    body += `- 一般 ${at} ^${id}\n${rows.map(row => `    - ${row}\n`).join('')}`;
    map[id] = id;
  }
  return { path: PATHS.science, old: head('自然') + body, next: head('自然', '格式: 2\n') + body, map };
}

const order = ({ props: a }: Deck, { props: b }: Deck): number => compareTerm(a.term ?? '', b.term ?? '') || compareCode(a.unit?.code ?? '', b.unit?.code ?? '');
const entries = (texts: readonly { path: string; text: string }[]): DeckEntry[] => relate(texts.map(({ path, text: body }) => ({ path, deck: parseDeck(body) })).sort((a, b) => a.path < b.path ? -1 : 1), order).decks;

/** 照內容定的運氣：兩邊同一件事得到同一個數。 */
const luckOf = (value: string): number => { let at = 2166136261; for (const char of value) at = Math.imul(at ^ (char.codePointAt(0) ?? 0), 16777619); return seeded(at)(); };
const RATINGS: readonly Rating[] = ['miss', 'near', 'good', 'easy'];

/** 模擬 30 天：每天先背一批單字（孩子按的），再做今天的份與「再複習一些」。key 把鍵換成舊的 ID。回傳每天發生的每一件事。 */
function simulate(decks: DeckEntry[], key: (lt: string) => string, seed: string, capMinutes: number, days = 30): { events: string[]; history: History } {
  let history = mergeHistory([]), now = START;
  const events: string[] = [];
  const input = (): TodayInput => ({ decks, history, settings: { capMinutes, retention: 0.85, filter: [] }, exam: null, now, offset: 480 });
  const cells = (card: Card): [string, string, string][] => card.blanks.map(({ lt, prompt }): [string, string, string] => [key(lt), prompt.kind === 'qa' ? prompt.question : prompt.text, lt]).sort((a, b) => (a[0] + a[1] < b[0] + b[1] ? -1 : 1));
  function run(pick: Pick, label: string): void {
    let today = planToday(input());
    for (let turn = 0; turn < 400; turn++) {
      const next: Next = nextCard(today, input(), pick);
      if (next.kind === 'stale') { today = planToday(input()); continue; }
      if (next.kind === 'done') return;
      const { card } = next, shown = cells(card);
      events.push([label, key(card.lt), card.isNew, card.typed, card.early, card.group?.keys.length ?? 0, ...shown.map(([lt, question]) => lt + ' ' + question)].join('｜'));
      // 每一格照同一個種子評分；同一個目標好幾格寫一行，最差的在前面，其他的指紋放 also。
      const lines = new Map<string, { r: number; v: string }[]>();
      for (const [name, question, lt] of shown) {
        const luck = luckOf(`${seed} ${name} ${question} ${events.length}`), v = card.blanks.find(each => each.lt === lt && (each.prompt.kind === 'qa' ? each.prompt.question : each.prompt.text) === question)!.prompt.fingerprint;
        lines.set(lt, [...lines.get(lt) ?? [], { r: luck < 0.15 ? 0 : luck < 0.25 ? 1 : luck < 0.9 ? 2 : 3, v }]);
      }
      for (const [lt, list] of lines) {
        now += 1000;
        const [{ r, v }, ...also] = [...list].sort((a, b) => a.r - b.r);
        history = appendLine(history, encodeEntry(formatTime(now, 480), { lt, r: RATINGS[r], v, ...(also.length ? { also: also.map(each => ({ v: each.v, r: RATINGS[each.r], pick: null })) } : {}) }));
      }
      now += 15_000;
    }
    assert.fail('做不完');
  }
  for (let day = 0; day < days; day++) {
    now = START + day * DAY;
    events.push(`第 ${day} 天，還沒會：${selfLeft(input()).map(({ path, left }) => path + left).join(' ')}`);
    for (const path of day % 3 === 0 ? [PATHS.words, PATHS.chars] : []) {
      const { targets } = selfRound(input(), [path], now);
      events.push('這一批：' + targets.map(key).join(' '));
      if (targets.length) run({ targets, since: now }, '背');
    }
    now += 5 * MINUTE;
    const today = planToday(input());
    events.push('今天：' + today.share.map(item => key(item.lt) + item.lane).join(' '), '更多：' + today.more.map(item => key(item.lt)).join(' '));
    for (const subject of ['英文', '國語', '自然']) run({ subject }, '今天');
    run({ more: true }, '再複習一些');
    events.push('退場：' + [...retiredTo(input())].map(([from, to]) => key(from) + '→' + key(to)).sort().join(' '));
  }
  return { events, history };
}

void test('同樣的內容寫成舊格式與格式 2：30 天每天的份、順序、題目、背單字的每一批都相同', () => {
  const pairs = [words(), grammar(), chars(), text(), science()], map = Object.assign({}, ...pairs.map(pair => pair.map)) as Record<string, string>;
  const old = entries(pairs.map(({ path, old: body }) => ({ path, text: body }))), next = entries(pairs.map(({ path, next: body }) => ({ path, text: body })));
  // 樣本沒寫壞：兩邊都沒有問題，份數相同，每一種題型都有。
  for (const { deck } of [...old, ...next]) assert.deepEqual(deck.problems.filter(({ level }) => level === 'error'), []);
  const targets = (decks: DeckEntry[]) => decks.flatMap(({ deck }) => deck.targets);
  assert.deepEqual(targets(next).map(target => map[target.id!]), targets(old).map(target => target.id));
  assert.deepEqual(new Set(targets(next).map(target => target.kind?.id ?? target.direction ?? 'flip')), new Set(['en-zh', 'zh-en', 'typing', 'flip', 'group', 'order', 'couplet', 'single']));
  assert.deepEqual(buildIndex(next).units.length, buildIndex(old).units.length);
  // 上限三分鐘的兩次會放不下，「再複習一些」才有東西。
  for (const [seed, cap] of [['一', 12], ['二', 12], ['三', 3], ['四', 3]] as const) {
    const a = simulate(old, id => id, seed, cap), b = simulate(next, lt => map[lt], seed, cap);
    for (const [at, event] of a.events.entries()) assert.equal(b.events[at], event, `種子 ${seed} 第 ${at} 件`);
    assert.equal(b.events.length, a.events.length);
    assert.equal(b.history.reviews.length, a.history.reviews.length);
    assert.ok(a.history.reviews.length > 150, `作答要夠多：${a.history.reviews.length}`);
    assert.equal(a.events.some(event => event.startsWith('更多：') && event !== '更多：'), cap === 3);
    assert.equal(new Set(b.history.reviews.map(({ lt }) => lt)).size, Object.values(map).filter(id => targets(old).some(target => target.id === id)).length, '每一份都答到');
  }
});
