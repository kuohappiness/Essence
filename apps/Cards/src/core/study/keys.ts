import type { History } from './types.ts';

/**
 * 紀錄的鍵（lt）屬於哪一筆知識點（syntax.md §12-3）：第一個 `.` 或 `:` 之前；沒有就是它自己。
 * 舊格式的 ID 只有英數字與 `-`，切了不變。
 */
export function pointOf(lt: string): string {
  const cut = lt.search(/[.:]/);
  return cut < 0 ? lt : lt.slice(0, cut);
}

/**
 * 讀不懂的紀錄行停掉的（syntax.md §5-2）：整份不完整時全部都停；那一行的 lt 有後面那一段的只停那一份，是整筆的 ID 時那一筆的每一份都停。
 * 一次問很多個時先拿這個函式，不要每一個都重建。
 */
export function unreadableBy(history: Pick<History, 'held' | 'incomplete'>): (lt: string) => boolean {
  if (history.incomplete) return () => true;
  const held = new Set(history.held);
  return lt => held.has(lt) || held.has(pointOf(lt));
}

/**
 * 紀錄讓它先停的：讀不懂的行，加上以前分開記、現在讀成一份的（§12-3，lt 是裸的 ID）。不出題、不寫作答；取消作答與整筆的狀態不受後一種影響，
 * 那兩處問 unreadableBy。
 */
export function stoppedBy(history: Pick<History, 'held' | 'incomplete' | 'split'>): (lt: string) => boolean {
  const unreadable = unreadableBy(history), split = new Set(history.split);
  return lt => split.has(lt) || unreadable(lt);
}
