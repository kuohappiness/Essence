import { sha256 } from '@noble/hashes/sha2.js';
import { bytesToHex } from '@noble/hashes/utils.js';

const encoder = new TextEncoder();
const normalize = (text: string): string => text.split('\n')
  .map(line => line.replace(/^\s*(?:[-*+]|\d+[.)])\s+/, '').trim())
  .join('\n').replace(/\s+/g, ' ').trim();

/**
 * 題目指紋（syntax §2-8）：正反面各自整理，分隔的換行保留（任務的三個 SHA-256 驗算值）。填空的反面是空的。
 * link 是格式 2 寫在連結底下的題目（§12-3）：再接上連結的開頭詞與連到的 ID，一共四段；換了連到哪裡就是另一題。
 */
export function fingerprint(question: string, answer: string, link?: { word: string; id: string }): string {
  const normalized = normalize(question) + '\n' + normalize(answer) + (link ? '\n' + link.word + '\n' + link.id : '');
  return bytesToHex(sha256(encoder.encode(normalized)).subarray(0, 4));
}
