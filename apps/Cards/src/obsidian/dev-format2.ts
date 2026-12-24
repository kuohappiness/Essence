import { buttonOf, screens, sleep, text, until, type EntryDevHost } from './dev-entry.ts';
import { clearTrial, makeTrial, newTrial } from './dev-exam-files.ts';
import { openTab, shooter } from './dev-ids.ts';
import { enabled, inReview, typeInto } from './dev-practice.ts';
import { keepRendering } from './dev-review.ts';

// 新筆記格式（格式 2）的 Windows 實機（tasks/format-2-reader.md §5 PR 5）：只在電腦。在測試 vault 建兩篇沒有 ID、沒有「需要版本」的卡組，按存檔補上，
// 另一篇用「沿用」加題，每一種題型各答一次，把「比較」改成「選項」看先停、改回來看恢復，最後按內建的摺疊全部。checks 裡的布林值全部是 true 才算通過。
// 結束時只清掉有建立證據的檔；這一輪的作答留在測試 vault 的紀錄裡，ID 每次都是新的。

const FOLDER = 'Essence Cards/格式二測試';
const ENGLISH = `## 單字
- metro｜n. 捷運
    - 例句：I took the metro. 我搭捷運。
    - 拼字：Let's take the ==metro==.
- light（燈）｜n. 燈
    - 例句：Turn on the light. 開燈。
## 用法
- 上車用哪一個
    - 為什麼：踏上去還站得起來的用 on；要坐著鑽進去的用 in。
    - 選項：on;;in
    - Let's get ==in== the taxi.
    - Be careful when you get ＿＿ the bus. :: on
- 時間前面的字
    - 怎麼分辨：越短的時間用 at。
    - 比較：at;;on;;in
    - I get up ==at== six.
    - See you ==on== Monday.
    - I was born ==in== May.
- 時間放哪裡
    - 排序：==Before noon== ==I ate== ==at home==.
        - 另一種排法：==I ate== ==at home== ==before noon==.
- 過去的事
    - 打字：他昨天去。He ==went== yesterday.
        - 詳解：昨天是過去。
- 為什麼要加 s
    - 為什麼動詞後面加 s？ :: 主詞是第三人稱單數
`;
const CHINESE = `- 第一聯
    - 接句：白日依山盡，==黃河入海流==。
    - 接句：==白日依山盡==，黃河入海流。
- 整首的順序
    - 全詩：==白日依山盡==，==黃河入海流==。==欲窮千里目==，==更上一層樓==。
- 測
    - 怎麼記：水旁，和量有關。
    - 字形：老師用尺==測==量桌子。
    - 讀音：測（＿＿）量 :: ㄘㄜˋ
        - 選項：ㄘㄜˋ;;ㄔㄜˋ
`;
/** 補完 ID 之後每一筆有哪幾份（名稱、鍵的後半段）。 */
const PARTS: readonly (readonly [string, readonly string[]])[] = [
  ['metro｜n. 捷運', ['.read', '.spell']], ['light（燈）｜n. 燈', ['.read']], ['上車用哪一個', ['']], ['時間前面的字', [':at', ':on', ':in']], ['時間放哪裡', ['']], ['過去的事', ['']],
  ['為什麼要加 s', ['']], ['第一聯', ['.2', '.1']], ['整首的順序', ['']], ['測', ['.form', '.sound']],
];
/** 點選與打字的答案：畫面上有前面那幾個字的那一題，答後面那個。 */
const ANSWERS: readonly (readonly [string, string])[] = [
  ['the taxi', 'in'], ['the bus', 'on'], ['the train', 'on'], ['I get up', 'at'], ['See you', 'on'], ['I was born', 'in'], ['量', 'ㄘㄜˋ'], ['take the', 'metro'], ['He', 'went'],
];
const ORDERS = [['before noon', 'I ate', 'at home'], ['白日依山盡', '黃河入海流', '欲窮千里目', '更上一層樓']];
const CARRIED = 'Many people get ＿＿ the train here.';

export async function format2Dev(host: EntryDevHost, folder: string): Promise<unknown> {
  const { app } = host;
  const state = host.state;
  if (!state) return { error: 'state 還沒建好' };
  await state.ready();
  const rendering = keepRendering();
  const checks: Record<string, unknown> = {};
  const check = (name: string, value: unknown): void => { checks[name] = value; };
  const shots: string[] = [], seen: string[] = [];
  const capture = shooter(app, folder, shots);
  const trial = newTrial();
  const run = Math.random().toString(36).slice(2, 10), mark = '試跑: ' + run, unit = 'L9' + run.slice(0, 3);
  const head = (subject: string, at = ''): string => `---\n${mark}\n年級學期: 高三下\n科目: ${subject}\n單元: "${unit}${at}"\n格式: 2\n---\n`;
  const WORDS = `${FOLDER}/${run} 英文.md`, POEM = `${FOLDER}/${run} 國語.md`, CARRY = `${FOLDER}/${run} 沿用.md`;
  const deckOf = (path: string) => state.decks().find(entry => entry.path === path)?.deck;
  const idOf = (name: string): string => [WORDS, POEM].flatMap(path => deckOf(path)?.points ?? []).find(point => point.name === name)?.id ?? '';
  const read = async (path: string): Promise<string> => { const file = app.vault.getFileByPath(path); return file ? app.vault.read(file) : ''; };
  const change = async (path: string, from: string, to: string): Promise<void> => { const file = app.vault.getFileByPath(path); if (file) await app.vault.process(file, old => old.replace(from, to)); };
  const answered = (since: number): Map<string, string> => new Map(state.history().reviews.filter(each => each.at >= since).map(({ lt, r }) => [lt, r]));

  /** 開著這一篇按存檔；補上 ID 與需要版本，再按一次一個字都不變。 */
  const save = async (path: string, entries: number): Promise<void> => {
    const file = app.vault.getFileByPath(path);
    if (!file) throw Error('找不到 ' + path);
    const { leaf, view } = await openTab(app, file);
    await until(() => view.containerEl.querySelector('.essence-cards-save') !== null);
    await capture(path === WORDS ? '編輯器 存檔前' : '國語 存檔前');
    const before = await read(path);
    await host.ids?.saver.save(view);
    await until(() => (deckOf(path)?.points ?? []).filter(point => point.id !== null).length === entries);
    const after = await read(path), added = after.split('\n').filter(line => / \^[a-z0-9]{6}$/.test(line)).length;
    check(`${path.slice(-5, -3)}：每一筆補一個 ID`, added === entries);
    check(`${path.slice(-5, -3)}：標記一起寫上，其他一個字都沒動`, after.replace(/ \^[a-z0-9]{6}$/gm, '').replace(/^需要版本: .*\n/m, '') === before && /^需要版本: "?0\.8\.0"?$/m.test(after));
    await host.ids?.saver.save(view);
    await sleep(500);
    check(`${path.slice(-5, -3)}：再存一次不變`, await read(path) === after);
    await capture(path === WORDS ? '編輯器 存檔後' : '國語 存檔後');
    if (path === WORDS) {
      const lines = (): string[] => Array.from(view.containerEl.querySelectorAll('.cm-line'), text).filter(Boolean);
      const commands = (app as unknown as { commands: { executeCommandById(id: string): boolean } }).commands;
      app.workspace.setActiveLeaf(leaf, { focus: true });
      check('摺疊全部：指令在', commands.executeCommandById('editor:fold-all'));
      await sleep(500);
      check('摺疊全部之後看得到的行', lines());
      await capture('摺疊全部');
      // `##` 也一起摺起來：把每個標題攤開，看底下的每一筆是不是還收成一行。
      for (const [at, line] of view.editor.getValue().split('\n').entries()) if (line.startsWith('## ')) {
        view.editor.setCursor({ line: at, ch: 0 });
        commands.executeCommandById('editor:toggle-fold');
        await sleep(300);
      }
      check('攤開標題之後看得到的行', lines());
      await capture('摺疊全部 攤開標題');
      commands.executeCommandById('editor:unfold-all');
    }
    leaf.detach();
  };

  const key = (name: string): HTMLElement | undefined => inReview('.ec-pick-key').find(each => text(each).toLowerCase() === name.toLowerCase() && !each.classList.contains('is-used'));
  const answerOf = (shown: string): string => ANSWERS.find(([part]) => shown.includes(part))?.[1] ?? '';
  /** 答目前這張（全部答對），回傳卡上的字。 */
  const step = async (): Promise<void> => {
    await until(() => inReview('.ec-card').length > 0 && (enabled('.ec-show') ?? enabled('.ec-pick-check') ?? inReview('input.ec-input')[0]) !== undefined);
    const shown = text(inReview('.ec-card')[0]), input = inReview('input.ec-input')[0] as HTMLInputElement | undefined;
    seen.push(shown);
    if (inReview('.ec-pick').length) {
      if (inReview('.ec-pick.is-order, .ec-pick.is-sentence').length) {
        for (const word of ORDERS.find(words => words.every(each => key(each))) ?? []) { key(word)?.click(); await sleep(450); }
      } else for (const at of inReview('.ec-pick-row').keys()) {
        const row = inReview('.ec-pick-row')[at];
        row.click();
        await sleep(100);
        inReview('.ec-pick-key').find(each => text(each) === answerOf(text(row)))?.click();
        await sleep(450);
      }
      enabled('.ec-pick-check')?.click();
    } else if (input) {
      typeInto(input, answerOf(shown));
      await until(() => enabled('.ec-confirm') !== undefined);
      enabled('.ec-confirm')?.click();
    } else enabled('.ec-show')?.click();
    if (!await until(() => (enabled('.ec-rate[data-k="good"]') ?? (inReview('.ec-pick').length ? enabled('.ec-show') : undefined)) !== undefined)) {
      await capture('答不下去');
      throw Error('這張答了沒有反應：' + shown);
    }
    await sleep(350);
    const back = text(inReview('.ec-card')[0]);
    seen.push(back);
    if (inReview('.ec-pick').length || /捷運|昨天/.test(back)) await capture(`答完 ${String(seen.length / 2)}`);
    (enabled('.ec-rate[data-k="good"]') ?? enabled('.ec-show'))?.click();
    await sleep(400);
  };
  const practise = async (targets: readonly string[]): Promise<Map<string, string>> => {
    const since = Date.now();
    host.startReview({ targets, since });
    for (let at = 0; at < 40 && !inReview('.ec-done').length; at++) await step();
    await until(() => targets.every(lt => answered(since).has(lt)));
    buttonOf(inReview('button'), '結束複習')?.click();
    host.review?.close();
    await until(() => screens().length === 0);
    return answered(since);
  };

  try {
    await makeTrial(app, trial, FOLDER, { [WORDS]: head('英文') + ENGLISH, [POEM]: head('國語') + CHINESE }, mark);
    check('兩篇都讀得懂', await until(() => [WORDS, POEM].every(path => deckOf(path)?.props.format === 2)));

    // ── 補 ID 與編輯器 ──
    await save(WORDS, 7);
    await save(POEM, 3);
    const expected = PARTS.flatMap(([name, parts]) => parts.map(part => idOf(name) + part)), bus = idOf('上車用哪一個'), time = idOf('時間前面的字');
    check('每一筆的每一份', [...state.deckTargets(WORDS), ...state.deckTargets(POEM)].sort().join() === [...expected].sort().join());
    check('沒有寫法問題', [WORDS, POEM].every(path => !state.deckStatus(path).malformed.length && !state.deckStatus(path).issues.length));

    // ── 沿用 ──
    await makeTrial(app, trial, FOLDER, { [CARRY]: `${head('英文', '-2')}- 沿用：[[${run} 英文#^${bus}|上車]]\n    - 出處：p.9\n    - ${CARRIED} :: on\n` }, mark);
    check('沿用的一篇：題目記在原來那一筆', await until(() => state.deckTargets(CARRY).join() === bus));

    // ── 每一種題型各答一次 ──
    const first = await practise(expected);
    check('每一份都有一筆答對的紀錄', expected.every(lt => first.get(lt) === 'good'));
    check('沒有對的份', expected.filter(lt => first.get(lt) !== 'good'));
    for (let at = 0; at < 3 && !seen.some(each => each.includes('the train')); at++) await practise([bus]);
    check('沿用的題目也輪到', seen.some(each => each.includes('the train')));
    check('拼字接上中文意思', seen.some(each => each.includes('（捷運）')));
    check('有好幾個意思的字正面是例句', seen.some(each => each.includes('Turn on the light') && !each.includes('n. 燈')));
    check('看過的卡', seen);

    // ── 以前分開記的先停，改回來恢復 ──
    await change(WORDS, '比較：at;;on;;in', '選項：at;;on;;in');
    // 三份的鍵照舊寫得進去：改之前就開著的卡，答案記在它自己那一份（§12-3）。
    check('比較改成選項：整筆先停', await until(() => state.deckStatus(WORDS).issues.some(issue => issue.kind === 'split')) && !state.canAnswer(time) && !state.deckTargets(WORDS).some(lt => lt.startsWith(time)));
    await change(WORDS, '選項：at;;on;;in', '比較：at;;on;;in');
    check('改回來：照原來的三份接上', await until(() => !state.deckStatus(WORDS).issues.length) && [':at', ':on', ':in'].every(part => state.canAnswer(time + part)));
    return { checks, shots, failed: Object.entries(checks).filter(([, value]) => value === false).map(([name]) => name) };
  } catch (error) {
    return { checks, shots, seen, error: error instanceof Error ? error.stack : String(error) };
  } finally {
    host.review?.close();
    // iCloud 正在同步剛改過的檔時刪不掉（2026-11-05 遇過）：等一下再清一次。
    let left = await clearTrial(app, trial);
    if (left !== true) { await sleep(5000); left = await clearTrial(app, trial); }
    check('沒有留下暫時的檔與資料夾', left);
    rendering.restore();
  }
}
