import test from 'node:test';
import assert from 'node:assert/strict';
import { compareCode, compareTerm } from '../src/core/catalog/index.ts';
import { parseDeck, relate } from '../src/core/deck/index.ts';
import type { Deck, Prompt } from '../src/core/deck/index.ts';
import { dayStart, dueAt, encodeEntry, formatTime, mergeHistory, nextCard, planToday, replay } from '../src/core/study/index.ts';
import type { NewEntry, Pick, TodayInput } from '../src/core/study/index.ts';

// 沿用的新題提早出一次（syntax.md §12-8 的四個條件、format-2-spec.md〈4〉第 10 點）：從紀錄算，不寫任何東西。

const DAY = 86_400_000, OFFSET = 480;
const NOW = Date.parse('2026-12-01T19:00:00.000+08:00');
const PATHS = { a: 'Essence Cards/自然 1-3.md', b: 'Essence Cards/自然 5-3.md', c: 'Essence Cards/自然 4-1.md' };
const head = (code: string, extra = '', subject = '自然'): string => `---\n年級學期: 國二上\n科目: ${subject}\n單元: "${code}"\n格式: 2\n${extra}---\n`;
const DENSITY = '- 密度 ^p5t9xc\n    - 密度怎麼算？ :: 質量除以體積\n    - 密度的單位？ :: g/cm³\n';
const CARRY = '- 沿用：[[自然 1-3#^p5t9xc|密度]]\n';
const HOT = '    - 熱氣球為什麼要燒火？ :: 裡面的空氣要比較輕\n', ICE = '    - 冰為什麼浮在水上？ :: 冰的密度比較小\n', OIL = '    - 油為什麼浮在水上？ :: 油的密度比較小\n';
const PLAIN = '密度怎麼算？';

const order = ({ props: a }: Deck, { props: b }: Deck): number => compareTerm(a.term ?? '', b.term ?? '') || compareCode(a.unit?.code ?? '', b.unit?.code ?? '');
const asked = (prompt: Prompt): string => prompt.kind === 'qa' ? prompt.question : prompt.text;

type Answer = Extract<NewEntry, { v: string }>;
/** 一個 vault 與它的紀錄；ago 是幾天前答的（0 是今天）。問卡時每次重新排、重新算。 */
function vault(texts: Record<string, string>) {
  const { decks } = relate(Object.entries(texts).sort(([a], [b]) => a < b ? -1 : 1).map(([path, text]) => ({ path, deck: parseDeck(text) })), order);
  const lines: string[] = [];
  let tick = 0;
  const stamp = (ago: number): string => formatTime(NOW - ago * DAY - 3_600_000 + ++tick * 1000, OFFSET);
  const input = (now = NOW): TodayInput => ({ decks, history: mergeHistory([{ path: 'log.jsonl', text: lines.join('\n') + '\n' }]), settings: { capMinutes: 30, retention: 0.85, filter: [] }, exam: null, now, offset: OFFSET });
  const print = (question: string): string => {
    const found = decks.flatMap(({ deck }) => deck.targets.flatMap(target => target.prompts)).find(prompt => asked(prompt) === question);
    assert.ok(found, question);
    return found.fingerprint;
  };
  return {
    input, lines,
    /** 答一題，回傳那一行的 t。 */
    answer(question: string, ago: number, extra: Partial<Omit<Answer, 'v'>> = {}): string {
      const t = stamp(ago);
      lines.push(encodeEntry(t, { lt: 'p5t9xc', r: 'good', ...extra, v: print(question) }));
      return t;
    },
    line(entry: NewEntry, ago: number): void { lines.push(encodeEntry(stamp(ago), entry)); },
    print,
    /** 今天出不出這一份、出的是哪一題；不出是 null。 */
    next(lt = 'p5t9xc', now = NOW): string | null {
      const today = planToday(input(now)), next = nextCard(today, input(now), { targets: [lt] });
      return next.kind === 'card' ? asked(next.card.prompt) : null;
    },
    round(pick: Pick): string | null {
      const next = nextCard(planToday(input()), input(), pick);
      return next.kind === 'card' ? asked(next.card.prompt) : null;
    },
  };
}
const known = (texts: Record<string, string>, question = PLAIN) => {
  const made = vault(texts);
  // 答對很多次，下次到期遠在今天之後。
  for (const ago of [60, 50, 30, 5]) made.answer(question, ago);
  return made;
};

void test('以前答過、還沒到期：加了沿用的新題，今天就出，先出那一題；沒有新題、只加例句的不出', () => {
  assert.equal(known({ [PATHS.a]: head('1-3') + DENSITY }).next(), null);
  assert.equal(known({ [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + '    - 為什麼：冰比較鬆\n' }).next(), null);
  const made = known({ [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + HOT });
  assert.equal(made.next(), '熱氣球為什麼要燒火？');
  assert.equal(made.lines.length, 4, '不寫任何東西');
});
void test('還沒答過這一份：照平常從第一題開始', () => {
  assert.equal(vault({ [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + HOT }).next(), PLAIN);
});
void test('答了照實際的間隔排下一次，不再提早；取消那一筆又提早', () => {
  const made = known({ [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + HOT });
  const t = made.answer('熱氣球為什麼要燒火？', 0);
  assert.equal(made.next(), null);
  assert.equal(made.next('p5t9xc', NOW + DAY), null);
  const memory = replay(made.input().history.reviews).get('p5t9xc');
  assert.ok(memory && dueAt(memory, 0.85) > NOW + 30 * DAY, '間隔照實際的算，不是從頭來');
  made.line({ undo: t }, 0);
  assert.equal(made.next(), '熱氣球為什麼要燒火？');
});
void test('答錯：照答錯的那一題再出，不換題', () => {
  const made = known({ [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + HOT + ICE });
  made.answer('冰為什麼浮在水上？', 0, { r: 'miss' });
  assert.equal(made.next(), '冰為什麼浮在水上？');
});
void test('一次加兩題：答過其中一題就算出過', () => {
  const made = known({ [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + HOT + ICE });
  assert.equal(made.next(), '熱氣球為什麼要燒火？');
  made.answer('冰為什麼浮在水上？', 1);
  assert.equal(made.next(), null);
});
void test('兩處各加一題：先出單元排前面的（不照路徑），答完另一處明天才出', () => {
  const made = known({ [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + HOT, [PATHS.c]: head('4-1') + CARRY + OIL });
  assert.equal(made.next(), '油為什麼浮在水上？');
  made.answer('油為什麼浮在水上？', 0);
  assert.equal(made.next(), null);
  assert.equal(made.next('p5t9xc', NOW + DAY), '熱氣球為什麼要燒火？');
});
void test('今天答過這一份就不提早：清晨 4 點換日', () => {
  const made = known({ [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + HOT });
  made.answer(PLAIN, 0);
  assert.equal(made.next(), null);
  const morning = dayStart(planToday(made.input()).day + 1, OFFSET);
  assert.equal(made.next('p5t9xc', morning - 1), null);
  assert.equal(made.next('p5t9xc', morning), '熱氣球為什麼要燒火？');
});
void test('什麼算答過：錯題補強不算；考前抽測、比較卡一起出的那幾格算；別的鍵有一樣的指紋不算', () => {
  const texts = { [PATHS.a]: head('1-3') + DENSITY + '- 浮力 ^q6v2zk\n    - 什麼是浮力？ :: 往上的力\n', [PATHS.b]: head('5-3') + CARRY + HOT };
  const fresh = '熱氣球為什麼要燒火？';
  const mistake = known(texts);
  mistake.line({ lt: 'p5t9xc', r: 'miss', src: 'mistake' }, 0);
  assert.equal(mistake.next(), fresh, '今天的錯題補強不算今天答過');
  const only = vault(texts);
  only.line({ lt: 'p5t9xc', r: 'miss', src: 'mistake' }, 3);
  assert.equal(only.next(), PLAIN, '只有錯題補強的不算以前答過');
  const check = known(texts);
  check.answer(fresh, 2, { src: 'check' });
  assert.equal(check.next(), null);
  const also = known(texts);
  also.answer(PLAIN, 2, { also: [{ v: also.print(fresh), r: 'good', pick: null }] });
  assert.equal(also.next(), null);
  const other = known(texts);
  other.line({ lt: 'q6v2zk', r: 'good', v: other.print(fresh) }, 2);
  assert.equal(other.next(), fresh);
});
void test('同一題寫在原來那裡、以前答過：這一處算出過', () => {
  const made = known({ [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + `    - ${PLAIN} :: 質量除以體積\n` + HOT });
  assert.equal(made.next(), null);
});
void test('原來那一篇暫停，題目搬到沿用那一篇：照樣提早', () => {
  assert.equal(known({ [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + HOT }).next(), '熱氣球為什麼要燒火？');
  const paused = vault({ [PATHS.a]: head('1-3', '狀態: 暫停\n') + DENSITY, [PATHS.b]: head('5-3') + CARRY + HOT });
  const v = parseDeck(head('1-3') + DENSITY).targets[0].prompts[0].fingerprint;
  for (const ago of [60, 50, 30, 5]) paused.line({ lt: 'p5t9xc', r: 'good', v }, ago);
  assert.equal(paused.next(), '熱氣球為什麼要燒火？');
});
void test('併成一張的卡（單選）與混了好幾種題型的：原來還有沒出過的題目，也先出新題', () => {
  const single = known({ [PATHS.a]: head('1-3') + '- 密度 ^p5t9xc\n    - 選項：上升;;下降;;不變\n    - 熱空氣會怎樣？ :: 上升\n    - 冷空氣會怎樣？ :: 下降\n', [PATHS.b]: head('5-3') + CARRY + '    - 煙會怎樣？ :: 上升\n' }, '熱空氣會怎樣？');
  assert.equal(single.next(), '煙會怎樣？');
  const mixed = known({ [PATHS.a]: head('1-3', '', '英文') + '- 比較級 ^p5t9xc\n    - 比較級怎麼變？ :: 加 er\n    - 他比較高。（tall） :: taller\n    - 打字：他比較快。（fast） :: faster\n', [PATHS.b]: head('5-3', '', '英文') + '- 沿用：[[自然 1-3#^p5t9xc|比較級]]\n    - 打字：他比較老。（old） :: older\n' }, '比較級怎麼變？');
  assert.equal(mixed.input().decks[0].deck.targets[0].variants?.length, 2);
  assert.equal(mixed.next(), '他比較老。（old）');
});
void test('各份各看：以前只會認，這一課加了拼字，拼字是新的一份，認字的不提早', () => {
  const word = { a: 'Essence Cards/英文 L1.md', b: 'Essence Cards/英文 L5.md' };
  const made = vault({ [word.a]: head('1', '', '英文') + '- quit｜v. 戒掉 ^b7k4mc\n    - 例句：He quit smoking.\n', [word.b]: head('5', '', '英文') + '- 沿用：[[英文 L1#^b7k4mc|quit]]\n    - 拼字：My dad ＿＿ his job.（辭掉） :: quit\n' });
  const v = made.input().decks[0].deck.targets[0].prompts[0].fingerprint;
  for (const ago of [60, 50, 30, 5]) made.line({ lt: 'b7k4mc.read', r: 'good', v }, ago);
  const { share } = planToday(made.input());
  assert.deepEqual(share.map(item => [item.lt, item.lane]), [['b7k4mc.spell', 'new']]);
});
void test('自己背、還沒會過的不提早；會過的提早', () => {
  const word = { a: 'Essence Cards/英文 L1.md', b: 'Essence Cards/英文 L5.md' };
  const made = vault({ [word.a]: head('1', '新卡: 自己背\n', '英文') + '- quit｜v. 戒掉 ^b7k4mc\n    - 拼字：They ＿＿ early.（離開） :: quit\n', [word.b]: head('5', '', '英文') + '- 沿用：[[英文 L1#^b7k4mc|quit]]\n    - 拼字：My dad ＿＿ his job.（辭掉） :: quit\n' });
  const v = made.print('They ＿＿ early.（離開）');
  made.line({ lt: 'b7k4mc.spell', r: 'miss', v }, 5);
  assert.equal(made.next('b7k4mc.spell'), null);
  // 背單字的一輪也照原本的順序。
  const round = { targets: ['b7k4mc.spell'], since: NOW - 60_000 };
  assert.equal(made.round(round), 'They ＿＿ early.（離開）');
  for (const ago of [4, 3, 2]) made.line({ lt: 'b7k4mc.spell', r: 'good', v }, ago);
  assert.equal(made.next('b7k4mc.spell'), 'My dad ＿＿ his job.（辭掉）');
  assert.equal(made.round(round), 'My dad ＿＿ his job.（辭掉）');
});
void test('全部卡的一輪也先出新題；今天稍早答過這一份的照平常', () => {
  const texts = { [PATHS.a]: head('1-3') + DENSITY, [PATHS.b]: head('5-3') + CARRY + HOT };
  const made = known(texts), round = { targets: ['p5t9xc'], since: NOW - 60_000 };
  assert.equal(made.round(round), '熱氣球為什麼要燒火？');
  made.answer(PLAIN, 0);
  assert.equal(made.round(round), '密度的單位？', '還沒出過的照筆記順序');
});
