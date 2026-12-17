// 行情（D-268，docs/tasks/ai-live-models.md §1）：OpenRouter 公開列表的讀法、對名稱、濾出能製卡的模型、蓋目錄的資料、讀列表的請求。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import test from 'node:test';
import { chatModels, createAiClient, findMarketModel, marketOverrides } from '../src/index.ts';
import type { Market, ModelInfo } from '../src/index.ts';
import { parseMarket } from '../src/market.ts';
import { mockFetch } from '../src/testing.ts';
import { instantClock, KEY } from './helpers.ts';

/** 2026-12-16 用使用者電腦的瀏覽器讀的 OpenRouter 列表，留 14 個模型、拿掉說明。 */
const RAW = readFileSync(join(import.meta.dirname, '..', 'fixtures', 'openrouter-models.json'), 'utf8');
const market = (): Market => {
  const parsed = parseMarket(JSON.parse(RAW), '2026-12-16');
  assert.ok(parsed);
  return parsed;
};
const json = (body: unknown) => ({ status: 200, headers: { 'content-type': 'application/json' }, chunks: [typeof body === 'string' ? body : JSON.stringify(body)] });

void test('行情：價格換成每百萬 token、長上下文、輸入種類、推理與只輸出文字', () => {
  const m = market();
  assert.equal(m.models.length, 14);
  const terra = m.models.find(each => each.id === 'openai/gpt-6.1-terra');
  assert.deepEqual(terra?.price, { input: 1, output: 5, cachedInput: 0.05, cacheWrite: 1.25, longContext: { aboveInputTokens: 272000, input: 2, output: 7.5, cachedInput: 0.1 } });
  assert.deepEqual(terra?.inputs, ['text', 'image', 'pdf']);
  assert.equal(terra?.reasoning, true);
  assert.equal(terra?.maxOutputTokens, 128000);
  assert.equal(terra?.name, 'GPT-6.1 Terra');
  assert.equal(terra?.created, 1793038409000);
  assert.equal(m.models.find(each => each.id === 'openai/gpt-audio')?.text, false);
  assert.equal(m.models.find(each => each.id === 'google/gemini-3.1-flash-image')?.text, false);
  assert.equal(m.models.find(each => each.id === 'openai/gpt-4o')?.reasoning, false);
  // Gemini 4 的 max_completion_tokens 寫成上下文的九成：當成沒寫，照服務的預設。
  assert.equal(m.models.find(each => each.id === 'google/gemini-4-argon')?.maxOutputTokens, null);
  assert.deepEqual(m.models.find(each => each.id === 'google/gemma-4-31b-it:free')?.price, { input: 0, output: 0 });
});

void test('行情：長上下文找寫了門檻的那一筆，不一定是第一筆（L2 第一輪 6-1）', () => {
  const entry = (overrides: unknown[]) => ({
    id: 'x/m', name: 'M', created: 1, context_length: 1000000, architecture: { input_modalities: ['text'], output_modalities: ['text'] },
    pricing: { prompt: '0.000001', completion: '0.000002', overrides }, top_provider: { max_completion_tokens: 1000 }, supported_parameters: [],
  });
  const priced = (overrides: unknown[]) => parseMarket({ data: [entry(overrides)] }, '2026-12-16')?.models[0]?.price;
  assert.deepEqual(priced([{ prompt: '0.000009' }, { min_prompt_tokens: 200000, prompt: '0.000002', completion: '0.000004' }])?.longContext, { aboveInputTokens: 200000, input: 2, output: 4 });
  assert.equal(priced([{ prompt: '0.000009' }])?.longContext, undefined);
});

void test('行情：不是列表的形狀回 null，壞的那一筆跳過', () => {
  assert.equal(parseMarket({ error: { message: 'x' } }, '2026-12-16'), null);
  assert.equal(parseMarket({ data: [{ nope: 1 }] }, '2026-12-16'), null);
  assert.deepEqual(parseMarket({ data: [] }, '2026-12-16'), { fetchedAt: '2026-12-16', models: [] });
  const mixed = parseMarket({ data: [{ id: 'openai/x', pricing: { prompt: '-1', completion: '0.1' } }, 'bad', { id: 'no-slash' }] }, '2026-12-16');
  assert.equal(mixed?.models.length, 1);
  assert.equal(mixed?.models[0].price, null);
});

void test('對名稱：各家的寫法對到 OpenRouter，變體不拿來對，對不上不猜', () => {
  const m = market();
  const cases: [string, string, string | null][] = [
    ['openai', 'gpt-6.1-terra', 'openai/gpt-6.1-terra'],
    ['openai', 'gpt-6.3-astra', 'openai/gpt-6.3-astra'],
    ['openai', 'gpt-4o-2024-08-06', 'openai/gpt-4o-2024-08-06'],
    ['openai', 'gpt-4o', 'openai/gpt-4o'],
    ['openai', 'gpt-4o-2099-01-01', 'openai/gpt-4o'],
    ['anthropic', 'claude-sonnet-5-5', 'anthropic/claude-sonnet-5.5'],
    ['anthropic', 'claude-opus-4-1-20250805', 'anthropic/claude-opus-4.1'],
    ['google', 'gemini-3.8-flash', 'google/gemini-3.8-flash'],
    ['google', 'models/gemini-4-argon', 'google/gemini-4-argon'],
    ['google', 'gemma-4-31b-it', null],
    ['openai', 'gpt-9', null],
    ['openrouter', 'google/gemma-4-31b-it:free', 'google/gemma-4-31b-it:free'],
    ['custom', 'gpt-6.1-terra', null],
  ];
  for (const [provider, id, want] of cases) assert.equal(findMarketModel(m, provider, id)?.id ?? null, want, `${provider} ${id}`);
  assert.equal(findMarketModel(null, 'openai', 'gpt-6.1-terra'), null);
});

void test('能製卡的模型：服務說不能生成、行情說不只輸出文字、對不到又像語音向量的都濾掉；新的在前', () => {
  const listed: ModelInfo[] = [
    { id: 'gpt-4o', label: null, created: 1715558400000 },
    { id: 'gpt-6.1-terra', label: null, created: 1793038409000 },
    { id: 'gpt-audio', label: null, created: 1768862569000 },
    { id: 'text-embedding-3-large', label: null, created: 1 },
    { id: 'gpt-image-2', label: null, created: 2 },
    { id: 'tts-1', label: null },
    { id: 'my-fine-tune', label: null },
    { id: 'gpt-6.3-astra', label: null },
  ];
  assert.deepEqual(chatModels('openai', listed, market()).map(each => each.id), ['gpt-6.3-astra', 'gpt-6.1-terra', 'gpt-4o', 'my-fine-tune']);
  const gemini: ModelInfo[] = [{ id: 'gemini-3.8-flash', label: 'Gemini 3.8 Flash', generates: true }, { id: 'text-embedding-004', label: null, generates: false }];
  assert.deepEqual(chatModels('google', gemini, null).map(each => each.id), ['gemini-3.8-flash']);
});

void test('蓋目錄：目錄有的只換價格與上限，新的照行情加進去，不收推理的寫成沒有等級，對不到的只加名稱', () => {
  const client = createAiClient();
  const lists = { openai: [{ id: 'gpt-6.1-terra', label: null }, { id: 'gpt-4o', label: null }, { id: 'my-fine-tune', label: null }] };
  const overrides = marketOverrides(client.providers(), lists, market());
  const openai = overrides.providers?.find(each => each.id === 'openai');
  assert.deepEqual(openai?.models?.find(each => each.id === 'gpt-5.6-terra'), {
    id: 'gpt-5.6-terra', maxOutputTokens: 128000, prices: [{ input: 2, output: 12, cachedInput: 0.2, cacheWrite: 2.5, longContext: { aboveInputTokens: 272000, input: 4, output: 18, cachedInput: 0.4 } }], pricesAsOf: '2026-12-16',
  });
  const terra = openai?.models?.find(each => each.id === 'gpt-6.1-terra');
  assert.equal(terra?.label, 'GPT-6.1 Terra');
  assert.deepEqual(terra?.inputs, ['text', 'image', 'pdf']);
  assert.equal(terra?.reasoning, undefined);
  assert.deepEqual(openai?.models?.find(each => each.id === 'gpt-4o')?.reasoning, { path: 'reasoning.effort', values: {} });
  assert.deepEqual(openai?.models?.find(each => each.id === 'my-fine-tune'), { id: 'my-fine-tune' });

  // 蓋上之後：新模型估得出費用、送出照行情的上限，不收推理的不送推理。
  const live = createAiClient({ catalog: overrides, clock: instantClock() });
  assert.deepEqual(live.catalogProblems, []);
  const request = { endpoint: { provider: 'openai' }, apiKey: KEY, model: 'gpt-6.1-terra', input: [{ role: 'user' as const, content: 'hi' }] };
  const estimate = live.estimate(request, { expectedOutputTokens: { low: 1000, high: 1000 } });
  assert.equal(estimate?.pricesAsOf, '2026-12-16');
  assert.equal(live.estimate({ ...request, model: 'my-fine-tune' }, { expectedOutputTokens: { low: 1, high: 1 } }), null);
});

void test('能製卡的模型：醫療專用、Gemma、Genie、代理不列，行情說是文字的也一樣（使用者 2026-12-17）', () => {
  const listed = ['gpt-6.1-terra-healthcare', 'gemma-4-31b-it', 'genie-4', 'antigravity-agent-preview', 'gemini-3.8-flash'].map(id => ({ id, label: null }));
  assert.deepEqual(chatModels('google', listed, market()).map(each => each.id), ['gemini-3.8-flash']);
});

void test('蓋目錄：OpenRouter 的模型不寫輸出上限，和讀行情之前一樣照轉去的那一家（L2 第一輪 6-4）', () => {
  const client = createAiClient();
  const overrides = marketOverrides(client.providers(), { openrouter: [{ id: 'openai/gpt-6.1-terra', label: null }] }, market());
  const model = overrides.providers?.find(each => each.id === 'openrouter')?.models?.find(each => each.id === 'openai/gpt-6.1-terra');
  assert.ok(model?.prices);
  assert.equal(model.maxOutputTokens, undefined);
});

void test('蓋目錄：沒有行情時只加服務列出的名稱，目錄的價格不動', () => {
  const client = createAiClient();
  const overrides = marketOverrides(client.providers(), { google: [{ id: 'gemini-4-argon', label: 'Gemini 4 Argon' }] }, null);
  assert.deepEqual(overrides.providers, [{ id: 'google', models: [{ id: 'gemini-4-argon', label: 'Gemini 4 Argon' }] }]);
});

void test('讀行情：GET OpenRouter 的公開列表，不帶任何金鑰或認證標頭，日期照時鐘', async () => {
  const fetch = mockFetch([json(RAW)]);
  const result = await createAiClient({ fetch, clock: instantClock(Date.parse('2026-12-16T03:00:00Z')) }).market();
  assert.ok(result.ok);
  assert.equal(result.market.fetchedAt, '2026-12-16');
  assert.equal(result.market.models.length, 14);
  assert.equal(fetch.requests.length, 1);
  assert.equal(fetch.requests[0].url, 'https://openrouter.ai/api/v1/models');
  assert.equal(fetch.requests[0].method, 'GET');
  assert.deepEqual(Object.keys(fetch.requests[0].headers), ['accept']);
});

void test('讀行情：非 2xx、不是 JSON、不是列表、連不上、網址不是 https 都回錯誤，不丟例外', async () => {
  const run = async (reply: Parameters<typeof mockFetch>[0], url?: string) => {
    const result = await createAiClient({ fetch: mockFetch(reply), clock: instantClock() }).market(url ? { url } : {});
    assert.ok(!result.ok);
    return result.error.kind;
  };
  assert.equal(await run([{ status: 503, chunks: ['busy'] }]), 'server');
  assert.equal(await run([{ status: 429, chunks: ['slow down'] }]), 'rate_limit');
  assert.equal(await run([json('<html>login</html>')]), 'server');
  assert.equal(await run([json({ error: 'nope' })]), 'server');
  assert.equal(await run([{ networkError: 'offline' }]), 'network');
  assert.equal(await run([json(RAW)], 'http://openrouter.ai/api/v1/models'), 'invalid_request');
});

void test('列模型：OpenRouter 不用 checkPath、讀完整的模型清單；Gemini 寫能不能生成；建立時間換成毫秒', async () => {
  const openrouter = mockFetch([json({ data: [{ id: 'google/gemini-3.8-flash', name: 'Google: Gemini 3.8 Flash', created: 1788362056 }] })]);
  const listed = await createAiClient({ fetch: openrouter, clock: instantClock() }).listModels({ endpoint: { provider: 'openrouter' }, apiKey: KEY });
  assert.deepEqual(listed, { ok: true, models: [{ id: 'google/gemini-3.8-flash', label: 'Google: Gemini 3.8 Flash', created: 1788362056000 }] });
  assert.equal(openrouter.requests[0].url, 'https://openrouter.ai/api/v1/models');
  // check 照舊用 checkPath，不列模型。
  const checked = await createAiClient({ fetch: mockFetch([json({ data: { label: 'k' } })]), clock: instantClock() }).check({ endpoint: { provider: 'openrouter' }, apiKey: KEY });
  assert.deepEqual(checked, { ok: true, models: null });

  const gemini = await createAiClient({ fetch: mockFetch([json({ models: [
    { name: 'models/gemini-4-argon', displayName: 'Gemini 4 Argon', supportedGenerationMethods: ['generateContent', 'countTokens'] },
    { name: 'models/text-embedding-004', displayName: 'Text Embedding 004', supportedGenerationMethods: ['embedContent'] },
  ] })]), clock: instantClock() }).listModels({ endpoint: { provider: 'google' }, apiKey: KEY });
  assert.deepEqual(gemini, { ok: true, models: [
    { id: 'gemini-4-argon', label: 'Gemini 4 Argon', generates: true },
    { id: 'text-embedding-004', label: 'Text Embedding 004', generates: false },
  ] });

  const claude = await createAiClient({ fetch: mockFetch([json({ data: [{ id: 'claude-sonnet-5-5', display_name: 'Claude Sonnet 5.5', created_at: '2026-09-28T00:00:00Z' }] })]), clock: instantClock() })
    .listModels({ endpoint: { provider: 'anthropic' }, apiKey: KEY });
  assert.deepEqual(claude, { ok: true, models: [{ id: 'claude-sonnet-5-5', label: 'Claude Sonnet 5.5', created: Date.parse('2026-09-28T00:00:00Z') }] });
});
