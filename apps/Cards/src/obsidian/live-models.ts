import { Notice, requireApiVersion } from 'obsidian';
import type { App } from 'obsidian';
import { cardsClient, describeAiError, keyOf, listDue, listedModels, liveOverrides, localDate, marketDue, providerName, readConnection, readLive, shortDay, withList, withMarket } from '../core/connect/index.ts';
import type { AiClient, AiError, FetchLike, LiveCache, ProviderSpec } from '../core/connect/index.ts';
import { aiConnection, aiModels } from '../ui/prefs.ts';

// 模型清單與價格每天更新（D-268，docs/tasks/ai-live-models.md §2）：只在電腦。設定頁與直接製作共用一份。
// 設好金鑰的服務才讀：這一家的模型清單（用金鑰），和 OpenRouter 的公開行情（不用金鑰、不送任何資料）。讀不到時用上次的，再沒有用外掛內建的目錄，並提示家長。

/** 讀不到之後多久不再自動重讀（家長換金鑰、按測試連線照讀）：免得每次打開視窗都跳一次提示。 */
const RETRY_MS = 10 * 60 * 1000;

const TEXT = {
  listFailed: (service: string, reason: string, fallback: string) => `讀不到 ${service} 的模型清單：${reason}先用${fallback}。`,
  marketFailed: (reason: string, fallback: string) => `讀不到最新的模型價格：${reason}費用先照${fallback}估計。`,
  listFallback: (day: string | null) => day ? ` ${day} 讀到的清單` : '外掛內建的模型',
  marketFallback: (day: string | null) => day ? ` ${day} 的價格` : '外掛內建的價格',
  notice: (text: string) => `Essence Cards：${text}`,
};

/** 畫面要的狀態：正在讀、讀不到的原因（已經寫好給家長看的一句）、這一家的清單與價格是哪一天讀的。 */
interface LiveStatus {
  busy: boolean;
  listProblem: string | null;
  marketProblem: string | null;
  listDay: string | null;
  marketDay: string | null;
}

export interface LiveModels {
  /** 蓋上清單與行情的連線；存的資料變了才重建。 */
  client(): AiClient;
  /** 這一家的狀態（設定頁的模型那一列）。 */
  status(provider: string): LiveStatus;
  /** 這一家從服務讀到、能製卡的模型（新的在前）；還沒讀過是 null。 */
  listed(provider: string): string[] | null;
  /**
   * 照需要重讀現在選的服務：force 是不管讀過沒有都讀（換了金鑰、按測試連線）；notify 是讀不到時跳提示。
   * 沒設好金鑰的不讀。同時只有一次在讀，再叫回傳同一次。
   */
  refresh(options?: { force?: boolean; notify?: boolean }): Promise<void>;
  /** 讀完（成功或失敗）時通知；回傳取消訂閱的函式。 */
  subscribe(listener: () => void): () => void;
  /** 停用外掛：進行中的請求中止。 */
  stop(): void;
}

export function liveModels(app: App, onError: (error: unknown) => void, options: { fetch?: FetchLike; now?: () => number } = {}): LiveModels {
  const now = options.now ?? (() => Date.now());
  const offset = (): number => -new Date().getTimezoneOffset();
  const base = cardsClient(options.fetch);
  const listeners = new Set<() => void>();
  const failedAt = new Map<string, number>();
  const problems: { list: Map<string, string>; market: string | null } = { list: new Map(), market: null };
  const controller = new AbortController();
  let running: Promise<void> | null = null;
  let queued: { force: boolean; notify: boolean } | null = null;
  let built: { raw: string; client: AiClient } | null = null;

  const load = (): LiveCache => readLive(aiModels.get(app));
  const save = (cache: LiveCache): void => { aiModels.set(app, cache); };
  const recent = (what: string, t: number): boolean => { const at = failedAt.get(what); return at !== undefined && t - at < RETRY_MS && t >= at; };
  const day = (at: number | undefined): string | null => at === undefined ? null : shortDay(at, offset());

  function client(): AiClient {
    const raw = JSON.stringify(aiModels.get(app) ?? null);
    if (built?.raw !== raw) {
      // 讀回來的資料壞了（套件跳過壞的那一筆），連線照樣能用；真的建不起來就用沒蓋過的。
      let next: AiClient;
      try { next = cardsClient(options.fetch, liveOverrides(base.providers(), load())); } catch (error) { onError(error); next = base; }
      built = { raw, client: next };
    }
    return built.client;
  }

  function failed(what: string, error: AiError, t: number): void {
    failedAt.set(what, t);
    onError(error);
  }

  /** 要讀什麼：沒設好金鑰、都還新鮮就是 null（不用重畫）。 */
  function plan(force: boolean): ((notify: boolean) => Promise<void>) | null {
    if (!requireApiVersion('1.11.4')) return null;
    const connection = readConnection(aiConnection.get(app), base.providers());
    const provider = base.providers().find(each => each.id === connection.provider);
    const secret = connection.secrets[connection.provider];
    if (!provider || !secret) return null;
    const key = keyOf(connection, id => app.secretStorage.getSecret(id));
    if (!key.ok) return null;
    const t = now();
    const cache = load();
    const wantList = force || (listDue(cache, provider.id, secret, t) && !recent(`list:${provider.id}`, t));
    const wantMarket = force || (marketDue(cache, t) && !recent('market', t));
    if (!wantList && !wantMarket) return null;
    return notify => run({ provider, secret, apiKey: key.key, t, wantList, wantMarket }, notify);
  }

  async function run(job: { provider: ProviderSpec; secret: string; apiKey: string; t: number; wantList: boolean; wantMarket: boolean }, notify: boolean): Promise<void> {
    const { provider, secret, t } = job;
    const listKey = `list:${provider.id}`;
    const said: string[] = [];
    const signal = controller.signal;
    const [list, market] = await Promise.all([
      job.wantList ? base.listModels({ endpoint: { provider: provider.id }, apiKey: job.apiKey, signal }) : null,
      job.wantMarket ? base.market({ signal }) : null,
    ]);
    if (signal.aborted) return;
    // 存之前重讀一次：另一個視窗可能剛存過別的服務。
    let next = load();
    if (list?.ok) {
      next = withList(next, provider.id, { secret, at: t, models: list.models ?? [] });
      failedAt.delete(listKey);
      problems.list.delete(provider.id);
    } else if (list) {
      const text = TEXT.listFailed(providerName(provider), describeAiError(list.error), TEXT.listFallback(day(next.lists[provider.id]?.at)));
      problems.list.set(provider.id, text);
      failed(listKey, list.error, t);
      said.push(text);
    }
    if (market?.ok) {
      // 牌價日期照這台電腦的日期（套件給的是 UTC），和設定頁寫的那一天一樣（L2 第一輪 6-2）。
      next = withMarket(next, t, { ...market.market, fetchedAt: localDate(t, offset()) });
      failedAt.delete('market');
      problems.market = null;
    } else if (market) {
      const text = TEXT.marketFailed(describeAiError(market.error), TEXT.marketFallback(day(next.market?.at)));
      problems.market = text;
      failed('market', market.error, t);
      said.push(text);
    }
    if (list?.ok || market?.ok) save(next);
    // 清單與價格都讀不到時合成一則提示（使用者 2026-12-16：讀不到要有提示，一次就好）。
    if (notify && said.length) new Notice(TEXT.notice(said.join('')));
  }

  const api: LiveModels = {
    client,
    status(provider) {
      const cache = load();
      return { busy: running !== null, listProblem: problems.list.get(provider) ?? null, marketProblem: problems.market, listDay: day(cache.lists[provider]?.at), marketDay: day(cache.market?.at) };
    },
    listed: provider => listedModels(load(), provider),
    refresh({ force = false, notify = false } = {}) {
      // 正在讀的時候又叫（換了服務、換了金鑰）：讀完再照現在的設定看一次，不丟掉（L2 第一輪 3）。
      if (running) {
        queued = { force: force || (queued?.force ?? false), notify: notify || (queued?.notify ?? false) };
        return running;
      }
      let job: ReturnType<typeof plan>;
      try { job = plan(force); } catch (error) { onError(error); return Promise.resolve(); }
      if (!job) return Promise.resolve();
      running = job(notify).catch(onError).finally(() => {
        running = null;
        const again = queued;
        queued = null;
        for (const listener of listeners) {
          try { listener(); } catch (error) { onError(error); }
        }
        if (again && !controller.signal.aborted) void api.refresh(again);
      });
      for (const listener of listeners) {
        try { listener(); } catch (error) { onError(error); }
      }
      return running;
    },
    subscribe(listener) {
      listeners.add(listener);
      return () => { listeners.delete(listener); };
    },
    stop() { controller.abort(); listeners.clear(); queued = null; },
  };
  return api;
}
