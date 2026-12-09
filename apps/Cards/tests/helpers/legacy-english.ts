// 比較測試工具的測試用：把外掛的英文換回單段（通用＋英文 v0.18），只在 import 這個檔的測試行程裡有效（node --test 一個檔一個行程）。
// 英文製作 2026-12-09 換三層（D-263），但工具的測試是測工具本身（凍結、匿名、評分、加深的流程），夾具的原稿是單段的「現行」；
// 外掛英文換三層之後工具怎麼走，另外由 rule-test-plugin-r3.test.ts 測。
import { RULE_SUBJECTS, type RuleSubject } from '../../src/core/ai/index.ts';

type Mutable = { -readonly [K in keyof RuleSubject]: RuleSubject[K] };
const english: Mutable | undefined = RULE_SUBJECTS.find(each => each.key === 'english');
if (!english) throw Error('外掛沒有英文');
if (!english.deepen) throw Error('外掛的英文沒有加深那一組，legacy-english 要跟著改');
Object.assign(english, { files: english.deepen, r3: false, core: false });
delete english.deepen;
delete english.deepenR3;
