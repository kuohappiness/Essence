// v3 平行製卡路由表與 Profile 載入器（plans/lesson-v3-parallel.md §五、§六）：
// 嚴格不含任何 API 金鑰（金鑰只由執行器讀環境變數）；內建多組實驗 Profile，也支援讀取外部 JSON。
import { existsSync, readFileSync } from 'node:fs';
import type { Role } from '../../src/core/ai/index.ts';
import type { ReasoningLevel } from '../../src/core/connect/index.ts';

export type StrategyName = 'staged' | 'direct';
export type TransportKind = 'claude-cli' | 'codex-cli' | 'api';
export type ApiProviderId = 'google' | 'anthropic' | 'openai' | 'openrouter';

export interface RoleConfig {
  transport: TransportKind;
  /** transport === 'api' 時必填。 */
  provider?: ApiProviderId;
  model: string;
  effort: ReasoningLevel;
}

export interface LessonProfile {
  name: string;
  strategy: StrategyName;
  skipIngest: boolean;
  concurrency: number;
  roles: Record<Role, RoleConfig>;
}

const ROLES: readonly Role[] = ['ingest', 'core', 'counter', 'bulk'];
const STRATEGIES: readonly StrategyName[] = ['staged', 'direct'];
const TRANSPORTS: readonly TransportKind[] = ['claude-cli', 'codex-cli', 'api'];
const PROVIDERS: readonly ApiProviderId[] = ['google', 'anthropic', 'openai', 'openrouter'];
const EFFORTS: readonly ReasoningLevel[] = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const FORBIDDEN_SECRET_KEYS = /^(?:api[_-]?key|secret|token|password|auth[_-]?header|key)$/i;

export const DEFAULT_PROFILE = 'claude-economy';

export const BUILTIN_PROFILES: Readonly<Record<string, LessonProfile>> = {
  'claude-economy': {
    name: 'claude-economy',
    strategy: 'staged',
    skipIngest: false,
    concurrency: 3,
    roles: {
      ingest: { transport: 'claude-cli', model: 'claude-haiku-5-5', effort: 'medium' },
      core: { transport: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'medium' },
      counter: { transport: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'medium' },
      bulk: { transport: 'claude-cli', model: 'claude-haiku-5-5', effort: 'high' },
    },
  },
  'claude-core-high': {
    name: 'claude-core-high',
    strategy: 'staged',
    skipIngest: false,
    concurrency: 3,
    roles: {
      ingest: { transport: 'claude-cli', model: 'claude-haiku-5-5', effort: 'medium' },
      core: { transport: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'high' },
      counter: { transport: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'high' },
      bulk: { transport: 'claude-cli', model: 'claude-haiku-5-5', effort: 'high' },
    },
  },
  'claude-x-codex': {
    name: 'claude-x-codex',
    strategy: 'staged',
    skipIngest: false,
    concurrency: 3,
    roles: {
      ingest: { transport: 'claude-cli', model: 'claude-haiku-5-5', effort: 'medium' },
      core: { transport: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'medium' },
      counter: { transport: 'codex-cli', model: 'gpt-6.2-sol', effort: 'high' },
      bulk: { transport: 'claude-cli', model: 'claude-haiku-5-5', effort: 'high' },
    },
  },
  'claude-balanced': {
    name: 'claude-balanced',
    strategy: 'staged',
    skipIngest: false,
    concurrency: 3,
    roles: {
      ingest: { transport: 'claude-cli', model: 'claude-haiku-5-5', effort: 'medium' },
      core: { transport: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'high' },
      counter: { transport: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'high' },
      bulk: { transport: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'low' },
    },
  },
  'gemini-staged': {
    name: 'gemini-staged',
    strategy: 'staged',
    skipIngest: false,
    concurrency: 3,
    roles: {
      ingest: { transport: 'api', provider: 'google', model: 'gemini-3.5-flash-lite', effort: 'medium' },
      core: { transport: 'api', provider: 'google', model: 'gemini-3.8-flash', effort: 'high' },
      counter: { transport: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'high' },
      bulk: { transport: 'api', provider: 'google', model: 'gemini-3.8-flash', effort: 'medium' },
    },
  },
  'gemini-direct': {
    name: 'gemini-direct',
    strategy: 'direct',
    skipIngest: true,
    concurrency: 2,
    roles: {
      ingest: { transport: 'api', provider: 'google', model: 'gemini-3.5-flash-lite', effort: 'low' },
      core: { transport: 'api', provider: 'google', model: 'gemini-3.8-flash', effort: 'high' },
      counter: { transport: 'claude-cli', model: 'claude-sonnet-5-5', effort: 'high' },
      bulk: { transport: 'api', provider: 'google', model: 'gemini-3.8-flash', effort: 'medium' },
    },
  },
};

function assertNoSecretFields(value: unknown, path: string): void {
  if (!value || typeof value !== 'object') return;
  if (Array.isArray(value)) {
    value.forEach((item, i) => { assertNoSecretFields(item, `${path}[${String(i)}]`); });
    return;
  }
  for (const [key, nested] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_SECRET_KEYS.test(key)) {
      throw Error(`Profile 不得包含金鑰欄位「${path ? `${path}.${key}` : key}」：API 金鑰請改用環境變數`);
    }
    assertNoSecretFields(nested, path ? `${path}.${key}` : key);
  }
}

function validateRole(role: Role, raw: unknown, source: string): RoleConfig {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    throw Error(`${source} 缺少角色設定：roles.${role}`);
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.transport !== 'string' || !TRANSPORTS.includes(obj.transport as TransportKind)) {
    throw Error(`${source} 的 roles.${role}.transport 無效（只能是 ${TRANSPORTS.join('、')}）`);
  }
  const transport = obj.transport as TransportKind;
  let provider: ApiProviderId | undefined;
  if (transport === 'api') {
    if (typeof obj.provider !== 'string' || !PROVIDERS.includes(obj.provider as ApiProviderId)) {
      throw Error(`${source} 的 roles.${role}.provider 無效（transport 為 api 時必須是 ${PROVIDERS.join('、')}）`);
    }
    provider = obj.provider as ApiProviderId;
  }
  if (typeof obj.model !== 'string' || !obj.model.trim()) {
    throw Error(`${source} 的 roles.${role}.model 必須是非空字串`);
  }
  if (typeof obj.effort !== 'string' || !EFFORTS.includes(obj.effort as ReasoningLevel)) {
    throw Error(`${source} 的 roles.${role}.effort 無效（只能是 ${EFFORTS.join('、')}）`);
  }
  return { transport, ...provider ? { provider } : {}, model: obj.model.trim(), effort: obj.effort as ReasoningLevel };
}

/** 驗證並正規化外部或自建 Profile 物件（拒絕任何內嵌金鑰欄位）。 */
export function validateProfile(raw: unknown, source = 'Profile'): LessonProfile {
  assertNoSecretFields(raw, '');
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw Error(`${source} 必須是 JSON 物件`);
  const obj = raw as Record<string, unknown>;
  if (typeof obj.name !== 'string' || !obj.name.trim()) throw Error(`${source} 缺少有效的 name`);
  const strategy = obj.strategy === undefined ? 'staged' : obj.strategy;
  if (typeof strategy !== 'string' || !STRATEGIES.includes(strategy as StrategyName)) {
    throw Error(`${source} 的 strategy 無效（只能是 ${STRATEGIES.join('、')}）`);
  }
  const skipIngest = obj.skipIngest === undefined ? false : obj.skipIngest;
  if (typeof skipIngest !== 'boolean') throw Error(`${source} 的 skipIngest 必須是布林值`);
  const concurrency = obj.concurrency === undefined ? 3 : obj.concurrency;
  if (typeof concurrency !== 'number' || !Number.isInteger(concurrency) || concurrency < 1 || concurrency > 10) {
    throw Error(`${source} 的 concurrency 必須是 1～10 的整數`);
  }
  if (!obj.roles || typeof obj.roles !== 'object' || Array.isArray(obj.roles)) {
    throw Error(`${source} 缺少 roles 設定`);
  }
  const rawRoles = obj.roles as Record<string, unknown>;
  const roles = {} as Record<Role, RoleConfig>;
  for (const role of ROLES) roles[role] = validateRole(role, rawRoles[role], source);
  return { name: obj.name.trim(), strategy: strategy as StrategyName, skipIngest, concurrency, roles };
}

/** 載入內建 Profile 或外部 JSON Profile，並套用可選的策略覆寫。 */
export function loadProfile(spec?: string | LessonProfile, strategyOverride?: StrategyName): LessonProfile {
  let profile: LessonProfile;
  if (spec && typeof spec === 'object') {
    profile = validateProfile(spec, spec.name || 'Profile');
  } else {
    const key = spec?.trim() || DEFAULT_PROFILE;
    if (Object.hasOwn(BUILTIN_PROFILES, key)) {
      profile = structuredClone(BUILTIN_PROFILES[key]);
    } else if (existsSync(key)) {
      let parsed: unknown;
      try { parsed = JSON.parse(readFileSync(key, 'utf8')); } catch (error) {
        throw Error(`讀不懂 Profile JSON（${key}）：${error instanceof Error ? error.message : String(error)}`);
      }
      profile = validateProfile(parsed, key);
    } else {
      throw Error(`找不到 Profile「${key}」（內建：${Object.keys(BUILTIN_PROFILES).join('、')}；或提供存在的 JSON 檔路徑）`);
    }
  }
  if (strategyOverride !== undefined) {
    if (!STRATEGIES.includes(strategyOverride)) throw Error(`認不得的策略「${String(strategyOverride)}」（只能是 ${STRATEGIES.join('、')}）`);
    profile = { ...profile, strategy: strategyOverride };
  }
  return profile;
}
