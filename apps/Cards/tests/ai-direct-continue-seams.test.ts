// 直接製作的接著要（tasks/ai-direct-continue.md 第 2 點）：照規矩接著寫時，每一個接縫都要接得和一次交完的逐字相同。
// 整類的性質測試（L2 第二輪 R9）：五種回覆的形狀（三層、現行英文、社會、國語、加深；內容都是自編的），每一行的行首與行中各當一次接縫，
// 下一段就是一次交完的那一份從最後一個完整的行之後的全部；LF 與 CRLF 都掃。
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { mockFetch, sse } from '../../../packages/ai-client/src/testing.ts';
import type { MockReply } from '../../../packages/ai-client/src/testing.ts';
import { cardsClient, directRequest, readConnection, sendDirect } from '../src/core/connect/index.ts';
import type { Material, ProviderSpec } from '../src/core/connect/index.ts';

const FAKE_KEY = 'AIzaSy-cards-direct-seams-8888';
const providers = cardsClient().providers();
const provider = (id: string): ProviderSpec => { const found = providers.find(p => p.id === id); assert.ok(found, id); return found; };
const pdf: Material = { name: 'x.pdf', mediaType: 'application/pdf', data: new Uint8Array(10).fill(1), pages: 3, sha256: 'a'.repeat(64) };
const google = readConnection({ provider: 'google', models: { google: 'gemini-3.8-flash' }, reasoning: 'default', secrets: { google: 'my-key' } }, providers);
const gemini = (text: string, finishReason: string): MockReply => ({
  status: 200, headers: { 'content-type': 'text/event-stream' },
  chunks: [sse([
    { data: { candidates: [{ content: { parts: [{ text }], role: 'model' } }], modelVersion: 'gemini-3.8-flash-001', responseId: 'gem-1' } },
    { data: { candidates: [{ content: { parts: [], role: 'model' }, finishReason }], usageMetadata: { promptTokenCount: 10, candidatesTokenCount: 10, totalTokenCount: 20 } } },
  ])],
});
const request = directRequest({ connection: google, provider: provider('google'), apiKey: FAKE_KEY, prompt: '任務段', materials: [pdf] });

/**
 * 每個切點（行首、行中）做一次兩段的接著要，列出接不好的（被擋，或接出來和一次交完的不同）；還沒寫出一行的照規格不接，不算，
 * 但只限前兩行（程式碼區塊的開頭與第一行內容）裡的切點，後面的也不接就列出來（L2 第三輪其他觀察第 3 點）。
 */
async function badSeams(whole: string): Promise<string[]> {
  const bad: string[] = [];
  const early = whole.indexOf('\n', whole.indexOf('\n') + 1);
  const cuts = new Set<number>();
  let at = 0;
  for (const line of whole.split('\n')) {
    if (at > 0) cuts.add(at);
    if (line.length > 1) cuts.add(at + Math.ceil(line.length / 2));
    at += line.length + 1;
  }
  for (const cut of [...cuts].sort((a, b) => a - b)) {
    if (cut >= whole.length) continue;
    const first = whole.slice(0, cut);
    const second = whole.slice(first.lastIndexOf('\n') + 1);
    const sent = await sendDirect(cardsClient(mockFetch([gemini(first, 'MAX_TOKENS'), gemini(second, 'STOP')])), request);
    if (!sent.ok && sent.failure.kind === 'length' && cut <= early) continue;
    if (!sent.ok) bad.push(`${sent.failure.kind}：下一段從 ${JSON.stringify(second.split('\n')[0])} 開始`);
    else if (sent.result.text !== whole) bad.push(`接出來不同：下一段從 ${JSON.stringify(second.split('\n')[0])} 開始`);
  }
  return bad;
}

const fence = (body: string[]): string => ['````markdown', ...body, '<<<完>>>', '````'].join('\n');

// S1 三層（make.md〈回應的三段〉的格式；自編內容）
const THREE = fence([
  '<<<全貌>>>', '## 核心判斷', '', '- 判斷 1：溫度計靠熱脹冷縮', '- 判斷 2：溫標怎麼換算', '',
  '## 知識塊與關係', '', '- K1｜教材｜溫度計的原理｜承接：T01、T02', '- K2｜教材｜攝氏與華氏｜承接：T03、T04', '- K1 × K2：刻度是人定的｜承接：T04', '- 底層：教材交代得夠', '',
  '## 和已有目標的比對', '', '- 已有目標沒有同一個判準', '',
  '## 基本測試', '', '- Q1｜短答｜溫度計為什麼會升高？', '    - 判斷：熱脹冷縮（K1）；出處：p.40｜目標：T01', '- Q2｜短答｜攝氏 0 度是華氏幾度？', '    - 判斷：32（K2）；出處：p.42｜目標：T03', '',
  '## 對照教材', '', '- 定義：p.40 的溫度計→ T01、T02', '',
  '<<<架構>>>', '## 學習目標', '',
  '- T01｜①｜能說出溫度計的原理', '    - 判準：說出液體熱脹冷縮', '    - 理由：幫判斷 1', '    - 依據：Q1', '    - 出處：p.40', '    - 先備：無',
  '- T02｜①｜能說明溫度計的玻璃管為什麼很細', '    - 判準：說出體積變化小、細管看得出來', '    - 理由：幫判斷 1', '    - 依據：Q1', '    - 出處：p.40', '    - 先備：無',
  '- T03｜①｜能說出水的冰點是華氏幾度', '    - 判準：32', '    - 理由：幫判斷 2', '    - 依據：Q2', '    - 出處：p.42', '    - 先備：無',
  '- T04｜①｜能換算攝氏與華氏', '    - 判準：用公式算對', '    - 邊界：只考整數', '    - 理由：幫判斷 2', '    - 依據：Q2', '    - 出處：p.42', '    - 先備：無',
  '- T05｜①｜能說出水的沸點是華氏幾度', '    - 判準：212', '    - 理由：幫判斷 2', '    - 依據：Q2', '    - 出處：p.42', '    - 先備：無', '',
  '## 例題的觀念', '', '無', '', '## 需要其他練習', '', '無', '',
  '<<<卡組>>>', '## 溫度計', '',
  '- 能說出溫度計的原理', '    - 出處：p.40｜類型：定義', '    - 溫度計靠什麼原理？ :: 熱脹冷縮',
  '- 能說明溫度計的玻璃管為什麼很細', '    - 出處：p.40｜類型：因果', '    - 溫度計的玻璃管為什麼做得很細？ :: 體積變化小，細管才看得出來', '',
  '## 溫標', '',
  '- 能說出水的冰點是華氏幾度', '    - 出處：p.42｜類型：事實', '    - 水的冰點是華氏幾度？ :: 32',
  '- 能換算攝氏與華氏', '    - 出處：p.42｜類型：程序', '    - 攝氏 100 度是華氏幾度？ :: 212',
  '- 能說出水的沸點是華氏幾度', '    - 出處：p.42｜類型：事實', '    - 水的沸點是華氏幾度？ :: 212',
]);

// S2 現行規則的英文（兩篇：單字兩個方向、比較、變化、排序）
const ENGLISH = fence([
  '國二上英文 L3 單字', '', '## 單字', '',
  ...['borrow:借入', 'lend:借出', 'necessary:必要的', 'sport:運動'].flatMap(pair => { const [w, m] = pair.split(':'); return [`- ${w} 英翻中`, '    - 出處：p.40', `    - ${w} :: ${m}`, `- ${w} 中翻英`, '    - 出處：p.40', `    - ${m} :: ${w}`]; }),
  '', '## 比較', '',
  '- borrow（borrow、lend） 比較', '    - 出處：p.41', '    - Can I ＿＿ your pen? :: borrow', '    - 記憶錨點：borrow 借入、lend 借出',
  '- lend（borrow、lend） 比較', '    - 出處：p.41', '    - Can you ＿＿ me your pen? :: lend', '    - 記憶錨點：borrow 借入、lend 借出',
  '',
  '國二上英文 L3 文法', '', '## 文法', '',
  '- go 過去式', '    - 出處：p.42', '    - Yesterday I ＿＿ to school.（去） :: went',
  '- be going to（未來的計畫） 文法', '    - 出處：p.42', '    - 我明天要去游泳。I ＿＿ swim tomorrow. :: am going to',
  '- 合併句子（because） 排序', '    - 出處：p.43', '    - I was tired. I went to bed early.（用 because 合成一句）==I went to bed early== ==because== ==I was tired==.', '        - 另一種排法：==because== ==I was tired==, ==I went to bed early==.',
]);

// S3 社會：配對（同一行選項）、出處分行
const SOCIAL = fence([
  '> [!note] 給家長的備註', '> - 課本 p.42 的圖和內文不一致', '',
  '## 海岸', '',
  '- 能說出臺灣北部海岸的地形', '    - 出處：p.42｜類型：事實', '    - 臺灣北部的海岸主要是哪一種海岸？ :: 岩岸', '    - 選項：岩岸;;沙岸;;斷層海岸;;珊瑚礁海岸',
  '- 能說出臺灣西部海岸的地形', '    - 出處：p.42｜類型：事實', '    - 臺灣西部的海岸主要是哪一種海岸？ :: 沙岸', '    - 選項：岩岸;;沙岸;;斷層海岸;;珊瑚礁海岸',
  '- 能說出臺灣東部海岸的地形', '    - 出處：p.42｜類型：事實', '    - 臺灣東部的海岸主要是哪一種海岸？ :: 斷層海岸', '    - 選項：岩岸;;沙岸;;斷層海岸;;珊瑚礁海岸',
  '- 能比較岩岸與沙岸的成因', '    - 出處：', '        - p.42', '        - 圖 2-3', '        - 國二上 1-3 p.20', '    - 類型：比較', '    - 岩岸和沙岸的成因差在哪裡？ :: 侵蝕與堆積',
  '- 能說明沙岸為什麼適合養殖', '    - 出處：', '        - p.42', '        - 圖 2-3', '        - 國二上 1-3 p.20', '    - 類型：因果', '    - 沙岸為什麼適合養殖？ :: 地勢平坦',
  '',
  '> [!note]- 候選卡片', '> - 能說出珊瑚礁海岸在哪裡', '>     - 理由：補充', '>     - 出處：p.43｜類型：事實', '>     - 珊瑚礁海岸主要在哪裡？ :: 南部',
]);

// S4 國語：相似字（每個字自己的錨點；另一組三個字寫同一段對照）、多音字
const CHINESE = fence([
  '## 字形', '',
  '- 寨（寨、塞、寒） 相似字', '    - 盜匪躲在山＿＿裡。 :: 寨', '    - 記憶錨點：下面是**木**',
  '- 塞（寨、塞、寒） 相似字', '    - 下班時間大＿＿車。 :: 塞', '    - 記憶錨點：下面是**土**',
  '- 寒（寨、塞、寒） 相似字', '    - 冬天很＿＿冷。 :: 寒', '    - 記憶錨點：下面是**兩點**',
  '- 辨（辨、辯、瓣） 相似字', '    - 分＿＿是非。 :: 辨', '    - 記憶錨點：', '        - 辨：中間是刀，用刀分開', '        - 辯：中間是言，用話爭論', '        - 瓣：中間是瓜，花瓣',
  '- 辯（辨、辯、瓣） 相似字', '    - 和人＿＿論。 :: 辯', '    - 記憶錨點：', '        - 辨：中間是刀，用刀分開', '        - 辯：中間是言，用話爭論', '        - 瓣：中間是瓜，花瓣',
  '- 瓣（辨、辯、瓣） 相似字', '    - 一片花＿＿。 :: 瓣', '    - 記憶錨點：', '        - 辨：中間是刀，用刀分開', '        - 辯：中間是言，用話爭論', '        - 瓣：中間是瓜，花瓣',
  '', '## 字音', '',
  '- 長（ㄓㄤˇ、ㄔㄤˊ） 讀音', '    - 校長（＿＿）在臺上。 :: ㄓㄤˇ', '    - 這條路很長（＿＿）。 :: ㄔㄤˊ', '    - 記憶錨點：', '        - ㄓㄤˇ：長大、帶頭的人：成長、班長', '        - ㄔㄤˊ：不短：長度、長久',
]);

// S5 加深（tests/helpers/deepen-direct.ts 的 REPLY 的形狀，多幾個目標）
const DEEPEN = fence([
  '<<<全貌>>>', '溫度的全貌', '', '<<<架構>>>', '1. 溫度計', '2. 溫標', '', '<<<卡組>>>', '## 溫度計', '',
  '- 能比較酒精與水銀溫度計的差異', '    - 出處：p.41', '    - 類型：比較', '    - 為什麼**水銀**溫度計可以量較高溫？ :: 水銀**沸點高**',
  '- 能說明酒精溫度計為什麼染成紅色', '    - 出處：p.41', '    - 類型：因果', '    - 酒精為什麼要染色？ :: 酒精**無色**，染色才看得到',
  '- 能說明體溫計為什麼有一段細縮', '    - 出處：p.41', '    - 類型：因果', '    - 體溫計的細縮有什麼用？ :: 拿離身體後水銀**不會退回**',
  '',
  '> [!note] 加進已有的學習目標', '> - abc234 能說出溫度計的原理', '>     - 出處：p.41', '>     - 氣溫升高時酒精柱為什麼上升？ :: 酒精**受熱膨脹**',
]);


for (const [label, whole] of [['三層', THREE], ['現行規則的英文', ENGLISH], ['社會（配對、出處分行、候選）', SOCIAL], ['國語（相似字、多音字、錨點分行）', CHINESE], ['加深', DEEPEN]] as const) {
  void test(`照規矩接著寫，每一個接縫都接得和一次交完的相同：${label}（LF 與 CRLF）`, async () => {
    assert.deepEqual(await badSeams(whole), []);
    assert.deepEqual(await badSeams(whole.replaceAll('\n', '\r\n')), []);
  });
}
