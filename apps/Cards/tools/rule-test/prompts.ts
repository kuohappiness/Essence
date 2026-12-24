// 比較測試工具：組每一組、每一課（多步的每一步）送出的提示（任務說明 tasks/rule-test-tool.md §4-2 規則的四種來源、§5-3）。
// 外掛來源照 RULE_SUBJECTS、ruleText、buildPrompt，和外掛複製提示一字不差；檔案來源從指定的 commit 讀規則檔，任務段用外掛的 taskSection
// 再照任務段選項改（tasks.ts）；自備來源讀測試資料夾 提示/ 的檔，只認三種變數。
import { execFileSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { buildPrompt, deepenSubjectOf, RULE_MARKER, RULE_SUBJECTS, ruleText, sha256Hex, taskSection, type CardForm, type EmbeddedRule, type RuleSubject } from '../../src/core/ai/index.ts';
import type { Group, LessonConfig, RuleSource } from './config.ts';
import type { Snapshot } from './snapshot.ts';
import { applyTaskOptions } from './tasks.ts';

/** Cards 的資料夾與 repo 的根（這個檔在 Cards 的 tools/rule-test/）。 */
export const APP_ROOT = join(import.meta.dirname, '..', '..');
export const REPO_ROOT = join(APP_ROOT, '..', '..');

export interface PromptPart { name: string; version: string; chars: number; sha256: string }
export interface BuiltPrompt {
  text: string;
  /** 規則的部分（不含任務段與變數展開的內容）；規則字數是它們的字數加總。 */
  parts: PromptPart[];
  rulesChars: number;
  /** 生成時才代入的變數（`A.1` 這類：前面某一步的回覆）。 */
  pending: string[];
}

/** 字數：JavaScript 的 length（中文一個字算一個；和第一輪 build.ts 的字數口徑相同）。 */
const charsOf = (text: string): number => text.length;

export function subjectOf(key: string): RuleSubject {
  const found = RULE_SUBJECTS.find(each => each.key === key);
  if (!found) throw Error(`外掛沒有「${key}」這一科`);
  return found;
}

const part = (rule: EmbeddedRule): PromptPart => ({ name: rule.name, version: rule.version, chars: charsOf(rule.text), sha256: rule.sha256 });
const embed = (name: string, version: string, text: string): EmbeddedRule => ({ name, version, text, sha256: sha256Hex(text) });

/** 外掛來源的規則：工作樹的規則檔（凍結時另外確認這些檔沒有沒 commit 的修改）。 */
export function pluginRules(subject: RuleSubject, root = REPO_ROOT, files = subject.files, task: '製作' | '加深' = '製作'): EmbeddedRule[] {
  return files.map(file => embed(file.name, file.version, ruleText(readFileSync(join(root, file.path), 'utf8'), file, { task, pick: true })));
}

/** 只送 `<!-- 以下送給 AI -->` 以下、到第一個 `<!-- 以下只在…送 -->` 為止（候選規則 README〈檔案與組法〉）。 */
export function sectionText(raw: string, path: string): string {
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex(line => line.trim() === RULE_MARKER);
  const end = lines.findIndex((line, i) => i > start && /^<!-- 以下只在.*送 -->$/.test(line.trim()));
  return ruleText((end < 0 ? lines : lines.slice(0, end)).join('\n'), { path, marker: true });
}

const DEEPEN_ONLY = '<!-- 以下只在加深時送 -->';

/** 加深送的（rule-test-d236.md §6-1 第 5 點）：送出的那一段，加上 `<!-- 以下只在加深時送 -->` 到下一個 `<!-- 以下只在…送 -->` 為止；其他「以下只在…送」的段不送。 */
export function deepenSectionText(raw: string, path: string): string {
  const base = sectionText(raw, path);
  const lines = raw.replace(/\r\n?/g, '\n').split('\n');
  const start = lines.findIndex(line => line.trim() === DEEPEN_ONLY);
  if (start < 0) return base;
  const end = lines.findIndex((line, i) => i > start && /^<!-- 以下只在.*送 -->$/.test(line.trim()));
  const extra = lines.slice(start + 1, end < 0 ? lines.length : end).join('\n').replace(/^\n+/, '').replace(/\s+$/, '');
  return extra ? `${base}\n\n${extra}` : base;
}

/** 從 commit 讀一份檔（不讀工作樹）。 */
export function showFile(commit: string, path: string, root = REPO_ROOT): string {
  try {
    return execFileSync('git', ['show', `${commit}:${path}`], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });
  } catch { throw Error(`讀不到 ${commit}:${path}（commit 或路徑不對；commit 要先 git fetch）`); }
}

/** 檔案來源的規則：每份從 commit 讀、只取送出的那一段。名稱是檔名，版號是 commit。 */
function commitRules(commit: string, files: readonly string[], root = REPO_ROOT): EmbeddedRule[] {
  return files.map(path => embed(basename(path), commit, sectionText(showFile(commit, path, root), path)));
}

/**
 * 一組加深送的規則（§6-1 第 5 點）：寫了「加深規則」的從那個 commit 讀；沒寫的是同一科的外掛來源（讀設定時檢查過），照外掛嵌入的規則。
 */
export function deepenRulesFor(group: Pick<Group, 'name' | 'steps' | 'deepenRules'>, root = REPO_ROOT): EmbeddedRule[] {
  if (group.deepenRules) {
    const { commit, files } = group.deepenRules;
    return files.map(path => embed(basename(path), commit, deepenSectionText(showFile(commit, path, root), path)));
  }
  const source = group.steps.find(step => step.deck)?.rules;
  if (source?.kind !== 'plugin') throw Error(`組「${group.name}」沒有加深規則`);
  // 加深另寫規則的科目（三層的社會加深照舊，D-259）送加深那一組，和外掛相同。
  const subject = subjectOf(source.subject);
  return subject.deepen ? pluginRules(subject, root, subject.deepen, '加深') : pluginRules(subject, root);
}

/** 規則加任務段，和外掛同樣的接法（buildPrompt：部分之間空一行）。 */
function assemble(rules: readonly EmbeddedRule[], task: string): BuiltPrompt {
  const text = [...rules.map(rule => rule.text), task].join('\n\n');
  return { text, parts: rules.map(part), rulesChars: rules.reduce((sum, rule) => sum + charsOf(rule.text), 0), pending: [] };
}

const VARIABLE = /\{\{([^{}]*)\}\}/g;
const STEP_REPLY = /^[A-Z]\.\d+$/;

/** 自備檔的變數（§4-2 第 4 種來源）：任務段、已有目標清單在這裡展開；`A.1` 這類留到生成時；其他擋下。 */
export function expandOwn(template: string, file: string, values: { task: string; list: string }): BuiltPrompt {
  const unknown = [...template.matchAll(VARIABLE)].map(match => match[1]).filter(name => name !== '任務段' && name !== '已有目標清單' && !STEP_REPLY.test(name));
  if (unknown.length) throw Error(`${file} 有認不得的變數：${[...new Set(unknown)].map(name => `{{${name}}}`).join('、')}（只認 {{任務段}}、{{已有目標清單}}、{{A.1}} 這類）`);
  const stripped = template.replace(/^﻿/, '').replace(/\r\n?/g, '\n');
  const pending = [...new Set([...stripped.matchAll(VARIABLE)].map(match => match[1]).filter(name => STEP_REPLY.test(name)))];
  const own = stripped.replace(VARIABLE, '');
  const text = stripped.replace(VARIABLE, (whole, name: string) => name === '任務段' ? values.task : name === '已有目標清單' ? values.list : whole);
  return { text, parts: [{ name: file, version: '自備', chars: charsOf(own), sha256: sha256Hex(stripped) }], rulesChars: charsOf(own), pending };
}

/** 生成時代入前面幾步的回覆；還有沒代入的就丟錯。 */
export function fillReplies(text: string, replies: ReadonlyMap<string, string>): string {
  return text.replace(VARIABLE, (whole, name: string) => {
    if (!STEP_REPLY.test(name)) return whole;
    const reply = replies.get(name);
    if (reply === undefined) throw Error(`{{${name}}} 還沒有回覆`);
    return reply;
  });
}

/** 任務段裡的已有目標清單那幾行（`- 學生已有的學習目標：` 起、到英文的已有單字那一行為止）。 */
function listLines(task: string): string {
  const lines = task.split('\n');
  const start = lines.findIndex(line => line.startsWith('- 學生已有的學習目標：'));
  if (start < 0) throw Error('任務段找不到「學生已有的學習目標」');
  let end = start + 1;
  while (end < lines.length && (lines[end].startsWith('  - ') || lines[end].startsWith('- 孩子已有的英文單字'))) end++;
  return lines.slice(start, end).join('\n');
}

export interface PromptInput { lesson: LessonConfig; snapshot: Snapshot | null; testFolder: string; root?: string }

/**
 * 檔案與自備來源的任務段從「外掛原本的寫法」改起（next/README〈任務段〉）：三層核心的科目（社會，D-259）先當成不是，選項才找得到錨點（L2 F1）；
 * 製作換三層、加深照舊的科目（英文，D-263）照加深那一組的單段寫法，「三段」由這一組的設定決定（PR #204 Codex P2）。
 */
export const taskBaseOf = (subject: RuleSubject): RuleSubject => ({ ...deepenSubjectOf(subject), core: false });

/** 一個規則來源在一課組出的提示。 */
export function buildFor(source: RuleSource, input: PromptInput): BuiltPrompt {
  const { lesson, snapshot, root = REPO_ROOT } = input;
  const subject = subjectOf(lesson.subjectKey);
  const existing = snapshot?.targets ?? [];
  const words = subject.subject === '英文' ? snapshot?.words ?? [] : null;
  const form: CardForm = lesson.form;
  if (source.kind === 'plugin') {
    if (source.subject !== lesson.subjectKey) throw Error(`規則是外掛的「${source.subject}」，但課「${lesson.code}」的科目是「${lesson.subjectKey}」`);
    const prompt = buildPrompt(form, subject, pluginRules(subject, root), existing, words);
    return { text: prompt.text, parts: prompt.parts.slice(0, -1).map(each => ({ name: each.name, version: each.version, chars: charsOf(each.text), sha256: each.sha256 })), rulesChars: prompt.parts.slice(0, -1).reduce((sum, each) => sum + charsOf(each.text), 0), pending: [] };
  }
  const base = taskBaseOf(subject);
  if (source.kind === 'files') {
    const task = applyTaskOptions(taskSection(form, base, existing, words), source.task, { subject: base, existing });
    return assemble(commitRules(source.commit, source.files, root), task);
  }
  const file = source.files[lesson.code];
  const task = taskSection(form, base, existing, words);
  return expandOwn(readFileSync(join(input.testFolder, '提示', file), 'utf8'), `提示/${file}`, { task, list: listLines(task) });
}

