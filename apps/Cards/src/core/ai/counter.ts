import { linesOf, listTree, readProperties, visibleText } from '../deck/index.ts';
import type { Deck, Item, Prompt, Target } from '../deck/index.ts';
import { matchTyped } from '../study/index.ts';

// 反例檢查（tasks/english-cards-v2.md PR 5、card-rules/next/v2/counter.md）：把「為什麼」、題目、同一個道理的連結編代號送給另一個 AI，照代號讀回來。
// 送出去的題目沒有答案。排序題、全詩與接句先不送：還沒驗過它抓不抓得到錯。

/** 送出去的一條。at 是這一篇的第幾筆（最上層的第幾項，從 0 算）；answers 是題目自己的答案，不送出去。 */
export interface CounterItem { code: string; piece: number; at: number; name: string; lines: string[]; answers: readonly string[] }
/** 讀回來的一條問題。overturned 是說明被推翻：沒改好就不出那一筆；unsure 是它自己說不確定。 */
export interface CounterFinding { item: CounterItem; overturned: boolean; unsure: boolean; message: string }

const REASON = /^(?:為什麼|怎麼分辨|什麼時候不適用)\s*[：:]/, LINKED = /^同一個道理\s*[：:]\s*(.+)$/;
const plain = (text: string): string => visibleText(text, 'speech').trim();
const words = (text: string): number => text.trim().split(/\s+/).length;

/** 孩子看到的題目：打字題寫明幾個字，點選題附選項；單字的句子沒有中文時，畫面會接上意思。 */
function shown(target: Target, prompt: Prompt): string | null {
  const { kind } = target;
  if (prompt.kind !== 'qa' || kind?.id === 'order' || kind?.id === 'couplet' || target.direction === 'en-zh') return null;
  const options = kind?.id === 'single' ? kind.single.options : kind?.id === 'group' ? kind.group.members : kind?.id === 'polyphone' ? kind.polyphone.options : null;
  const meaning = target.name.split('｜')[1], vocabulary = target.direction === 'zh-en' || (kind?.id === 'typing' && kind.typing.style === 'inflection');
  return [
    plain(prompt.question),
    vocabulary && meaning && !/\p{Script=Han}/u.test(prompt.question) ? `（${meaning}）` : '',
    options ? `（選一個：${options.join('、')}）` : prompt.typed ? `（空格 ${String(words(prompt.typed[0]))} 個字）` : '',
  ].join('');
}

/** 一篇一篇編代號。only 有給時只送這幾筆的說明（重寫過的再看一次）；added 有給時只看加進去的那幾行（加深），「以後再做」底下的也看。 */
export function counterItems(pieces: readonly { text: string; deck: Deck }[], only?: (piece: number, at: number) => boolean, added?: (line: number) => boolean): CounterItem[] {
  const made: Record<'W' | 'Q' | 'L', CounterItem[]> = { W: [], Q: [], L: [] };
  for (const [piece, { text, deck }] of pieces.entries()) {
    const lines = linesOf(text), roots = listTree(lines, readProperties(lines).start);
    for (const [at, root] of roots.entries()) {
      if ((root.later && !added) || (only && !only(piece, at))) continue;
      const add = (kind: 'W' | 'Q' | 'L', content: string[], answers: readonly string[] = []): void => { made[kind].push({ code: kind + String(made[kind].length + 1), piece, at, name, lines: content, answers }); };
      const name = plain(root.text.split('\n')[0].replace(/\s*\^[a-z0-9]{6}$/, '')), texts = root.children.filter(child => !added || added(child.line)).map((child: Item) => plain(child.text.replace(/\n/g, ' ')));
      const reasons = texts.filter(each => REASON.test(each));
      if (reasons.length) add('W', reasons);
      if (only) continue;
      const seen = new Set<string>();
      for (const target of deck.targets) for (const prompt of target.prompts) {
        const question = prompt.line > root.line && prompt.line < root.end && prompt.kind === 'qa' && (!added || added(prompt.line)) ? shown(target, prompt) : null;
        if (question === null || seen.has(question) || prompt.kind !== 'qa') continue;
        seen.add(question);
        add('Q', [question], prompt.typed ?? [plain(prompt.answer)]);
      }
      for (const each of texts) { const other = LINKED.exec(each)?.[1]; if (other) add('L', [`${name}　和　${other}`]); }
    }
  }
  return [...made.W, ...made.Q, ...made.L];
}

/** rule 是 counter.md 送出的部分。 */
export function counterPrompt(rule: string, items: readonly CounterItem[]): string {
  const part = (kind: string, title: string): string[] => {
    const mine = items.filter(({ code }) => code.startsWith(kind));
    return [`### ${title}`, mine.length ? mine.map(({ code, name, lines }) => kind === 'W' ? [`${code}　${name}`, ...lines].join('\n') : `${code}　${lines.join('')}`).join(kind === 'W' ? '\n\n' : '\n') : '（沒有）'];
  };
  return [rule.trim(), '## 要檢查的', '不用查資料，直接回答。', ...part('W', '說明'), ...part('Q', '題目'), ...part('L', '連結')].join('\n\n') + '\n';
}

/** 照代號讀回來。沒回答或認不得的放 missed：當成沒有檢查，不猜。「少見」「兩種都對」、題目的「也說得通」加了「不確定」，只是提醒，不算問題。 */
export function readCounter(reply: string, items: readonly CounterItem[]): { findings: CounterFinding[]; missed: CounterItem[] } {
  const answers = new Map<string, string[]>();
  for (const line of reply.split(/\r?\n/)) {
    const [code, ...cells] = line.trim().split(/[｜|]/).map(cell => cell.trim());
    if (/^[WQL]\d+$/.test(code) && cells[0] && !answers.has(code)) answers.set(code, cells);
  }
  const findings: CounterFinding[] = [], missed: CounterItem[] = [];
  for (const item of items) {
    const cells = answers.get(item.code), first = cells?.[0] ?? '', said = cells?.join('；') ?? '', unsure = said.includes('不確定');
    const add = (message: string, overturned = false): void => { findings.push({ item, overturned, unsure, message }); };
    if (item.code.startsWith('W')) {
      if (/^(?:推錯|推不出來)/.test(first)) add(`另一位老師照著說明推：${said}`, true);
      else if (!/^(?:找不到|少見|兩種都對)/.test(first)) missed.push(item);
    } else if (item.code.startsWith('L')) {
      if (first.startsWith('不通')) add(`連結「${item.lines[0]}」${said}`);
      else if (!first.startsWith('通')) missed.push(item);
    } else if (!cells || cells.length < 2) missed.push(item);
    else {
      const other = cells[1].startsWith('也說得通') && !unsure, same = matchTyped(item.answers, first) !== undefined;
      // 翻面的題目答案是一句話，字面不同不算；打字與點選的才比。
      if (other || (!same && /（(?:空格|選一個)/.test(item.lines[0]))) add(`題目「${item.lines[0]}」另一位老師寫「${first}」${other ? `，還說${cells[1]}` : ''}`);
    }
  }
  return { findings, missed };
}
