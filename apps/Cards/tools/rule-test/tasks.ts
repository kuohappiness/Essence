// 比較測試工具：任務段選項（任務說明 tasks/rule-test-tool.md §4-2）。只有第一輪用過的四個，照候選規則 README〈檔案與組法〉〈精簡清單組〉
// 與第一輪的 build.ts 改外掛的 taskSection（第一輪是從現行組的提示切出任務段再改，結果相同）。
// 外掛沒有匯出組任務段的小函式，所以這裡用文字改：每一處的錨點都要剛好出現一次，找不到或不只一次就停下，不默默送出別的字。
import { LEAN_LINE, leanList, type ExistingTarget, type RuleSubject } from '../../src/core/ai/index.ts';
import type { TaskOptions } from './config.ts';

const THREE_SECTIONS = '- 照規則交三段，標記照抄（`<<<全貌>>>`、`<<<架構>>>`、`<<<卡組>>>`）。';
const END_LINE = '- 回覆的最後單獨一行寫 `<<<完>>>`。';
const ONE_LINE = '- 「學生已有的學習目標」每一項寫 `ID 名稱｜出處｜第一題：……`，第一題是那個目標現在的第一題（問答寫 `題目 :: 答案`，填空與排序寫整行），沒有題目的不寫；怎麼比對照規則〈和學生已有的目標比對〉。';

function only(lines: readonly string[], test: (line: string) => boolean, what: string): number {
  const found = lines.flatMap((line, i) => test(line) ? [i] : []);
  if (found.length !== 1) throw Error(`任務段的「${what}」${found.length ? `出現 ${String(found.length)} 次` : '找不到'}：外掛的任務段改過了，改用外掛來源或更新任務段選項`);
  return found[0];
}

/** 從 start 那一行到下一個最上層的 `- ` 之前（含中間的空行與縮排的範例）。 */
function blockEnd(lines: readonly string[], start: number): number {
  let end = start + 1;
  while (end < lines.length && !lines[end].startsWith('- ')) end++;
  return end;
}

/** 照任務段選項改外掛的任務段；全部是外掛的預設時原樣回傳（§8 第 2 條）。 */
export function applyTaskOptions(task: string, options: TaskOptions, context: { subject: RuleSubject; existing: readonly ExistingTarget[] }): string {
  const lines = task.split('\n');
  if (!options.pickRules) {
    const start = only(lines, line => line.startsWith('- 家長沒勾點選填空：') || line.startsWith('- 家長勾了點選填空：'), '點選填空的說明');
    lines.splice(start, blockEnd(lines, start) - start);
  }
  if (context.existing.length && (options.existingRules === 'line' || options.existingList === 'lean')) {
    const start = only(lines, line => line.startsWith('- 「學生已有的學習目標」每一項寫'), '已有目標的比對說明');
    lines.splice(start, blockEnd(lines, start) - start, options.existingList === 'lean' ? LEAN_LINE : ONE_LINE);
  }
  if (options.existingList === 'lean' && context.existing.length) {
    const head = only(lines, line => line === '- 學生已有的學習目標：', '學生已有的學習目標');
    let end = head + 1;
    while (end < lines.length && lines[end].startsWith('  - ')) end++;
    if (end - head - 1 !== context.existing.length) throw Error('任務段的已有目標行數和快照對不上');
    lines.splice(head + 1, end - head - 1, ...leanList(context.existing));
  }
  const three = lines.indexOf(THREE_SECTIONS);
  if (options.threeSections && three < 0) lines.splice(only(lines, line => line === END_LINE, '最後一行寫 <<<完>>>'), 0, THREE_SECTIONS);
  if (!options.threeSections && three >= 0 && !context.subject.r3) lines.splice(three, 1);
  return lines.join('\n');
}
