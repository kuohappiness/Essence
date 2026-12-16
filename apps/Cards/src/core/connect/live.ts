// 模型清單與行情存在這台裝置（D-268，docs/tasks/ai-live-models.md §2）：每一家從服務讀到的模型清單、OpenRouter 的行情，
// 讀了多久、要不要重讀，合成蓋目錄的資料與設定頁的選單。不碰 Obsidian：讀寫由呼叫端交進來。
import { chatModels, marketOverrides } from './client.ts';
import type { CatalogOverrides, Market, MarketModel, ModelInfo, ProviderSpec } from './client.ts';

/** 多久重讀一次。 */
export const LIVE_DAY = 24 * 60 * 60 * 1000;

/** 一家的模型清單：secret 是讀的時候用的金鑰名稱（換了金鑰就重讀），at 是讀到的時間。 */
export interface LiveList {
  secret: string;
  at: number;
  models: ModelInfo[];
}
export interface LiveCache {
  lists: Record<string, LiveList>;
  market: { at: number; market: Market } | null;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);
const time = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value) && value > 0;
const DATE = /^\d{4}-\d{2}-\d{2}$/;

function modelInfo(value: unknown): ModelInfo | null {
  if (!isRecord(value) || typeof value.id !== 'string' || !value.id) return null;
  return {
    id: value.id,
    label: typeof value.label === 'string' ? value.label : null,
    ...time(value.created) ? { created: value.created } : {},
    ...typeof value.generates === 'boolean' ? { generates: value.generates } : {},
  };
}

const isNumberOrNull = (value: unknown): boolean => value === null || (typeof value === 'number' && Number.isFinite(value));
/** 行情的一筆：存進去的是套件交出的形狀，讀回來只驗會用到的欄位，價格交給套件的目錄驗（壞的那一筆套件會跳過）。 */
function marketModel(value: unknown): MarketModel | null {
  if (!isRecord(value) || typeof value.id !== 'string' || typeof value.text !== 'boolean' || typeof value.reasoning !== 'boolean' || !Array.isArray(value.inputs)) return null;
  if (!isNumberOrNull(value.created) || !isNumberOrNull(value.maxOutputTokens) || !isNumberOrNull(value.contextTokens)) return null;
  if (value.price !== null && !isRecord(value.price)) return null;
  return value as unknown as MarketModel;
}

/** 讀這台裝置存的：讀不懂的那一家或那一筆跳過，整份讀不懂當成沒有。 */
export function readLive(raw: unknown): LiveCache {
  const value = isRecord(raw) ? raw : {};
  const lists: Record<string, LiveList> = {};
  for (const [provider, list] of Object.entries(isRecord(value.lists) ? value.lists : {})) {
    if (!isRecord(list) || typeof list.secret !== 'string' || !time(list.at) || !Array.isArray(list.models)) continue;
    lists[provider] = { secret: list.secret, at: list.at, models: list.models.map(modelInfo).filter(each => each !== null) };
  }
  const stored = isRecord(value.market) ? value.market : null;
  const market = stored && time(stored.at) && isRecord(stored.market) && typeof stored.market.fetchedAt === 'string' && DATE.test(stored.market.fetchedAt) && Array.isArray(stored.market.models)
    ? { at: stored.at, market: { fetchedAt: stored.market.fetchedAt, models: stored.market.models.map(marketModel).filter(each => each !== null) } }
    : null;
  return { lists, market };
}

/** 讀到的時間超過一天，或比現在還晚（電腦的時鐘被調過），就要重讀。 */
export const stale = (at: number, now: number): boolean => now - at >= LIVE_DAY || at > now;

/** 這一家要不要重讀：沒讀過、換了金鑰、超過一天。 */
export function listDue(cache: LiveCache, provider: string, secret: string, now: number): boolean {
  const list = cache.lists[provider];
  return !list || list.secret !== secret || stale(list.at, now);
}
export const marketDue = (cache: LiveCache, now: number): boolean => !cache.market || stale(cache.market.at, now);

export function withList(cache: LiveCache, provider: string, list: LiveList): LiveCache {
  return { ...cache, lists: { ...cache.lists, [provider]: list } };
}
export function withMarket(cache: LiveCache, at: number, market: Market): LiveCache {
  return { ...cache, market: { at, market } };
}

const marketOf = (cache: LiveCache): Market | null => cache.market?.market ?? null;

/** 蓋目錄用的資料：每一家濾過的模型清單加上行情（套件的 marketOverrides）。 */
export function liveOverrides(providers: readonly ProviderSpec[], cache: LiveCache): CatalogOverrides {
  const market = marketOf(cache);
  const lists = Object.fromEntries(Object.entries(cache.lists).map(([provider, list]) => [provider, chatModels(provider, list.models, market)]));
  return marketOverrides(providers, lists, market);
}

/** 這一家從服務讀到、能製卡的模型名稱（新的在前）；還沒讀過是 null，選單照目錄。 */
export function listedModels(cache: LiveCache, provider: string): string[] | null {
  const list = cache.lists[provider];
  return list ? chatModels(provider, list.models, marketOf(cache)).map(each => each.id) : null;
}

/** 「12-16」：讀到的那一天（照這台電腦的時區）。 */
export function shortDay(ms: number, offsetMinutes: number): string {
  return new Date(ms + offsetMinutes * 60_000).toISOString().slice(5, 10);
}
