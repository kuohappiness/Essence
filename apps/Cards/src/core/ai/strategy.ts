import type { NotesPiece } from './notes-draft.ts';

// 可替換／可摺疊製卡策略的純函式契約（plans/lesson-v3-parallel.md §三-2）：
// 核心模組只出現抽象能力角色，不寫死模型 ID、廠商名或步驟列舉。

export type Role = 'ingest' | 'core' | 'counter' | 'bulk';

export interface StepMessage {
  role: 'user' | 'assistant';
  text: string;
}

export interface StepTask {
  /** 策略內唯一鍵，用來存回覆與斷點續接（不再寫死全系統共用的 LessonStep 列舉）。 */
  id: string;
  /** 給人看的步驟名稱（UI 與紀錄直接讀，不再另外維護 STEP_NAMES）。 */
  label: string;
  /** 抽象能力角色，核心程式不出現任何模型 ID。 */
  role: Role;
  messages: StepMessage[];
  /** 是否附原始教材（PDF／照片）。 */
  attachMaterial: boolean;
  /** 失敗或略過時是否仍可繼續。 */
  optional: boolean;
}

export interface StrategyOptions {
  /** 強制跳過視覺轉錄（例如純文字輸入、≤10 頁短圖檔，或執行配置指定跳過）。 */
  skipIngest?: boolean;
  /** 原始教材總頁數（由呼叫端算好，純文字為 null）。 */
  materialPages?: number | null;
  /** 若來源已是純文字／轉錄稿，直接傳入；有值時自動跳過 ingest。 */
  sourceText?: string | null;
}

/** 策略步驟回覆表：鍵是 StepTask.id；null 表示 optional 步驟失敗或略過。 */
export type StrategyReplies = Readonly<Record<string, string | null | undefined>>;

export type StrategyNext =
  | { kind: 'run'; tasks: StepTask[] }
  | { kind: 'done'; pieces: NotesPiece[]; checklist: string; notices: string[] }
  | { kind: 'unread'; stepId: string; message: string };
