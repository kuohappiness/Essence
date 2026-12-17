// 公開的模型行情（D-268，docs/tasks/ai-live-models.md §1）：讀 OpenRouter 不用金鑰的模型列表，拿每個模型的價格、輸出上限、輸入種類與收不收推理，
// 再和服務列出的模型對名稱，合成呼叫端蓋目錄用的資料。這個檔不連網路：讀列表的請求在 client.ts 的 market()。
import type { CatalogOverrides } from './catalog.ts';
import type { InputKind, ModelInfo, ModelSpec, PriceSpec, ProviderSpec } from './types.ts';

/** OpenRouter 的公開模型列表：不用金鑰。 */
export const MARKET_URL = 'https://openrouter.ai/api/v1/models';

/** 行情裡的一個模型（價格是每百萬 token 的美元）。 */
export interface MarketModel {
  /** OpenRouter 的名稱，例如 openai/gpt-6.1-terra。 */
  id: string;
  name: string | null;
  /** 上架的時間（毫秒）；沒寫是 null。 */
  created: number | null;
  /** 只輸出文字、也收文字（能製卡）。 */
  text: boolean;
  inputs: InputKind[];
  /** 收不收推理等級（supported_parameters 有 reasoning）。 */
  reasoning: boolean;
  maxOutputTokens: number | null;
  contextTokens: number | null;
  /** 沒有價格或價格讀不懂的是 null。 */
  price: PriceSpec | null;
}

/** 讀到的行情：fetchedAt 是讀的日期（YYYY-MM-DD），當成這份價格的 pricesAsOf。 */
export interface Market {
  fetchedAt: string;
  models: MarketModel[];
}

type Json = Record<string, unknown>;
const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
const strings = (value: unknown): string[] => (Array.isArray(value) ? value.filter((each): each is string => typeof each === 'string') : []);
const positive = (value: unknown): number | null => (typeof value === 'number' && Number.isInteger(value) && value > 0 ? value : null);

/** 每 token 的價格字串換成每百萬 token；負數（OpenRouter 用 -1 表示照路由變動）、讀不懂的是 null。 */
function perMillion(value: unknown): number | null {
  const n = typeof value === 'string' ? Number(value) : typeof value === 'number' ? value : NaN;
  if (!Number.isFinite(n) || n < 0) return null;
  return Math.round(n * 1e12) / 1e6;
}

function priceOf(pricing: unknown): PriceSpec | null {
  if (!isObject(pricing)) return null;
  const input = perMillion(pricing.prompt);
  const output = perMillion(pricing.completion);
  if (input === null || output === null) return null;
  const price: PriceSpec = { input, output };
  const cachedInput = perMillion(pricing.input_cache_read);
  if (cachedInput !== null) price.cachedInput = cachedInput;
  const cacheWrite = perMillion(pricing.input_cache_write);
  if (cacheWrite !== null) price.cacheWrite = cacheWrite;
  // 長上下文的價格：找寫了門檻（min_prompt_tokens）的那一筆，不一定是第一筆。
  const long = (Array.isArray(pricing.overrides) ? (pricing.overrides as unknown[]) : []).filter(isObject).find(each => positive(each.min_prompt_tokens) !== null);
  const above = long ? positive(long.min_prompt_tokens) : null;
  const longInput = long ? perMillion(long.prompt) : null;
  const longOutput = long ? perMillion(long.completion) : null;
  if (long && above !== null && longInput !== null && longOutput !== null) {
    price.longContext = { aboveInputTokens: above, input: longInput, output: longOutput };
    const longCached = perMillion(long.input_cache_read);
    if (longCached !== null) price.longContext.cachedInput = longCached;
  }
  return price;
}

/**
 * 輸出上限：OpenRouter 有幾個模型的 max_completion_tokens 寫成上下文長度的九成（例如 Gemini 4 寫 943,718），照它送服務會擋。
 * 寫到上下文一半以上的當成沒寫，照服務自己的預設。
 */
function outputLimit(top: unknown, context: number | null): number | null {
  const max = isObject(top) ? positive(top.max_completion_tokens) : null;
  if (max === null) return null;
  return context !== null && max >= context / 2 ? null : max;
}

function modelOf(raw: unknown): MarketModel | null {
  if (!isObject(raw) || typeof raw.id !== 'string' || !raw.id.includes('/')) return null;
  const arch = isObject(raw.architecture) ? raw.architecture : {};
  const ins = strings(arch.input_modalities);
  const outs = strings(arch.output_modalities);
  const inputs: InputKind[] = ['text', ...ins.includes('image') ? ['image' as const] : [], ...ins.includes('file') ? ['pdf' as const] : []];
  const context = positive(raw.context_length);
  return {
    id: raw.id,
    name: typeof raw.name === 'string' && raw.name ? raw.name.replace(/^[^:]{1,40}:\s*/, '') : null,
    created: positive(raw.created) === null ? null : (raw.created as number) * 1000,
    text: ins.includes('text') && outs.length === 1 && outs[0] === 'text',
    inputs,
    reasoning: strings(raw.supported_parameters).includes('reasoning'),
    maxOutputTokens: outputLimit(raw.top_provider, context),
    contextTokens: context,
    price: priceOf(raw.pricing),
  };
}

/** OpenRouter 列表的本文換成行情；不是列表的形狀回 null。讀不懂的那一筆跳過。 */
export function parseMarket(json: unknown, fetchedAt: string): Market | null {
  if (!isObject(json) || !Array.isArray(json.data)) return null;
  const models = json.data.map(modelOf).filter(each => each !== null);
  return json.data.length > 0 && models.length === 0 ? null : { fetchedAt, models };
}

/** 目錄的廠商代號在 OpenRouter 名稱的前綴；不在表上的服務（自訂）對不到。OpenRouter 自己的模型名稱就是行情的名稱。 */
const VENDOR: Record<string, string> = { openai: 'openai/', anthropic: 'anthropic/', google: 'google/' };
const DATE = /-(\d{8}|\d{4}-\d{2}-\d{2})$/;
/** 比名稱用：小寫、拿掉 Gemini 的 models/、點換成橫線（Claude 在服務上是 claude-sonnet-5-5，在 OpenRouter 是 claude-sonnet-5.5）。 */
const plain = (id: string): string => id.toLowerCase().replace(/^models\//, '').replaceAll('.', '-');

/**
 * 服務上的模型名稱對到行情：先比完整的名稱，再比拿掉日期的（claude-opus-4-1-20250805 對 claude-opus-4.1），
 * 都對不上是 null，不猜。同一個模型的變體（:batch、:free）不拿來對。
 */
export function findMarketModel(market: Market | null, providerId: string, modelId: string): MarketModel | null {
  if (!market) return null;
  if (providerId === 'openrouter') return market.models.find(each => each.id === modelId) ?? null;
  const prefix = VENDOR[providerId];
  if (!prefix) return null;
  const candidates = market.models.filter(each => each.id.startsWith(prefix) && !each.id.includes(':'));
  const want = plain(modelId);
  const exact = candidates.find(each => plain(each.id.slice(prefix.length)) === want);
  if (exact) return exact;
  const bare = want.replace(DATE, '');
  const loose = candidates.filter(each => plain(each.id.slice(prefix.length)).replace(DATE, '') === bare);
  return loose.find(each => !DATE.test(each.id)) ?? loose[0] ?? null;
}

/** 行情對不上時，照名稱濾掉不能製卡的（語音、畫圖、向量、審核、即時這類）。 */
const NOT_CHAT = /embed|tts|whisper|transcri|audio|realtime|dall-e|image|moderation|search|babbage|davinci|sora|computer-use|veo|imagen|lyria|aqa|banana|robotics|-live/i;

/** 不管行情怎麼寫都不列的：醫療專用、開源小模型、互動世界、代理（使用者 2026-12-17，實機看到選單後決定）。 */
const NOT_FOR_CARDS = /healthcare|gemma|genie|agent/i;

/**
 * 能製卡的模型，新的在前：服務說不能生成的（Gemini 的 supportedGenerationMethods）濾掉；對得到行情的看它只輸出文字；
 * 對不到的照名稱濾。時間照服務寫的，沒寫照行情的，都沒有排最後（照名稱）。
 */
export function chatModels(providerId: string, listed: readonly ModelInfo[], market: Market | null): ModelInfo[] {
  const kept: { model: ModelInfo; created: number }[] = [];
  for (const model of listed) {
    if (model.generates === false || NOT_FOR_CARDS.test(model.id)) continue;
    const match = findMarketModel(market, providerId, model.id);
    if (match ? !match.text : NOT_CHAT.test(model.id)) continue;
    kept.push({ model, created: model.created ?? match?.created ?? 0 });
  }
  return kept.sort((a, b) => b.created - a.created || a.model.id.localeCompare(b.model.id)).map(each => each.model);
}

/**
 * 蓋目錄用的資料（AiClientOptions.catalog）：lists 是每一家從服務讀到的模型（chatModels 濾過的），market 是行情。
 * - 目錄已有的模型：只換價格、價格日期與輸出上限（行情有寫的才換）；輸入種類、推理照目錄。
 * - 目錄沒有的模型：加進去，名稱、輸入種類、輸出上限、價格照行情；行情說不收推理的，推理寫成沒有任何等級（套件就不送）。
 * - 行情對不到的新模型只加名稱，送出照那一家的預設，估不出費用。
 */
export function marketOverrides(providers: readonly ProviderSpec[], lists: Readonly<Record<string, readonly ModelInfo[]>>, market: Market | null): CatalogOverrides {
  const out: NonNullable<CatalogOverrides['providers']> = [];
  for (const provider of providers) {
    const listed = lists[provider.id] ?? [];
    const models: (Partial<ModelSpec> & { id: string })[] = [];
    const ids = new Set([...provider.models.map(each => each.id), ...listed.map(each => each.id)]);
    for (const id of ids) {
      const builtin = provider.models.find(each => each.id === id);
      const info = listed.find(each => each.id === id);
      const match = findMarketModel(market, provider.id, id);
      const spec: Partial<ModelSpec> & { id: string } = { id };
      if (!builtin) {
        const label = info?.label ?? match?.name;
        if (label) spec.label = label;
        if (match) spec.inputs = match.inputs;
        if (match && !match.reasoning) spec.reasoning = { path: (provider.defaults?.reasoning?.path ?? 'reasoning'), values: {} };
        if (match?.contextTokens) spec.contextTokens = match.contextTokens;
      }
      // OpenRouter 自己的模型不寫輸出上限：照轉去的那一家的預設，和讀行情之前一樣不送 max_tokens（L2 第一輪 6-4）。
      if (match?.maxOutputTokens && provider.id !== 'openrouter') spec.maxOutputTokens = match.maxOutputTokens;
      if (match?.price && market) {
        spec.prices = [match.price];
        spec.pricesAsOf = market.fetchedAt;
      }
      if (Object.keys(spec).length > 1 || !builtin) models.push(spec);
    }
    if (models.length) out.push({ id: provider.id, models });
  }
  return { providers: out };
}
