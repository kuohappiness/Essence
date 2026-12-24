import type { EntryInfo } from './faces.ts';

// 同一個字有好幾個意思時，看英文想意思的正面（syntax.md §12-6）：放第一行例句的英文，把字標出來。

const EXAMPLE = '例句：';
const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** example 是 false 時沒有例句可以放，正面只有字（括號到背面才顯示）。 */
export function frontOf({ left, shared }: Pick<EntryInfo, 'left' | 'shared'>): { text: string; example: boolean } {
  const word = left.replace(/\s*[（(][^（）()]*[）)]\s*$/, '').trim() || left;
  const line = shared.find(note => note.startsWith(EXAMPLE))?.slice(EXAMPLE.length).split('\n')[0] ?? '';
  // 英文是第一個中文字之前的部分；中文放在括號或引號裡時，開頭的那一個記號不算英文。
  const cut = line.replace(/\p{Script=Han}[^]*$/u, '');
  // 粗體裡有中文時只剩開頭的 `**`，拿掉它再照下面找字。
  const alone = cut.split('**').length % 2 ? -1 : cut.lastIndexOf('**');
  const english = (alone < 0 ? cut : cut.slice(0, alone) + cut.slice(alone + 2)).replace(/[\s（(「『【]+$/, '').trim();
  if (!/[A-Za-z]/.test(english)) return { text: word, example: false };
  // 例句裡的粗體就是要標的字；沒有就找一樣的字，不分大小寫、整個字。
  if (/\*\*[^*]+\*\*/.test(english)) return { text: english, example: true };
  const same = new RegExp(`(^|[^\\p{L}\\p{N}])(${word.split(/\s+/).map(escaped).join('\\s+')})(?![\\p{L}\\p{N}])`, 'giu');
  return { text: english.replace(same, '$1**$2**'), example: true };
}
