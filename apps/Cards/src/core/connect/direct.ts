// 直接製作（apps/Cards/docs/tasks/ai-direct.md §4～§6）：教材的檢查、組請求、送出前寫給家長看的那一行、這一家的上限、送出，
// 碰到輸出上限時接著要（tasks/ai-direct-continue.md），與每一種結果給家長看的一句話和下一步。不碰 Obsidian：選檔、讀 PDF 頁數、拿金鑰由呼叫端做好交進來。
import { FENCE_OPEN, sha256Hex, stamp } from '../ai/index.ts';
import type { DirectEvidence, SentFile } from '../ai/index.ts';
import { describeAiError, isAiError } from './client.ts';
import type { AiClient, AiErrorKind, GenerateRequest, GenerateResult, InputKind, ProgressEvent, ProviderSpec } from './client.ts';
import { modelOf, providerName, reasoningOf } from './connection.ts';
import type { Connection } from './connection.ts';

/** 家長選的一個教材檔（§5）：照原樣送出，不切頁、不轉檔，內容不存。 */
export interface Material {
  name: string;
  mediaType: MaterialType;
  data: Uint8Array;
  /** PDF 的總頁數；讀不出來（加密、壞檔）是 null。照片不用。 */
  pages: number | null;
  /** 這一份位元組的 SHA-256（快照的 `教材檔`，§7）：選檔時算一次。 */
  sha256: string;
}
export type MaterialType = 'application/pdf' | 'image/jpeg' | 'image/png';

/** 快照與工作記的教材檔（§7 `教材檔`）：照送出的順序，PDF 記頁數、照片記 null；檔名只寫進 vault，不送給服務（F16）。 */
export function sentFiles(materials: readonly Material[]): SentFile[] {
  return materials.map(material => ({ sha256: material.sha256, pages: material.mediaType === 'application/pdf' ? material.pages : null, name: material.name }));
}

/** 一次最多（§5）：一課通常 10～20 頁；也擋住整本送出。 */
const MAX_PDF_PAGES = 30;
const MAX_IMAGES = 10;
/** 一課的輸出量（§3，architecture §6 的用量估計，含推理）：之後照快照裡實際的用量調。 */
const EXPECTED_OUTPUT = { low: 3_000, high: 10_000 };

const TYPES: Record<string, MaterialType> = { pdf: 'application/pdf', jpg: 'image/jpeg', jpeg: 'image/jpeg', png: 'image/png' };
/** 檔名的副檔名對到的種類；不收的是 null（§5：PDF、JPG、PNG）。 */
export function materialType(name: string): MaterialType | null {
  const dot = name.lastIndexOf('.');
  return dot < 0 ? null : TYPES[name.slice(dot + 1).toLowerCase()] ?? null;
}
const isPdf = (material: Material): boolean => material.mediaType === 'application/pdf';

/** 選好的教材能不能送（§5）：不能送時是給家長看的一句話。 */
export function materialProblem(materials: readonly Material[]): string | null {
  if (!materials.length) return '先選這一課的教材檔（PDF 或照片）。';
  const empty = materials.find(material => material.data.length === 0);
  if (empty) return `「${empty.name}」是空的檔，請重新選。`;
  const unread = materials.find(material => isPdf(material) && material.pages === null);
  if (unread) return `「${unread.name}」讀不出頁數（可能加密或壞掉），請改用照片，或改用複製提示。`;
  const pages = materials.reduce((sum, material) => sum + (isPdf(material) ? material.pages ?? 0 : 0), 0);
  if (pages > MAX_PDF_PAGES) return `PDF 一共 ${String(pages)} 頁，一次最多 ${String(MAX_PDF_PAGES)} 頁；請先切出這一課的頁面，或分兩次做。`;
  const images = materials.filter(material => !isPdf(material)).length;
  if (images > MAX_IMAGES) return `照片一次最多 ${String(MAX_IMAGES)} 張，這次選了 ${String(images)} 張；請分兩次做。`;
  return null;
}

/** 這一家、這個模型收不收得下（§4〈送出前〉）：照目錄寫的上限與模型收的輸入，收不下時是給家長看的一句話。目錄沒寫的不擋（送出時套件再查一次）。 */
export function providerProblem(provider: ProviderSpec, model: string, materials: readonly Material[], promptChars: number): string | null {
  const inputs: readonly InputKind[] | undefined = provider.models.find(each => each.id === model)?.inputs ?? provider.defaults?.inputs;
  if (inputs && materials.some(isPdf) && !inputs.includes('pdf')) return '這個模型不收 PDF；請到設定頁換一個模型，或改用照片。';
  if (inputs && materials.some(material => !isPdf(material)) && !inputs.includes('image')) return '這個模型不收照片；請到設定頁換一個模型，或改用 PDF。';
  const limits = provider.limits ?? {};
  const pages = materials.reduce((sum, material) => sum + (isPdf(material) ? material.pages ?? 0 : 0), 0);
  if (limits.maxPdfPages !== undefined && pages > limits.maxPdfPages) return `這一家一次最多 ${String(limits.maxPdfPages)} 頁，請切成小一點的檔。`;
  const bytes = materials.reduce((sum, material) => sum + material.data.length, 0);
  const tooBig = `這一家一次收不下這麼大的檔（最多約 ${megabytes(limits.maxFileBytes ?? limits.maxRequestBytes ?? 0)}），請切成小一點的檔，或把照片拍小一點。`;
  if (limits.maxFileBytes !== undefined && bytes > limits.maxFileBytes) return tooBig;
  // 整個請求本文：檔案轉成 base64 約多三分之一，提示的字最多 3 個位元組（UTF-8）。
  if (limits.maxRequestBytes !== undefined && Math.ceil(bytes / 3) * 4 + promptChars * 3 > limits.maxRequestBytes) return tooBig;
  return null;
}
const megabytes = (bytes: number): string => `${String(Math.floor(bytes / 1_000_000))} MB`;

/**
 * 送出的請求（§4 第 2、3 步）：提示和「複製提示」的完全一樣，教材檔當附件放在提示前面；推理等級照設定，「照服務的預設」不送。
 * 不寫輸出上限：套件照目錄裡這個模型的 maxOutputTokens 送，目錄沒寫的（OpenRouter 自己填的模型）不送、照服務的預設（ai-direct-continue.md）。
 */
export function directRequest(input: {
  connection: Connection; provider: ProviderSpec; apiKey: string; prompt: string; materials: readonly Material[]; signal?: AbortSignal;
}): GenerateRequest {
  // 檔名可能帶孩子的名字，送給服務的一律換成代稱（格式查核 F16）；真正的檔名只寫進 vault 的快照。照片本來就不帶檔名。
  let pdfs = 0;
  const files = input.materials.map(material => isPdf(material)
    ? { type: 'file' as const, mediaType: material.mediaType, data: material.data, name: `material-${++pdfs}.pdf`, ...material.pages === null ? {} : { pages: material.pages } }
    : { type: 'image' as const, mediaType: material.mediaType, data: material.data });
  const reasoning = reasoningOf(input.connection, input.provider);
  return {
    endpoint: { provider: input.provider.id },
    apiKey: input.apiKey,
    model: modelOf(input.connection, input.provider),
    input: [{ role: 'user', content: [...files, { type: 'text', text: input.prompt }] }],
    ...reasoning === 'default' ? {} : { reasoning },
    ...input.signal ? { signal: input.signal } : {},
  };
}

/** 送出前寫在按鈕旁邊的一行（§4〈送出前〉）：會送出什麼、送到哪一家的哪個模型、約多少錢。重送前也寫（照現在的設定，L2 第一輪 R9）。 */
export function sendingLine(client: AiClient, provider: ProviderSpec, request: GenerateRequest, materials: readonly Material[], promptChars: number): string {
  const model = provider.models.find(each => each.id === request.model);
  const what = [...materials.filter(isPdf).map(material => `${material.name}（${String(material.pages ?? 0)} 頁）`), ...photos(materials), `規則與任務段${characters(promptChars)}`];
  let cost: string;
  try {
    const estimate = client.estimate(request, { expectedOutputTokens: EXPECTED_OUTPUT });
    cost = estimate ? `約 US$${dollars(estimate.low)}～${dollars(estimate.high)}（照牌價估計，不含免費額度）` : '不知道這個模型的價格';
  } catch {
    cost = '估不出費用';
  }
  return `會送出：${what.join('、')}；送到 ${providerName(provider)}（${model?.label ?? request.model}），${cost}`;
}
function photos(materials: readonly Material[]): string[] {
  const images = materials.filter(material => !isPdf(material));
  if (images.length === 1) return [images[0].name];
  return images.length ? [`照片 ${String(images.length)} 張`] : [];
}
/** 「約 2 萬字」「1,240 字」。 */
function characters(chars: number): string {
  return chars >= 10_000 ? `約 ${trim((chars / 10_000).toFixed(1))} 萬字` : `約 ${grouped(chars)} 字`;
}
const trim = (text: string): string => text.replace(/\.0$/, '');
/** 「1,240」：核心不用 toLocaleString（照執行環境的語系，ESLint 擋）。 */
const grouped = (n: number): string => String(Math.round(n)).replace(/\B(?=(\d{3})+(?!\d))/g, ',');
/** 美元：一分以上寫到分，不到一分寫一位有效數字（不寫成 0.00）。 */
function dollars(amount: number): string {
  if (amount <= 0) return '0';
  return amount >= 0.01 ? amount.toFixed(2) : amount.toPrecision(1);
}

/** 收完之後畫面最後一行（§4 第 6 步）：實際的用量與費用；服務回報的費用照它寫、不寫「估計」。照存下的證據寫，重開 Obsidian 之後也一樣。 */
export function usageLine(result: Pick<DirectEvidence, 'usage' | 'cost'>): string {
  const { input, output } = result.usage;
  const used = [input === null ? null : `輸入 ${tokens(input)}`, output === null ? null : `輸出 ${tokens(output)}`].filter(each => each !== null);
  const head = used.length ? `這次用了${used.join('、')} token` : '服務沒有回報用量';
  const cost = result.cost ? `，約 US$${result.cost.amount > 0 ? result.cost.amount.toPrecision(2) : '0'}（${result.cost.estimated ? '照牌價估計' : '服務回報'}）` : '';
  return `${head}${cost}`;
}
/** 「1.8 萬」「4 千」「850」：先照千取一位小數，進位到 10 千的寫成萬（9,960 是「1 萬」，不寫「10 千」）。 */
function tokens(n: number): string {
  if (n < 1_000) return String(n);
  const thousands = (n / 1_000).toFixed(1);
  return Number(thousands) < 10 ? `${trim(thousands)} 千` : `${trim((n / 10_000).toFixed(1))} 萬`;
}

/** 套件回報的 token 數：不是非負整數的當成沒回報（存進工作之後要讀得回來，F12）。 */
const tokenCount = (value: number | null): number | null => value !== null && Number.isSafeInteger(value) && value >= 0 ? value : null;

/**
 * 成功那一次的證據（§7）：service 是服務的名稱（providerName，D-244），files 是這一次送出的教材檔，reasoning 是設定頁的推理等級（照服務的預設是 null），now 是收到的當下（取時區）。
 * 收到的時刻用套件的 trace.finishedAt；讀不出來才用 now。收到的整段用 result.text（套件遮過金鑰的整段，不自己累加串流的片段）。
 */
export function evidenceOf(result: GenerateResult, service: string, files: readonly SentFile[], reasoning: string | null, now: { ms: number; offset: number }): DirectEvidence {
  const { trace, usage, cost } = result;
  const finished = Date.parse(trace.finishedAt);
  return {
    service, requestedModel: trace.requestedModel, model: trace.resolvedModel, reasoning, reasoningSent: trace.reasoningSent,
    receivedAt: stamp(Number.isFinite(finished) ? finished : now.ms, now.offset),
    usage: { input: tokenCount(usage.inputTokens), cacheRead: tokenCount(usage.cachedInputTokens), cacheWrite: tokenCount(usage.cacheWriteInputTokens), output: tokenCount(usage.outputTokens), reasoning: tokenCount(usage.reasoningTokens) },
    cost: cost && Number.isFinite(cost.amount) && cost.amount >= 0 ? { amount: cost.amount, estimated: cost.estimated, asOf: cost.estimated ? cost.pricesAsOf : null } : null,
    requestId: trace.requestId, responseId: trace.responseId,
    files: files.map(file => ({ ...file })), text: result.text, sha256: sha256Hex(result.text),
  };
}

/**
 * 送不成的一種情況（§6 的表）：kind 是套件的錯誤種類或停止原因；afterResponse 是服務已經回了成功的狀態碼才斷（可能已經計費），重送要先問。
 * settings：下一步要到設定頁。
 */
export interface DirectFailure {
  /** seam：接著要的那一段從前面重寫了，接不起來（ai-direct-continue.md 第 3 點）。 */
  kind: AiErrorKind | 'length' | 'content_filter' | 'refusal' | 'other' | 'empty' | 'seam';
  text: string;
  next: string;
  afterResponse: boolean;
  settings: boolean;
}

const SETTINGS_NEXT = '到設定頁的「AI 連線」重貼金鑰，按「測試連線」。';
/** §6 的表：每一種一句話與下一步。沒列到的種類照「其他」。 */
const FAILURES: Partial<Record<DirectFailure['kind'], { text: string; next: string; settings?: boolean }>> = {
  auth: { text: '金鑰不對，或這把金鑰不能用這個模型。', next: SETTINGS_NEXT, settings: true },
  permission: { text: '金鑰不對，或這把金鑰不能用這個模型。', next: SETTINGS_NEXT, settings: true },
  quota: { text: '這一家的額度或餘額用完了。', next: '到那一家儲值，或調高自己設的花費上限；也可以改用複製貼上。' },
  rate_limit: { text: '一下子送太多次，AI 那邊請你等一下。', next: '等幾分鐘再送。' },
  network: { text: '連不上，請確認網路。', next: '確認網路之後重送。' },
  // 整體逾時（30 分鐘）與先回標頭的服務等不到標頭（約 2 分鐘）都是 timeout，不寫死分鐘數（L2 第一輪 R6）。
  timeout: { text: '等太久還沒收完。', next: '重送，或到設定頁換一個模型。' },
  input_too_large: { text: '這份教材太大，這一家一次收不下。', next: '切成小一點的檔再送。' },
  unsupported_input: { text: '這個模型不收這種教材。', next: '到設定頁換一個模型，或改用另一種檔（PDF 或照片）。', settings: true },
  model_not_found: { text: '找不到設定的模型。', next: '到設定頁換模型，按「測試連線」。', settings: true },
  content_blocked: { text: 'AI 拒絕回答這份教材。', next: '到設定頁換一個模型，或改用複製貼上。' },
  // 截斷（停止原因 length）分兩種，由 sendDirect 照接著要的結果挑（ai-direct-continue.md）：還沒寫出一行就到上限、接著要到上限還沒寫完。
  length: { text: 'AI 還沒寫出內容，就用完了一次回覆的上限（多半是想太久）。', next: '到設定頁把推理等級調低一級再送，或切成小一點的檔。', settings: true },
  content_filter: { text: 'AI 拒絕回答這份教材。', next: '到設定頁換一個模型，或改用複製貼上。' },
  refusal: { text: 'AI 拒絕回答這份教材。', next: '到設定頁換一個模型，或改用複製貼上。' },
  other: { text: 'AI 沒有正常回完。', next: '重送，或改用複製貼上。' },
  seam: { text: 'AI 接著寫的時候從前面重寫了，接不起來。', next: '重送一次，或改用複製貼上。' },
  empty: { text: 'AI 回了空的內容。', next: '重送，或到設定頁換一個模型。' },
  cancelled: { text: '已取消；如果 AI 已經開始做，這一次可能仍會計費。', next: '' },
};
const AFTER_RESPONSE = { text: '收到一部分就斷了；這一次可能已經計費。', next: '要重送嗎？重送會再計費一次。' };

/** 套件丟的錯換成 §6 的一句話。 */
function failureOf(error: unknown): DirectFailure {
  if (!isAiError(error)) return { kind: 'unknown', text: '出了沒預料到的錯。', next: '重送；一直這樣，請改用複製貼上，並回報給開發者。', afterResponse: false, settings: false };
  if (error.afterResponse && error.kind !== 'cancelled' && error.kind !== 'content_blocked') return { kind: error.kind, ...AFTER_RESPONSE, afterResponse: true, settings: false };
  if (error.kind === 'overloaded' || error.kind === 'server') {
    return { kind: error.kind, text: `AI 那邊太忙或出錯，送了 ${String(error.attempts)} 次都沒成功。`, next: '等幾分鐘再送，或到設定頁換一個模型。', afterResponse: false, settings: false };
  }
  if (error.kind === 'invalid_request') return { kind: error.kind, text: `設定有問題：${describeAiError(error)}`, next: '到設定頁換模型，按「測試連線」。', afterResponse: false, settings: true };
  const known = FAILURES[error.kind];
  // 取消與「完全沒有輸出就被擋」照自己的一句話；拿到回應之後才發生的照樣標 afterResponse：可能已經計費，重送寫會再計費（L2 第二輪 S4）。
  if (known) return { kind: error.kind, text: known.text, next: known.next, afterResponse: error.afterResponse, settings: known.settings ?? false };
  return { kind: error.kind, text: `出了沒預料到的錯：${describeAiError(error)}`, next: '重送；一直這樣，請改用複製貼上，並回報給開發者。', afterResponse: false, settings: false };
}

/** 收到了，但沒有正常結束（§6 的表：截斷、被擋、拒答）；正常結束是 null。服務已經回完了，所以都可能已經計費，重送的按鈕要寫出來（L2 第一輪 R6）。 */
function stopFailure(result: Pick<GenerateResult, 'stopReason' | 'text'>): DirectFailure | null {
  const kind = result.stopReason === 'end' ? (result.text.trim() ? null : 'empty') : result.stopReason;
  if (kind === null) return null;
  const known = FAILURES[kind] ?? FAILURES.other!;
  return { kind, text: known.text, next: known.next, afterResponse: true, settings: known.settings ?? false };
}

/**
 * 碰到上限沒接完的三種（FAILURES.length 是第一種）：第一段還沒寫出內容；接著要的那一段沒寫出新的內容（多半也是想太久）；
 * 接著要了 MAX_CONTINUATIONS 次還沒寫完。
 */
function cutFailure(failure: DirectFailure, parts: number, progressed: boolean): DirectFailure {
  if (progressed) return { ...failure, text: `回答太長，接著要了 ${String(MAX_CONTINUATIONS)} 次還是沒寫完。`, next: '切成小一點的檔再送。', settings: false };
  return parts === 1 ? failure : { ...failure, text: 'AI 接著寫的那一段還沒寫出新的內容，就又用完了一次回覆的上限（多半是想太久）。' };
}

/** 送出中的進度：套件的事件，加上碰到輸出上限、程式自動接著要的第幾段（part 從 2 算，ai-direct-continue.md）。 */
export type DirectProgress = ProgressEvent | { type: 'continuing'; part: number };

/**
 * 碰到輸出上限時最多再接著要幾次（ai-direct-continue.md）：上限照目錄之後，現行規則的一課一次就交得完；
 * 接了兩次還沒寫完，多半是教材太大或 AI 停不下來，再接下去只是多花錢，照截斷處理。
 */
const MAX_CONTINUATIONS = 2;
/**
 * 程式碼區塊的開頭（提示要整段放進一個 ````markdown 的程式碼區塊）：和檢查拿掉外框的認法同一個（core/ai 的 FENCE_OPEN，L2 第一輪 R8）。
 * 一行先拿掉行尾的空白與 \r 再比：服務回 CRLF 換行時也認得出來（L2 第一輪 R5）。
 */
const fenceLine = (line: string): RegExpExecArray | null => FENCE_OPEN.exec(line.trimEnd());
/** 一定是開頭的那一種（帶 markdown）：結尾不能帶說明文字，所以不會把關掉程式碼區塊的那一行當成它。 */
const FENCE_OPENER = /^ {0,3}(`{3,}|~{3,})[ \t]*(?:markdown|md)$/i;
/**
 * 接著要的那一段又開了一次外層的程式碼區塊：上一段沒有外層的，帶 markdown 的開頭都算；有外層的，要同一種符號、至少一樣長。
 * 比外層短、或換了一種符號的是卡的內容裡的程式碼區塊（在教 Markdown），照留：拿掉開頭會留下沒配對的結尾，後面的卡跟著被吞掉（PR #129 審查 P1）。
 */
function reopensOuter(outer: string | undefined, line: string): boolean {
  const fence = FENCE_OPENER.exec(line.trimEnd())?.[1];
  if (fence === undefined) return false;
  return outer === undefined || (fence[0] === outer[0] && fence.length >= outer.length);
}

/** 收到的文字裡確定完整的部分：最後一個換行以前（含換行）。最後一行可能只寫了一半，拿掉，讓 AI 從那一行重寫。 */
const completeLines = (text: string): string => text.slice(0, text.lastIndexOf('\n') + 1);
/** 值不值得接著要：這一段新寫的完整的部分除了程式碼區塊的開頭還有字。只想、還沒寫出一行的，接著要和重送一樣，多半又是想到上限。 */
const written = (kept: string): boolean => kept.split('\n').some(line => line.trim() !== '' && !fenceLine(line));

/** 接著要時跟在收到的那一段後面的一句（給 AI 看）：從哪一行接、不要重寫、程式碼區塊不要再開。 */
function continuePrompt(kept: string): string {
  const lines = kept.split('\n').filter(line => line.trim() !== '').map(line => line.trimEnd());
  const fence = fenceLine(lines[0] ?? '')?.[1];
  return [
    '上一則回覆寫到一半，碰到一次回覆的長度上限被切斷了；最後一行如果只寫了一半，已經拿掉。請接著寫完：',
    '- 從上一則最後一行的下一行開始寫；寫過的行一行都不要重寫，也不要寫開場白或說明。',
    fence
      ? `- 上一則已經開了程式碼區塊，這一則不要再開；照原本的要求寫完，最後單獨一行寫 \`<<<完>>>\`，下一行寫 ${fence} 關掉程式碼區塊。`
      : '- 照原本的要求寫完，最後單獨一行寫 `<<<完>>>`。',
    '- 上一則最後一行是：',
    '',
    lines.at(-1) ?? '',
  ].join('\n');
}

/** 有字的行（拿掉行尾的空白與 \r，不算程式碼區塊的開頭與結尾）。 */
const contentLines = (lines: readonly string[]): string[] => lines.map(line => line.trimEnd()).filter(line => line.trim() !== '' && !fenceLine(line));

/**
 * AI 沒照接著寫的那一句做、從頭重寫了，又和收到的寫得不一樣（一字不差的已經拿掉）：開頭那一行就是整份回覆的第一行
 * （篇名、<<<全貌>>> 這一類，多半只出現一次；會在後面再出現的，例如英文兩篇各有備註、第一個寫在篇名前面，接縫剛好落在那一行時
 * 照規矩接的也會被擋下，機率極低，記成已知的限制，L2 第三輪 R12）。從中間某一張卡重寫的認不出來：比「連幾行都寫過」的做法會擋到照規矩接的
 * （每張卡都有的出處、依據、錨點分行寫時，接縫後面的幾行本來就和前一張相同；L2 第二輪 R9），所以只認這一種。
 */
function restarted(kept: string, rest: readonly string[]): boolean {
  const first = contentLines(kept.split('\n'))[0];
  return first !== undefined && contentLines(rest)[0] === first;
}

/**
 * 接上接著要的那一段：AI 又開了一次外層的程式碼區塊（reopensOuter，前面最多兩行開場白）就拿掉到那一行；開頭重寫了上一段最後幾行（多少行都比，要有字，只有空行不算）也拿掉。
 * 拿掉之後還是從頭重寫的（restarted）接不起來，交回 null（使用者 2026-11-28 選擋下，L2 第一輪 R1）；其他照原樣接在後面，交給原本的檢查。
 */
function joinParts(kept: string, next: string): string | null {
  let lines = next.split('\n');
  const outer = fenceLine(kept.split('\n').find(line => line.trim() !== '') ?? '')?.[1];
  const opener = lines.findIndex(line => reopensOuter(outer, line));
  if (opener >= 0 && lines.slice(0, opener).filter(line => line.trim() !== '').length <= 2) lines = lines.slice(opener + 1);
  const before = kept.split('\n').slice(0, -1);
  // 上一段最後 k 行和這一段開頭 k 行逐行相同（而且有字）：由長到短找，找到第一個就拿掉。
  const repeats = (k: number): boolean => {
    let wrote = false;
    for (let at = 0; at < k; at++) {
      const line = before[before.length - k + at];
      if (line.trimEnd() !== lines[at].trimEnd()) return false;
      if (line.trim() !== '') wrote = true;
    }
    return wrote;
  };
  for (let k = Math.min(before.length, lines.length); k > 0; k--) {
    if (repeats(k)) { lines = lines.slice(k); break; }
  }
  return restarted(kept, lines) ? null : kept + lines.join('\n');
}

type Usage = GenerateResult['usage'];
/** 每一段都有才加總；有一段沒回報就是不知道（不寫，免得寫少了）。 */
function total(parts: readonly GenerateResult[], pick: (usage: Usage) => number | null): number | null {
  let sum = 0;
  for (const part of parts) {
    const value = pick(part.usage);
    if (value === null) return null;
    sum += value;
  }
  return sum;
}
/** 每一段的編號照順序，空一格接起來；都沒有是 null。 */
function joined(values: readonly (string | null)[]): string | null {
  const present = values.filter((value): value is string => value !== null);
  return present.length ? present.join(' ') : null;
}

/**
 * 接好的那一份（快照與工作的證據照它寫，syntax.md §6）：文字是接好的整段；用量與費用是每一段加起來；請求編號、回應編號照順序寫每一段的；
 * 模型相同只寫一次；收到的時刻、停止原因照最後一段。只有一段時原樣交回。
 */
function mergeParts(parts: readonly GenerateResult[], text: string): GenerateResult {
  const last = parts[parts.length - 1];
  if (parts.length === 1) return last;
  const costs = parts.map(part => part.cost);
  const known = costs.every(cost => cost !== null) ? costs.filter(cost => cost !== null) : null;
  return {
    text, stopReason: last.stopReason,
    usage: {
      inputTokens: total(parts, usage => usage.inputTokens), cachedInputTokens: total(parts, usage => usage.cachedInputTokens),
      cacheWriteInputTokens: total(parts, usage => usage.cacheWriteInputTokens), outputTokens: total(parts, usage => usage.outputTokens),
      reasoningTokens: total(parts, usage => usage.reasoningTokens),
    },
    cost: known && {
      amount: known.reduce((sum, cost) => sum + cost.amount, 0), currency: 'USD',
      estimated: known.some(cost => cost.estimated), pricesAsOf: known.find(cost => cost.estimated)?.pricesAsOf ?? null,
    },
    message: { role: 'assistant', content: [{ type: 'text', text }] },
    trace: {
      ...last.trace, startedAt: parts[0].trace.startedAt,
      resolvedModel: joined([...new Set(parts.map(part => part.trace.resolvedModel))]),
      requestId: joined(parts.map(part => part.trace.requestId)), responseId: joined(parts.map(part => part.trace.responseId)),
      attempts: parts.flatMap(part => part.trace.attempts), warnings: parts.flatMap(part => part.trace.warnings),
    },
  };
}

/**
 * 送出：成功是收到的整段；不成功是 §6 的一句話，error 是套件丟的錯（給錯誤紀錄，§8），result 是收到了但沒有正常結束的那一份
 * （接著要的那一次丟錯時是前面已經收到的幾段，和 error 同時有），partial 是已經收到的文字（沒有是 null）。
 * 碰到輸出上限（停止原因 length）而且已經寫出完整的行，就用同一份請求接著要（同一份提示與教材，加上收到的那一段與 continuePrompt），
 * 最多再要 MAX_CONTINUATIONS 次；接好的整段當成收到的回覆，交給呼叫端照原本的檢查（ai-direct-continue.md）。
 * 接著要的那一次送不成時，前面的已經收到、已經計費，一律標 afterResponse。onProgress 收到的字數接著前面的算。
 */
export async function sendDirect(client: AiClient, request: GenerateRequest, onProgress?: (event: DirectProgress) => void): Promise<
  | { ok: true; result: GenerateResult }
  | { ok: false; failure: DirectFailure; error: unknown; result: GenerateResult | null; partial: string | null }
> {
  const parts: GenerateResult[] = [];
  let kept = '';
  for (;;) {
    const offset = kept.length;
    const input = parts.length ? [...request.input, { role: 'assistant' as const, content: kept }, { role: 'user' as const, content: continuePrompt(kept) }] : request.input;
    const progress = onProgress && ((event: ProgressEvent): void => { onProgress(event.type === 'text' ? { ...event, totalChars: offset + event.totalChars } : event); });
    let result: GenerateResult;
    try {
      result = await client.generate({ ...request, input, ...progress ? { onProgress: progress } : {} });
    } catch (error) {
      const failure = failureOf(error);
      const partial = isAiError(error) ? error.partialText : null;
      if (!parts.length) return { ok: false, failure, error, result: null, partial };
      // result 是前面已經收到的幾段（錯誤紀錄連它們的送出次數與編號一起寫，L2 第一輪 R3），不是可以存草稿的回覆。
      return { ok: false, failure: { ...failure, afterResponse: true }, error, result: mergeParts(parts, kept), partial: partial === null ? kept : joinParts(kept, partial) ?? kept };
    }
    parts.push(result);
    const text = parts.length === 1 ? result.text : joinParts(kept, result.text);
    if (text === null) return { ok: false, failure: { kind: 'seam', ...FAILURES.seam!, afterResponse: true, settings: false }, error: null, result: mergeParts(parts, kept), partial: kept };
    const next = completeLines(text);
    // 這一段有沒有寫出新的完整的行（接著要的那一段只看它自己接上去的部分）：沒有的話再要一次多半又是想到上限，多花一段的錢（L2 第一輪 R2）。
    const progressed = written(next.slice(kept.length));
    const more = result.stopReason === 'length' && progressed;
    if (more && parts.length <= MAX_CONTINUATIONS) {
      kept = next;
      onProgress?.({ type: 'continuing', part: parts.length + 1 });
      continue;
    }
    const whole = mergeParts(parts, text);
    const failure = stopFailure(whole);
    if (!failure) return { ok: true, result: whole };
    return { ok: false, failure: failure.kind === 'length' ? cutFailure(failure, parts.length, progressed) : failure, error: null, result: whole, partial: whole.text || null };
  }
}

const messageOf = (error: unknown): string => error instanceof Error ? error.message : String(error);

/** 錯誤紀錄那一行的 AI 欄（§8，syntax.md §9）：服務名稱（D-244）、要求的模型、最後一次的 HTTP 狀態碼、請求編號、送了幾次。 */
export interface DirectLog { msg: string; service: string; model: string; status: number | null; requestId: string | null; attempts: number }

/** 錯誤紀錄裡服務給的字串最多幾個字（模型名稱、請求編號）：一行有 2,000 bytes 的上限，太長的整行會被丟掉。 */
const LOG_CHARS = 200;
const short = (text: string): string => Array.from(text).slice(0, LOG_CHARS).join('');

/**
 * 送不成時寫進錯誤紀錄的一行（§8）：msg 是種類加套件的訊息（停止原因的寫停止原因）。套件的訊息已經遮過金鑰，這裡再遮一次；
 * 不寫提示、教材的內容與檔名（檔名可能帶孩子的名字，格式查核 F16）。
 */
export function failureLog(failure: DirectFailure, error: unknown, result: GenerateResult | null, request: Pick<GenerateRequest, 'model' | 'apiKey'>, service: string): DirectLog {
  const ai = isAiError(error) ? error : null;
  // 丟了錯就寫那個錯（接著要的那一次丟的不是套件的錯時也是，L2 第二輪 R11）；沒有錯、收到了沒正常結束的寫停止原因。
  const thrown = error !== null && error !== undefined;
  const detail = ai ? ai.message : thrown || !result ? messageOf(error) : `stop ${result.stopReason}`;
  const key = request.apiKey ?? '';
  const msg = `${failure.kind}: ${key.length >= 8 ? detail.split(key).join('[金鑰]') : detail}`;
  const last = result?.trace.attempts.at(-1);
  // 套件丟錯又有 result：接著要的那一次丟錯，前面的段已經收到、已經計費，送出次數與請求編號連它們一起寫（L2 第一輪 R3）。
  const requestId = ai ? joined([result?.trace.requestId ?? null, ai.requestId]) : result?.trace.requestId ?? null;
  return {
    msg, service, model: short(request.model),
    status: ai ? ai.status : thrown ? null : last?.status ?? null,
    requestId: requestId === null ? null : short(requestId),
    attempts: (result?.trace.attempts.length ?? 0) + (ai ? ai.attempts : thrown || !result ? 1 : 0),
  };
}
