/* FROZEN COPY: the rules for check-ins recorded before version 8 (0 to 10, 10 is the worst; tiredness, oxygen). checkin.py uses it for those only.
   Turns what was said into answers. The phone uses this to fill in the screen while the person talks, and
   pc/checkin.py runs the same file (through Node) on the better transcript. Plain rules, no AI: what is not clear is asked, not guessed.

   understand([{ text, q }]) -> { answers: { breathing: { ok, show, value }, ... }, next }
   guess (phone only) is the number a very short sound most resembles, used when the words make no sense.
   q is set when the person tapped a question to answer it again; everything in that piece then belongs to it. */
(function (root) {
'use strict';
const ORDER = ['breathing', 'fatigue', 'medicines', 'exercise', 'oxygen', 'sleep', 'other'];

const KEYS = {
  breathing: "breath\\w*|lungs?|(?:short-?)?winded|wheez\\w*|out of puff|gasping|respirat\\w*",
  fatigue: "tired\\w*|fatigue\\w*|exhaust\\w*|worn out|wiped(?: out)?|sleepy|drained|weary|weariness|letharg\\w*|sluggish|run ?down|pooped|(?:felt|feel|feeling|was|am|i'm) (?:very |so |really |pretty |a bit |a little )*weak",
  energy: "energy|energetic|stamina|pep",                        // the opposite of tiredness: 3 for energy is 7 for tiredness
  medicines: "(?:(?:same|usual|regular|normal|no|any|new|extra|all|my|the) )*(?:medicines?|medications?|meds)|pills?|tablets?|capsules?|dose[sd]?|inhalers?|nebuli[sz]ers?|puffs?|prescri\\w*|drugs|vitamins?|supplements?|antibiotics?|steroids?|albuterol|prednisone|tylenol|ibuprofen|advil|aspirin|melatonin|mucinex|taken|skipped my|"
    + "(?:took|take|used)(?!\\s+(?:a |my |the |some |it )?(?:long |short |quick |little |slow |easy |brisk )*(?:walk|nap|shower|bath|break|rest|easy|while|time|off|bike|stairs))",
  exercise: "exercis\\w*|walk\\w*|ran|run|running|jog\\w*|bike[ds]?|biking|cycl\\w*|treadmill|swim\\w*|swam|gym|work(?:ed)? ?out|yoga|stretch\\w*|weights|stairs|hik(?:e|ed|ing)|steps|physical therapy|garden\\w*|danc\\w*|golf\\w*|rehab|elliptical|stroll\\w*|pedal\\w*|rowing|tennis|pickleball|pilates|tai chi|yard ?work|housework|chores|mow(?:ed|ing)|took it easy|sat around|stayed in bed|did nothing|didn't do anything|pace|minute[ -]miles?|miles? (?:an|per|a) hour|mph",
  oxygen: "oxygen|o2|sats?|saturations?|pulse,? ?ox\\w*|oxi?meter|spo2|(?:[89]\\d|100)(?:\\.\\d)? percent(?! (?:better|sure|worse))",
  sleep: "sle(?:ep|pt)\\w*|insomnia|awake|woke|wak(?:e|ing) up|waking|nap(?:ped)?|toss(?:ed|ing)|up (?:all|half the|most of the) night|nightmares?|restless|(?:good|bad|rough|great|terrible|awful|long) night|night's rest",
  other: "heart rate|pulse(?! ?ox)|blood pressure|temperature|weigh\\w*|pain\\w*|headache\\w*|cough\\w*|fever|dizz\\w*|appetite|swollen|swelling|nause\\w*|phlegm|mucus|sneez\\w*|chills|unusual|out of the ordinary",
};
const TOPICS = [...ORDER, 'energy'], ROW = (q) => (q === 'energy' ? 'fatigue' : q);       // energy is answered on the tiredness line
const KEY = new RegExp(TOPICS.map((q) => `(?<${q}>\\b(?:${KEYS[q]})\\b)`).join('|'), 'g');
const SCALE = { breathing: 1, fatigue: 1, energy: 1 };

/* ---------- numbers ---------- */
const SMALL = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ORD = 'third fourth fifth sixth seventh eighth ninth tenth'.split(' ');
function tidy(text) {
  return ` ${text || ''} `.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\bto-day\b/g, 'today').replace(/\s+/g, ' ')
    .replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/%/g, ' percent')
    .replace(/\b0 ?2(?= (?:was|is|were|level|levels|sats?|read|reading|said|at)\b)/g, 'o2').replace(/\bo[ -](?:2|two)\b/g, 'o2').replace(/\bpulse,? ox,?(?=\s)/g, 'pulse ox')                  // "O two"
    .replace(/\ban ate\b/g, 'an 8').replace(/\bafore\b/g, 'a 4')                                  // how a small speech model hears "an eight", "a four"
    .replace(new RegExp(`\\b(an?|of|on) (${ORD.join('|')})\\b(?! (?:time|day|of)\\b)`, 'g'), (m, a, w) => `${a} ${ORD.indexOf(w) + 3}`)
    .replace(new RegExp(`\\b(${Object.keys(TENS).join('|')})(?:[ -](${SMALL.slice(1, 10).join('|')}))?\\b`, 'g'), (m, t, o) => TENS[t] + (o ? SMALL.indexOf(o) : 0))
    .replace(/\b(?:a|one) hundred\b/g, '100')
    .replace(new RegExp(`\\b(${SMALL.filter((w) => w !== 'one').join('|')})\\b`, 'g'), (w) => SMALL.indexOf(w))
    .replace(/\b(an?|was|is|say|it's|about|maybe|like|breathing|tiredness|tired|fatigue|energy|level|just|only) one\b(?! (?:of|thing|more)\b)/g, '$1 1')
    .replace(/\bone (hours?|minutes?)\b/g, '1 $1').replace(/^ one[ .]*$/, ' 1 ')
    .replace(/\b(\d+) and a half\b/g, '$1.5').replace(/\b(\d+) point (\d)\b/g, '$1.$2')
    .replace(/\b[01] ?(?:to|-) ?10\b/g, ' ').replace(/ ?(?:out of|\/) ?10\b/g, '')                // the scale itself, "0 to 10"
    .replace(/\bbetween (\d+) and (\d+)/g, '$1 to $2');
}
// a number counts as a score only on its own: "a 6, ..." and "a 6 today" do, "2 kids", "6 hours" and "at 3" do not
const AFTER = `(?=\\s*(?:$|[.,;!?)-]|(?:and|or|but|so|then|to|today|tonight|yesterday|overall|now|right|maybe|probably|i|i'd|i'm|for|on|in|at|with|when|after|before|because|most|all|this|the|just|again|too|also|though|which|if|until|during|by|no|not|yeah|um|uh|as|it|my|ish|same|nothing|${KEYS.breathing}|${KEYS.fatigue}|${KEYS.energy}|${KEYS.medicines})\\b))`;
const SCORE = new RegExp(`(?<![\\d.:$])(?<!\\b(?:at|until|till|since|by) )(\\d+(?:\\.\\d+)?)(?![\\d:]|\\.\\d)${AFTER}`, 'g');
const scores = (t) => [...new Set([...t.matchAll(SCORE)].map((m) => +m[1]).filter((n) => n <= 10))];
const BARE = /^(?:um|uh|like|maybe|about|probably|a|an|it's|it was|was|is|i'd say|say|just|only|\s)*\d+(?:\.\d+)?(?: today| tonight| i'd say)?$/;

/* ---------- reading each answer ---------- */
const NO = /^(?:um |uh |oh )?(?:no|nope|nah|none|nothing|not really|not today)\b/, YES = /^(?:um |uh |oh )?(?:yes|yeah|yep|yup|i did)\b/;
const DONE = /\b(?:that's (?:it|all|about it)|that is (?:it|all)|i'm done|all good)\b/;
const FILLER = /^(?:ok|okay|um+|uh+|hmm+|so|well|and|let me see|let's see|let me think|alright|all right|hi|hello|thanks?|thank you|good evening|good ?night|you|bye|see|like|(?:start )?record(?:ing)?|,|\s)*$/;
const nice = (t) => { const s = t.trim().replace(/\s+([,.])/g, '$1').replace(/^[,\s]+|[,\s]+$/g, '').replace(/\bi\b/g, 'I'); return s.charAt(0).toUpperCase() + s.slice(1); };
const LENGTH = /\b(?:for |about )*(?:(?:an?|1) hour and a half|half (?:an?|of an) hour|quarter (?:of an )?hour|(?:\d+(?:\.\d+)?|an?) (?:hours?|hrs?)|\d+[ -]*(?:minutes?|mins?))\b/g;
/* Pace said as a number: "a 20-minute pace", "20 minutes a mile", "3 miles an hour". It is taken out first, so that its minutes
   are not counted as time spent. A distance ("2 miles in 40 minutes") gives a pace too. */
const N = '(\\d{1,2}:\\d{2}|\\d+(?:\\.\\d+)?)', MIN = '[ -]*(?:minutes?|mins?)', ABOUT = '(?:an? |about |around |like |maybe |roughly |probably )*';
const RATES = [
  ['mph', `(?:${N} (?:to|or) )?${N} ?(?:m\\.?p\\.?h\\b|miles? (?:an|per|a|each|every) hour\\b)`],
  ['mile', `(?:${N} (?:to|or) )?${N}(?:${MIN})? ?(?:an?|per|each|every|\\/) ?mile\\b`],
  ['mile', `(?:${N} (?:to|or) )?${N}${MIN}[ -]*miles?\\b`],
  ['mile', `(?:${N} (?:to|or) )?${N}(?:${MIN})?[ -]*pace\\b(?! (?:was|is)\\b)`],
  ['mile', `\\bpace (?:was |is |of )+${ABOUT}(?:${N} (?:to|or) )?${N}(?:${MIN})?\\b`],
  ['mile', `\\bat ${ABOUT}(?:${N} (?:to|or) )?${N}${MIN}\\b`],
].map(([unit, rx]) => [unit, new RegExp(rx, 'g')]);
const amount = (w) => (w.includes(':') ? +w.split(':')[0] + w.split(':')[1] / 60 : +w), tenth = (x) => Math.round(x * 10) / 10;
function rate(t) {
  let mile = null, shown = null, at = -1;
  const said = [];
  for (const [unit, rx] of RATES) {
    t = t.replace(rx, (m, low, high, pos) => {
      const n = low ? (amount(low) + amount(high)) / 2 : amount(high), each = unit === 'mph' ? 60 / n : n;
      if (!(each >= 4 && each <= 90)) return m;
      if (pos > at) { at = pos; mile = tenth(each); shown = unit === 'mph' ? `${tenth(n)} mph` : `${tenth(n)} min/mile`; }       // the last one said counts
      said.push(m.trim());
      return ' '.repeat(m.length);
    });
  }
  let miles = null;
  for (const d of t.matchAll(/\b(?:(half) (?:an?|of an?) mile|(\d+(?:\.\d+)?|an?|one) miles?( and a half)?)\b/g)) miles = (miles || 0) + (d[1] ? 0.5 : (parseFloat(d[2]) || 1) + (d[3] ? 0.5 : 0));
  return { mile, shown, miles, said, rest: t };
}
const minutes = (t) => lengths(rate(t).rest);
function lengths(t) {
  let m = 0;
  t = t.replace(/\b(?:an?|1) hour and a half\b/g, () => { m += 90; return ' '; }).replace(/\bhalf (?:an?|of an) hour\b/g, () => { m += 30; return ' '; })
    .replace(/\bquarter (?:of an )?hour\b/g, () => { m += 15; return ' '; });
  for (const h of t.matchAll(/\b(\d+(?:\.\d+)?|an?) (?:hours?|hrs?)\b/g)) m += 60 * (parseFloat(h[1]) || 1);
  for (const k of t.matchAll(/\b(\d+)[ -]*(?:minutes?|mins?)\b/g)) m += +k[1];
  return m ? Math.round(m) : null;
}
const PACE = [['easy', /\b(?:slow\w*|eas(?:y|ily)|light\w*|gentl[ey]|leisurely|relaxed|not (?:too |very |so |that )?(?:fast|hard|quick))\b/],
  ['hard', /\b(?:fast|brisk\w*|hard|intens\w*|vigorous\w*|quick\w*|strenuous)\b/], ['moderate', /\b(?:moderate\w*|medium|normal|steady|regular|average|ok|okay)\b/]];
const READ = {
  scale(t) {
    const n = scores(t);
    if (n.length === 1 && doubtful(t, n[0])) return { ok: false, show: `${n[0]}? 10 is worst`, doubt: n[0] };
    return n.length === 1 ? { ok: true, show: String(n[0]), value: n[0] } : n.length ? { ok: false, show: `${n.slice(0, 3).join(' or ')}?` } : { ok: false, show: 'What number?' };
  },
  medicines(t) {
    let same = false;
    const rest = t.replace(/\b(?:no|not|nothing|didn't|did not|haven't|without) (?:any |other )?(?:extra|miss\w*|skip\w*|forg[eo]t\w*|chang\w*|new|different)\b/g, () => { same = true; return ' '; })
      .replace(/\b(?:took|taken|take) (?:all )?(?:of )?(?:my|the) (?:usual |regular |normal |same |daily )?(?:pills|meds|medicines?|medications?)\b/g, () => { same = true; return ' '; });
    if (/\b(?:extra|miss\w*|skip\w*|forgot\w*|instead|didn't|did not|stopp?\w*|start\w*|new|doubled?|ran out|twice|more|less|different|took|taken|used|another|\d+ (?:times|puffs?|pills?))\b/.test(rest)) return { ok: true, show: nice(t), value: 'changed', text: nice(t) };
    if (same || /\b(?:same|usual|normal|regular)\b/.test(rest) || NO.test(t.trim())) return { ok: true, show: 'No change', value: 'same', text: nice(t) };
    if (YES.test(t.trim()) || /\bchang\w*/.test(t)) return { ok: false, show: 'What changed?' };
    return { ok: false, show: 'Any change?' };
  },
  exercise(t) {
    const pace = (PACE.find((p) => p[1].test(t)) || [null])[0], r = rate(t);
    let min = lengths(r.rest), { mile, shown } = r;
    if (min === null) { const b = /(?:^|[,.] ?)\s*(?:about |maybe |like |for )*(\d+)\s*(?=$|[,.])/.exec(r.rest.trim()); if (b && +b[1] > 0) min = +b[1]; }
    if (min === null && mile && r.miles) min = Math.round(mile * r.miles);                       // "2 miles at a 20-minute pace"
    if (!mile && min && r.miles && min / r.miles >= 4 && min / r.miles <= 90) { mile = tenth(min / r.miles); shown = `${r.miles} mile${r.miles === 1 ? '' : 's'}`; }
    if (min === null && !mile && /\b(?:no|nope|nah|none|didn't|did not|not today|nothing|couldn't|rest day|skipped|took it easy|sat around|stayed in bed)\b/.test(t)) return { ok: true, show: 'None', value: false, text: nice(t) };
    const len = min === null ? '' : min >= 90 && min % 30 === 0 ? `${min / 60} hours` : `${min} min`;
    const how = shown || pace;
    return { ok: !!(min && how), show: min && how ? `${len}, ${how}` : min ? `${len}, what pace?` : how ? `${nice(how)}, how long?` : 'How long?', value: true, minutes: min, pace, mile, text: nice(t) };
  },
  oxygen(t) {
    const n = [...t.matchAll(/(?<![\d.])(\d+(?:\.\d+)?)(?![\d.]*\d)(?! ?(?:minutes?|hours?|times?|pounds|degrees|beats))/g)].map((m) => +m[1]).filter((x) => x >= 50 && x <= 100);
    if (n.length) { const lo = Math.min(...n), hi = Math.max(...n); return { ok: true, show: lo === hi ? `${lo}%` : `${lo} to ${hi}%`, checked: true, low: lo, high: hi }; }
    if (/\b(?:didn't|did not|haven't|no|nope|nah|not|forgot|never)\b/.test(t)) return { ok: true, show: 'Not checked', checked: false };
    return { ok: false, show: 'What number?' };
  },
  sleep(t) {
    const h = /\b(\d+(?:\.\d+)?)(?: to \d+)? hours?\b/.exec(t), hours = h ? +h[1] : null;
    let fine = false;
    const rest = t.replace(/\b(?:no|not|without|didn't have|did not have) (?:any |much |a |too |really )*(?:trouble|problems?|issues?|bad|difficult\w*)\b/g, () => { fine = true; return ' '; });
    if (YES.test(t.trim()) || /\b(?:trouble|bad|badly|poorly|couldn't|could not|didn't|did not|woke|waking|awake|terrible|terribly|rough|awful|restless|toss(?:ed|ing)|up (?:all|half the|most of the) night|nightmares?|interrupted|lousy|insomnia|hardly|barely|only|little|not (?:very |so |too |that )?(?:well|good|great|much))\b/.test(rest)) {
      return { ok: true, show: hours ? `Trouble, ${hours} hours` : 'Trouble', trouble: true, hours, text: nice(t) };
    }
    if (fine || NO.test(t.trim()) || /\b(?:fine|good|great|well|ok|okay|alright|normal|solid|sound|soundly|perfect\w*|excellent|wonderful\w*|like a (?:baby|log|rock)|(?:straight|right|all the way) through|through the night|no (?:trouble|problems?)|better)\b/.test(rest)) return { ok: true, show: 'No trouble', trouble: false, hours, text: nice(t) };
    return { ok: false, show: 'Any trouble?', hours };
  },
  other(t) {
    const left = t.replace(DONE, ' ').replace(/\b(?:no|nope|nah|none|nothing|not|really|else|unusual|other|than|that|to|add|report|new|much|today|just|i|don't|think|so|but|everything|is|was|fine|normal|good|out of the ordinary|special|happened|weird|strange|odd|different|anything|can|of|major|big|at all|really|it|it's|all|the same|as usual|no|worth mentioning|comes to mind|for)\b/g, ' ');
    if (!/[a-z]{2}/.test(left)) return { ok: true, show: 'Nothing', value: false };
    return YES.test(t.trim()) && t.trim().split(' ').length < 3 ? { ok: false, show: 'What was it?' } : { ok: true, show: nice(t), value: true, text: nice(t) };
  },
};
const read = (q, t) => READ[SCALE[q] ? 'scale' : q](t);
/* "Good, an eight" and "terrible, a one" do not fit a scale where 10 is the worst, so the number is checked, not believed. */
const mood = (t) => { const s = t.replace(/\b(?:not|wasn't|isn't|never|nothing|no) (?:\w+ ){0,2}?(?:good|great|fine|easy|bad|terrible|awful|horrible|hard|rough)\b/g, ' ').replace(/\ba good (?=\d)/g, ' ');
  return { good: /\b(?:good|great|fine|easy|perfect|excellent|wonderful|no (?:trouble|problems?|issues?))\b/.test(s), bad: /\b(?:bad|terrible|awful|horrible|hard|rough)\b/.test(s) }; };
const doubtful = (t, n) => { const m = mood(t); return (m.good && !m.bad && n >= 7) || (m.bad && !m.good && n <= 2) || (n >= 7 && /\b(?:not|wasn't|isn't) (?:\w+ ){0,2}?(?:tired|fatigued|exhausted|short of breath|winded)\b/.test(t)); };
/* The same for energy, where 10 is the best: "low energy, an eight" most likely means tiredness. */
const crossed = (t, n) => { const m = mood(t), low = m.bad || /\b(?:low|no|little|less|not (?:much|a lot of|good|great)|hardly any|zero|gone)\b/.test(t.replace(/\bno,/g, ' ')); return low ? n >= 6 : (m.good || /\b(?:high|lots of|plenty of|full of|a lot of)\b/.test(t)) && n <= 4; };
/* The tiredness line: what was said about tiredness counts first, otherwise energy turned around. */
function tiredness(tired, energy) {
  const d = tired ? read('fatigue', tired) : null, n = energy ? scores(energy) : [], e = n.length === 1 ? n[0] : null;
  if (d && (d.ok || scores(tired).length || e === null)) return e === null || !d.ok ? d : Object.assign(d, { energy: e });
  return e !== null ? { ok: true, show: `${tenth(10 - e)} (energy ${e})`, value: tenth(10 - e), energy: e } : { ok: false, show: n.length ? `Energy ${n[0]} or ${n[1]}?` : 'Energy: what number?' };
}

const KEY_OF = (t) => { const m = [...t.matchAll(KEY)][0]; return m ? TOPICS.find((k) => m.groups[k]) : null; };
/* A few words where a number was asked for: "for" is a four. Otherwise the words themselves, so the screen asks again. */
const ALIKE = { for: 4, fore: 4, vor: 4, do: 2, to: 2, too: 2, won: 1, want: 1, ate: 8, late: 8, hate: 8, x: 6, sex: 6, sicks: 6, vive: 5, then: 10, tree: 3, free: 3 };
function attempt(t, guess) {
  const w = t.replace(/^(?:(?:an?|the|about|maybe|like|um|uh|it's|it was) )+/, '').replace(/[^a-z]/g, '');
  return Object.hasOwn(ALIKE, w) ? String(ALIKE[w]) : guess != null ? String(guess) : t;
}
const short = (t) => t.split(' ').length <= 3 && !scores(t).length && t.search(KEY) < 0 && !NO.test(t) && !YES.test(t) && !DONE.test(t);

/* "What pace?" "Twenty minutes." That is the pace, not more walking. */
const PLAIN = new RegExp(`^(?:um |uh |at |for )*${ABOUT}(\\d+(?:\\.\\d+)?)(${MIN})?$`);
function asPace(had, t) {
  const a = had && read('exercise', had), m = PLAIN.exec(t);
  return a && !a.ok && a.minutes && m && +m[1] !== a.minutes && +m[1] >= 10 && +m[1] <= 45 ? `${m[1]} minute pace` : t;
}

/* Could this piece, which names no topic, be an answer to question q? "strong" leaves out a plain yes or no. */
function fits(q, t, strong) {
  if (SCALE[q]) return scores(t).length > 0;
  if (!strong && (NO.test(t) || YES.test(t))) return true;
  if (q === 'medicines') return /\b(?:same|usual|chang\w*|extra|missed|skipped)\b/.test(t);
  if (q === 'exercise') return minutes(t) !== null || /\b(?:not today|rest day)\b/.test(t);
  if (q === 'oxygen') return /\bpercent\b/.test(t) || /\b(?:didn't|did not|haven't|forgot to) check\b/.test(t) || (read('oxygen', t).low || 0) >= 70;
  if (q === 'sleep') return !strong && /\b(?:fine|good|great|well|bad|badly|ok|okay|rough|terrible)\b/.test(t);
  return !strong;
}

/* ---------- things said to the page itself, not answers ---------- */
const clean = (s) => s.toLowerCase().replace(/\u2019/g, "'").replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^(.{3,}?)(?: \1)+(?: \S+){0,2}$/, '$1').replace(/^((\S+) .+) \2$/, '$1')                                              // a small speech model sometimes repeats itself
  .replace(/^(?:(?:okay|ok|um|uh|so|and|now|please|hey|can you|could you|would you) )+(?=\S)/, '').replace(/ (?:please|now|to me|sir)$/, '');
const NAMES = { breathing: 'breathing', tiredness: 'fatigue', fatigue: 'fatigue', tired: 'fatigue', medicines: 'medicines', medicine: 'medicines', medications: 'medicines', medication: 'medicines', meds: 'medicines', pills: 'medicines',
  exercise: 'exercise', walk: 'exercise', pace: 'exercise', oxygen: 'oxygen', sleep: 'sleep', sleeping: 'sleep', energy: 'energy', 'energy level': 'energy', 'fatigue level': 'fatigue', o: 'oxygen', 'anything unusual': 'other', 'anything else': 'other', unusual: 'other' };
const CHANGE = new RegExp(`^(?:change|redo|re do|fix|correct)(?: my| the)? (${Object.keys(NAMES).join('|')})(?: again| answer)?$`);
const COMMANDS = [
  ['done', /^(?:i'm |i am |we're |all )?(?:done|finished)$|^(?:done it|finish|save|save it|stop|stop recording|end recording)$/],
  ['left', /^what(?:'s| is)? (?:to )?laugh$|^(?:what's |what is |what comes )?next(?: question)?$|^what (?:else )?(?:do|did|am) (?:i|you) (?:still |else )?(?:need|have left|have|miss|missing|forget|forgetting)(?: to (?:do|answer|say|know|tell you))?(?: else| left| still)?$(?<!^what do you have)|^(?:is there )?(?:anything|what) else(?: is)?(?: left| remaining)?$|^(?:what's|what is|what|is there anything|anything) (?:left|remaining|missing)$|^what (?:remains|did i miss|am i missing|do i still need(?: to answer)?)$|^did i miss anything$|^am i done$|^is that (?:it|everything|all)$/],
  ['read', /^(?:read|say|play|repeat) (?:it|that|them|this|those|all|everything|my answers?|the answers?)(?: all)?(?: back)?(?: again)?$|^(?:tell me|repeat|what are) my answers$|^read back$|^what (?:do you have|have i said|did i say|have you got|did you get)$/],
  ['help', /^(?:help|help me|what can i say|what do i say)$/],
  ['enough', /^that(?:'s| is) (?:it|all|everything)(?: for (?:today|tonight|now))?$|^(?:good ?night|goodbye|bye)$/],       // finishes only when nothing is left to answer
];
/* A command counts only as the last thing in a phrase: "Slept fine. Anything else?" Returns { do, q, rest } or null. */
function command(text) {
  for (const cut of [/^([\s\S]*[.?!])\s+(\S[\s\S]*)$/, /^([\s\S]*,)\s+(\S[\s\S]*)$/, /^()([\s\S]*)$/]) {
    const m = cut.exec((text || '').trim());
    if (!m) continue;
    const s = clean(m[2]), c = COMMANDS.find((x) => x[1].test(s)), change = CHANGE.exec(s);
    if (c || change) {
      const before = command(m[1]);                        // "Read it back. Read it back."
      return { do: c ? c[0] : 'change', q: change ? ROW(NAMES[change[1]]) : null, as: change ? NAMES[change[1]] : null, rest: before ? before.rest : m[1] };
    }
  }
  return null;
}
/* On the first screen: does this mean "start recording"? */
const starts = (text) => /^(?:(?:please )?record(?:ing|ed)?(?: (?:please|plays|it|now|me|today))?|(?:start|begin)(?: (?:record(?:ing)?|(?:the |my )?(?:evening )?check ?in))?|(?:i'm )?ready|go|(?:evening )?check ?in|add more|keep (?:going|talking))$/.test(clean((text || '').replace(/-/g, ' ')));

function understand(pieces) {
  const got = {}, from = {};                // q -> what was said about it, and in which pieces
  let now = 0;
  let last = null;                          // the question answered or mentioned last
  const state = (q) => (ROW(q) === 'fatigue' ? (got.fatigue || got.energy ? tiredness(got.fatigue, got.energy) : null) : got[q] ? read(q, got[q]) : null);
  const answered = (q) => { const s = state(q); return !!(s && s.ok); };
  const next = () => {                      // the first open question after the last one, then any skipped earlier
    const from = last ? ORDER.indexOf(ROW(last)) + 1 : 0;
    return [...ORDER.slice(from), ...ORDER.slice(0, from)].find((q) => !answered(q)) || null;
  };
  const put = (q, t, fresh, inSentence) => {
    if (got[q] && !fresh && !inSentence) {
      if (q === 'exercise') t = asPace(got[q], t);
      // "20 minutes, slow" after "I walked 20 minutes" is the same walk, not another one
      if (q === 'exercise' && minutes(t) && minutes(t) === minutes(got[q]) && !/\b(?:another|again|more|second|later|then|afternoon|evening|tonight)\b/.test(t)) t = [rate(t).rest.replace(LENGTH, ' '), ...rate(t).said].join(' ').replace(/\s+/g, ' ').trim();
      else if (q !== 'exercise' && got[q].includes(t)) { last = q; return; }
    }
    from[q] = fresh || !got[q] ? [now] : [...new Set([...from[q], now])];
    got[q] = fresh || !got[q] ? t : `${got[q]}, ${t}`; last = q;
    if (q !== 'energy') return;
    const n = scores(got.energy);
    // "low energy, an eight": the number is asked again, as tiredness
    if (n.length === 1 && crossed(got.energy, n[0])) { got.fatigue = got.energy.replace(SCORE, ' ').replace(/\s+/g, ' ').trim(); from.fatigue = from.energy; delete got.energy; last = 'fatigue'; }
    else if (!n.length && got.fatigue && !answered('fatigue')) last = 'fatigue';           // "tired, no energy": a number that follows is tiredness
  };
  let target = null;

  for (const [n, piece] of pieces.entries()) {
    const told = command(piece.text), all = tidy(told ? told.rest : piece.text);
    now = n;
    if (!all.trim()) continue;
    if (piece.q) {                          // tapped: this replaces the old answer
      const t = all.replace(/[.?!;]+(?=\s|$)/g, ',').replace(/\s+/g, ' ').trim().replace(/,$/, '');
      if (!FILLER.test(t)) {
        const word = piece.q === 'fatigue' || piece.q === 'energy' ? KEY_OF(t) : null, q = ['fatigue', 'energy'].includes(word) ? word : piece.q === 'fatigue' && piece.tap === target && last === 'energy' ? 'energy' : piece.q;
        if (ROW(q) === 'fatigue' && piece.tap !== target) { delete got.fatigue; delete got.energy; }
        const say = SCALE[q] && short(t) ? attempt(t, piece.guess) : t;
        put(q, say, piece.tap !== target || (SCALE[q] && scores(say).length > 0)); target = piece.tap;
      }
      continue;
    }
    for (const sentence of all.split(/[.?!;]+(?=\s|$)/)) {
      let s = sentence.trim().replace(/^,\s*/, '');
      if (FILLER.test(s)) continue;
      // "No, 7" or "actually 7" right after a score corrects it
      const fix = /^(?:no|nope|wait|actually|sorry|i mean|make that|or|maybe)\b[\s,]+(?:it's |it was |more like |about |like |maybe |actually |make that |a |an )*(\d+(?:\.\d+)?)$/.exec(s);
      if (fix && last && (SCALE[last] || last === 'oxygen') && got[last] && +fix[1] <= (SCALE[last] ? 10 : 100)) {
        put(last, /^(?:or|maybe)\b/.test(s) ? `${got[last]} or ${fix[1]}` : fix[1], true);
        continue;
      }
      const redo = /^(?:no|nope|wait|actually|sorry|i mean|make that)\b[\s,]+(.*)$/.exec(s);         // "No, 40 minutes" changes how long
      if (redo && last === 'exercise' && got[last] && minutes(got[last]) && minutes(redo[1])) {
        const r = rate(got[last]);
        put(last, [r.rest.replace(LENGTH, ' ').replace(/\s+/g, ' ').trim(), ...r.said, redo[1]].join(', '), true);
        continue;
      }
      const unsure = last && SCALE[last] ? state(last) : null;                          // "8? 10 is worst": "yes" or "no"
      if (unsure && unsure.doubt !== undefined && s.split(' ').length < 4 && !scores(s).length && (YES.test(s) || /^(?:right|correct|that's right)$/.test(s) || NO.test(s))) { put(last, NO.test(s) ? 'no' : String(unsure.doubt), true); continue; }
      const open = last && SCALE[last] && got[last] && !answered(last) ? last : next();
      if (SCALE[open] && short(s) && !ORDER.some((q) => q !== 'other' && fits(q, s, true))) { put(open, attempt(s, piece.guess), true); continue; }
      // "No, my oxygen was 96" or "Change my oxygen to 96": about oxygen only, and instead of what was said before
      const over = /^(?:(?:no|nope|yes|yeah)\b[\s,]+(?=(?:my|the|i|i'm|i've|actually|change|fix)\b)|(?:wait|actually|sorry|i mean|oh)\b[\s,]+|(?:change|fix|correct|redo) (?:my |the )?)+(?=(.*))/.exec(s), instead = over && over[1].search(KEY) >= 0;
      if (instead) s = over[1];
      let cur = null;                       // the question this sentence is on so far
      const before = {};                    // what was said about each question before this sentence
      const seen = new Set(), scored = new Set();          // questions this sentence mentioned, and gave a number for
      for (const part of cut(s)) {
        const { q: named, t } = part;
        if (FILLER.test(t)) continue;
        let q = named;
        if (!q && cur && !(BARE.test(t) && scored.has(cur)) && !((NO.test(t) || YES.test(t)) && answered(cur) && t.split(' ').length < 3 && !/\b(?:problems?|trouble|issues?)\b/.test(t))) q = cur;
        if (!q && last && got[last] && !answered(last) && completes(last, got[last], t)) q = last;
        if (!q) { const n = next(); if (n && fits(n, t)) q = n; }
        if (!q) q = ORDER.find((k) => k !== 'other' && !answered(k) && fits(k, t, true)) || null;
        if (!q && !DONE.test(t) && !NO.test(t) && !YES.test(t)) q = 'other';
        if (!q) continue;
        // a score said again in a new sentence replaces the old one; within a sentence, two numbers mean "not sure"
        const number = SCALE[q] && scores(t).length > 0;
        if (!seen.has(q)) before[q] = got[q] ? got[q].length + 2 : 0;
        const same = number && !scored.has(q) && seen.has(q) && got[q] ? got[q].slice(before[q]) : '';          // "low energy today, maybe a 2" stays together
        put(q, same ? `${same}, ${t}` : t, (number && !scored.has(q)) || (instead && named === q && !seen.has(q)), seen.has(q));
        if (number) scored.add(q);
        seen.add(q); cur = q;
      }
    }
  }
  const answers = {};
  for (const q of ORDER) {
    const a = state(q), both = q === 'fatigue' ? ['fatigue', 'energy'].filter((k) => got[k]) : [q];
    if (a) answers[q] = Object.assign(a, { said: both.map((k) => got[k]).join(', '), from: [...new Set(both.flatMap((k) => from[k]))].sort((x, y) => x - y) });
  }
  return { answers, next: next() };
}
/* Does this piece fill the gap in a half-finished answer? */
function completes(q, had, t) {
  if (SCALE[q]) return scores(t).length === 1;                 // "5 or 6?" is settled by the next number
  const before = read(q, had), after = read(q, `${had}, ${q === 'exercise' ? asPace(had, t) : t}`);
  return !before.ok && (after.ok || (after.minutes || null) !== (before.minutes || null) || (after.pace || null) !== (before.pace || null) || (after.mile || null) !== (before.mile || null));
}
/* Cuts a sentence into pieces, each about one question at most. */
function cut(s) {
  const out = [];
  for (const atom of s.split(/\s*,\s*|\s+(?:and|but|so|then|because|plus)\s+(?!a half)/)) {
    if (!atom.trim()) continue;
    const marks = [];
    for (const m of atom.matchAll(KEY)) {
      const q = TOPICS.find((k) => m.groups[k]);
      const lead = SCALE[q] ? /(?:^|\s)(\d+(?:\.\d+)?) (?:for|on|with|in) (?:my |the )?$/.exec(atom.slice(0, m.index)) : null;   // "6 for breathing"
      if (!marks.length || marks[marks.length - 1].q !== q) marks.push({ q, at: lead ? lead.index : m.index });
    }
    if (!marks.length) { out.push({ q: null, t: atom.trim() }); continue; }
    if (!SCALE[marks[0].q] && /\ban? (?:10|\d)(?:\.\d+)? $/.test(atom.slice(0, marks[0].at))) out.push({ q: null, t: atom.slice(0, marks[0].at).trim() });     // "so an 8 medicines the same"
    else marks[0].at = 0;
    marks.forEach((k, i) => out.push({ q: k.q, t: atom.slice(k.at, i + 1 < marks.length ? marks[i + 1].at : undefined).trim() }));
  }
  return out;
}

root.understand = understand; root.command = command; root.starts = starts;
root.QUESTION_ORDER = ORDER;
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { understand, command, starts, ORDER };
  if (require.main === module) {            // used by pc/checkin.py: a list of check-ins in, a list of answers out
    let text = '';
    process.stdin.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => process.stdout.write(JSON.stringify(JSON.parse(text).map((p) => understand(p).answers))));
  }
}
})(typeof globalThis !== 'undefined' ? globalThis : self);
