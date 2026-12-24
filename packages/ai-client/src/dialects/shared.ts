// 方言共用的小工具：base64、讀 JSON 欄位、依狀態碼的預設分類。
import type { AiErrorKind } from '../errors.ts';
import type { ModelInfo, Usage } from '../types.ts';
import type { ParsedError } from './types.ts';

export type Json = Record<string, unknown>;

export const isObject = (value: unknown): value is Json => typeof value === 'object' && value !== null && !Array.isArray(value);
export const obj = (value: unknown): Json => (isObject(value) ? value : {});
export const arr = (value: unknown): unknown[] => (Array.isArray(value) ? value : []);
export const str = (value: unknown): string | null => (typeof value === 'string' ? value : null);
/** 停止原因這類代碼：空字串和沒給一樣，後面一塊的空字串不會蓋掉前面的值（L2 第四輪 第 6 項）。 */
export const code = (value: unknown): string | null => (typeof value === 'string' && value !== '' ? value : null);
export const num = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) ? value : null);

export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return undefined;
  }
}

/** 200 的本文卻不是這一家成功回應的形狀（代理的登入頁、相容服務的非標準錯誤）：算 server，不當成空白的成功（L2 R12）。 */
export const badShape = (what: string): { error: ParsedError } => ({
  error: { kind: 'server', message: `unexpected ${what} shape`, providerCode: null },
});

/** 測試連線的模型清單：有東西卻一筆模型都讀不出來（例如包著錯誤物件）不算清單，空的清單算（L2 第二輪 R12）。 */
export function modelList(list: unknown, read: (model: Json) => ModelInfo): ModelInfo[] | null {
  if (!Array.isArray(list)) return null;
  const models = list.map(m => read(obj(m))).filter(m => m.id);
  return list.length > 0 && models.length === 0 ? null : models;
}

export const emptyUsage = (): Usage => ({
  inputTokens: null, cachedInputTokens: null, cacheWriteInputTokens: null, outputTokens: null, reasoningTokens: null,
});

/** 只看狀態碼的分類，各方言先看自己的錯誤代碼，分不出來再用這個。 */
function kindFromStatus(status: number): AiErrorKind {
  if (status === 401) return 'auth';
  if (status === 402) return 'quota';
  if (status === 403) return 'permission';
  if (status === 404) return 'model_not_found';
  if (status === 408) return 'server';
  if (status === 413) return 'input_too_large';
  if (status === 429) return 'rate_limit';
  if (status === 503 || status === 529) return 'overloaded';
  if (status >= 500) return 'server';
  if (status >= 400) return 'invalid_request';
  return 'unknown';
}

/** 照錯誤訊息的字樣補判斷：上下文太長、額度不足。 */
function refineByMessage(kind: AiErrorKind, message: string): AiErrorKind {
  const m = message.toLowerCase();
  if (kind === 'invalid_request' || kind === 'unknown') {
    if (/context length|context window|prompt is too long|too many tokens|maximum context|token count.*exceeds|exceeds the maximum number of tokens|request too large|payload size exceeds|request payload/.test(m)) return 'input_too_large';
    // 使用者自己在 Claude 後台設的花費上限到了，回的是 400 invalid_request_error，只有訊息分得出來
    // （2026-12-24 查：https://platform.claude.com/docs/en/api/rate-limits#setting-your-own-spend-limit）。
    if (/credit balance|insufficient (credits|funds|balance|quota)|billing|reached your specified (workspace )?api usage limits/.test(m)) return 'quota';
  }
  return kind;
}

export function httpError(status: number, message: string, providerCode: string | null): ParsedError {
  return { kind: refineByMessage(kindFromStatus(status), message), message, providerCode };
}

/** 模型清單的建立時間：秒數（OpenAI 系列）或 ISO 時間字串（Anthropic）換成毫秒；讀不懂的不寫。 */
export function createdAt(value: unknown): { created?: number } {
  if (typeof value === 'number' && Number.isFinite(value) && value > 0) return { created: value * 1000 };
  if (typeof value === 'string') {
    const ms = Date.parse(value);
    if (Number.isFinite(ms)) return { created: ms };
  }
  return {};
}
