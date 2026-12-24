import { coupletLines, leadWordOf, pairWordOf, poemOf, sentenceOf } from '../question-types.ts';
import type { Fields, Kind, Place, Problem, Prompt, Target } from '../types.ts';
import type { PartWord } from './lines.ts';

// 一筆展開成幾份進度（syntax.md §12-3、tasks/format-2-reader.md §5 PR 2）：照現有題型的樣子填，排程、組卡與畫面直接能用。

/** 一組選項（`選項`、`比較` 那一行）：texts 照寫的字，values 是比對值，keys 是紀錄的鍵；三個對齊。group 是同一組的身分，不看先後。 */
export interface Choices { texts: readonly string[]; values: readonly string[]; keys: readonly string[]; group: string }

/** 這一題出成哪一種卡。at、answers 是答案在選項的位置。 */
export type Style =
  | { id: 'flip' }
  | { id: 'typing' }
  | { id: 'single'; choices: Choices; answers: readonly number[] }
  | { id: 'group'; choices: Choices; at: number }
  | { id: 'sentence' }
  | { id: 'poem' }
  | { id: 'couplet'; index: 1 | 2 };

/** 讀好的一題：part 是鍵在 ID 後面的那一段（`.spell`、`:測`；一般的是空的），word 是字詞的開頭詞（看英文想意思是 null）。 */
export interface ReadQuestion { part: string; word: PartWord | null; prompt: Prompt; style: Style }

/** 整筆共用的：shared 是整筆的說明；selfPaced 是這一篇寫了 `新卡: 自己背`；homes 是沿用它的每一處（relate.ts 填）；left 是英文單字那一行 `｜` 的左邊（卡組沒寫科目也一樣），不是那種名稱時是整個名稱。 */
export interface EntryInfo { id: string | null; name: string; line: number; implicit: boolean; section: string | null; sectionIndex: number | null; fields: Fields; shared: string[]; left: string; english: boolean; chinese: boolean; selfPaced: boolean; homes?: readonly Place[] }

/** 同一種題型才放在一起：單選看是不是同一組選項，全詩一題一種。 */
const styleKey = ({ style, prompt }: ReadQuestion): string => style.id === 'single' ? 'single' + style.choices.group : style.id === 'poem' ? 'poem' + prompt.fingerprint : style.id;

/** 照題目在筆記上第一次出現的先後，一段一份。note 收展開時才看得出的提示（句子排序的另一種排法）。 */
export function facesOf(entry: EntryInfo, questions: readonly ReadQuestion[], note: (problem: Pick<Problem, 'line' | 'level' | 'code' | 'message'>) => void): Target[] {
  const parts = new Map<string, ReadQuestion[]>();
  for (const question of questions) {
    const list = parts.get(question.part);
    if (list) list.push(question); else parts.set(question.part, [question]);
  }
  return [...parts].map(([part, list], order) => {
    const base = baseOf(entry, part, list[0].word, order);
    const styles = new Map<string, ReadQuestion[]>();
    for (const question of list) {
      const key = styleKey(question), same = styles.get(key);
      if (same) same.push(question); else styles.set(key, [question]);
    }
    const variants = [...styles.values()].map((same): Target => {
      const kind = kindOf(entry, same, note);
      return { ...base, prompts: same.map(({ prompt }) => prompt), ...(kind ? { kind } : {}), ...comparedWord(entry, same[0].style) };
    });
    return variants.length === 1 ? variants[0] : { ...base, prompts: list.map(({ prompt }) => prompt), variants };
  });
}

function baseOf(entry: EntryInfo, part: string, word: PartWord | null, order: number): Omit<Target, 'prompts'> {
  const { id, name, line, implicit, section, sectionIndex, fields, shared, left } = entry;
  // 英文的兩份：看英文想意思、拼字，同一個字是一對（和舊格式的英翻中、中翻英一樣）。
  const direction = part === '.read' ? 'en-zh' : part === '.spell' ? 'zh-en' : null;
  const pairKey = direction === null ? null : left;
  const lead = pairKey !== null ? pairWordOf(pairKey) : part === '.form' || part === '.sound' || part === '.mean' ? leadWordOf(name.split('｜')[0]) : null;
  const inflected = word !== null && direction === null && lead === null;
  return {
    id: id === null ? null : id + part, name, line, order, implicit, section, ...(sectionIndex === null ? {} : { sectionIndex }), fields, shared, direction, pairKey, ok: true,
    ...(lead ? { word: lead } : {}), ...(inflected ? { kind: inflectionOf(left) } : {}),
    // 比較組與五種變化不自己背：等字會了才開始（§12-1、D-273）。
    ...(entry.selfPaced && !inflected && !part.startsWith(':') ? { self: true as const } : {}),
    ...(entry.homes?.length ? { homes: entry.homes } : {}),
  };
}

/** 國語的比較組：這個字，和整組的字。同一篇有要自己背的字時，等那些字會了才開始（D-273，core/study/self.ts）。 */
function comparedWord({ chinese }: EntryInfo, style: Style): Pick<Target, 'word'> {
  if (style.id !== 'group' || !chinese) return {};
  const words = style.choices.texts.map(text => leadWordOf(text));
  return { word: { ...words[style.at], group: words.map(({ base }) => base) } };
}

/** 五種變化：第 2 步提示原形，配到同一個字（D-193 第 5 點）。 */
function inflectionOf(left: string): Kind {
  const { exact, base } = pairWordOf(left);
  return { id: 'typing', typing: { style: 'inflection', hint: left.replace(/\s*[（(][^（）()]*[）)]\s*$/, '').trim() || null, pair: { key: exact, exact: exact !== base } } };
}

function kindOf(entry: EntryInfo, questions: readonly ReadQuestion[], note: Parameters<typeof facesOf>[2]): Kind | null {
  const [{ style, word, prompt }] = questions;
  switch (style.id) {
    case 'flip': return null;
    // 字詞的打字題：拼字看 direction，變化在 baseOf 填好了。
    case 'typing': return word === null ? { id: 'typing', typing: { style: 'grammar', hint: null, pair: null } } : null;
    case 'single': {
      const { texts, values, group } = style.choices;
      const answers = questions.map(each => each.style.id === 'single' ? each.style.answers.map(at => values.indexOf((each.style as Extract<Style, { id: 'single' }>).choices.values[at])) : []);
      return { id: 'single', single: { options: texts, optionKeys: values, key: group, answers, many: answers.some(each => each.length > 1), at: -1 } };
    }
    case 'group': {
      const { texts, values, group } = style.choices;
      // 同一篇可以有兩筆比較同一組字，各記各的：組的身分加上是哪一筆，不會併成一張。名稱可能就寫了道理，不放在卡上（和翻面、單選一樣）。
      return { id: 'group', group: { word: texts[style.at], members: texts, key: group + '@' + String(entry.line), title: '', wordKey: values[style.at], memberKeys: values, ...(texts.length === 2 ? { twice: true as const } : {}) } };
    }
    case 'sentence': {
      const { sentence, problems } = sentenceOf('', questions.map(each => each.prompt), entry.english, true);
      problems.forEach(note);
      if (!sentence) throw TypeError('排序的題目讀不成：' + entry.name);
      return { id: 'order', order: { style: 'sentence', ...sentence } };
    }
    case 'poem': {
      const poem = poemOf(entry.section ?? entry.name, prompt, []);
      if (!poem) throw TypeError('全詩的題目讀不成：' + entry.name);
      return { id: 'order', order: { style: 'poem', ...poem } };
    }
    case 'couplet': return { id: 'couplet', couplet: { title: entry.section, index: style.index, lines: prompt.kind === 'cloze' ? coupletLines(prompt.text) : [], notes: [], promptNotes: [] } };
  }
}
