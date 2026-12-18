import assert from 'node:assert/strict';
import test from 'node:test';
import { subjectLabel, subjectLabels } from '../src/core/deck/index.ts';
import { crumb } from '../src/review/crumb.ts';
import type { DeckProps } from '../src/core/deck/index.ts';

void test('科目照學段顯示：年級學期看出學段就加在前面', () => {
  assert.equal(subjectLabel('自然', ['國二上']), '國中自然');
  assert.equal(subjectLabel('自然', ['小五上']), '國小自然', '國小自然和國中自然分得開');
  assert.equal(subjectLabel('國語', ['國小五年級上學期']), '國小國語', '年級學期的別名照比對鍵');
  assert.equal(subjectLabel('英文', ['八上', '國二下']), '國中英文');
  assert.equal(subjectLabel('社會', ['高一上']), '高中社會');
});

void test('科目照學段顯示：分不出學段照原字', () => {
  assert.equal(subjectLabel('自然', []), '自然', '沒有年級學期');
  assert.equal(subjectLabel('自然', [null, ' ']), '自然', '沒寫的不算');
  assert.equal(subjectLabel('自然', ['二上']), '自然', '認不得的年級學期不猜');
  assert.equal(subjectLabel('自然', ['小六下', '國一上']), '自然', '跨了學段');
  assert.equal(subjectLabel('自然', ['國一上', '二上']), '自然', '有一份認不得也不猜');
  assert.equal(subjectLabel('自然', ['國一上', null]), '國中自然', '沒寫年級學期的那份不影響');
  assert.equal(subjectLabel('國中自然', ['國一上']), '國中自然', '已經寫了學段不再加');
  assert.equal(subjectLabel(null, ['國一上']), '其他');
});

void test('科目照學段顯示：沒有年級學期的畫面照卡組給名稱', () => {
  const deck = (subject: string | null, term: string | null): { deck: { props: Pick<DeckProps, 'subject' | 'term'> } } => ({ deck: { props: { subject, term } } });
  const name = subjectLabels([deck('自然', '國二上'), deck('英文', '國二上'), deck('國語', '小五上'), deck('社會', '小五上'), deck('社會', '國一上'), deck(null, null)]);
  assert.deepEqual(['自然', '英文', '國語', '社會', '數學', null].map(name), ['國中自然', '國中英文', '國小國語', '社會', '數學', '其他']);
});

void test('卡片上方的路徑用照學段的科目名稱', () => {
  const props = { term: '國二上', subject: '自然', unit: { code: '5-1', name: '力' }, categories: [] } as unknown as DeckProps;
  assert.equal(crumb(props, 'a.md'), '國中自然 › 國二上 › 5-1 力');
  assert.equal(crumb({ ...props, term: null }, 'a.md'), '自然 › 5-1 力');
});
