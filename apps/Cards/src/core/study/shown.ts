import type { Prompt, Target } from '../deck/index.ts';
import type { Past, ReviewEntry, Shown } from './types.ts';

// 出題歷史（tasks/question-type-seam.md §4）：和評分分開。最上層和 also 的句子都算，不看 r；plan（今天以前）、session（當天）、practice（本輪以前）共用。

/** 這一行出的每一句記進 shown，回傳同一個 shown。呼叫端照時間順序餵；取消的行不要餵。 */
export function addShown(shown: Shown, entry: ReviewEntry): Shown {
  for (const print of new Set([entry.v, ...entry.also ?? []])) {
    if (print !== null) shown.set(print, { at: entry.at, count: (shown.get(print)?.count ?? 0) + 1 });
  }
  return shown;
}

/** base 的複本加上這些行。 */
export function shownWith(base: Shown, entries: readonly ReviewEntry[]): Shown {
  const shown: Shown = new Map(base);
  for (const entry of entries) addShown(shown, entry);
  return shown;
}

/**
 * 沿用的新題提早出一次（syntax.md §12-8 的第 1、2 條）：這一份以前答過，而某一處「沿用」給它的題目照指紋一題都沒答過，那一處的題目先出；
 * 好幾處都是時，出題目排在最前面的那一處（relate 照單元的先後排好）。target 是整份，不是某一種題型；沒有要提早的是 undefined。
 * 每次從紀錄算，不寫任何東西。今天答過了沒有由呼叫的一方看（shownFor、choosePrompt 的 entries）。
 */
export function firstOf(target: Pick<Target, 'prompts'>, seen: Shown): ReadonlySet<string> | undefined {
  if (!seen.size) return undefined;
  const places = new Map<string, Prompt[]>();
  for (const prompt of target.prompts) {
    if (!prompt.from) continue;
    const key = JSON.stringify([prompt.from.path, prompt.from.line]), list = places.get(key);
    if (list) list.push(prompt); else places.set(key, [prompt]);
  }
  const place = [...places.values()].find(prompts => prompts.every(({ fingerprint }) => !seen.has(fingerprint)));
  return place && new Set(place.map(({ fingerprint }) => fingerprint));
}

/** 併成一張的卡挑題目用的出題歷史：以前的加上這次的作答；這次還沒答、有要提早的題目時，那幾題當成最久沒出的。 */
export function shownFor({ seen, first }: Past, entries: readonly ReviewEntry[]): Shown {
  const shown = shownWith(seen, entries);
  if (first && !entries.length) for (const print of first) shown.set(print, { at: -1, count: 0 });
  return shown;
}
