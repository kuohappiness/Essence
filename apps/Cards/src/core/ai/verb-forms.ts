// 單字卡的「動詞變化」那一行（tasks/english-cards-v2.md PR 4）：不規則的查表，規則的照拼法。拿不準就不顯示，不猜。

/** 現在式、過去式、過去分詞；兩種都常用的用 / 隔開。 */
const IRREGULAR = new Map(`
arise arose arisen|awake awoke awoken|babysit babysat babysat|be was/were been|beat beat beaten|become became become|begin began begun|bend bent bent|bet bet bet|bind bound bound|bite bit bitten|bleed bled bled|blow blew blown
break broke broken|breed bred bred|bring brought brought|broadcast broadcast broadcast|build built built|burst burst burst|buy bought bought|cast cast cast|catch caught caught|choose chose chosen
cling clung clung|come came come|cost cost cost|creep crept crept|cut cut cut|deal dealt dealt|dig dug dug|do did done|draw drew drawn|drink drank drunk|drive drove driven|eat ate eaten
fall fell fallen|feed fed fed|feel felt felt|fight fought fought|find found found|flee fled fled|fly flew flown|forbid forbade forbidden|forecast forecast forecast|forget forgot forgotten|forgive forgave forgiven
freeze froze frozen|get got got/gotten|give gave given|go went gone|grind ground ground|grow grew grown|hang hung hung|have had had|hear heard heard|hide hid hidden|hit hit hit|hold held held|hurt hurt hurt
keep kept kept|know knew known|lay laid laid|lead led led|leave left left|lend lent lent|let let let|light lit lit|lose lost lost|make made made|mean meant meant|meet met met|mistake mistook mistaken
overcome overcame overcome|oversleep overslept overslept|pay paid paid|put put put|quit quit quit|read read read|ride rode ridden|ring rang rung|rise rose risen|run ran run|say said said|see saw seen|seek sought sought
sell sold sold|send sent sent|set set set|sew sewed sewn|shake shook shaken|shine shone shone|shoot shot shot|show showed shown|shrink shrank shrunk|shut shut shut|sing sang sung|sink sank sunk|sit sat sat|sleep slept slept
slide slid slid|speak spoke spoken|spend spent spent|spin spun spun|split split split|spread spread spread|spring sprang sprung|stand stood stood|steal stole stolen|stick stuck stuck|sting stung stung|strike struck struck
swear swore sworn|sweep swept swept|swell swelled swollen|swim swam swum|swing swung swung|take took taken|teach taught taught|tear tore torn|tell told told|think thought thought|throw threw thrown
understand understood understood|upset upset upset|wake woke woken|wear wore worn|weave wove woven|weep wept wept|win won won|wind wound wound|withdraw withdrew withdrawn|write wrote written
`.trim().split(/[\n|]/).map(line => { const [base, ...forms] = line.split(' '); return [base, forms] as const; }));
/** 變化跟著意思走、兩種寫法各有人用、助動詞、少見又不照規則的：不顯示。 */
const UNSURE = new Set('lie fit leap lean kneel speed spit bid bust knit wed wet slay sow saw mow strive thrive dive plead sneak prove shave shear shed slit thrust tread abide can could may might must shall should will would ought am are bear behold forgo forsake ok partake proofread stink stride troubleshoot underlie'.split(' '));
/** 前面加了字首的不規則動詞（rewrite、undo）：表上沒有就不顯示，免得照規則寫出 rewrited。 */
const PREFIXED = new RegExp(`^(?:re|un|over|under|mis|out|fore|pre|with|up|down|off|in|inter)-?(?:${[...IRREGULAR.keys()].filter(verb => verb !== 'be').join('|')})$`);

/** 單字表的字本身就是變化後的（went、eaten、has、does、running、tried）：不是原形，不照規則再變一次。 */
const FORMS = new Set([...IRREGULAR.values()].flat().flatMap(form => form.split('/')));
const inflected = (verb: string): boolean => FORMS.has(verb) || /(?:ing|[^s]s|[^e]ed)$/.test(verb);

/** 規則變化的過去式；兩個音節以上、結尾是「子音＋一個母音＋子音」的看重音才知道要不要重複字尾（visit、prefer），回傳 null。 */
function regular(verb: string): string | null {
  if (verb.endsWith('e')) return verb + 'd';
  if (/[^aeiou]y$/.test(verb)) return verb.slice(0, -1) + 'ied';
  if (/(?:^|[^aeiou]|qu)[aeiou][bcdfghjklmnpqrstvz]$/.test(verb)) return (verb.replace('qu', 'q').match(/[aeiouy]+/g) ?? []).length === 1 ? verb + verb.at(-1)! + 'ed' : null;
  return verb + 'ed';
}

/** `break - broke - broken`；不是動詞、不是一個字、查不到或拿不準是 null。pos 是單字表寫的詞性（`v.`、`n./v.`）。 */
export function verbForms(word: string, pos: string): string | null {
  const verb = word.toLowerCase();
  if (!/(?:^|[^a-z])v[ti]?\./i.test(pos) || !/^[a-z]+$/.test(verb) || UNSURE.has(verb)) return null;
  const found = IRREGULAR.get(verb);
  if (found) return [verb, ...found].join(' - ');
  const past = PREFIXED.test(verb) || inflected(verb) ? null : regular(verb);
  return past === null ? null : [verb, past, past].join(' - ');
}
