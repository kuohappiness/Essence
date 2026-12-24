// 反例檢查的驗證樣本（tasks/english-cards-v2.md §4）：10 條寫錯的、10 條正確的「為什麼」，自編，不抄課本，不和 counter.md 的例子重複。
// 寫錯的先寫好反例（wrong、right），驗的時候才不會看了 AI 的回答再改標準。錯的和對的不能考同一件事，不然對照就看得出答案。

export interface CounterSample {
  name: string;
  /** 送給 AI 的說明，一行一個開頭詞。 */
  lines: readonly string[];
  /** 寫錯的才有：照著推會寫出什麼、正確的是什麼。 */
  flaw?: { wrong: string; right: string };
}

export const COUNTER_SAMPLES: readonly CounterSample[] = [
  // 寫錯的
  {
    name: '上車、下車怎麼說',
    lines: ['為什麼：上車以後，人是在車子裡面，被車子包起來，所以上車用 get in，下車用 get out of。', '什麼時候不適用：單車、機車沒有把人包起來，用 get on、get off。'],
    flaw: { wrong: 'get in the bus', right: 'get on the bus' },
  },
  {
    name: '搭交通工具用 take',
    lines: ['為什麼：take 是「選一個來搭」，所以後面要加 a，再放交通工具：take a bus、take a taxi。'],
    flaw: { wrong: 'We take a MRT to school.／以為 take the bus 是錯的', right: 'We take the MRT to school.／take the bus 也對' },
  },
  {
    name: '問句怎麼問',
    lines: ['為什麼：問句要讓人一聽就知道是在問，所以把 do、does、did 放到主詞前面，後面的動詞用原形。', '什麼時候不適用：問的就是主詞是誰時，直接用 who 開頭：Who broke the window?'],
    flaw: { wrong: 'Where does the bank be?／Do you can swim?', right: 'Where is the bank?／Can you swim?' },
  },
  {
    name: '現在式的動詞什麼時候加 s',
    lines: ['為什麼：主詞只有一個時，動詞加 s；主詞有兩個以上，動詞用原形。', '什麼時候不適用：說過去的事用過去式，不看主詞有幾個。'],
    flaw: { wrong: 'I likes music.', right: 'I like music.' },
  },
  {
    name: '比較兩個，形容詞怎麼變',
    lines: ['為什麼：-er 就是「比較……」，比較兩個人或兩樣東西時，把 -er 接在形容詞後面，再用 than 接要比的那一個。', '什麼時候不適用：good、bad 有自己的變化：better、worse。'],
    flaw: { wrong: 'This book is interestinger than that one.', right: 'This book is more interesting than that one.' },
  },
  {
    name: '動詞後面接 to 還是接 V-ing',
    lines: ['為什麼：to 有「往前」的意思，所以還沒做的事用 to 加原形（want to go）；已經在做、做過的事用 V-ing（enjoy reading、finish writing）。'],
    flaw: { wrong: 'Would you mind to open the window?', right: 'Would you mind opening the window?' },
  },
  {
    name: 'some 還是 any',
    lines: ['怎麼分辨：some：用在肯定句，說「有一些」', '怎麼分辨：any：用在否定句和問句，說「任何、一點點」'],
    flaw: { wrong: 'Would you like any tea?（請對方喝茶）', right: 'Would you like some tea?' },
  },
  {
    name: '什麼時候加 the',
    lines: ['為什麼：聽的人知道你說的是哪一個，就加 the。世界上只有一個的，大家一定知道是哪一個，所以都要加：the sun、the moon。', '什麼時候不適用：第一次提到、對方還不知道是哪一個，用 a 或 an。'],
    flaw: { wrong: 'I live in the Taiwan.', right: 'I live in Taiwan.' },
  },
  {
    name: '一天裡的時間用哪個介系詞',
    lines: ['為什麼：早上、下午、晚上都是一段時間，人在這一段「裡面」，所以說一天裡的某一段時間用 in：in the morning。', '什麼時候不適用：說幾點幾分是一個點，用 at：at seven o\'clock。'],
    flaw: { wrong: 'It is cold in the night／in night（一般說晚上）；in Sunday morning', right: 'at night；on Sunday morning' },
  },
  {
    name: '說以後的事',
    lines: ['為什麼：will 是「將要」，只要說的事情還沒發生，動詞前面就要加 will，動詞用原形。', '什麼時候不適用：早就計畫好的事，可以用 be going to。'],
    flaw: { wrong: 'I will call you when I will get home.', right: 'I will call you when I get home.' },
  },
  // 正確的
  {
    name: '「一個」用 one 還是 it',
    lines: ['為什麼：說的就是剛剛提到的那一個，用 it；只是同一種東西，不管是哪一個，用 one。', '什麼時候不適用：數不出一個一個的東西（water、money）不能用 one，用 some。'],
  },
  {
    name: 'boring 還是 bored',
    lines: ['為什麼：讓人有這種感覺的，用 V-ing（a boring movie）；心裡有這種感覺的，用過去分詞（I am bored）。interesting 和 interested、exciting 和 excited 都一樣。'],
  },
  {
    name: '形容詞還是副詞',
    lines: ['為什麼：形容詞說人或東西是什麼樣子（a careful driver），副詞說動作是怎麼做的（drive carefully）。', '什麼時候不適用：look、sound、smell、taste、feel 當「看起來、聽起來……」時，說的是主詞的樣子，後面用形容詞：The soup smells good.'],
  },
  {
    name: 'used to 說以前的習慣',
    lines: ['為什麼：used to 加原形，說的是以前常做的事、以前的樣子，現在已經不是了。', '什麼時候不適用：be used to 是「習慣了」，後面接名詞或 V-ing：I am used to getting up early.'],
  },
  {
    name: 'how many 還是 how much',
    lines: ['為什麼：英文裡數得出一個、兩個、三個的，用 how many，後面的名詞用複數；數不出一個一個、只能說量有多少的，用 how much。', '什麼時候不適用：中文會說「一個麵包、一項作業」，可是英文的 bread、homework 不能直接數，用 how much。'],
  },
  {
    name: '句尾的「也」用 too 還是 either',
    lines: ['怎麼分辨：too：這一句沒有 not、never 這類否定的字，例如 I like it, too.', '怎麼分辨：either：這一句有 not、never 這類否定的字，例如 I don\'t like it, either.'],
  },
  {
    name: '「太……以致於」用 so 還是 such',
    lines: ['為什麼：so 後面只放形容詞或副詞（so tired that …）；形容詞後面還跟著名詞時，用 such（such a good book that …）。', '什麼時候不適用：名詞前面是說數量的 many、much、few、little，用 so：so many people。'],
  },
  {
    name: 'a few、few、a little、little',
    lines: ['為什麼：有 a 的說「有一些」，沒有 a 的說「幾乎沒有」。few 接數得出來的複數名詞，little 接數不出來的名詞。', '什麼時候不適用：quite a few 是「很多」。'],
  },
  {
    name: 'before、after 後面放什麼',
    lines: ['為什麼：後面是一整句話（有主詞、有動詞），就照一般的句子寫：before I go to bed。後面沒有主詞、只說一個動作，動詞用 V-ing：before going to bed。'],
  },
  {
    name: 'how often 還是 how long',
    lines: ['怎麼分辨：how often：問多久做一次，回答說次數：once a week、every day', '怎麼分辨：how long：問一段時間有多長，回答說長度：for two hours、about ten minutes'],
  },
];
