import test from 'node:test';
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { createObsidianStub, type ObsidianStub } from './helpers/obsidian.ts';

// 目錄的暫停／恢復接到 Obsidian（tasks/quiz-practice.md §5）：用共用的 obsidian 替身跑 src/obsidian/deck-status.ts，只模擬分頁與編輯器。
// 寫入本身在 deck-status.test.ts 測（真的 createState），這裡看：開著的筆記走編輯器、有沒存的修改不寫、提示的字。
const root = fileURLToPath(new URL('../', import.meta.url));
const code = (await build({
  absWorkingDir: root, stdin: { contents: "export { changeDeckStatus, activateDeck } from './src/obsidian/deck-status.ts';", resolveDir: root, loader: 'ts' },
  bundle: true, format: 'cjs', platform: 'browser', target: 'es2022', write: false,
  external: ['obsidian', '@codemirror/state', '@codemirror/view'],
})).outputFiles[0].text;

const DECK = 'Essence Cards/P.md';
const TEXT = '---\n狀態: 啟用\n---\n- 目標 ^aaa111\n    - 問 :: 答\n';
/** 給家長看的字（預期值寫死，不引用程式裡的常數）。 */
const TIPS = {
  unsaved: '這篇筆記有還沒存進去的修改，狀態先不改；等一下再按一次',
  stale: '這篇筆記剛剛改過，請再按一次',
  failed: '這篇筆記暫時存不進去，狀態沒有改；請稍後再按一次',
  unwritable: '這篇筆記的屬性區寫法有問題，狀態沒有改；先打開筆記修好',
  blocked: '還有檔案沒讀到，狀態先不改；讀取完成後請再按一次',
  backup: '備份還沒成功，狀態先不改；到設定頁看原因',
  needsUpdate: '這篇筆記需要新版的外掛才讀得懂，更新外掛之前不能改狀態',
  changed: '這篇筆記在你按「啟用」之後改過了，還沒啟用；請再按一次「啟用」，看過新的內容再確認',
  already: '這一篇已經不是草稿（啟用或暫停），狀態沒有改',
  gone: '找不到這一篇，狀態沒有改',
};
type Result = { kind: string; reason?: string; error?: unknown };
interface Module {
  changeDeckStatus: (app: unknown, state: unknown, path: string, value: string, onError: (error: unknown) => void) => Promise<string | null>;
  activateDeck: (app: unknown, state: unknown, path: string, confirmed: string, onError: (error: unknown) => void, later?: { wait: (ms: number, check: () => void) => void; tell: (message: string) => void }) => Promise<string | null>;
}
interface Fake { stub: ObsidianStub; module: Module; run: (result?: Result) => Promise<string | null>; calls: { path: string; value: string; editor: { path: string; text(): string | null } | null }[]; errors: unknown[] }

function setup(): Fake {
  const stub = createObsidianStub();
  stub.texts.set(DECK, TEXT);
  const module = stub.load<Module>(code);
  const calls: Fake['calls'] = [], errors: unknown[] = [];
  return {
    stub, module, calls, errors,
    run: (result = { kind: 'done', added: 0 } as Result) => module.changeDeckStatus(stub.app, {
      setDeckStatus(path: string, value: string, editor: Fake['calls'][number]['editor']) { calls.push({ path, value, editor }); return Promise.resolve(result); },
    }, DECK, '暫停', error => { errors.push(error); }),
  };
}
/** 開著這一篇的分頁；editor 是編輯器裡的文字。 */
function openNote(h: Fake, editor: string): void {
  const leaf = h.stub.leaf(DECK);
  (leaf.view as { value: string }).value = editor;
  h.stub.leaves.push(leaf);
}

void test('沒開著：走檔案（沒有編輯器）；寫成了不提示', async () => {
  const h = setup();
  assert.equal(await h.run(), null);
  assert.deepEqual(h.calls.map(({ path, value, editor }) => [path, value, editor]), [[DECK, '暫停', null]]);
});

void test('開著、內容和磁碟相同：走編輯器；別篇開著不算', async () => {
  const h = setup();
  h.stub.leaves.push(h.stub.leaf('Essence Cards/別篇.md'));
  openNote(h, TEXT);
  assert.equal(await h.run(), null);
  assert.equal(h.calls[0].editor?.path, DECK);
  assert.equal(h.calls[0].editor?.text(), TEXT);
});

void test('開著、編輯器裡有沒存的修改：照受阻處理，不寫、不覆蓋', async () => {
  const h = setup();
  openNote(h, TEXT + '- 剛打的\n');
  assert.equal(await h.run(), TIPS.unsaved);
  assert.deepEqual(h.calls, [], 'state 沒有被呼叫');
  assert.equal(h.stub.texts.get(DECK), TEXT);
  assert.deepEqual(h.stub.writes, []);
});

void test('換行不同不算沒存的修改：檔案是 CRLF，編輯器一律 LF', async () => {
  const h = setup();
  h.stub.texts.set(DECK, TEXT.replaceAll('\n', '\r\n'));
  openNote(h, TEXT);
  assert.equal(await h.run(), null);
  assert.equal(h.calls.length, 1);
});

// Windows 實機（2026-11-18，0.6.0 第 3 關的準備）：草稿開在閱讀模式按「啟用」，寫進隱藏的編輯器、磁碟沒改，
// 第一次「剛剛改過」、之後每次「還沒存進去的修改」。和引言框的「加入」同一個原因（intro-run-wiring 的 openTab）。
/** 開著這一篇的分頁，指定編輯或閱讀模式；editor 是（隱藏的）編輯器裡的文字。 */
function openTab(h: Fake, editor: string, mode: 'source' | 'preview'): void {
  openNote(h, editor);
  (h.stub.leaves.at(-1)!.view as { mode: string }).mode = mode;
}

void test('只開在閱讀模式的草稿按「啟用」：走檔案，隱藏的編輯器比磁碟舊也不算還沒存進去', async () => {
  const h = setup();
  const draft = TEXT.replace('啟用', '草稿');
  h.stub.texts.set(DECK, draft);
  // 隱藏的編輯器不跟著磁碟重讀：還是「加入」之前的字。
  openTab(h, draft + '> [!note]- 候選卡片\n> - 還沒加入 ^cand01\n', 'preview');
  const calls: unknown[] = [];
  const activateDraft = (path: string, editor: unknown, confirmed: unknown): Promise<Result> => { calls.push([path, editor, confirmed]); return Promise.resolve({ kind: 'done' }); };
  assert.equal(await h.module.activateDeck(h.stub.app, { activateDraft }, DECK, draft, () => {}), null);
  assert.deepEqual(calls, [[DECK, null, draft]]);
});

void test('啟用的結果分清楚（D-226 第 5 點）：寫成才說已啟用（null）；確認之後變了、已經不是草稿、檔不見了都各有一句，不說成已啟用', async () => {
  const h = setup();
  const cases: [Result, string | null][] = [
    [{ kind: 'done' }, null], [{ kind: 'saved' }, null],
    [{ kind: 'changed' }, TIPS.changed], [{ kind: 'already' }, TIPS.already], [{ kind: 'unchanged' }, TIPS.gone],
  ];
  for (const [result, tip] of cases) {
    const activateDraft = (): Promise<Result> => Promise.resolve(result);
    assert.equal(await h.module.activateDeck(h.stub.app, { activateDraft }, DECK, TEXT, () => {}), tip, JSON.stringify(result));
  }
});

void test('暫停、恢復也一樣：閱讀模式的分頁不算開著；另有開在編輯模式的分頁才走編輯器', async () => {
  const h = setup();
  openTab(h, TEXT, 'preview');
  assert.equal(await h.run(), null);
  assert.equal(h.calls[0].editor, null);
  openTab(h, TEXT, 'source');
  assert.equal(await h.run(), null);
  assert.equal(h.calls[1].editor?.path, DECK);
});

void test('還沒載入的分頁不是編輯器：走檔案', async () => {
  const h = setup();
  h.stub.leaves.push(h.stub.deferred(DECK));
  assert.equal(await h.run(), null);
  assert.equal(h.calls[0].editor, null);
});

void test('提示的字：受阻、剛改過、屬性區有問題、寫不進去；不提示的不跳；寫不進去交給錯誤紀錄', async () => {
  const h = setup();
  const cases: [Result, string | null][] = [
    [{ kind: 'done' }, null], [{ kind: 'saved' }, null], [{ kind: 'unchanged' }, null],
    [{ kind: 'blocked', reason: 'phone' }, null], [{ kind: 'blocked', reason: 'closed' }, null],
    [{ kind: 'blocked', reason: 'loading' }, TIPS.blocked], [{ kind: 'blocked', reason: 'unread' }, TIPS.blocked],
    [{ kind: 'blocked', reason: 'backup' }, TIPS.backup], [{ kind: 'blocked', reason: 'needs-update' }, TIPS.needsUpdate],
    [{ kind: 'stale' }, TIPS.stale], [{ kind: 'unwritable' }, TIPS.unwritable],
  ];
  for (const [result, tip] of cases) assert.equal(await h.run(result), tip, JSON.stringify(result));
  assert.deepEqual(h.errors, []);
  const broken = Error('寫不進去');
  assert.equal(await h.run({ kind: 'failed', error: broken }), TIPS.failed);
  assert.deepEqual(h.errors, [broken]);
});

void test('不會 reject：讀不到磁碟也是提示加錯誤紀錄，不寫', async () => {
  const stub = createObsidianStub({ failRead: () => true });
  stub.texts.set(DECK, TEXT);
  const { changeDeckStatus } = stub.load<Module>(code);
  const leaf = stub.leaf(DECK);
  (leaf.view as { value: string }).value = TEXT;
  stub.leaves.push(leaf);
  const errors: unknown[] = [];
  let called = false;
  assert.equal(await changeDeckStatus(stub.app, { setDeckStatus() { called = true; return Promise.resolve({ kind: 'done' }); } }, DECK, '暫停', error => { errors.push(error); }), TIPS.failed);
  assert.equal(called, false);
  assert.equal(errors.length, 1);
});

// ---- 0.7.1：啟用之後被開著的分頁存回「草稿」（2026-12-16 重做社會卡，tasks/moved-records.md §6） ----

const DRAFT = TEXT.replace('啟用', '草稿');
/** state 直接改磁碟上的檔（啟用一律走檔案）。 */
const writesDisk = (h: Fake, next: string) => (): Promise<Result> => { h.stub.texts.set(DECK, next); return Promise.resolve({ kind: 'done' }); };
function later() {
  const checks: (() => void)[] = [], told: string[] = [];
  return { checks, told, wait: (_ms: number, check: () => void) => { checks.push(check); }, tell: (message: string) => { told.push(message); } };
}
const REVERTED = '這一篇剛啟用，又被 Obsidian 存回「草稿」了。請關掉這篇的分頁，從左邊的檔案列表重新打開，再按一次「啟用」';
const flushAll = async (): Promise<void> => { for (let i = 0; i < 5; i++) await new Promise(resolve => { setImmediate(resolve); }); };

void test('0.7.1 啟用寫成了、幾秒後又是草稿：提醒家長、記進錯誤紀錄；還是啟用就什麼都不說', async () => {
  for (const reverted of [true, false]) {
    const h = setup();
    h.stub.texts.set(DECK, DRAFT);
    const l = later(), errors: unknown[] = [];
    assert.equal(await h.module.activateDeck(h.stub.app, { activateDraft: writesDisk(h, TEXT) }, DECK, DRAFT, error => { errors.push(error); }, l), null);
    assert.equal(l.checks.length, 1);
    if (reverted) h.stub.texts.set(DECK, DRAFT);
    l.checks[0]();
    await flushAll();
    assert.deepEqual(l.told, reverted ? [REVERTED] : []);
    assert.equal(errors.length, reverted ? 1 : 0);
  }
});

void test('0.7.1 沒寫成（改過了）不排檢查', async () => {
  const h = setup();
  h.stub.texts.set(DECK, DRAFT);
  const l = later();
  const changed = (): Promise<Result> => Promise.resolve({ kind: 'changed' });
  assert.equal(await h.module.activateDeck(h.stub.app, { activateDraft: changed }, DECK, DRAFT, () => {}, l), TIPS.changed);
  assert.deepEqual(l.checks, []);
});

void test('0.7.1 L2 R3-2 檔案是 CRLF、編輯模式的分頁只差換行：先讓分頁存一次再寫；完全相同不存', async () => {
  for (const crlf of [true, false]) {
    const h = setup();
    h.stub.texts.set(DECK, crlf ? DRAFT.replace(/\n/g, '\r\n') : DRAFT);
    openTab(h, DRAFT, 'source');
    const order: string[] = [];
    const view = h.stub.leaves[0].view as { saves: number; save(): Promise<void> };
    const save = view.save.bind(view);
    view.save = () => { order.push('save'); return save(); };
    const activateDraft = (): Promise<Result> => { order.push('write'); return Promise.resolve({ kind: 'done' }); };
    assert.equal(await h.module.activateDeck(h.stub.app, { activateDraft }, DECK, DRAFT, () => {}), null);
    assert.deepEqual(order, crlf ? ['save', 'write'] : ['write']);
  }
});

// 2026-12-16 國語 L10（Windows、vault 在 iCloud Drive）：Claude 從外面改了開著的草稿，Obsidian 沒收到通知，分頁連 view.data 都停在舊的字。
// 雲端 Obsidian 1.15.1 停掉檔案監看重現：編輯模式一直「還沒存進去」；閱讀模式啟用後切回編輯模式打字，舊的字（草稿）存回去（tasks/moved-records.md §6）。
/** 開著這一篇、Obsidian 沒收到外部修改通知的分頁：view.data 與編輯器都是 old。 */
type StaleView = { loaded: string | null; lastSaved: string | null; reloads: number; value: string; dirty: boolean; saving: boolean; failReload: boolean; place: unknown };
function openStale(h: Fake, old: string, mode: 'source' | 'preview', typed = ''): StaleView {
  openTab(h, old + typed, mode);
  const view = h.stub.leaves.at(-1)!.view as StaleView;
  // 打了還沒存：Obsidian 的 data 跟上編輯器、dirty 是 true（L2 R1 實測）。
  view.loaded = old + typed;
  view.dirty = typed !== '';
  return view;
}

void test('0.7.1 編輯模式的分頁停在外部修改之前的字（沒有沒存的修改）：先照磁碟重讀，再照常走編輯器寫', async () => {
  const h = setup();
  const view = openStale(h, TEXT.replace('- 目標', '- 舊目標'), 'source');
  assert.equal(await h.run(), null);
  assert.equal(view.reloads, 1);
  assert.equal(h.calls[0].editor?.text(), TEXT, '寫的是磁碟上的新字');
  assert.deepEqual(view.place, { cursor: 7 }, '捲動與游標照重讀前的還原');
});

void test('0.7.1 停在舊字、又打了還沒存的字：不重讀（不丟家長打的字），照舊說還沒存進去', async () => {
  const h = setup();
  const view = openStale(h, TEXT.replace('- 目標', '- 舊目標'), 'source', '- 剛打的\n');
  assert.equal(await h.run(), TIPS.unsaved);
  assert.equal(view.reloads, 0);
  assert.deepEqual(h.calls, []);
});

void test('0.7.1 啟用寫成之後：閱讀模式停在舊字的分頁也重讀，切回編輯模式才不會把草稿存回去', async () => {
  const h = setup();
  const draft = TEXT.replace('啟用', '草稿');
  h.stub.texts.set(DECK, draft);
  const view = openStale(h, draft.replace('- 目標', '- 舊目標'), 'preview');
  // 外掛寫進磁碟，Obsidian 這次也沒收到通知：分頁的 data 還是寫入前的草稿。
  const activateDraft = (): Promise<Result> => { h.stub.texts.set(DECK, TEXT); (view as unknown as { loaded: string }).loaded = draft; return Promise.resolve({ kind: 'done' }); };
  assert.equal(await h.module.activateDeck(h.stub.app, { activateDraft }, DECK, draft, () => {}), null);
  assert.equal(view.reloads, 2, '寫入前一次（舊目標）、寫入後一次（草稿）');
  assert.equal(view.value, TEXT, '分頁現在是啟用之後的字');
});

void test('0.7.1 和磁碟一樣的分頁不重讀（游標與捲動不動）', async () => {
  const h = setup();
  openNote(h, TEXT);
  assert.equal(await h.run(), null);
  assert.equal((h.stub.leaves.at(-1)!.view as { reloads: number }).reloads, 0);
});

void test('0.7.1 L2 R1 沒有外部修改、剛打字（data 已跟上編輯器、還沒存）：不重讀、不丟字，照舊說還沒存進去', async () => {
  const h = setup();
  openNote(h, TEXT + '- 剛打的\n');
  const view = h.stub.leaves.at(-1)!.view as StaleView;
  view.loaded = TEXT + '- 剛打的\n';
  view.dirty = true;
  assert.equal(await h.run(), TIPS.unsaved);
  assert.equal(view.reloads, 0);
  assert.equal(view.value, TEXT + '- 剛打的\n');
});

void test('0.7.1 L2 R1 正在存檔（saving）、或 Obsidian 改了沒有 dirty 欄位：不重讀', async () => {
  for (const change of [(view: StaleView) => { view.saving = true; }, (view: StaleView) => { (view as { dirty: unknown }).dirty = undefined; }]) {
    const h = setup();
    const view = openStale(h, TEXT.replace('- 目標', '- 舊目標'), 'preview');
    change(view);
    await h.run();
    assert.equal(view.reloads, 0);
  }
});

void test('0.7.1 L2 R3 寫成之後重讀失敗：還是說寫成了，錯誤交給錯誤紀錄', async () => {
  const h = setup();
  const draft = TEXT.replace('啟用', '草稿');
  h.stub.texts.set(DECK, draft);
  const view = openStale(h, draft, 'preview');
  const errors: unknown[] = [];
  const activateDraft = (): Promise<Result> => { h.stub.texts.set(DECK, TEXT); view.loaded = draft; view.failReload = true; return Promise.resolve({ kind: 'done' }); };
  assert.equal(await h.module.activateDeck(h.stub.app, { activateDraft }, DECK, draft, error => { errors.push(error); }), null);
  assert.equal(errors.length, 1);
});

void test('0.7.1 L2 S1 Obsidian 自動存檔失敗（lastSavedData 還原成舊字、dirty 回 false、data 是家長打的字）：不重讀，照舊說還沒存進去', async () => {
  const h = setup();
  const typed = TEXT + '- 存不進去的字\n';
  const view = openStale(h, typed, 'source');
  view.lastSaved = TEXT;
  assert.equal(await h.run(), TIPS.unsaved);
  assert.equal(view.reloads, 0);
  assert.equal(view.value, typed);
});
