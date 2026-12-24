import { createState } from '../state/index.ts';
import { buttonOf, inEntry, screens, sleep, text, until, type EntryDevHost } from './dev-entry.ts';
import { clearTrial, makeTrial, newTrial } from './dev-exam-files.ts';
import { buttonIn, enabled, inReview, typeInto } from './dev-practice.ts';
import { capturePng, keepRendering } from './dev-review.ts';
import { createObsidianFiles } from './files.ts';

// 背單字、學字詞的 Windows 實機（tasks/self-study-words.md §2-3、§2-4）：只在電腦。在測試 vault 建一課單字（15 個字）與一課字詞（3 項），
// 從首頁背到一半離開、再進來背完一批、再來一批、答錯就離開，看明天的份，最後走目錄的按鈕。checks 裡的布林值全部是 true 才算通過。
// 結束時只清掉有建立證據的檔；這一輪的作答留在測試 vault 的紀錄裡，ID 每次都是新的。

const FOLDER = 'Essence Cards/自己背測試';
const DAY = 86_400_000;
const WORDS: readonly (readonly [string, string])[] = [
  ['anchor', '船錨'], ['basket', '籃子'], ['candle', '蠟燭'], ['dragon', '龍'], ['engine', '引擎'], ['feather', '羽毛'], ['garden', '花園'],
  ['hammer', '鐵鎚'], ['island', '島'], ['jacket', '夾克'], ['kettle', '水壺'], ['ladder', '梯子'], ['mirror', '鏡子'], ['needle', '針'], ['orange', '橘子'],
];

export async function selfDev(host: EntryDevHost, folder: string, device: string): Promise<unknown> {
  const { app } = host;
  const state = host.state;
  if (!state) return { error: 'state 還沒建好' };
  await state.ready();
  const rendering = keepRendering();
  const checks: Record<string, unknown> = {};
  const check = (name: string, value: unknown): void => { checks[name] = value; };
  const shots: string[] = [];
  let shot = 0;
  const trial = newTrial();
  const run = Math.random().toString(36).slice(2, 10);
  const mark = '試跑: ' + run, prefix = run.slice(0, 3);
  // 單元編號帶這次的記號：測試 vault 裡別的卡組、上一次試跑留下的不會被認成這一課。
  const UNIT = 'L9' + prefix, ENGLISH = `${UNIT} 單字`, CHINESE = `${UNIT} 字詞`;
  const head = (subject: string): string => `---\n${mark}\n年級學期: 高三下\n科目: ${subject}\n單元: "${UNIT}"\n---\n`;
  const idOf = (side: 'e' | 'z', at: number): string => `${prefix}${side}${String(at + 1)}`;
  const english = WORDS.map(([word, meaning], i) => `- ${word} 英翻中 ^${idOf('e', i)}\n    - ${word} :: ${meaning}\n- ${word} 中翻英 ^${idOf('z', i)}\n    - ${meaning} ＿＿ :: ${word}\n`).join('');
  const phrases = ['銳 字形', '悅 字形', '稅 字形'];
  const chinese = phrases.map((name, i) => `- ${name} ^${prefix}c${String(i + 1)}\n    - 自己背測試的第 ${String(i + 1)} 題 :: ${name[0]}\n`).join('');
  const originals = { [`${FOLDER}/${run} 單字.md`]: head('英文') + english, [`${FOLDER}/${run} 字詞.md`]: head('國語') + chinese };

  const capture = async (name: string): Promise<void> => {
    await sleep(300);
    if (!(await app.vault.adapter.exists(folder))) await app.vault.adapter.mkdir(folder);
    const path = await capturePng(app, `${folder}/${String(++shot).padStart(2, '0')} ${name}.png`);
    if (path) shots.push(path);
  };
  const closeAll = async (): Promise<void> => {
    host.review?.close();
    host.entry?.close();
    await until(() => screens().length === 0);
  };
  const leave = async (): Promise<void> => {
    buttonOf(inReview('button'), '結束複習')?.click();
    await until(() => screens().length === 1);
    await sleep(100);
  };
  /** 首頁上這一課的那一列；收在「其他 N 課」裡的先展開。 */
  const homeRow = async (name: string): Promise<HTMLElement | undefined> => {
    if (!inEntry('.ec-en-today').length) { await closeAll(); host.openEntry(); await until(() => inEntry('.ec-en-today').length === 1); }
    for (const more of inEntry('.ec-sw-more[aria-expanded="false"]')) more.click();
    await sleep(200);
    return inEntry('.ec-sw').find(each => text(each).startsWith(name));
  };
  const answered = (since: number): { lt: string; r: string }[] => state.history().reviews.filter(each => each.at >= since && each.lt.startsWith(prefix)).map(({ lt, r }) => ({ lt, r }));
  const passed = (): Set<string> => new Set(answered(0).filter(each => each.r === 'good').map(each => each.lt));
  /** 拼對過的字數：首頁應該少這麼多。 */
  const learned = (): number => WORDS.filter((_, i) => passed().has(idOf('z', i))).length;
  /** 答目前這張：中翻英照題目的意思打字，其他看了答案再評。 */
  const step = async (rating: 'good' | 'miss'): Promise<boolean> => {
    if (!await until(() => inReview('.ec-q').length > 0)) return false;
    const input = inReview('input.ec-input')[0] as HTMLInputElement | undefined;
    if (input) {
      const question = text(inReview('.ec-q')[0]);
      typeInto(input, WORDS.find(([, meaning]) => question.startsWith(meaning))?.[0] ?? '');
      await until(() => enabled('.ec-confirm') !== undefined);
      enabled('.ec-confirm')?.click();
    } else {
      await until(() => enabled('.ec-show') !== undefined);
      enabled('.ec-show')?.click();
    }
    const before = answered(0).length;
    await until(() => enabled(`.ec-rate[data-k="${rating}"]`) !== undefined);
    await sleep(350);
    enabled(`.ec-rate[data-k="${rating}"]`)?.click();
    const saved = await until(() => answered(0).length > before);
    await sleep(350);
    return saved;
  };
  const finish = async (): Promise<boolean> => {
    for (let at = 0; at < 60 && !inReview('.ec-done').length; at++) if (!await step('good') && !inReview('.ec-done').length) break;
    return until(() => inReview('.ec-done').length > 0);
  };
  /** days 天後打開時：這次的卡有哪些在今天的份裡、首頁還寫剩幾個。只讀，不寫紀錄。 */
  const after = async (days: number): Promise<{ share: string[]; left: Record<string, number> }> => {
    const later = createState({ files: createObsidianFiles(app), device, fillIds: false, now: () => Date.now() + days * DAY });
    try {
      await later.ready();
      return {
        share: later.today().share.map(each => each.lt).filter(lt => lt.startsWith(prefix)),
        left: Object.fromEntries(later.selfRows().filter(row => row.name === ENGLISH || row.name === CHINESE).map(row => [row.name, row.left])),
      };
    } finally { await later.close(); }
  };
  const mineToday = (): string[] => state.today().share.map(each => each.lt).filter(lt => lt.startsWith(prefix));

  try {
    await makeTrial(app, trial, FOLDER, originals, mark);
    check('兩課都讀進來了', await until(() => state.selfRows().filter(row => row.name === ENGLISH || row.name === CHINESE).length === 2));
    check('新的字不在今天的份裡', mineToday().length === 0);

    // ── 首頁：還有幾個沒背 ──
    let row = await homeRow(ENGLISH);
    check('首頁寫 15 個沒背', text(row).includes('還有 15 個沒背'));
    check('首頁寫 3 個沒學', text(await homeRow(CHINESE)).includes('還有 3 個沒學'));
    await capture('首頁 還沒開始');

    // ── 背到一半離開：拼對 3 個字就走 ──
    row = await homeRow(ENGLISH);
    buttonIn(row, '背單字')?.click();
    check('按背單字：複習畫面開了', await until(() => screens().length === 2 && inReview('.ec-q').length > 0));
    await capture('背單字 第一張');
    for (let at = 0; at < 40 && learned() < 3; at++) await step('good');
    check('第一批只出前 10 個字', answered(0).every(({ lt }) => Number(lt.slice(4)) <= 10));
    const half = new Set(answered(0).filter(each => each.lt[3] === 'e').map(each => each.lt));
    await leave();
    row = await homeRow(ENGLISH);
    check('離開後首頁少了拼對的 3 個', text(row).includes('還有 12 個沒背'));

    // ── 再進來：不問接著做，拼對的不再出，背完一批 ──
    const back = Date.now();
    buttonIn(row, '背單字')?.click();
    check('再進來：直接出卡，不問接著做或從頭', await until(() => inReview('.ec-q').length > 0) && inReview('.ec-done').length === 0);
    const before = passed();
    check('再進來：背完這一批', await finish());
    const second = [...new Set(answered(back).map(each => each.lt))];
    check('再進來：會過的不再出', second.every(lt => !before.has(lt)));
    check('再進來：認得過的只剩拼字', { 離開前認得過: half.size, 這一批: second });
    check('背完一批的字', [text(inReview('.ec-done')[0])]);
    check('背完一批：這 10 個都會了', text(inReview('.ec-done')[0]).includes('這 10 個都會了'));
    check('背完一批：還有 2 個', text(inReview('.ec-done')[0]).includes(`${ENGLISH}還有 2 個`));
    await capture('背完一批');
    buttonOf(inReview('button'), '再 2 個')?.click();
    check('再 2 個：接著出下一批', await until(() => inReview('.ec-done').length === 0 && inReview('.ec-q').length > 0));
    check('再 2 個：背完', await finish());
    check('全部會了的字', text(inReview('.ec-done')[0]).includes('沒有要背的了，會了的之後排進每天的複習'));
    enabled('.ec-show')?.click();
    await until(() => screens().length === 1);
    check('全部會了：首頁那一課不見了', await homeRow(ENGLISH) === undefined);
    check('今天背的，今天的份不變', mineToday().length === 0);

    // ── 答錯就離開 ──
    row = await homeRow(CHINESE);
    const wrongAt = Date.now();
    buttonIn(row, '學字詞')?.click();
    await until(() => screens().length === 2 && inReview('.ec-q').length > 0);
    check('學字詞：答錯一張', await step('miss'));
    const wrong = answered(wrongAt);
    check('答錯的那一張', wrong);
    check('只有一筆答錯', wrong.length === 1 && wrong[0].r !== 'good');
    await leave();
    check('答錯就離開：首頁還是 3 個沒學', text(await homeRow(CHINESE)).includes('還有 3 個沒學'));
    await capture('首頁 答錯就離開');
    const tomorrow = await after(1), month = await after(30);
    check('隔天：答錯的不在每天的複習', !tomorrow.share.some(lt => lt === wrong[0].lt));
    check('隔天：三個字詞都還在學字詞', tomorrow.left[CHINESE] === 3);
    check('30 天後：沒會過的字詞還是不在', month.share.every(lt => lt[3] !== 'c'));
    check('會過的字排進每天的複習，只剩中翻英', month.share.length === WORDS.length && month.share.every(lt => lt[3] === 'z'));
    check('隔天與 30 天後的份', { 隔天: tomorrow, 三十天後: month });

    // ── 目錄的按鈕 ──
    await closeAll();
    host.openEntry('catalog');
    const units = (): HTMLElement[] => inEntry('.ec-tr-u').filter(each => text(each.querySelector('.ec-tr-name')).startsWith(UNIT));
    await until(() => units().length > 0);
    // 一次展開一課：同一刻按兩個，畫面還沒重畫，後按的會蓋掉先按的。
    for (const at of units().keys()) {
      if (!units()[at].classList.contains('is-open')) units()[at].querySelector<HTMLElement>('.ec-tr-exp')?.click();
      await sleep(200);
    }
    check('目錄的按鈕', units().map(text));
    check('目錄：全部會了的那一課沒有背單字', units().length === 2 && units().every(each => !text(each).includes('背單字')));
    await capture('目錄');
    const learn = units().flatMap(each => Array.from(each.querySelectorAll<HTMLButtonElement>('.ec-u-btn'))).find(each => text(each) === '學字詞 3');
    check('目錄：學字詞 3', learn !== undefined);
    learn?.click();
    check('目錄按學字詞：複習畫面開了', await until(() => screens().length === 2 && inReview('.ec-q').length > 0));
    check('目錄進來背完', await finish());
    check('背完：這 3 個都會了', text(inReview('.ec-done')[0]).includes('這 3 個都會了'));
    enabled('.ec-show')?.click();
    await until(() => screens().length === 1);
    await sleep(200);
    check('回目錄：學字詞的按鈕不見了', units().length === 2 && units().every(each => !text(each).includes('學字詞')));
    return { checks, shots, failed: Object.entries(checks).filter(([, value]) => value === false).map(([name]) => name) };
  } catch (error) {
    return { checks, shots, error: error instanceof Error ? error.stack : String(error) };
  } finally {
    await closeAll();
    // iCloud 正在同步剛改過的檔時刪不掉（2026-11-05 遇過）：等一下再清一次。
    let left = await clearTrial(app, trial);
    if (left !== true) { await sleep(5000); left = await clearTrial(app, trial); }
    check('沒有留下暫時的檔與資料夾', left);
    rendering.restore();
  }
}
