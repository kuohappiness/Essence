// 模型清單與行情存在這台裝置（D-268，docs/tasks/ai-live-models.md §2）：讀回來壞的跳過、什麼時候重讀、合成選單與蓋目錄的資料。
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { cardsClient, LIVE_DAY, listDue, listedModels, liveOverrides, marketDue, readLive, reasoningAvailable, shortDay, stale, withList, withMarket } from '../src/core/connect/index.ts';

// 套件讀 OpenRouter 的公開列表（2026-12-16 的 14 個模型）交回的行情。
const fixture = readFileSync(new URL('../../../packages/ai-client/fixtures/openrouter-models.json', import.meta.url), 'utf8');
const read = await cardsClient(() => Promise.resolve(new Response(fixture, { status: 200, headers: { 'content-type': 'application/json' } }))).market();
assert.ok(read.ok);
const MARKET = read.market;
const NOW = Date.UTC(2026, 11, 16, 14, 0);
const providers = cardsClient().providers();

void test('讀這台裝置存的：讀不懂的整份當成沒有，壞的那一家、那一筆跳過', () => {
  const empty = { lists: {}, market: null };
  for (const raw of [undefined, null, 'x', [1], { lists: 'a', market: 3 }]) assert.deepEqual(readLive(raw), empty, JSON.stringify(raw));
  const cache = readLive({
    lists: {
      openai: { secret: 'family-openai', at: NOW, models: [{ id: 'gpt-6.3-astra', label: null, created: 1797000000000 }, { id: '' }, 7, { id: 'gpt-4o', label: 'GPT-4o', generates: true, created: -1 }] },
      google: { secret: 'k', at: 'yesterday', models: [] },
      anthropic: { at: NOW, models: [] },
    },
    market: { at: NOW, market: { fetchedAt: '2026-12-16', models: [...MARKET.models, { id: 'broken' }] } },
  });
  assert.deepEqual(Object.keys(cache.lists), ['openai']);
  assert.deepEqual(cache.lists.openai.models, [{ id: 'gpt-6.3-astra', label: null, created: 1797000000000 }, { id: 'gpt-4o', label: 'GPT-4o', generates: true }]);
  assert.equal(cache.market?.market.models.length, MARKET.models.length);
  assert.equal(readLive({ market: { at: NOW, market: { fetchedAt: '12/16', models: [] } } }).market, null);
  // 不存在的日期、壞的價格與上限：整份或那一筆不用，免得蓋到內建模型上讓它從目錄消失（L2 第一輪 4）。
  assert.equal(readLive({ market: { at: NOW, market: { fetchedAt: '2026-02-30', models: [] } } }).market, null);
  const good = MARKET.models[0];
  const bad = [{ ...good, price: { input: -1, output: 1 } }, { ...good, price: { input: '1', output: 1 } }, { ...good, price: { input: 1, output: 1, longContext: { aboveInputTokens: 0, input: 1, output: 1 } } },
    { ...good, maxOutputTokens: 1.5 }, { ...good, contextTokens: 0 }, { ...good, inputs: ['text', 'video'] }];
  assert.deepEqual(readLive({ market: { at: NOW, market: { fetchedAt: '2026-12-16', models: [...bad, good] } } }).market?.market.models, [good]);
  // 多出來的欄位丟掉，不蓋到目錄上；西元 1000 年以前的日期不算（L2 第二輪 N1）。
  const extra = { ...good, price: good.price ? { ...good.price, effectiveFrom: 'garbage' } : null, junk: 1 };
  assert.deepEqual(readLive({ market: { at: NOW, market: { fetchedAt: '2026-12-16', models: [extra] } } }).market?.market.models, [good]);
  assert.equal(readLive({ market: { at: NOW, market: { fetchedAt: '0026-12-16', models: [] } } }).market, null);
  // 存進去再讀回來一樣（存的是 JSON）。
  const saved = withMarket(withList(empty, 'openai', cache.lists.openai), NOW, MARKET);
  assert.deepEqual(readLive(JSON.parse(JSON.stringify(saved))), saved);
});

void test('什麼時候重讀：沒讀過、換了金鑰、超過一天、時間比現在晚（時鐘被調過）', () => {
  assert.equal(stale(NOW - LIVE_DAY + 1, NOW), false);
  assert.equal(stale(NOW - LIVE_DAY, NOW), true);
  assert.equal(stale(NOW + 1, NOW), true);
  const cache = withMarket(withList({ lists: {}, market: null }, 'openai', { secret: 'a', at: NOW, models: [] }), NOW, MARKET);
  assert.equal(listDue(cache, 'openai', 'a', NOW + 1000), false);
  assert.equal(listDue(cache, 'openai', 'b', NOW + 1000), true);
  assert.equal(listDue(cache, 'google', 'a', NOW + 1000), true);
  assert.equal(listDue(cache, 'openai', 'a', NOW + LIVE_DAY), true);
  assert.equal(marketDue(cache, NOW + 1000), false);
  assert.equal(marketDue(cache, NOW + LIVE_DAY), true);
  assert.equal(marketDue({ lists: {}, market: null }, NOW), true);
});

void test('選單與蓋目錄：清單濾掉不是文字的、新的在前；目錄有的換價格，目錄沒有的加進去；沒讀過是 null', () => {
  const models = [
    { id: 'gpt-4o', label: null, created: 1700000000000 }, { id: 'gpt-audio', label: null, created: 1798000000000 },
    { id: 'gpt-6.3-astra', label: null, created: 1797000000000 }, { id: 'dall-e-3', label: null }, { id: 'gpt-5.6-terra', label: null, created: 1790000000000 },
  ];
  const cache = withMarket(withList({ lists: {}, market: null }, 'openai', { secret: 'a', at: NOW, models }), NOW, MARKET);
  assert.deepEqual(listedModels(cache, 'openai'), ['gpt-6.3-astra', 'gpt-5.6-terra', 'gpt-4o']);
  assert.equal(listedModels(cache, 'google'), null);
  const live = cardsClient(undefined, liveOverrides(providers, cache)).providers();
  const openai = live.find(provider => provider.id === 'openai');
  assert.ok(openai);
  assert.ok(openai.models.some(model => model.id === 'gpt-6.3-astra'));
  assert.ok(openai.models.some(model => model.id === 'gpt-5.6-terra'), '目錄的模型不會因為清單而消失');
  // 行情說 gpt-4o 不收推理等級：不能調；目錄的照目錄。
  assert.equal(reasoningAvailable(openai, 'gpt-4o'), false);
  assert.equal(reasoningAvailable(openai, 'gpt-5.6-terra'), true);
  // 沒讀過任何東西：和內建的目錄一樣。
  assert.deepEqual(cardsClient(undefined, liveOverrides(providers, { lists: {}, market: null })).providers(), providers);
});

void test('讀到的那一天照這台電腦的時區', () => {
  assert.equal(shortDay(Date.UTC(2026, 11, 16, 17, 0), 480), '12-17');
  assert.equal(shortDay(Date.UTC(2026, 11, 16, 17, 0), 0), '12-16');
});
