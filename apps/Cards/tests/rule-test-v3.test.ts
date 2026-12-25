// Step 4 多 AI 執行器、路由 Profile、平行併發、斷點續接與標準化費用報表測試（plans/lesson-v3-parallel.md §七 Step 4）。
import test from 'node:test';
import type { TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createAiClient } from '../src/core/connect/index.ts';
import type { AiClient, GenerateRequest, GenerateResult } from '../src/core/connect/index.ts';
import type { Adapter } from '../tools/rule-test/adapters.ts';
import { apiKeyForProvider, catalogCostUsd, countPdfPages, createStepExecutor, runWithConcurrency } from '../tools/rule-test/executors.ts';
import type { ExecutorRequest, StepExecutor } from '../tools/rule-test/executors.ts';
import { parseLessonArgs, runLesson } from '../tools/rule-test/lesson.ts';
import { BUILTIN_PROFILES, DEFAULT_PROFILE, loadProfile, validateProfile } from '../tools/rule-test/profiles.ts';
import type { LessonProfile } from '../tools/rule-test/profiles.ts';
import { SAMPLE_FORM } from './helpers/lesson-samples.ts';

const NOW = Date.parse('2026-12-25T10:00:00+08:00');

const V3_SKELETON = `<<<必學清單>>>
p.62｜說得出從以前到現在的事｜用 have 加過去分詞，說從以前到現在
p.63｜分得出 for 和 since｜for 還是 since，看一段還是一點

<<<骨架>>>
## 說一件事持續多久

- 用 have 加過去分詞，說從以前到現在
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 題型：打字
    - 必考面向：肯定句

## 時間介系詞

- for 還是 since，看一段還是一點
    - 出處：p.63
    - 為什麼：for 後面是一段時間，since 後面是開始的那一點。
    - 題型：選項：for;;since
    - 必考面向：各兩題`;

const V3_FILL_1 = `<<<筆記>>>
## 說一件事持續多久

- 用 have 加過去分詞，說從以前到現在
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 打字：I ==have lived== here since 2020. (live)
        - 詳解：since 2020 是從那時到現在`;

const V3_FILL_2 = `<<<筆記>>>
## 時間介系詞

- for 還是 since，看一段還是一點
    - 出處：p.63
    - 為什麼：for 後面是一段時間，since 後面是開始的那一點。
    - 選項：for;;since
    - They stayed ==for== three days.
    - I have been here ==since== Monday.`;

const V3_WORDS = `<<<單字>>>
## 說一件事持續多久
fly｜v.｜飛
例句：I like to fly in a plane. 我喜歡搭飛機。
拼字：Birds can ==fly== high.

<<<以後再做>>>
無

<<<備註>>>
無`;

const V3_DIRECT = `<<<必學清單>>>
p.62｜說得出從以前到現在的事｜用 have 加過去分詞，說從以前到現在

<<<筆記>>>
## 說一件事持續多久

- 用 have 加過去分詞，說從以前到現在
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 打字：I ==have lived== here since 2020. (live)

${V3_WORDS}`;

function makeFakePdf(pages: number): Buffer {
  return Buffer.from(`%PDF-1.4\n1 0 obj << /Type /Pages /Count ${String(pages)} >> endobj\n%%EOF`, 'latin1');
}

function makeTempDir(t: TestContext): string {
  const dir = mkdtempSync(join(tmpdir(), 'rule-test-v3-'));
  t.after(() => { rmSync(dir, { recursive: true, force: true }); });
  return dir;
}

void test('Profile 載入、外部 JSON、策略覆寫與拒絕金鑰欄位', t => {
  assert.equal(loadProfile().name, DEFAULT_PROFILE);
  for (const name of Object.keys(BUILTIN_PROFILES)) {
    const loaded = loadProfile(name);
    assert.equal(loaded.name, name);
    assert.ok(loaded.concurrency >= 1);
  }
  const overridden = loadProfile('claude-economy', 'direct');
  assert.equal(overridden.strategy, 'direct');

  const dir = makeTempDir(t);
  const customPath = join(dir, 'custom.json');
  writeFileSync(customPath, JSON.stringify({
    name: 'my-mix',
    strategy: 'staged',
    skipIngest: false,
    concurrency: 2,
    roles: {
      ingest: { transport: 'claude-cli', model: 'claude-haiku-5-5', effort: 'medium' },
      core: { transport: 'api', provider: 'google', model: 'gemini-3.8-flash', effort: 'high' },
      counter: { transport: 'codex-cli', model: 'gpt-6.2-sol', effort: 'high' },
      bulk: { transport: 'api', provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'high' },
    },
  }), 'utf8');
  const loadedCustom = loadProfile(customPath);
  assert.equal(loadedCustom.name, 'my-mix');
  assert.equal(loadedCustom.roles.core.provider, 'google');

  // 嚴格擋下含金鑰欄位的 Profile。
  assert.throws(
    () => validateProfile({ ...BUILTIN_PROFILES['claude-economy'], apiKey: 'sk-forbidden' }),
    /不得包含金鑰欄位/,
  );
  assert.throws(
    () => validateProfile({
      ...BUILTIN_PROFILES['claude-economy'],
      roles: {
        ...BUILTIN_PROFILES['claude-economy'].roles,
        core: { transport: 'api', provider: 'google', model: 'gemini-3.8-flash', effort: 'high', token: 'bad' },
      },
    }),
    /不得包含金鑰欄位/,
  );
});

void test('CLI 參數解析：支援 v3 與 --profile／--strategy，並保持 old／new 相容', () => {
  const oldArgs = parseLessonArgs(['/tmp/out', 'old', '國二上', 'U5', '/tmp/u5.pdf']);
  assert.deepEqual(oldArgs, { folder: '/tmp/out', version: 'old', term: '國二上', unit: 'U5', pdf: '/tmp/u5.pdf' });

  const v3Args = parseLessonArgs(['/tmp/out', 'v3', '國二上', 'U5', '/tmp/u5.pdf', '--profile', 'gemini-direct', '--strategy', 'direct']);
  assert.deepEqual(v3Args, {
    folder: '/tmp/out', version: 'v3', term: '國二上', unit: 'U5', pdf: '/tmp/u5.pdf', profile: 'gemini-direct', strategy: 'direct',
  });

  const eqArgs = parseLessonArgs(['/tmp/out', 'v3', '國二上', 'U5', '/tmp/u5.pdf', '--profile=claude-x-codex', '--strategy=staged']);
  assert.equal(eqArgs.profile, 'claude-x-codex');
  assert.equal(eqArgs.strategy, 'staged');

  assert.throws(() => parseLessonArgs(['/tmp/out', 'v3', '國二上', 'U5', '/tmp/u5.pdf', '--unknown']), /認不得的參數/);
  assert.throws(() => parseLessonArgs(['/tmp/out', 'v3', '國二上', 'U5', '/tmp/u5.pdf', '--strategy', 'invalid']), /--strategy 只能是/);
});

void test('PDF 頁數估計、環境變數讀金鑰與 catalog.json 標準化牌價計算', () => {
  assert.equal(countPdfPages(makeFakePdf(36)), 36);
  assert.equal(countPdfPages(Buffer.from('%PDF-1.4 /Type /Page /Type /Page', 'latin1')), 2);
  assert.equal(countPdfPages(Buffer.from('not a pdf', 'utf8')), null);

  assert.equal(apiKeyForProvider('google', { GEMINI_API_KEY: 'test-gemini-env' }), 'test-gemini-env');
  assert.equal(apiKeyForProvider('google', { GOOGLE_API_KEY: 'test-google-env' }), 'test-google-env');
  assert.throws(() => apiKeyForProvider('anthropic', {}), /ANTHROPIC_API_KEY/);
  assert.throws(() => apiKeyForProvider('openrouter', {}), /OPENROUTER_API_KEY/);

  const providers = createAiClient().providers();
  // Sonnet 5.5：input $2/M, cachedInput $0.1/M, cacheWrite $2.5/M, output $10/M
  const sonnetUsd = catalogCostUsd(providers, 'claude-sonnet-5-5-20261103', {
    input: 100_000, cacheRead: 20_000, cacheWrite: 10_000, output: 10_000, reasoning: null,
  }, '2026-12-25');
  // plain = 70k * 2 + 20k * 0.1 + 10k * 2.5 + 10k * 10 = 0.14 + 0.002 + 0.025 + 0.1 = 0.267
  assert.equal(sonnetUsd, 0.267);

  // Gemini 3.8 Flash：2026-12-25 適用現行價（0.75 / 3.75），2027-02-01 適用漲後價（1.5 / 7.5）
  const gem2026 = catalogCostUsd(providers, 'gemini-3.8-flash', { input: 100_000, cacheRead: 0, cacheWrite: 0, output: 20_000, reasoning: 10_000 }, '2026-12-25');
  const gem2027 = catalogCostUsd(providers, 'gemini-3.8-flash', { input: 100_000, cacheRead: 0, cacheWrite: 0, output: 20_000, reasoning: 10_000 }, '2027-02-01');
  assert.equal(gem2026, 0.15);
  assert.equal(gem2027, 0.3);
});

void test('統一 StepExecutor 混搭 claude-cli、codex-cli 與 api（經 core/connect），並輸出標準化費用報表', async t => {
  const dir = makeTempDir(t);
  const pdfPath = join(dir, 'u5.pdf');
  writeFileSync(pdfPath, makeFakePdf(12));

  const seenTransports: { stepId: string; via: string; model: string; hasMaterial: boolean }[] = [];
  const fakeClaude: Adapter = req => {
    const step = req.text.includes('頁次索引') ? 'ingest-index' : 'ingest-content-1';
    seenTransports.push({ stepId: step, via: 'claude-cli', model: req.model, hasMaterial: req.pdf !== null });
    req.record('', '');
    const reply = step === 'ingest-index'
      ? '<<<頁次索引>>>\n1｜p.62｜教學與例題｜文法\n2｜p.63｜教學與例題｜比較\n' + Array.from({ length: 10 }, (_, i) => `${String(i + 3)}｜p.${String(i + 64)}｜純測驗題｜考卷`).join('\n')
      : '<<<教學內容>>>\n=== PDF第1頁（p.62） ===\n現在完成式\n=== PDF第2頁（p.63） ===\nfor 與 since\n<<<字詞清單>>>\nfly｜v.｜飛';
    return Promise.resolve({
      kind: 'ok',
      reply,
      session: null,
      warnings: [],
      ms: 500,
      costUsd: 0.01,
      usage: { input_tokens: 10_000, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 2_000 },
      models: [req.model],
    });
  };
  const fakeCodex: Adapter = req => {
    seenTransports.push({ stepId: 'counter-skeleton-1', via: 'codex-cli', model: req.model, hasMaterial: false });
    req.record('', '');
    return Promise.resolve({
      kind: 'ok',
      reply: 'W1｜找不到\nW2｜找不到',
      session: null,
      warnings: [],
      ms: 400,
      usage: { input_tokens: 2_000, output_tokens: 1_000, reasoning_tokens: 500 },
      models: [req.model],
    });
  };

  const realProviders = createAiClient().providers();
  const fakeAiClient: AiClient = {
    providers: () => realProviders,
    catalogProblems: [],
    check: () => Promise.resolve({ ok: true, models: [] }),
    listModels: () => Promise.resolve({ ok: true, models: [] }),
    market: () => Promise.reject(Error('unused')),
    estimate: () => null,
    generate: (req: GenerateRequest): Promise<GenerateResult> => {
      const first = req.input[0];
      const text = typeof first.content === 'string' ? first.content : first.content.filter(p => p.type === 'text').map(p => p.text).join('\n');
      const hasMaterial = Array.isArray(first.content) && first.content.some(p => p.type === 'file');
      const skeletonPart = text.split('### 本批已驗證通過的鎖死骨架')[1] ?? '';
      let stepId = 'qa-grammar';
      let reply = 'Q1｜have lived｜無\nQ2｜for｜無\nQ3｜since｜無';
      if (text.includes('這一步只交骨架')) { stepId = 'skeleton'; reply = V3_SKELETON; }
      else if (text.includes('<<<單字>>>')) { stepId = 'fill-words'; reply = V3_WORDS; }
      else if (skeletonPart.includes('## 說一件事持續多久')) { stepId = 'fill-grammar-1'; reply = V3_FILL_1; }
      else if (skeletonPart.includes('## 時間介系詞')) { stepId = 'fill-grammar-2'; reply = V3_FILL_2; }
      seenTransports.push({ stepId, via: `api:${'provider' in req.endpoint ? req.endpoint.provider : 'custom'}`, model: req.model, hasMaterial });
      return Promise.resolve({
        text: reply,
        stopReason: 'end',
        usage: { inputTokens: 8_000, cachedInputTokens: 0, cacheWriteInputTokens: 0, outputTokens: 2_000, reasoningTokens: 800 },
        cost: { amount: 0.0135, currency: 'USD', estimated: true, pricesAsOf: '2026-11-25' },
        message: { role: 'assistant', content: reply },
        trace: {
          provider: 'provider' in req.endpoint ? req.endpoint.provider : 'custom',
          dialect: 'test',
          host: 'localhost',
          requestedModel: req.model,
          resolvedModel: req.model,
          requestId: null,
          responseId: null,
          reasoningSent: req.reasoning ?? null,
          rawStopReason: 'stop',
          startedAt: '2026-12-25T02:00:00Z',
          finishedAt: '2026-12-25T02:00:01Z',
          attempts: [],
          warnings: [],
        },
      });
    },
  };

  const mixedProfile: LessonProfile = {
    name: 'mix-all-three',
    strategy: 'staged',
    skipIngest: false,
    concurrency: 3,
    roles: {
      ingest: { transport: 'claude-cli', model: 'claude-haiku-5-5', effort: 'medium' },
      core: { transport: 'api', provider: 'google', model: 'gemini-3.8-flash', effort: 'high' },
      counter: { transport: 'codex-cli', model: 'gpt-6.2-sol', effort: 'high' },
      bulk: { transport: 'api', provider: 'anthropic', model: 'claude-haiku-5-5', effort: 'high' },
    },
  };

  const executor = createStepExecutor({
    claude: fakeClaude,
    codex: fakeCodex,
    aiClient: fakeAiClient,
    env: { GEMINI_API_KEY: 'fake-gem', ANTHROPIC_API_KEY: 'fake-anth' },
    now: () => NOW,
  });

  const decks = await runLesson({
    folder: dir,
    version: 'v3',
    form: { ...SAMPLE_FORM, unit: 'U5 Mixed', pick: true },
    pdf: pdfPath,
    profile: mixedProfile,
    executor,
    log() {},
    now: () => NOW,
  });

  assert.equal(decks.length, 2);
  // 驗證三種通道都有被精準呼叫，且只有 ingest 附 PDF。
  assert.ok(seenTransports.some(each => each.via === 'claude-cli' && each.hasMaterial));
  assert.ok(seenTransports.some(each => each.via === 'api:google' && each.stepId === 'skeleton' && !each.hasMaterial));
  assert.ok(seenTransports.some(each => each.via === 'codex-cli' && each.stepId === 'counter-skeleton-1'));
  assert.ok(seenTransports.some(each => each.via === 'api:anthropic' && each.stepId === 'fill-words' && !each.hasMaterial));

  for (const path of decks) {
    assert.match(readFileSync(join(dir, 'v3', 'mix-all-three', 'vault', path), 'utf8'), /^狀態: 啟用$[\s\S]*^格式: 2$/m);
  }
  const report = JSON.parse(readFileSync(join(dir, 'v3', 'mix-all-three', 'U5', '結果.json'), 'utf8')) as {
    profile: string;
    strategy: string;
    用量: { step: string; transport: string; catalogCostUsd: number | null }[];
    合計: { 步數: number; catalogCostUsd: number; input: number; output: number };
  };
  assert.equal(report.profile, 'mix-all-three');
  assert.equal(report.strategy, 'staged');
  assert.equal(report.合計.步數, 8);
  assert.ok(report.合計.catalogCostUsd > 0);
  assert.ok(report.合計.input > 0 && report.合計.output > 0);
});

void test('平行併發上限控制、中途失敗落盤續接，以及 direct 策略端到端跑通', async t => {
  // 1. 直接驗證 runWithConcurrency 的併發上限。
  let active = 0;
  let maxActive = 0;
  const values = await runWithConcurrency([1, 2, 3, 4, 5], 2, async item => {
    active++;
    maxActive = Math.max(maxActive, active);
    await new Promise(resolve => setTimeout(resolve, 15));
    active--;
    return item * 10;
  });
  assert.equal(maxActive, 2);
  assert.deepEqual(values, [10, 20, 30, 40, 50]);

  // 2. staged 平行階段失敗其中一件，已完成兩件應落盤，重跑只補失敗那件。
  const dir = makeTempDir(t);
  const pdfPath = join(dir, 'short.pdf');
  writeFileSync(pdfPath, makeFakePdf(6));

  let failOnce = true;
  let fillInFlight = 0;
  let maxFillInFlight = 0;
  const called: string[] = [];
  const repliesByStep: Record<string, string> = {
    skeleton: V3_SKELETON,
    'counter-skeleton-1': 'W1｜找不到\nW2｜找不到',
    'fill-words': V3_WORDS,
    'fill-grammar-1': V3_FILL_1,
    'fill-grammar-2': V3_FILL_2,
    'qa-grammar': 'Q1｜have lived｜無\nQ2｜for｜無\nQ3｜since｜無',
  };

  const executor: StepExecutor = async (req: ExecutorRequest) => {
    called.push(req.stepId);
    if (req.stepId.startsWith('fill-')) {
      fillInFlight++;
      maxFillInFlight = Math.max(maxFillInFlight, fillInFlight);
      await new Promise(resolve => setTimeout(resolve, 15));
      fillInFlight--;
    }
    if (req.stepId === 'fill-grammar-2' && failOnce) {
      failOnce = false;
      throw Error('fill-grammar-2 模擬暫時失敗');
    }
    req.record('ok');
    return {
      reply: repliesByStep[req.stepId],
      ms: 200,
      transport: req.config.transport,
      provider: req.config.provider ?? 'anthropic',
      model: req.config.model,
      resolvedModel: req.config.model,
      effort: req.config.effort,
      tokens: { input: 1000, cacheRead: 0, cacheWrite: 0, output: 500, reasoning: null },
      reportedCostUsd: 0.005,
      catalogCostUsd: 0.005,
      week: null,
      warnings: [],
    };
  };

  const profile2: LessonProfile = { ...BUILTIN_PROFILES['claude-economy'], name: 'par-2', concurrency: 2 };
  await assert.rejects(
    () => runLesson({ folder: dir, version: 'v3', form: { ...SAMPLE_FORM, unit: 'U5 Resume', pick: true }, pdf: pdfPath, profile: profile2, executor, log() {}, now: () => NOW }),
    /fill-grammar-2 模擬暫時失敗/,
  );
  // 確認併發上限生效，且同批另外兩件已完成並寫進步驟檔。
  assert.equal(maxFillInFlight, 2);
  assert.ok(existsSync(join(dir, 'v3', 'par-2', 'U5', '步驟', 'fill-words.md')));
  assert.ok(existsSync(join(dir, 'v3', 'par-2', 'U5', '步驟', 'fill-grammar-1.md')));
  assert.ok(!existsSync(join(dir, 'v3', 'par-2', 'U5', '步驟', 'fill-grammar-2.md')));

  // 重跑同指令：只補跑 fill-grammar-2 與 qa-grammar，絕不重跑前面已成功的步驟。
  called.length = 0;
  const decks = await runLesson({ folder: dir, version: 'v3', form: { ...SAMPLE_FORM, unit: 'U5 Resume', pick: true }, pdf: pdfPath, profile: profile2, executor, log() {}, now: () => NOW });
  assert.deepEqual(called, ['fill-grammar-2', 'qa-grammar']);
  assert.equal(decks.length, 2);

  // 3. direct 策略端到端跑通並阻止重複執行。
  const directCalled: string[] = [];
  const directExecutor: StepExecutor = req => {
    directCalled.push(req.stepId);
    req.record('ok');
    return Promise.resolve({
      reply: req.stepId === 'direct-make' ? V3_DIRECT : 'W1｜找不到',
      ms: 300,
      transport: req.config.transport,
      provider: req.config.provider ?? 'google',
      model: req.config.model,
      resolvedModel: req.config.model,
      effort: req.config.effort,
      tokens: { input: 2000, cacheRead: 0, cacheWrite: 0, output: 1000, reasoning: 400 },
      reportedCostUsd: 0.01,
      catalogCostUsd: 0.00525,
      week: null,
      warnings: [],
    });
  };
  const directDecks = await runLesson({
    folder: dir,
    version: 'v3',
    form: { ...SAMPLE_FORM, unit: 'U5 Direct', pick: true },
    pdf: pdfPath,
    profile: 'gemini-direct',
    executor: directExecutor,
    log() {},
    now: () => NOW,
  });
  assert.deepEqual(directCalled, ['direct-make', 'counter-w']);
  assert.equal(directDecks.length, 2);
  await assert.rejects(
    () => runLesson({ folder: dir, version: 'v3', form: { ...SAMPLE_FORM, unit: 'U5 Direct', pick: true }, pdf: pdfPath, profile: 'gemini-direct', executor: directExecutor, log() {}, now: () => NOW }),
    /已經做好了/,
  );
});
