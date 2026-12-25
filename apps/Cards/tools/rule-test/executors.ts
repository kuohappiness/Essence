// v3 平行製卡統一執行器（plans/lesson-v3-parallel.md §三-4、§七 Step 4）：
// 整合 claude-cli、codex-cli 與 api（嚴格經由 core/connect/index.ts 呼叫 packages/ai-client），
// 並統一照 catalog.json 牌價換算標準化美元費用與控制平行併發度。
import { mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type { Role, StepMessage } from '../../src/core/ai/index.ts';
import { createAiClient, describeAiError, isAiError } from '../../src/core/connect/index.ts';
import type { AiClient, ContentPart, FetchLike, Message, ModelSpec, PriceSpec, ProviderSpec, ReasoningLevel } from '../../src/core/connect/index.ts';
import { claudeAdapter, codexAdapter, type Adapter } from './adapters.ts';
import type { ApiProviderId, RoleConfig, TransportKind } from './profiles.ts';
import { parseStream } from './stream.ts';

export interface TokenBreakdown {
  /** 總輸入 token（含 cacheRead 與 cacheWrite，與 packages/ai-client 一致）。 */
  input: number;
  cacheRead: number;
  cacheWrite: number;
  /** 總計費輸出 token（含推理）。 */
  output: number;
  reasoning: number | null;
}

interface ExecutedStep {
  reply: string;
  ms: number;
  transport: TransportKind;
  provider: string | null;
  model: string;
  resolvedModel: string | null;
  effort: ReasoningLevel;
  tokens: TokenBreakdown;
  /** 執行器自報美元費用（CLI 或 API 回報）；沒有則為 null。 */
  reportedCostUsd: number | null;
  /** 統一照 catalog.json 牌價換算的標準化美元費用；目錄查無該模型則為 null。 */
  catalogCostUsd: number | null;
  week: number | null;
  warnings: string[];
}

export interface ExecutorRequest {
  stepId: string;
  role: Role;
  config: RoleConfig;
  messages: StepMessage[];
  material: { data: Buffer; name: string; pages: number | null } | null;
  cwd: string;
  timeoutMs: number;
  record: (raw: string) => void;
}

export type StepExecutor = (request: ExecutorRequest) => Promise<ExecutedStep>;

export interface StepExecutorDeps {
  claude?: Adapter;
  codex?: Adapter;
  aiClient?: AiClient;
  fetch?: FetchLike;
  env?: Readonly<Record<string, string | undefined>>;
  now?: () => number;
}

const ENV_VARS: Readonly<Record<ApiProviderId, readonly string[]>> = {
  google: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
  anthropic: ['ANTHROPIC_API_KEY'],
  openai: ['OPENAI_API_KEY'],
  openrouter: ['OPENROUTER_API_KEY'],
};

const num = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0;
const roundUsd = (amount: number): number => Math.round(amount * 1e10) / 1e10;

/** 不新增外部套件（守住 D-206 邊界）的輕量 PDF 頁數估計：讀 /Pages 的 /Count，讀不到改數 /Type /Page。 */
export function countPdfPages(pdf: Buffer): number | null {
  if (pdf.length < 5 || pdf.subarray(0, 5).toString('latin1') !== '%PDF-') return null;
  const text = pdf.toString('latin1');
  let maxCount = 0;
  for (const match of text.matchAll(/\/Type\s*\/Pages\b[^]*?\/Count\s+(\d+)/g)) {
    const count = Number(match[1]);
    if (Number.isInteger(count) && count > maxCount) maxCount = count;
  }
  if (maxCount > 0) return maxCount;
  let pages = 0;
  for (const match of text.matchAll(/\/Type\s*\/Page(?![A-Za-z])/g)) {
    if (match[0]) pages++;
  }
  return pages > 0 ? pages : null;
}

/** 依 provider 讀取環境變數裡的 API 金鑰（不落地、不印出金鑰內容）；缺少即清楚報錯。 */
export function apiKeyForProvider(provider: ApiProviderId, env: Readonly<Record<string, string | undefined>> = process.env): string {
  const names = ENV_VARS[provider];
  for (const name of names) {
    const value = env[name]?.trim();
    if (value) return value;
  }
  throw Error(`使用 ${provider} API 需要設定環境變數 ${names.join(' 或 ')}（Profile 不得存放金鑰）`);
}

function findModelSpec(providers: readonly ProviderSpec[], modelId: string): ModelSpec | undefined {
  const all = providers.flatMap(provider => provider.models);
  const exact = all.find(model => model.id === modelId);
  if (exact) return exact;
  // CLI 可能回報含日期尾碼的模型 ID（例如 claude-sonnet-5-5-20261001），取最長前綴。
  return all
    .filter(model => modelId.startsWith(model.id))
    .sort((a, b) => b.id.length - a.id.length)[0];
}

function pickPrice(model: ModelSpec | undefined, day: string): PriceSpec | null {
  let chosen: PriceSpec | null = null;
  for (const price of model?.prices ?? []) {
    if (price.effectiveFrom !== undefined && price.effectiveFrom > day) continue;
    if (!chosen || (price.effectiveFrom ?? '') >= (chosen.effectiveFrom ?? '')) chosen = price;
  }
  return chosen;
}

/** 統一照 packages/ai-client/catalog.json 牌價換算美元費用（對齊 packages/ai-client/src/pricing.ts 口徑）。 */
export function catalogCostUsd(providers: readonly ProviderSpec[], modelId: string, tokens: TokenBreakdown, day: string): number | null {
  const model = findModelSpec(providers, modelId);
  const price = pickPrice(model, day);
  if (!price) return null;
  const lc = price.longContext;
  const overLong = lc !== undefined && tokens.input > lc.aboveInputTokens;
  const scale = overLong && price.input > 0 ? lc.input / price.input : 1;
  const inputRate = overLong ? lc.input : price.input;
  const outputRate = overLong ? lc.output : price.output;
  const cachedRate = overLong ? (lc.cachedInput ?? lc.input) : (price.cachedInput ?? price.input);
  const writeRate = overLong ? (price.cacheWrite ?? price.input) * scale : (price.cacheWrite ?? price.input);
  const plainInput = Math.max(0, tokens.input - tokens.cacheRead - tokens.cacheWrite);
  const usd = (plainInput * inputRate + tokens.cacheRead * cachedRate + tokens.cacheWrite * writeRate + tokens.output * outputRate) / 1e6;
  return roundUsd(usd);
}

/** 把多輪訊息壓成 CLI 單輪提示（v3 各步預設皆為獨立對話，保留擴充性）。 */
function flattenMessages(messages: readonly StepMessage[]): string {
  if (messages.length === 1) return messages[0].text;
  return messages.map(({ role, text }) => `${role === 'user' ? '【使用者】' : '【助理】'}\n${text}`).join('\n\n');
}

/** 有限併發執行器：最多同時執行 concurrency 個任務，維持原順序，且等本批全部收尾才拋出第一個錯誤（確保已完成步驟落地）。 */
export async function runWithConcurrency<T, R>(items: readonly T[], concurrency: number, worker: (item: T, index: number) => Promise<R>): Promise<R[]> {
  const limit = Math.max(1, Math.min(concurrency, items.length || 1));
  const results = new Array<R>(items.length);
  const errors: unknown[] = [];
  let cursor = 0;

  const loop = async (): Promise<void> => {
    for (;;) {
      const index = cursor++;
      if (index >= items.length) return;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        errors.push(error);
      }
    }
  };

  await Promise.all(Array.from({ length: limit }, () => loop()));
  if (errors.length) throw errors[0] instanceof Error ? errors[0] : Error(String(errors[0]));
  return results;
}

/** 建立整合 claude-cli、codex-cli 與 api（core/connect）的統一 StepExecutor。 */
export function createStepExecutor(deps: StepExecutorDeps = {}): StepExecutor {
  let claude: Adapter | null = deps.claude ?? null;
  let codex: Adapter | null = deps.codex ?? null;
  const aiClient: AiClient = deps.aiClient ?? createAiClient({ fetch: deps.fetch });
  const env = deps.env ?? process.env;
  const now = deps.now ?? Date.now;
  const providers = aiClient.providers();

  return async request => {
    const { config, messages, material, cwd, timeoutMs, record, stepId } = request;
    const day = new Date(now()).toISOString().slice(0, 10);

    if (config.transport === 'claude-cli') {
      claude ??= claudeAdapter();
      let rawStdout = '';
      const result = await claude({
        text: flattenMessages(messages),
        pdf: material ? material.data : null,
        resume: null,
        model: config.model,
        effort: config.effort,
        systemPrompt: null,
        cwd,
        timeoutMs,
        record: (stdout, stderr) => {
          rawStdout = stdout;
          record(stdout + (stderr ? `\n--- stderr ---\n${stderr}` : ''));
        },
      });
      if (result.kind !== 'ok') {
        throw Error(`${stepId} 沒有跑完（${result.kind}）：${result.message}；再跑同一個指令從這一步接`);
      }
      const usage = result.usage ?? {};
      const cacheRead = num(usage.cache_read_input_tokens);
      const cacheWrite = num(usage.cache_creation_input_tokens);
      const input = num(usage.input_tokens) + cacheRead + cacheWrite;
      const output = num(usage.output_tokens);
      const tokens: TokenBreakdown = { input, cacheRead, cacheWrite, output, reasoning: null };
      const resolvedModel = result.models[0] ?? null;
      const weekEvent = parseStream(rawStdout).rateLimit;
      return {
        reply: result.reply,
        ms: result.ms,
        transport: 'claude-cli',
        provider: 'anthropic',
        model: config.model,
        resolvedModel,
        effort: config.effort,
        tokens,
        reportedCostUsd: result.costUsd ?? null,
        catalogCostUsd: catalogCostUsd(providers, resolvedModel ?? config.model, tokens, day),
        week: weekEvent?.type === 'seven_day' ? weekEvent.utilization ?? null : null,
        warnings: result.warnings,
      };
    }

    if (config.transport === 'codex-cli') {
      codex ??= codexAdapter();
      let text = flattenMessages(messages);
      if (material) {
        mkdirSync(cwd, { recursive: true });
        const fileName = material.name || 'material.pdf';
        writeFileSync(join(cwd, fileName), material.data);
        text = `教材檔已放在目前工作目錄：${fileName}\n\n${text}`;
      }
      const result = await codex({
        text,
        pdf: null,
        resume: null,
        model: config.model,
        effort: config.effort,
        systemPrompt: null,
        cwd,
        timeoutMs,
        record: (stdout, stderr) => { record(stdout + (stderr ? `\n--- stderr ---\n${stderr}` : '')); },
      });
      if (result.kind !== 'ok') {
        throw Error(`${stepId} 沒有跑完（${result.kind}）：${result.message}；再跑同一個指令從這一步接`);
      }
      const usage = result.usage ?? {};
      const cacheRead = num(usage.cached_input_tokens ?? usage.cache_read_input_tokens);
      const cacheWrite = num(usage.cache_write_input_tokens);
      const input = num(usage.input_tokens) + (usage.input_tokens === undefined ? 0 : 0);
      const output = num(usage.output_tokens);
      const reasoning = typeof usage.reasoning_tokens === 'number' ? usage.reasoning_tokens : null;
      const tokens: TokenBreakdown = { input, cacheRead, cacheWrite, output, reasoning };
      const resolvedModel = result.models[0] ?? null;
      return {
        reply: result.reply,
        ms: result.ms,
        transport: 'codex-cli',
        provider: 'openai',
        model: config.model,
        resolvedModel,
        effort: config.effort,
        tokens,
        reportedCostUsd: result.costUsd ?? null,
        catalogCostUsd: catalogCostUsd(providers, resolvedModel ?? config.model, tokens, day),
        week: null,
        warnings: result.warnings,
      };
    }

    // transport === 'api'：透過 core/connect/index.ts 呼叫 packages/ai-client
    const provider = config.provider;
    if (!provider) throw Error(`${stepId} 的 transport 是 api，但缺少 provider`);
    const apiKey = apiKeyForProvider(provider, env);
    const inputMessages: Message[] = messages.map((msg, i) => {
      if (i === 0 && msg.role === 'user' && material) {
        const parts: ContentPart[] = [
          {
            type: 'file',
            mediaType: 'application/pdf',
            data: new Uint8Array(material.data),
            name: material.name,
            ...material.pages !== null ? { pages: material.pages } : {},
          },
          { type: 'text', text: msg.text },
        ];
        return { role: 'user', content: parts };
      }
      return { role: msg.role, content: msg.text };
    });

    const started = now();
    let result;
    try {
      result = await aiClient.generate({
        endpoint: { provider },
        apiKey,
        model: config.model,
        input: inputMessages,
        reasoning: config.effort,
        timeoutMs,
      });
    } catch (error) {
      const detail = isAiError(error) ? describeAiError(error) : error instanceof Error ? error.message : String(error);
      throw Error(`${stepId} API 呼叫失敗（${provider}/${config.model}）：${detail}；再跑同一個指令從這一步接`);
    }
    const ms = Math.max(0, now() - started);
    const tokens: TokenBreakdown = {
      input: result.usage.inputTokens ?? 0,
      cacheRead: result.usage.cachedInputTokens ?? 0,
      cacheWrite: result.usage.cacheWriteInputTokens ?? 0,
      output: result.usage.outputTokens ?? 0,
      reasoning: result.usage.reasoningTokens ?? null,
    };
    const resolvedModel = result.trace.resolvedModel;
    record(JSON.stringify({ trace: result.trace, usage: result.usage, cost: result.cost, stopReason: result.stopReason }, null, 2) + '\n');
    return {
      reply: result.text,
      ms,
      transport: 'api',
      provider,
      model: config.model,
      resolvedModel,
      effort: config.effort,
      tokens,
      reportedCostUsd: result.cost?.amount ?? null,
      catalogCostUsd: catalogCostUsd(providers, resolvedModel ?? config.model, tokens, day) ?? result.cost?.amount ?? null,
      week: null,
      warnings: result.trace.warnings,
    };
  };
}
