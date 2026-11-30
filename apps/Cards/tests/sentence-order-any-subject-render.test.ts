import test from 'node:test';
import assert from 'node:assert/strict';
import { installDom } from './helpers/dom.ts';

// 別科的句子排序第一格前不換行（題型模組任務說明 §2-2〈呈現〉、Fable G7）：英文的旁邊有拉丁字母就換行，中文的不看。渲染器的輸出用手寫的 HTML。
const window = installDom();
Object.assign(globalThis, { Text: window.Text });
const { postProcess, slotMark } = await import('../src/ui/rendered.ts');

const m = (i: number): string => slotMark(i);
function place(html: string, count: number, english: boolean): { text: string; breaks: number } {
  const container = document.createElement('div');
  container.innerHTML = html;
  const { slots } = postProcess(container, { mode: 'pick', lines: 1, english, markers: Array.from({ length: count }, (_, i) => m(i)), breakFirst: false });
  slots.forEach((slot, i) => { slot.textContent = `[${String(i)}]`; });
  const breaks = container.querySelectorAll('.ec-break').length;
  container.querySelectorAll('.ec-break').forEach(br => { br.replaceWith('/'); });
  return { text: (container.textContent ?? '').replaceAll(' ', ' '), breaks };
}

void test('中文的句子排序：第一格旁邊有 mL、pH、O 也不換行', () => {
  assert.deepEqual(place(`<p>先量取 ${m(0)} mL 的${m(1)}</p>`, 2, false), { text: '先量取 [0] mL 的[1]', breaks: 0 });
  assert.deepEqual(place(`<p>實驗一：pH ${m(0)}的是${m(1)}</p>`, 2, false), { text: '實驗一：pH [0]的是[1]', breaks: 0 });
  assert.deepEqual(place(`<p>化學式：${m(0)}O 是${m(1)}</p>`, 2, false), { text: '化學式：[0]O 是[1]', breaks: 0 });
});

void test('英文的照舊：同一段旁邊有英文就換行', () => {
  assert.equal(place(`<p>實驗一：pH ${m(0)}的是${m(1)}</p>`, 2, true).breaks, 1);
});
