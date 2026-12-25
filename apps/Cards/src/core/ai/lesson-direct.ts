import { content, draftOf, learnedLines, listed, nameIn, segments, taskLines, withNotices, wordsToFix } from './lesson.ts';
import type { LessonV3Input } from './lesson-v3.ts';
import {
  entryNameOf, extractNoteCallout, mergeSkeletonFix, parseSkeletonEntries, readSkeletonCounter,
  skeletonCounterItems, skeletonCounterPrompt, skeletonFixPrompt,
} from './lesson-v3.ts';
import { bodyLines } from './notes-draft.ts';
import type { KnownPoint } from './notes-draft.ts';
import { extractSections } from './rule-sections.ts';
import type { StepTask, StrategyNext, StrategyReplies } from './strategy.ts';
import { readList, readWords, writeWords } from './words.ts';

// v3 Direct 策略（plans/lesson-v3-parallel.md §四-6）：
// 2 步直出對照組（direct-make → counter-w → 必要時單筆修復），驗證策略層可無痛折疊回少步驟。

const pointLine = ({ id, name }: KnownPoint): string => `- ${id} ${name}`;

const DIRECT_SECTIONS = {
  why: ['孩子怎麼用這些卡', '六條底線', '第一步：列必學清單，畫出全貌', '第二步：每一枝找出「為什麼」', '說明怎麼寫', '份量', '和學過的連起來', '寫法'],
  english: ['英文：這一份要做什麼', '一個用法，一個「為什麼」', '打字題', '只有一個答案', '容易搞混的', '排順序', '一課的樣子'],
  words: ['哪些字要做', '每個字怎麼寫', '例句', '拼字的句子', '只有一個答案', '變化', '詳解和怎麼記'],
} as const;

const makeTask = (id: string, label: string, role: StepTask['role'], text: string, attachMaterial: boolean, optional: boolean): StepTask =>
  ({ id, label, role, messages: [{ role: 'user', text }], attachMaterial, optional });

/** 把條目清單還原成筆記內文（保留頂部備註與 ## 分枝順序）。 */
function renderEntries(callout: string, entries: readonly ReturnType<typeof parseSkeletonEntries>[number][]): string {
  const parts: string[] = [];
  if (callout) parts.push(callout);
  let lastBranch: string | null | undefined = undefined;
  const active = entries.filter(({ deleted, later }) => !deleted && !later);
  const later = entries.filter(({ deleted, later: isLater }) => !deleted && isLater);
  for (const entry of active) {
    if (entry.branch !== lastBranch) {
      if (entry.branch !== null) parts.push(`## ${entry.branch}`);
      lastBranch = entry.branch;
    }
    parts.push(entry.lines.join('\n'));
  }
  if (later.length) {
    parts.push('## 以後再做');
    for (const entry of later) parts.push(entry.lines.join('\n'));
  }
  return parts.join('\n\n');
}

/** v3 單步直出＋W 反例閘門策略純函式入口。 */
export function nextLessonDirect(input: LessonV3Input, replies: StrategyReplies): StrategyNext {
  const { form, rules, glue, known, options } = input;
  const sourceText = options?.sourceText?.trim() ? options.sourceText.trim() : null;
  const hasSourceText = sourceText !== null;

  // 1. 一次直出文法筆記與單字表
  if (replies['direct-make'] === undefined || replies['direct-make'] === null) {
    const prompt = [
      extractSections(rules.why, DIRECT_SECTIONS.why, 'why.md'),
      extractSections(rules.english, DIRECT_SECTIONS.english, 'english.md'),
      extractSections(rules.words, DIRECT_SECTIONS.words, 'words.md'),
      glue.direct.trim(),
      [
        ...taskLines(input, hasSourceText ? '見下方教材文字' : undefined),
        ...form.pick === true ? [] : ['- 不寫 `選項`、`比較`、`排序`，改成一般的題目。'],
        ...listed('學過的知識點', known.filter(({ word }) => word === null).map(pointLine)),
        ...learnedLines(known, null),
        ...hasSourceText ? listed('教材內容', [sourceText]) : [],
      ].join('\n'),
    ].join('\n\n') + '\n';
    return { kind: 'run', tasks: [makeTask('direct-make', '單步直出文法與單字卡', 'core', prompt, !hasSourceText, false)] };
  }

  const madeParts = segments(replies['direct-make']);
  if (!madeParts.has('必學清單') || !madeParts.has('筆記') || !madeParts.has('單字')) {
    return { kind: 'unread', stepId: 'direct-make', message: '回覆少了「必學清單」、「筆記」或「單字」那一段' };
  }
  const checklist = content(madeParts.get('必學清單'));
  const rawNotes = madeParts.get('筆記')!;
  const callout = extractNoteCallout(rawNotes);
  let entries = parseSkeletonEntries(rawNotes);

  const laterWords = readList(content(madeParts.get('以後再做')));
  const wordRemarks = content(madeParts.get('備註'));
  const firstWords = readWords(madeParts.get('單字')!);
  const words = firstWords.words;
  const unreadWords = firstWords.issues.map(({ message }) => message);
  const writtenWords = bodyLines(writeWords(words, laterWords.list, wordRemarks)).join('\n');

  const noteNotices: string[] = [];
  const wordNotices: string[] = [];

  // 2. 只驗 W（說明）反例閘門
  const wItems = skeletonCounterItems(entries).filter(({ kind }) => kind === 'W');
  if (wItems.length && replies['counter-w'] === undefined) {
    const prompt = skeletonCounterPrompt(rules.counter, glue.counterSkeleton, wItems, false);
    return { kind: 'run', tasks: [makeTask('counter-w', '說明反例檢查（只驗 W）', 'counter', prompt, false, true)] };
  }

  let missedW = 0;
  if (wItems.length && !replies['counter-w']) {
    noteNotices.push('反例，這一項沒有檢查');
  } else if (wItems.length && replies['counter-w']) {
    const round1 = readSkeletonCounter(replies['counter-w'], wItems);
    missedW += round1.missed.length;
    for (const finding of round1.findings) {
      if (finding.unsure) noteNotices.push(`「${finding.item.name}」的說明可能有錯（不確定）。${finding.message}`);
    }
    const overturned1 = round1.findings.filter(({ overturned, unsure }) => overturned && !unsure);
    if (overturned1.length) {
      if (replies['direct-fix'] === undefined) {
        const prompt = skeletonFixPrompt(entries, overturned1, 1, sourceText, true);
        return { kind: 'run', tasks: [makeTask('direct-fix', '單筆修補被推翻說明', 'core', prompt, !hasSourceText, true)] };
      }
      const merged = replies['direct-fix'] ? mergeSkeletonFix(entries, replies['direct-fix']) : { entries, rewritten: new Set<number>() };
      entries = merged.entries;

      const recheckKeys = new Set<number>();
      for (const finding of overturned1) {
        if (merged.rewritten.has(finding.item.entryKey)) {
          recheckKeys.add(finding.item.entryKey);
        } else {
          const target = entries.find(each => each.key === finding.item.entryKey);
          if (target && !target.deleted) {
            target.deleted = true;
            noteNotices.push(`「${entryNameOf(target.lines)}」這一筆拿掉了，它的說明被推翻且未修補。${finding.message}`);
          }
        }
      }

      const recheckItems = recheckKeys.size ? skeletonCounterItems(entries, recheckKeys) : [];
      if (recheckItems.length && replies['counter-w-2'] === undefined) {
        const prompt = skeletonCounterPrompt(rules.counter, glue.counterSkeleton, recheckItems, false);
        return { kind: 'run', tasks: [makeTask('counter-w-2', '說明反例複驗', 'counter', prompt, false, true)] };
      }
      if (recheckItems.length && replies['counter-w-2']) {
        const round2 = readSkeletonCounter(replies['counter-w-2'], recheckItems);
        missedW += round2.missed.length;
        for (const finding of round2.findings) {
          if (finding.unsure) {
            noteNotices.push(`「${finding.item.name}」的說明可能有錯（不確定）。${finding.message}`);
          } else if (finding.overturned) {
            const target = entries.find(each => each.key === finding.item.entryKey);
            if (target && !target.deleted) {
              target.deleted = true;
              noteNotices.push(`「${entryNameOf(target.lines)}」這一筆拿掉了，它的說明是錯的。${finding.message}`);
            }
          }
        }
      }
    }
  }
  if (missedW) noteNotices.push(`有 ${String(missedW)} 個說明沒有檢查到反例`);

  const notes = renderEntries(callout, entries);
  const drafts = draftOf(input, [
    { title: '文法', body: notes, selfPaced: false },
    { title: '單字', body: writtenWords, selfPaced: true },
  ]);
  const noteLabel = nameIn(notes);
  for (const { at, message } of drafts[0].issues) {
    noteNotices.push(at === null || at < 0 ? message : `「${noteLabel(at)}」：${message}`);
  }
  const wordFixes = wordsToFix(words, drafts[1].issues, unreadWords, []);
  const wordLabel = nameIn(writtenWords);
  for (const { at, message } of wordFixes) {
    wordNotices.push(at === null || at < 0 ? message : `「${wordLabel(at)}」：${message}`);
  }

  return {
    kind: 'done',
    checklist,
    notices: [...noteNotices, ...wordNotices],
    pieces: [
      { title: '單字', body: withNotices(writtenWords, wordNotices), selfPaced: true },
      { title: '文法', body: withNotices(notes, noteNotices), selfPaced: false },
    ],
  };
}
