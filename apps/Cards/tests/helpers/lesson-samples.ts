import { knownPoints } from '../../src/core/ai/index.ts';
import type { CardForm } from '../../src/core/ai/index.ts';
import { parseDeck } from '../../src/core/deck/index.ts';

// 用新規則做一課的自編內容（tasks/english-cards-v2.md PR 5）：以前的兩篇卡組，和每一步各一份全對的回覆（想通的只有說明，題目另外一步寫）。

export const SAMPLE_FORM: CardForm = { subject: 'english', term: '國二上', unit: 'U9 Time', purpose: '準備段考', supplement: false, adjust: '', material: '' };
const FOLDER = 'Essence Cards/學業/國二上/英文/';
const head = (more = ''): string => `---\n年級學期: 國二上\n科目: 英文\n單元: U1\n狀態: 啟用\n格式: 2\n${more}需要版本: 0.8.0\n---\n\n`;
export const CARRIED_DECK: Record<string, string> = {
  [FOLDER + '國二上英文 U1 文法.md']: head() + '- 過去的事用過去式 ^r4j7bw\n    - 打字：We ==met== last year. (meet)\n',
  [FOLDER + '國二上英文 U1 單字.md']: head('新卡: 自己背\n') + '- quit（停止）｜v. 停止 ^b7k4mc\n    - 例句：He quit his job. 他辭職了。\n    - 拼字：You must ==quit== now.\n\n- borrow｜v. 借入 ^cccccc\n    - 例句：May I borrow it? 我可以借嗎？\n',
};
export const KNOWN_POINTS = knownPoints(Object.entries(CARRIED_DECK).map(([path, text]) => ({ path, deck: parseDeck(text) })));

export const REPLIES = {
  copy: '<<<單字表>>>\nfly｜v.｜飛\nlook after｜phr.｜照顧\nquit｜v.｜停止\n<<<文法項目>>>\np.62｜現在完成式\np.63｜for 和 since 的差別',
  why: `<<<必學清單>>>
p.62、項目 1｜說得出從以前到現在的事｜用 have 加過去分詞，說從以前到現在
p.63、項目 2｜分得出 for 和 since｜for 還是 since，看一段還是一點
p.60｜說過去的事｜沿用：r4j7bw 過去的事用過去式

<<<筆記>>>
> [!note] 給家長的備註
> - 可能印錯：p.63 的 two year

## 說一件事持續多久

- 用 have 加過去分詞，說從以前到現在
    - 出處：p.62
    - 為什麼：從以前開始，到現在還是這樣。
    - 什麼時候不適用：說的是過去的某個時候。
    - 容易搞混：r4j7bw 過去的事用過去式

- for 還是 since，看一段還是一點
    - 出處：p.63
    - 為什麼：for 後面是一段時間，since 後面是開始的那一點。

- 時間可以放最前面
    - 出處：p.63

## 說過去某個時候的事

- 沿用：r4j7bw 過去的事用過去式
    - 出處：p.60

## 以後再做

- have been to 和 have gone to`,
  questions: `<<<第 1 筆>>>
- 打字：I ==have lived== here since 2020. (live)
    - 詳解：since 2020 是從那時到現在
<<<第 2 筆>>>
- 選項：for;;since
- They stayed ==for== three days.
- I have been here ==since== Monday.
<<<第 3 筆>>>
- 排序：昨天我去了公園。==I went== ==to the park== ==yesterday==.
    - 另一種排法：==yesterday==, ==I went== ==to the park==.
<<<第 4 筆>>>
- 打字：We ==moved== here in 2015. (move)`,
  words: `<<<單字>>>
## 說一件事持續多久
fly｜v.｜飛
例句：I like to fly in a plane. 我喜歡搭飛機。
拼字：Birds can ==fly== high.
過去式：The bird saw me and ==flew== away.
詳解：看到 saw，是過去的事

look after｜phr.｜照顧
例句：I look after my dog. 我照顧我的狗。
拼字：我每天照顧弟弟。I ==look after== my brother every day.

## 說過去某個時候的事
quit｜v.｜停止｜沿用 b7k4mc
例句：She quit the team last year. 她去年退隊了。
拼字：Don't ==quit== the game.

<<<以後再做>>>
flight｜n.｜班機

<<<備註>>>
無`,
  counter: 'W1｜找不到\nW2｜找不到',
  'counter-questions': 'Q1｜have lived｜沒有\nQ2｜for｜沒有\nQ3｜since｜沒有\nQ4｜moved｜沒有\nQ5｜fly｜沒有\nQ6｜flew｜沒有\nQ7｜look after｜沒有\nQ8｜quit｜沒有',
};
