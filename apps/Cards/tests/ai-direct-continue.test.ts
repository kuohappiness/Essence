// 直接製作的輸出上限與接著要（apps/Cards/docs/tasks/ai-direct-continue.md）：上限照套件目錄的模型；碰到上限（停止原因 length）
// 自動接著要、接好的整段照原本的檢查。假的 fetch，不連網。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mockFetch, sse } from '../../../packages/ai-client/src/testing.ts';
import type { MockReply } from '../../../packages/ai-client/src/testing.ts';
import { cardsClient, directRequest, evidenceOf, failureLog, readConnection, sendDirect } from '../src/core/connect/index.ts';
import type { DirectProgress, Material, ProviderSpec } from '../src/core/connect/index.ts';
import { form, lesson, load, ok, propsOf, reply } from './helpers/ai-direct.ts';
import { DECK as DEEPEN_DECK, lesson as deepenLesson, load as loadDeepen, propsOf as deepenProps, REPLY as DEEPEN_REPLY } from './helpers/deepen-direct.ts';

const FAKE_KEY = 'AIzaSy-cards-direct-continue-4444';
const providers = cardsClient().providers();
const provider = (id: string): ProviderSpec => { const found = providers.find(p => p.id === id); assert.ok(found, id); return found; };
const pdf: Material = { name: '英文 L3.pdf', mediaType: 'application/pdf', data: new Uint8Array(10).fill(1), pages: 3, sha256: 'a'.repeat(64) };
const google = readConnection({ provider: 'google', models: { google: 'gemini-3.8-flash' }, reasoning: 'default', secrets: { google: 'my-key' } }, providers);

/** 一段 Gemini 的串流：text 分成兩塊送（測進度），finishReason 是 STOP 或 MAX_TOKENS。 */
const gemini = (text: string, finishReason: string, responseId = 'gem-1', usage: { promptTokenCount: number; candidatesTokenCount: number; cachedContentTokenCount?: number } = { promptTokenCount: 18_000, candidatesTokenCount: 4_000 }): MockReply => ({
  status: 200, headers: { 'content-type': 'text/event-stream' },
  chunks: [sse([
    { data: { candidates: [{ content: { parts: [{ text: text.slice(0, 3) }], role: 'model' } }], modelVersion: 'gemini-3.8-flash-001', responseId } },
    { data: { candidates: [{ content: { parts: [{ text: text.slice(3) }], role: 'model' } }], modelVersion: 'gemini-3.8-flash-001', responseId } },
    { data: { candidates: [{ content: { parts: [], role: 'model' }, finishReason }], usageMetadata: { ...usage, totalTokenCount: usage.promptTokenCount + usage.candidatesTokenCount } } },
  ])],
});
const send = (replies: MockReply[], extra: { signal?: AbortSignal; onProgress?: (event: DirectProgress) => void } = {}) => {
  const fetch = mockFetch(replies);
  const request = { ...directRequest({ connection: google, provider: provider('google'), apiKey: FAKE_KEY, prompt: '任務段', materials: [pdf] }), ...extra.signal ? { signal: extra.signal } : {} };
  return { fetch, result: sendDirect(cardsClient(fetch), request, extra.onProgress) };
};
/** Gemini 請求本文的每一則：角色與文字。 */
const turns = (body: string | null): { role: string; text: string }[] =>
  (JSON.parse(body ?? '{}') as { contents: { role: string; parts: { text?: string }[] }[] }).contents.map(each => ({ role: each.role, text: each.parts.map(part => part.text ?? '').join('') }));
const maxOutput = (body: string | null): unknown => (JSON.parse(body ?? '{}') as { generationConfig?: { maxOutputTokens?: unknown } }).generationConfig?.maxOutputTokens;

const HEAD = ['````markdown', '<<<全貌>>>', '全貌一', '<<<架構>>>', '架構一', ''].join('\n');
const TAIL = ['<<<卡組>>>', '國二上英文 L3 單字', '', '- borrow 英翻中', '    - borrow :: 借入', '<<<完>>>', '````'].join('\n');
const WHOLE = HEAD + TAIL;

void test('上限照目錄：請求不寫上限，送出時是目錄裡這個模型的上限（Gemini 65,536、Claude 128,000）；目錄沒有的模型（OpenRouter 自己填的）不送', async () => {
  const request = directRequest({ connection: google, provider: provider('google'), apiKey: FAKE_KEY, prompt: '任務段', materials: [pdf] });
  assert.equal('maxOutputTokens' in request, false);
  const gem = send([gemini(WHOLE, 'STOP')]);
  assert.ok((await gem.result).ok);
  assert.equal(maxOutput(gem.fetch.requests[0].body), 65_536);
  const claude = readConnection({ provider: 'anthropic', models: { anthropic: 'claude-sonnet-5-5' } }, providers);
  const anthropic = mockFetch([{ status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_1' }, chunks: [sse([
    { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_1', model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: 1 } } } },
    { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: WHOLE } } },
    { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'end_turn' }, usage: { output_tokens: 20 } } },
    { event: 'message_stop', data: { type: 'message_stop' } },
  ])] }]);
  assert.ok((await sendDirect(cardsClient(anthropic), directRequest({ connection: claude, provider: provider('anthropic'), apiKey: 'sk-ant-fake-key-5555', prompt: '任務段', materials: [pdf] }))).ok);
  assert.equal((JSON.parse(anthropic.requests[0].body ?? '{}') as { max_tokens?: unknown }).max_tokens, 128_000);
  const router = readConnection({ provider: 'openrouter', models: { openrouter: 'some/model' } }, providers);
  const openrouter = mockFetch([{ status: 200, headers: { 'content-type': 'application/json' }, chunks: [JSON.stringify({ model: 'some/model', choices: [{ message: { content: WHOLE }, finish_reason: 'stop' }] })] }]);
  assert.ok((await sendDirect(cardsClient(openrouter), directRequest({ connection: router, provider: provider('openrouter'), apiKey: 'sk-or-fake-key-6666', prompt: '任務段', materials: [pdf] }))).ok);
  const body = JSON.parse(openrouter.requests[0].body ?? '{}') as Record<string, unknown>;
  assert.equal('max_tokens' in body || 'max_completion_tokens' in body, false);
});

void test('碰到上限就接著要：沒寫完的最後一行拿掉，第二次送同一份提示加上收到的那一段，接好的整段和一次交完的相同', async () => {
  const { fetch, result } = send([gemini(HEAD + '<<<卡', 'MAX_TOKENS', 'gem-1'), gemini(TAIL, 'STOP', 'gem-2')]);
  const sent = await result;
  assert.ok(sent.ok, JSON.stringify(sent));
  assert.equal(sent.result.text, WHOLE);
  assert.equal(fetch.requests.length, 2);
  const [first, second] = [turns(fetch.requests[0].body), turns(fetch.requests[1].body)];
  assert.equal(first.length, 1);
  assert.deepEqual(second.slice(0, 2), [first[0], { role: 'model', text: HEAD }]);
  assert.equal(second[2].role, 'user');
  // 要 AI 從哪裡接、不要再開程式碼區塊：寫出上一則的最後一行。
  assert.ok(second[2].text.endsWith('\n架構一'), second[2].text);
  assert.match(second[2].text, /不要再開/);
  assert.equal(maxOutput(fetch.requests[1].body), 65_536);
});

void test('接的地方：AI 又開了一次外層的程式碼區塊（前面可能有一句開場白）、重寫了上一則最後幾行，都拿掉', async () => {
  const again = send([gemini(HEAD, 'MAX_TOKENS'), gemini('````markdown\n' + TAIL, 'STOP')]);
  const sentAgain = await again.result;
  assert.ok(sentAgain.ok);
  assert.equal(sentAgain.result.text, WHOLE);
  const preface = send([gemini(HEAD, 'MAX_TOKENS'), gemini('好的，接著寫：\n\n````markdown\n' + TAIL, 'STOP')]);
  const sentPreface = await preface.result;
  assert.ok(sentPreface.ok);
  assert.equal(sentPreface.result.text, WHOLE);
  const repeated = send([gemini(HEAD, 'MAX_TOKENS'), gemini('<<<架構>>>\n架構一\n' + TAIL, 'STOP')]);
  const sentRepeated = await repeated.result;
  assert.ok(sentRepeated.ok);
  assert.equal(sentRepeated.result.text, WHOLE);
  // 沒有重複的不動：下一段剛好以空行開頭也照留。
  const blank = send([gemini(HEAD.slice(0, -1), 'MAX_TOKENS'), gemini('\n\n' + TAIL, 'STOP')]);
  const sentBlank = await blank.result;
  assert.ok(sentBlank.ok);
  assert.equal(sentBlank.result.text, HEAD.slice(0, HEAD.lastIndexOf('\n', HEAD.length - 2) + 1) + '\n\n' + TAIL);
});

void test('接的地方：外層是 ````markdown，接著要的那一段開頭是卡的內容裡比外層短的 ```markdown（在教 Markdown）照留；外層一樣長或更長的才是又開了一次，拿掉（PR #129 審查 P1）', async () => {
  const inner = ['```markdown', '# 標題', '```', ''].join('\n');
  const kept = send([gemini(HEAD, 'MAX_TOKENS'), gemini(inner + TAIL, 'STOP')]);
  const sentKept = await kept.result;
  assert.ok(sentKept.ok, JSON.stringify(sentKept).slice(0, 200));
  assert.equal(sentKept.result.text, HEAD + inner + TAIL);
  const tilde = send([gemini(HEAD, 'MAX_TOKENS'), gemini('~~~~markdown\n' + TAIL, 'STOP')]);
  const sentTilde = await tilde.result;
  assert.ok(sentTilde.ok);
  assert.equal(sentTilde.result.text, HEAD + '~~~~markdown\n' + TAIL);
  const longer = send([gemini(HEAD, 'MAX_TOKENS'), gemini('`````markdown\n' + TAIL, 'STOP')]);
  const sentLonger = await longer.result;
  assert.ok(sentLonger.ok);
  assert.equal(sentLonger.result.text, WHOLE);
  // 上一段沒有外層的程式碼區塊：接著要的那一段又開了一個，照舊當成 AI 包了外框，拿掉。
  const bare = HEAD.slice('````markdown\n'.length);
  const wrapped = send([gemini(bare, 'MAX_TOKENS'), gemini('```markdown\n' + TAIL, 'STOP')]);
  const sentWrapped = await wrapped.result;
  assert.ok(sentWrapped.ok);
  assert.equal(sentWrapped.result.text, bare + TAIL);
});

void test('接著要的那一段從前面重寫：一字不差的拿掉照樣接好（多長都拿）；從頭重寫又寫得不一樣的擋下來，請家長重送（使用者 2026-11-28 選，L2 第一輪 R1、第二輪 R9）', async () => {
  // 30 張卡、每張 3 行（出處那一行每張都一樣），接縫在第 20 張以前：前面 60 行，超過原本最多比 40 行。
  const card = (i: number, meaning = `字${String(i)}`): string => `- word${String(i)} 英翻中\n    - word${String(i)} :: ${meaning}\n    - 出處 :: L3\n`;
  const cards = (from: number, to: number, change?: number): string => Array.from({ length: to - from }, (_, i) => card(from + i, from + i === change ? '改過的字' : undefined)).join('');
  const title = '國二上英文 L3 單字\n\n';
  const end = '<<<完>>>\n````';
  const cut = '````markdown\n' + title + cards(0, 20);
  const whole = cut + cards(20, 30) + end;
  const exact = [title + cards(0, 30) + end, '````markdown\n' + title + cards(0, 30) + end, cards(0, 30) + end, cards(5, 30) + end];
  for (const second of exact) {
    const sent = await send([gemini(cut, 'MAX_TOKENS'), gemini(second, 'STOP')]).result;
    assert.ok(sent.ok, second.slice(0, 40));
    assert.equal(sent.result.text, whole, second.slice(0, 40));
  }
  // 從頭重寫又寫得不一樣（開頭那一行就是整份的第一行）：改了第 10 張、又開一次程式碼區塊改了第 3 張、第一張卡就改了。
  // 從中間某一張卡重寫的認不出來（記成已知的限制）；照規矩接的每一個接縫都接得起來，在 ai-direct-continue-seams.test.ts。
  const changed = [title + cards(0, 30, 10) + end, '````markdown\n' + title + cards(0, 30, 3) + end, title + cards(0, 30, 0) + end];
  for (const second of changed) {
    const { fetch, result } = send([gemini(cut, 'MAX_TOKENS'), gemini(second, 'STOP')]);
    const sent = await result;
    assert.ok(!sent.ok, second.slice(0, 40));
    assert.equal(fetch.requests.length, 2);
    assert.deepEqual([sent.failure.kind, sent.failure.text, sent.failure.next, sent.failure.afterResponse, sent.failure.settings],
      ['seam', 'AI 接著寫的時候從前面重寫了，接不起來。', '重送一次，或改用複製貼上。', true, false], second.slice(0, 40));
    assert.equal(sent.partial, cut);
    assert.equal(sent.result?.text, cut);
  }
  // 照規矩從下一張接著寫的不受影響（每張都有的出處那一行不算重寫）。
  const fine = await send([gemini(cut, 'MAX_TOKENS'), gemini(cards(20, 30) + end, 'STOP')]).result;
  assert.ok(fine.ok);
  assert.equal(fine.result.text, whole);
  // 每張卡都有好幾行一樣的（出處、類型、重要性各一行），接縫剛好在卡的名稱後面：開頭幾行在前面都寫過很多次，照樣接好（L2 第二輪 R9）。
  const many = (i: number): string => `- w${String(i)} 英翻中\n    - 出處：p.1\n    - 類型：定義\n    - 重要性：高\n    - q${String(i)} :: a${String(i)}\n`;
  const manyCut = '````markdown\n' + title + Array.from({ length: 20 }, (_, i) => many(i)).join('') + '- w20 英翻中\n';
  const manyRest = many(20).slice('- w20 英翻中\n'.length) + Array.from({ length: 9 }, (_, i) => many(21 + i)).join('') + end;
  const generic = await send([gemini(manyCut, 'MAX_TOKENS'), gemini(manyRest, 'STOP')]).result;
  assert.ok(generic.ok, JSON.stringify(generic).slice(0, 200));
  assert.equal(generic.result.text, manyCut + manyRest);
});

void test('回覆用 CRLF 換行：一樣認得出程式碼區塊的開頭，只開了區塊不接著要、又開一次的拿掉，接著寫的那一句照樣寫明不要再開（L2 第一輪 R5）', async () => {
  const crlf = (text: string): string => text.replaceAll('\n', '\r\n');
  const only = send([gemini('````markdown\r\n', 'MAX_TOKENS'), gemini(TAIL, 'STOP')]);
  assert.ok(!(await only.result).ok);
  assert.equal(only.fetch.requests.length, 1);
  const again = send([gemini(crlf(HEAD), 'MAX_TOKENS'), gemini(crlf('````markdown\n' + TAIL), 'STOP')]);
  const sentAgain = await again.result;
  assert.ok(sentAgain.ok, JSON.stringify(sentAgain));
  assert.equal(sentAgain.result.text, crlf(WHOLE));
  const ask = turns(again.fetch.requests[1].body)[2].text;
  assert.match(ask, /不要再開/);
  assert.ok(ask.endsWith('\n架構一'), ask);
});

void test('接著要最多再要 2 次：三次都碰到上限就照截斷失敗，帶著接好的那一段；可能已經計費', async () => {
  const { fetch, result } = send([gemini('````markdown\n一\n', 'MAX_TOKENS'), gemini('二\n', 'MAX_TOKENS'), gemini('三\n', 'MAX_TOKENS'), gemini('四\n', 'STOP')]);
  const sent = await result;
  assert.ok(!sent.ok);
  assert.equal(fetch.requests.length, 3);
  assert.deepEqual([sent.failure.kind, sent.failure.text, sent.failure.next, sent.failure.afterResponse], ['length', '回答太長，接著要了 2 次還是沒寫完。', '切成小一點的檔再送。', true]);
  assert.equal(sent.partial, '````markdown\n一\n二\n三\n');
  assert.equal(sent.result?.text, '````markdown\n一\n二\n三\n');
});

void test('還沒寫出內容就碰到上限（只想、沒寫，或只開了程式碼區塊）：不接著要，請家長調低推理等級，有「打開設定頁」', async () => {
  for (const text of ['', '````markdown\n', '````markdown\n\n第一行還沒寫完']) {
    const { fetch, result } = send([gemini(text, 'MAX_TOKENS'), gemini(TAIL, 'STOP')]);
    const sent = await result;
    assert.ok(!sent.ok, text);
    assert.equal(fetch.requests.length, 1, text);
    assert.deepEqual([sent.failure.kind, sent.failure.text, sent.failure.next, sent.failure.settings, sent.failure.afterResponse],
      ['length', 'AI 還沒寫出內容，就用完了一次回覆的上限（多半是想太久）。', '到設定頁把推理等級調低一級再送，或切成小一點的檔。', true, true], text);
  }
});

void test('接著要的那一段沒寫出新的一行就又碰到上限（只想、沒寫，或只重寫了上一行）：不再要第 3 次，請家長調低推理等級（L2 第一輪 R2）', async () => {
  for (const second of ['', '半行', '架構一\n']) {
    const { fetch, result } = send([gemini(HEAD, 'MAX_TOKENS'), gemini(second, 'MAX_TOKENS'), gemini(TAIL, 'STOP')]);
    const sent = await result;
    assert.ok(!sent.ok, second);
    assert.equal(fetch.requests.length, 2, second);
    assert.deepEqual([sent.failure.kind, sent.failure.text, sent.failure.next, sent.failure.settings, sent.failure.afterResponse],
      ['length', 'AI 接著寫的那一段還沒寫出新的內容，就又用完了一次回覆的上限（多半是想太久）。', '到設定頁把推理等級調低一級再送，或切成小一點的檔。', true, true], second);
  }
});

void test('接著要的那一次送不成：照那一種錯的一句話，一律標可能已經計費（前一段已經收到）；取消也是', async () => {
  const error: MockReply = { status: 503, headers: { 'content-type': 'application/json', 'retry-after': '0' }, chunks: [JSON.stringify({ error: { code: 503, message: 'overloaded', status: 'UNAVAILABLE' } })] };
  const busy = await send([gemini(HEAD, 'MAX_TOKENS'), error]).result;
  assert.ok(!busy.ok);
  assert.deepEqual([busy.failure.kind, busy.failure.text, busy.failure.afterResponse], ['overloaded', 'AI 那邊太忙或出錯，送了 3 次都沒成功。', true]);
  assert.equal(busy.partial, HEAD);
  const controller = new AbortController();
  const slow = send([gemini(HEAD, 'MAX_TOKENS'), { ...gemini(TAIL, 'STOP'), headersDelayMs: 5_000 }], {
    signal: controller.signal, onProgress: event => { if (event.type === 'continuing') controller.abort(); },
  });
  const cancelled = await slow.result;
  assert.ok(!cancelled.ok);
  assert.deepEqual([cancelled.failure.kind, cancelled.failure.afterResponse], ['cancelled', true]);
});

void test('接著要的那一次送不成：錯誤紀錄的送出次數與請求編號連前面的段一起算（L2 第一輪 R3）', async () => {
  const claude = readConnection({ provider: 'anthropic', models: { anthropic: 'claude-sonnet-5-5' } }, providers);
  const fetch = mockFetch([
    { status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': 'req_1' }, chunks: [sse([
      { event: 'message_start', data: { type: 'message_start', message: { id: 'msg_1', model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: 1 } } } },
      { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: HEAD } } },
      { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: 'max_tokens' }, usage: { output_tokens: 20 } } },
      { event: 'message_stop', data: { type: 'message_stop' } },
    ])] },
    { status: 503, headers: { 'content-type': 'application/json', 'retry-after': '0', 'request-id': 'req_err' }, chunks: [JSON.stringify({ type: 'error', error: { type: 'api_error', message: 'unavailable' } })] },
  ]);
  const request = directRequest({ connection: claude, provider: provider('anthropic'), apiKey: 'sk-ant-fake-key-5555', prompt: '任務段', materials: [pdf] });
  const sent = await sendDirect(cardsClient(fetch), request);
  assert.ok(!sent.ok);
  assert.equal(fetch.requests.length, 4);
  const log = failureLog(sent.failure, sent.error, sent.result, request, 'Claude');
  assert.deepEqual([log.attempts, log.requestId, log.status], [4, 'req_1 req_err', 503]);
  // 第一段收到的那一份另外交回（給錯誤紀錄），不是可以存草稿的回覆。
  assert.equal(sent.result?.text, HEAD);
});

void test('接著要的請求，其他三種寫法也是「原本那一則、助理（收到的完整的行）、使用者（接著寫的一句）」，上限照目錄（L2 第一輪 R8）', async () => {
  const first = '````markdown\n一\n二（半';
  const kept = '````markdown\n一\n';
  const last = '二\n<<<完>>>\n````';
  // Claude（Anthropic 的寫法）
  const claude = readConnection({ provider: 'anthropic', models: { anthropic: 'claude-sonnet-5-5' } }, providers);
  const claudeReply = (text: string, stop: string, n: number): MockReply => ({ status: 200, headers: { 'content-type': 'text/event-stream', 'request-id': `req_${String(n)}` }, chunks: [sse([
    { event: 'message_start', data: { type: 'message_start', message: { id: `msg_${String(n)}`, model: 'claude-sonnet-5-5', usage: { input_tokens: 10, output_tokens: 1 } } } },
    { event: 'content_block_delta', data: { type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } } },
    { event: 'message_delta', data: { type: 'message_delta', delta: { stop_reason: stop }, usage: { output_tokens: 20 } } },
    { event: 'message_stop', data: { type: 'message_stop' } },
  ])] });
  const anthropic = mockFetch([claudeReply(first, 'max_tokens', 1), claudeReply(last, 'end_turn', 2)]);
  const sentClaude = await sendDirect(cardsClient(anthropic), directRequest({ connection: claude, provider: provider('anthropic'), apiKey: 'sk-ant-fake-key-5555', prompt: '任務段', materials: [pdf] }));
  assert.ok(sentClaude.ok, JSON.stringify(sentClaude));
  assert.equal(sentClaude.result.text, kept + last);
  const claudeBody = JSON.parse(anthropic.requests[1].body ?? '{}') as { max_tokens: number; messages: { role: string; content: string | { type: string; text?: string }[] }[] };
  assert.deepEqual(claudeBody.messages.map(each => each.role), ['user', 'assistant', 'user']);
  const assistant = claudeBody.messages[1].content;
  assert.equal(typeof assistant === 'string' ? assistant : assistant.map(part => part.text ?? '').join(''), kept);
  assert.equal(claudeBody.max_tokens, 128_000);
  // ChatGPT（OpenAI Responses 的寫法）
  const gpt = readConnection({ provider: 'openai', models: { openai: 'gpt-5.6-terra' } }, providers);
  const gptReply = (text: string, status: string, n: number): MockReply => ({ status: 200, headers: { 'content-type': 'text/event-stream', 'x-request-id': `req_${String(n)}` }, chunks: [sse([
    { event: 'response.created', data: { type: 'response.created', response: { id: `resp_${String(n)}`, model: 'gpt-5.6-terra' } } },
    { event: 'response.output_text.delta', data: { type: 'response.output_text.delta', delta: text } },
    { event: `response.${status}`, data: { type: `response.${status}`, response: { id: `resp_${String(n)}`, model: 'gpt-5.6-terra', status, ...status === 'incomplete' ? { incomplete_details: { reason: 'max_output_tokens' } } : {}, output: [{ type: 'message', content: [{ type: 'output_text', text }] }], usage: { input_tokens: 100, output_tokens: 50 } } } },
  ])] });
  const openai = mockFetch([gptReply(first, 'incomplete', 1), gptReply(last, 'completed', 2)]);
  const sentGpt = await sendDirect(cardsClient(openai), directRequest({ connection: gpt, provider: provider('openai'), apiKey: 'sk-fake-key-for-test-7777', prompt: '任務段', materials: [pdf] }));
  assert.ok(sentGpt.ok, JSON.stringify(sentGpt));
  assert.equal(sentGpt.result.text, kept + last);
  const gptBody = JSON.parse(openai.requests[1].body ?? '{}') as { max_output_tokens: number; input: { role: string; content: { type: string; text?: string }[] }[] };
  assert.deepEqual(gptBody.input.map(each => each.role), ['user', 'assistant', 'user']);
  assert.deepEqual(gptBody.input[1].content.map(part => [part.type, part.text]), [['output_text', kept]]);
  assert.equal(gptBody.max_output_tokens, 128_000);
  // OpenRouter（openai-chat 的寫法，自己填的模型不送上限）
  const router = readConnection({ provider: 'openrouter', models: { openrouter: 'some/model' } }, providers);
  const chat = (text: string, reason: string): MockReply => ({ status: 200, headers: { 'content-type': 'application/json' }, chunks: [JSON.stringify({ id: 'gen-1', model: 'some/model', choices: [{ message: { content: text }, finish_reason: reason }] })] });
  const openrouter = mockFetch([chat(first, 'length'), chat(last, 'stop')]);
  const sentRouter = await sendDirect(cardsClient(openrouter), directRequest({ connection: router, provider: provider('openrouter'), apiKey: 'sk-or-fake-key-6666', prompt: '任務段', materials: [pdf] }));
  assert.ok(sentRouter.ok, JSON.stringify(sentRouter));
  assert.equal(sentRouter.result.text, kept + last);
  const routerBody = JSON.parse(openrouter.requests[1].body ?? '{}') as Record<string, unknown> & { messages: { role: string; content: unknown }[] };
  assert.deepEqual(routerBody.messages.map(each => each.role), ['user', 'assistant', 'user']);
  assert.equal(routerBody.messages[1].content, kept);
  assert.equal('max_tokens' in routerBody || 'max_completion_tokens' in routerBody, false);
});

void test('加深也接著要：接好的和一次交完的寫出相同的卡組，快照的用量是兩段加起來（L2 第一輪 R8）', async t => {
  const whole = await loadDeepen(t, [ok(DEEPEN_REPLY)]);
  const once = await whole.deepen.direct(DEEPEN_DECK, '', '', undefined, [deepenLesson]);
  assert.ok(once.kind === 'received');
  const cut = DEEPEN_REPLY.indexOf('    - 類型：比較') + 5;
  const parts = await loadDeepen(t, [ok(DEEPEN_REPLY.slice(0, cut), 'MAX_TOKENS'), ok(DEEPEN_REPLY.slice(DEEPEN_REPLY.lastIndexOf('\n', cut) + 1))]);
  const twice = await parts.deepen.direct(DEEPEN_DECK, '', '', undefined, [deepenLesson]);
  assert.ok(twice.kind === 'received', JSON.stringify(twice));
  assert.equal(twice.reply, DEEPEN_REPLY);
  assert.equal(parts.fetch.requests.length, 2);
  assert.equal((await whole.deepen.save(once.job, once.reply, null, true)).kind, 'done');
  assert.equal((await parts.deepen.save(twice.job, twice.reply, null, true)).kind, 'done');
  assert.equal(parts.memory.texts.get(DEEPEN_DECK), whole.memory.texts.get(DEEPEN_DECK));
  const { props } = deepenProps(parts.memory);
  assert.deepEqual([props['輸入用量'], props['輸出用量'], props['回應編號']], [36_000, 8_000, 'gem-1 gem-1']);
});

void test('接著要的那一次丟的不是套件的錯：錯誤紀錄照樣寫那個錯，不寫前一段的停止原因與狀態碼（L2 第二輪 R11）', async () => {
  const fetch = mockFetch([gemini(HEAD, 'MAX_TOKENS'), gemini(TAIL, 'STOP')]);
  const base = cardsClient(fetch);
  let calls = 0;
  const client: typeof base = { ...base, generate: request => { calls += 1; return calls === 2 ? Promise.reject(new TypeError('boom')) : base.generate(request); } };
  const request = directRequest({ connection: google, provider: provider('google'), apiKey: FAKE_KEY, prompt: '任務段', materials: [pdf] });
  const sent = await sendDirect(client, request);
  assert.ok(!sent.ok);
  const log = failureLog(sent.failure, sent.error, sent.result, request, 'Gemini');
  assert.deepEqual([log.msg, log.status, log.attempts], ['unknown: boom', null, 2]);
});

void test('進度：接著要時先報第幾段，收到的字數接著前一段算', async () => {
  const events: DirectProgress[] = [];
  const sent = await send([gemini(HEAD + '<<<卡', 'MAX_TOKENS'), gemini(TAIL, 'STOP')], { onProgress: event => { events.push(event); } }).result;
  assert.ok(sent.ok);
  const at = events.findIndex(event => event.type === 'continuing');
  assert.deepEqual(events[at], { type: 'continuing', part: 2 });
  const chars = events.flatMap(event => event.type === 'text' ? [event.totalChars] : []);
  assert.equal(chars.at(-1), HEAD.length + TAIL.length);
  assert.ok(events.slice(at).filter(event => event.type === 'text').every(event => event.type === 'text' && event.totalChars > HEAD.length - 1));
});

void test('接好的那一份的證據：用量與費用是每一段加起來，回應編號照順序寫；有一段沒回報的用量不寫', async () => {
  const sent = await send([
    gemini(HEAD, 'MAX_TOKENS', 'gem-1', { promptTokenCount: 18_000, candidatesTokenCount: 60_000 }),
    gemini(TAIL, 'STOP', 'gem-2', { promptTokenCount: 30_000, candidatesTokenCount: 5_000, cachedContentTokenCount: 10_000 }),
  ]).result;
  assert.ok(sent.ok);
  const now = { ms: Date.parse('2026-11-07T10:02:11+08:00'), offset: 480 };
  const evidence = evidenceOf(sent.result, 'Gemini', [], null, now);
  assert.deepEqual([evidence.usage.input, evidence.usage.output, evidence.usage.cacheRead], [48_000, 65_000, null]);
  assert.equal(evidence.responseId, 'gem-1 gem-2');
  assert.equal(evidence.model, 'gemini-3.8-flash-001');
  assert.equal(evidence.text, WHOLE);
  // 費用照牌價算、和 token 數成正比：兩段加起來，等於一次用掉同樣多 token 的費用（第二段的快取讀取照 cachedInput 的價格另算）。
  const single = await send([gemini(WHOLE, 'STOP', 'gem-3', { promptTokenCount: 38_000, candidatesTokenCount: 65_000 })]).result;
  const cached = await send([gemini(WHOLE, 'STOP', 'gem-4', { promptTokenCount: 10_000, candidatesTokenCount: 0, cachedContentTokenCount: 10_000 })]).result;
  assert.ok(single.ok && cached.ok && single.result.cost && cached.result.cost && evidence.cost);
  assert.equal(evidence.cost.estimated, true);
  assert.equal(Number(evidence.cost.amount.toPrecision(10)), Number((single.result.cost.amount + cached.result.cost.amount).toPrecision(10)));
});

void test('製卡的整條路：接好的回覆和一次交完的存出相同的卡組；快照的用量是兩段加起來', async t => {
  const whole = await load(t, [ok(reply)]);
  const once = await whole.cards.direct(form, [lesson]);
  assert.ok(once.kind === 'received');
  const cut = reply.indexOf('- 能用');
  const parts = await load(t, [ok(reply.slice(0, cut + 3), 'MAX_TOKENS'), ok(reply.slice(cut))]);
  const twice = await parts.cards.direct(form, [lesson]);
  assert.ok(twice.kind === 'received', JSON.stringify(twice));
  assert.equal(twice.reply, reply);
  assert.equal(parts.fetch.requests.length, 2);
  for (const made of [{ flow: whole, outcome: once }, { flow: parts, outcome: twice }]) {
    assert.equal((await made.flow.cards.save(made.outcome.job, made.outcome.reply, null, undefined, true)).kind, 'done');
  }
  const decks = (flow: typeof whole) => [...flow.memory.texts].filter(([path]) => path.includes('/學業/') && !path.includes('L1')).map(([path, text]) => [path, text]);
  assert.deepEqual(decks(parts), decks(whole));
  const { props } = propsOf(parts.memory);
  assert.deepEqual([props['輸入用量'], props['輸出用量'], props['回應編號']], [36_000, 8_000, 'gem-1 gem-1']);
});
