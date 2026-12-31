/* Turns what was said into answers. The phone uses this to fill in the screen while the person talks, and
   pc/checkin.py runs the same file (through Node) on the better transcript. Plain rules, no AI: what is not clear is asked, not guessed.

   understand([{ text, q }]) -> { answers: { breathing: { ok, show, value }, ... }, next }. Scores go from 1 to 10, and 10 is always the best.
   guess (phone only) is the number a very short sound most resembles, used when the words make no sense.
   q is set when the person tapped a question to answer it again; everything in that piece then belongs to it. */
(function (root) {
'use strict';
const ORDER = ['breathing', 'sleep', 'overall', 'exercise', 'medicines', 'other'];

/* Exercise is what he did: walking, running, yoga, or something else, each once or more. */
const KINDS = {
  walk: "walk(?!ers?\\b|ways?\\b|-in\\b| in (?:clinic|closet|shower))\\w*|stroll\\w*|hik(?:e|es|ed|ing)|treadmill|steps",
  run: "(?:ran|run|runs|runnings?)(?! (?:out|errands?|into|a (?:fever|temp\\w*)|over|late|low|down))|jog\\w*",
  yoga: "yoga", bike: "bike[ds]?|biking|bicycl\\w*|cycl(?:e|ed|ing)|pedal\\w*", swim: "swim\\w*|swam", stretching: "stretch(?:ed|es|ing)?", weights: "weights|weight ?lifting|lifted", gym: "gym", rehab: "rehab|physical therapy",
  dancing: "danc(?:e|ed|ing)", golf: "golf\\w*", tennis: "tennis|pickleball", pilates: "pilates", 'tai chi': "tai chi", elliptical: "elliptical", rowing: "rowing", stairs: "stairs", gardening: "garden(?!er)\\w*|yard ?work|mow(?:ed|ing)", housework: "housework|chores",
};
const ANY = Object.values(KINDS).join('|');
const WORN = "tired|fatigued|exhausted|worn out|wiped(?: out)?|sleepy|drained|weary|lethargic|sluggish|run ?down|pooped|weak";
const KEYS = {
  breathing: "breath\\w*|lungs?|(?:short-?)?winded|wheez\\w*|out of puff|gasping|respirat\\w*",
  sleep: "sle(?:ep|pt)(?!y)\\w*|insomnia|awake|woke|wak(?:e|ing) up|waking|(?:felt|feel|feeling|well|fully)(?: \\w+)? rested|rested (?:well|badly|poorly)|toss(?:ed|ing)|up (?:all|half the|most of the) night|nightmares?|restless|(?:good|bad|rough|great|terrible|awful|long) night|(?:last|my|the) night (?:was|i'd say)|night's rest",
  overall: "overall|in general|generally|all in all|on the whole|(?<!\\b(?:of|during|through|throughout|in|all|for|at|by) )(?:my|the|whole|entire) day (?:was|has been)|(?:good|bad|great|rough|okay|ok|decent|terrible|awful|lousy|tough|hard|average|normal) day|(?<=^ ?(?:and |so |but )?)today (?:was|has been)"
    + `|(?<=(?:^|\\bi|\\bi've|\\bi'm|\\bi am|\\bbeen|\\bjust|\\breally) ?)(?:feel|felt|feeling)(?: (?:very|so|really|pretty|a bit|a little|kind of|about|like|maybe|just|not|too|an?))* (?:${WORN}|good|great|fine|ok|okay|well|alright|all right|normal|better|worse|bad|awful|terrible|rough|crummy|lousy|horrible|\\d+)`
    + `|${WORN}|(?:low|no|little|lots of|plenty of|good|hardly any|full of) energy|energetic`,
  medicines: "(?:(?:same|usual|regular|normal|no|any|new|extra|all|my|the) )*(?:medicines?|medications?|meds)|pills?|tablets?|capsules?|dose[sd]?|inhalers?|nebuli[sz]ers?|puffs?|prescri\\w*|drugs|vitamins?|supplements?|antibiotics?|steroids?|\\d+ (?:milligrams?|mg|mcg|micrograms?)|taken|" + `skipped my(?! (?:[\\w-]+ ){0,3}?(?:exercis\\w*|work ?out|${ANY})\\b)`
    + "|albuterol|prednisone|tylenol|ibuprofen|advil|aspirin|melatonin|mucinex|symbicort|spiriva|advair|trelegy|breo|ventolin|proair|singulair|benadryl|zyrtec|claritin"
    + "|(?:took|take|used)(?! (?:it easy|to|[\\w-]+ off)\\b)(?!(?: [\\w-]+){0,5}? (?:walk\\w*|run|jog|hike|yoga|swim|ride|class|nap|shower|bath|break|rest|while|time|bike|stairs|treadmill|elliptical|dog|[A-Z]+))",
  exercise: `exercis\\w*|work(?:ed)? ?out|${ANY}|took it easy|sat around|stayed in bed|did nothing|didn't do anything|rested|rest day|pace|minute[ -]miles?|miles? (?:an|per|a) hour|mph`,
  other: "oxygen|o2|sats?|saturations?|pulse,? ?ox\\w*|oxi?meter|spo2|tiredness|fatigue|weariness|lethargy|exhaustion|energy|stamina|nap(?:s|ped)?|heart rate|pulse|blood pressure|temperature|weigh(?:ed|s|t)?|pain\\w*|headache\\w*|cough\\w*|fever|dizz\\w*|appetite|swollen|swelling|nause\\w*|phlegm|mucus|sneez\\w*|chills|unusual|out of the ordinary|(?:nothing|anything) (?:else|new|to (?:add|report))",
};
const KEY = new RegExp(ORDER.map((q) => `(?<${q}>\\b(?:${KEYS[q]})\\b)`).join('|'), 'g');
const SCALE = { breathing: 1, sleep: 1, overall: 1 }, OPEN = { medicines: 1, other: 1 };      // a number from 1 to 10, 10 is the best; or whatever he says

/* ---------- numbers ---------- */
const SMALL = 'zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen'.split(' ');
const TENS = { twenty: 20, thirty: 30, forty: 40, fifty: 50, sixty: 60, seventy: 70, eighty: 80, ninety: 90 };
const ORD = 'third fourth fifth sixth seventh eighth ninth tenth'.split(' ');
function tidy(text) {
  return ` ${text || ''} `.toLowerCase().replace(/[\u2018\u2019]/g, "'").replace(/\bto-day\b/g, 'today').replace(/\s+/g, ' ')
    .replace(/(\d),(?=\d{3}\b)/g, '$1').replace(/%/g, ' percent')
    .replace(/\b0 ?2(?= (?:was|is|were|level|levels|sats?|read|reading|said|at)\b)/g, 'o2').replace(/\bo[ -](?:2|two)\b/g, 'o2').replace(/\bpulse,? ox,?(?=\s)/g, 'pulse ox')                  // "O two"
    .replace(/\bover[ -]all\b/g, 'overall').replace(/\b(an? [a-z]+)'s(?= *(?:$|[.,]))/g, '$1').replace(/^ (?:do|to|too) (?=(?:walks|runs)\b)/, ' 2 ')
    .replace(/\ban ate\b/g, 'an 8').replace(/\bafore\b/g, 'a 4').replace(/\ba sex\b/g, 'a 6').replace(/\ba fi[sf]e\b/g, 'a 5')                                  // how a small speech model hears "an eight", "a four"
    .replace(new RegExp(`\\b(an?|of|on) (${ORD.join('|')})\\b(?! (?:time|day|of)\\b)`, 'g'), (m, a, w) => `${a} ${ORD.indexOf(w) + 3}`)
    .replace(new RegExp(`\\b(${Object.keys(TENS).join('|')})(?:[ -](${SMALL.slice(1, 10).join('|')}))?\\b`, 'g'), (m, t, o) => TENS[t] + (o ? SMALL.indexOf(o) : 0))
    .replace(/\b(?:a|one) hundred\b/g, '100')
    .replace(new RegExp(`\\b(${SMALL.filter((w) => w !== 'one').join('|')})\\b`, 'g'), (w) => SMALL.indexOf(w))
    .replace(/\b(an?|was|is|say|it's|about|maybe|like|breathing|sleep|slept|overall|level|just|only) one\b(?! (?:of|thing|more)\b)/g, '$1 1')
    .replace(/\bone (hours?|minutes?)\b/g, '1 $1').replace(/^ one[ .]*$/, ' 1 ')
    .replace(new RegExp(`\\b(skipped|missed|forgot) ((?:my|the) [^,.?!]{1,30}? and) (?=(?:my|the)\\b)`, 'g'), '$1 $2 $1 ')                     // "I skipped my walk and my pills"
    .replace(/\b(didn't|did not|couldn't) ([^,.?!]{1,60}? or) (?=(?:go|do|get|walk|run|jog|swim|bike|hike|stretch|exercise|take|have|any) )/g, '$1 $2 $1 ')
    .replace(/\b(\d+) and a half\b/g, '$1.5').replace(/\b(\d+) point (\d)\b/g, '$1.$2')
    .replace(/\b(?:[01]|one) ?(?:to|-) ?10\b/g, ' ').replace(/ ?(?:out of|\/) ?10\b/g, '')                // the scale itself, "1 to 10"
    .replace(/\bbetween (\d+) and (\d+)/g, '$1 to $2');
}
/* ---------- exercise that is not his, or not today ----------
   "My wife went for a run", "I walked yesterday", "I'm going to walk tomorrow", "I ran some errands". Such a word is put in CAPITALS here. Everything else
   is in small letters by now, so no rule takes it for exercise, and the sentence is kept as a note under Other. */
const MOVE = `(?:exercis\\w*|work(?:ed|ing)? ?out|${ANY})\\b`;
const FAMILY = "wife|husband|spouse|partner|girlfriend|boyfriend|mom|mother|dad|father|parents|sons?|daughters?|kids?|child|children|grand(?:kids?|sons?|daughters?|children|ma|pa|mother|father)|brothers?|sisters?|cousins?|aunt|uncle|nephews?|nieces?";
const THEM = `(?:(?:(?:my|our|the|his|her|their|an?|some|one of (?:my|our)) (?:[a-z]+ )?)?(?:${FAMILY})|(?:my|our|the|his|her|their|an?|some|one of (?:my|our)) (?:[a-z]+ )?(?:friends?|buddy|neighbou?rs?|roommate|boss|coworkers?|doctor|doc|nurse|therapist|trainer|caregiver|family|guys?|people)|everyone|everybody|someone|somebody)\\b(?!'s)`;
const THING = "(?:my|our|the|his|her) (?:dogs?|cats?|puppy|nose|eyes?|car|engine|fridge|mind|water|movie|show|game|meeting)(?= (?:[a-z]+ )?(?:went|ran|runs?|running|was|were|is|are|has|had|got|did|walked|needed|wanted|kept|started)\\b)";
const OTHERS = `(?:${THEM}|${THING}|(?:he|she|they)(?:'\\w+)?\\b)`;
const HIM = /\b(?:i|we|me|us|myself|ourselves|(?:i|we)'\w+)\b/;
const CLAUSE = new RegExp(`([.?!;]+(?=\\s|$)|,|\\b(?:but|so|because|while|although|though|plus)\\b|(?<!\\bme )\\b(?:and|then|after|before|when|until|if|since|that)\\b(?=(?: (?:then|also|just|maybe))* ${OTHERS})|\\b(?:and|then)\\b(?=(?: (?:then|also|just|maybe))* (?:i|we|(?:i|we)'\\w+|today(?= [a-z])|yesterday|tomorrow)\\b)|(?<!\\b(?:than|as|like) )(?=\\b(?:today|yesterday|tomorrow) (?:i|we)\\b))`);
const OTHERS_FIRST = new RegExp(`^(?: |and |oh |also |well |yeah |um |uh |then |today |yesterday |this morning |tonight )*${OTHERS}`);
const DAY = /\byesterday's\b|(?<!\b(?:than|as|like|since|unlike|did|to) )\b(?:yesterday(?!')|tomorrow|the other day|\w+ days ago|(?:last|next) (?:week|weekend|month|year|summer|winter|spring|fall)|(?:on|last|next) (?:mon|tues|wednes|thurs|fri|satur|sun)day)\b/, TODAY = /\b(?:today|tonight|again|this (?:morning|afternoon|evening))\b/;
/* the small words between "didn't" or "was going to" and the exercise: "didn't get to go for my usual 20 minute walk" */
const GAP = "(?:(?:go|going|gone|do|doing|done|get|getting|take|taking|taken|try|trying|make|have|had|be|been|start|end up|manage|made it|bother|got to|(?:get|got) around to|feel like|feel up|want|able|up|(?:enough )?(?:energy|time|strength|breath|chance)(?: left)?(?= (?:to|for))|enough|really|actually|even|also|maybe|just|probably|ever|out|back|to|for|an?|any|some|my|the|our|much of a|morning|evening|afternoon|nightly|daily|usual|normal|regular|today|today's|tonight|outside|\\d+(?:\\.\\d+)?|half|hours?|minutes?|miles?)[ -])*";
const NICE_GAP = `(?:${GAP}(?:(?:good|nice|long|short|little|quick|proper|real) )?)`, TO_DO = "going to(?! (?:the|an?|my|yoga|golf|tennis|pilates|rehab|physical)\\b)";
const MORE = "(?:more|further|farther|longer|faster|harder)", JOINED = `(?:(?:,? (?:or|and|then)(?: then)?(?: maybe)?|,(?= (?:do|go|get|take|try)\\b)) (?:(?:do|go|get|take|try|for|to|out|an?|my|any|some|the|\\d+|minutes?|hours?)[ -])*${MOVE})*`;
const ONE_DAY = `(?:(?:i'm|i am|we're|we are)(?: [a-z]+)? (?:${TO_DO}|(?:planning|hoping) (?:to|on|for))|gonna|(?:i|we)'ll|will|(?<!\\b(?:was|were) )supposed to|(?<!\\b(?:didn't|did not|don't|do not|not|never|wouldn't) )(?:need|needs|want|wants|plan|hope|have|told me|asked me|wants me) to|(?:should|must|might|may|would)(?! have\\b|'ve)|let's|if (?:i|we)|used to|(?:usually|normally|typically)(?: i| we)?|felt like)`;
const NOT_NOW = [
  new RegExp(`\\b${ONE_DAY} ${NICE_GAP}${MOVE}${JOINED}`, 'g'),                                                                       // "I'll walk", "I should walk more"
  new RegExp(`\\b(?:should|could|would|wish)\\b[a-z' ]{1,20} ${NICE_GAP}${MOVE}(?= ${MORE}\\b)`, 'g'),                                       // "I should have walked more"
  new RegExp(`\\bwatch(?:ed|ing)?(?: (?!and\\b|then\\b|on\\b)[a-z']+){0,4}? ${MOVE}`, 'g'),                                              // "I watched golf"
  new RegExp(`\\b(?:drove|took|take|brought|picked|dropped)(?: up| off)? (?:${THEM}|him|her|them)(?: up| off)? (?:to|at|from) (?:(?:the|an?|his|her|their) )?${MOVE}`, 'g'),
  // "ran" without running
  /\b(?:ran|runs?|running)\b(?= (?:(?:an?|some|few|couple|of|my|the|all|these|several|many|lots?|quick|little|bunch|more|other|\d+|[a-z]+'s) )*errands?\b)/g,
  /\b(?:ran|runs?|running)\b(?= (?:(?:over|back|out|up|down|by) )?(?:to|by) (?:(?:the|an?|my|our) )?(?:get|grab|pick|buy|answer|catch|(?:[a-z]+ )?(?:store|supermarket|market|shops?|pharmacy|bank|post office|mall|doctor|dentist|hospital|clinic|library|gas station|office|school|airport)|drug ?store|grocer\w*|cvs|walgreens|walmart|target|costco|bathroom|restroom|toilet|car|door|phone|kitchen)\b)/g,
  /\b(?:ran|runs?|running)\b(?= (?:into|(?:an? (?:bit|little) )?(?:late|behind|short)|on (?:empty|fumes|no|little|very little|\d)|an? (?:bath|meeting|load|business)|the (?:dishwasher|washer|dryer|vacuum|water|bath|meeting|heat|heater|ac|air|fan|shower)|in the family|nose|(?:some )?tests?)\b| around(?! (?:the|my|our) (?!house|kitchen|place)))/g,
  /(?<=\b(?:had the|grocery|store|coffee|pharmacy|food|trial|dry|in the long) )runs?\b/g,
];
const MOVES = new RegExp(`\\b${MOVE}`, 'g'), loud = (m) => m.toUpperCase(), ASIDE = /[A-Z]/;
const HURTS = /\b(?:winded|breath\w*|puff\w*|wheez\w*|gasping|tired|exhausted|dizzy|trouble|hard|struggl\w*|difficult\w*|couldn't|can't|stop\w*|rest|fell|slipped|tripped|hurt|pain\w*|sore)\b/, ON_STAIRS = /\b(?:(?:walk\w*|ran|run\w*) (?=(?:(?:up|down|the|my|our|an?|and|some|few|flights?|of|\d+) )*stairs))?((?:(?:up|down|the|my|our|an?|and|some|few|flights?|of|\d+) )*)stairs\b/g;
function notNow(text) {
  return text.split(CLAUSE).map((c) => {
    if (!c || c.search(MOVES) < 0) return c;
    if ((DAY.test(c) && !TODAY.test(c)) || (OTHERS_FIRST.test(c) && !HIM.test(c))) return c.replace(MOVES, loud);
    if (HURTS.test(c) && !/\b(?:did|do|doing) (?:[a-z\d]+ ){0,3}stairs|\bminutes?\b|\btimes\b|exercise/.test(c)) c = c.replace(ON_STAIRS, (m) => m.replace(MOVES, loud));      // "winded going up the stairs" is about breathing
    for (const rx of NOT_NOW) c = c.replace(rx, (m) => m.replace(MOVES, loud));
    return c;
  }).join('');
}

// a number counts as a score only on its own: "a 6, ..." and "a 6 today" do, "2 kids", "6 hours" and "at 3" do not
const AFTER = `(?=\\s*(?:$|[.,;!?)-]|(?:and|or|but|so|then|to|today|tonight|yesterday|overall|now|right|maybe|probably|i|i'd|i'm|for|on|in|at|with|when|after|before|because|most|all|this|the|just|again|too|also|though|which|if|until|during|by|no|not|yeah|um|uh|as|it|my|ish|same|nothing|${KEYS.breathing}|${KEYS.sleep}|${KEYS.medicines}|walk\\w*|yoga|[A-Z]+)\\b))`;
const SCORE = new RegExp(`(?<![\\d.:$])(?<!\\b(?:at|until|till|since|by) )(\\d+(?:\\.\\d+)?)(?![\\d:]|\\.\\d)${AFTER}`, 'g');
const scores = (t) => [...new Set([...t.matchAll(SCORE)].map((m) => +m[1]).filter((n) => n >= 1 && n <= 10))];
const BARE = /^(?:then|um|uh|like|maybe|about|probably|a|an|it's|it was|was|is|i'd say|say|just|only|\s)*\d+(?:\.\d+)?(?: today| tonight| i'd say)?$/;

/* ---------- reading each answer ---------- */
const NO = /^(?:um |uh |oh )?(?:no|nope|nah|none|nothing|not really|not today)\b/, YES = /^(?:um |uh |oh )?(?:yes|yeah|yep|yup|i did)\b/;
const DONE = /\b(?:that's (?:it|all|about it)|that is (?:it|all)|i'm done|all good)\b/;
const FILLER = /^(?:ok|okay|um+|uh+|hmm+|so|well|and|let me see|let's see|let me think|alright|all right|hi|hello|thanks?|thank you|good evening|good ?night|you|bye|see|like|(?:start )?record(?:ing)?|,|\s)*$/;
const nice = (t) => { const s = t.toLowerCase().trim().replace(/\s+([,.])/g, '$1').replace(/^[,\s]+|[,\s]+$/g, '').replace(/\bi\b/g, 'I'); return s.charAt(0).toUpperCase() + s.slice(1); };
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
  for (const d of t.matchAll(/\b(?:(half|quarter)(?: an?| of an?)? mile|(\d+(?:\.\d+)?|a couple(?: of)?|an?|one) miles?( and a half)?)\b/g)) miles = (miles || 0) + (d[1] ? (d[1] === 'half' ? 0.5 : 0.25) : (parseFloat(d[2]) || (/couple/.test(d[2]) ? 2 : 1)) + (d[3] ? 0.5 : 0));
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
const PACE = [['easy', /\b(?:slow\w*|(?<!took it )eas(?:y|ily)|light\w*|gentl[ey]|leisurely|relaxed|not (?:too |very |so |that )?(?:fast|hard|quick))\b/],
  ['hard', /\b(?:fast|brisk\w*|hard|intens\w*|vigorous\w*|quick\w*|strenuous)\b/], ['moderate', /\b(?:moderate\w*|medium|normal|steady|regular|average|ok|okay)\b/]];
/* Everything he did, in order: { kind, times, minutes, pace, mile }. The same thing said twice is one walk; "another", or another time of day, makes two. */
const KIND = new RegExp(Object.entries(KINDS).map(([k, rx]) => `(?<${k.replace(' ', '_')}>\\b(?:${rx})\\b)`).join('|'), 'g');
/* What he did not do: "I didn't walk", "I skipped my walk", "I was going to run but I didn't", "too tired to walk". "I didn't walk much" is still a walk. */
const NEVER = "(?:no(?! (?:walked|ran|jogged)\\b)|never|didn't|did not|don't|do not|couldn't|could not|can't|cannot|haven't|have not|hadn't|wouldn't|won't|instead of|rather than|without|forgot|cancel+ed|(?<!\\b(?:didn't|did not|never) )(?:skip|skipped|skipping|miss|missed)|too [a-z]+(?: [a-z]+)?(?= (?:to|for)\\b))";
const ISNT = "(?:not|wasn't|weren't|isn't)", ISNT_GAP = "(?:(?:able|up|going|enough|in the mood|feeling|to|for|do|doing|go|any|well|strong|get|getting|out|take|taking|an?(?= (?:walk|run|jog|hike)\\b)) )*";
const MEANT = `(?:(?:was|were)(?: [a-z]+)? (?:${TO_DO}|(?:planning|hoping|supposed|meaning|about|intending) (?:to|on|for)|thinking (?:about|of))|(?:should|could|would|(?:i|we)'d)(?:'ve| have| of)|(?:meant|wanted|hoped|planned|intended) (?:to|on)|had planned|thought about|considered|wish(?:ed)? (?:i|we) (?:had|could|could have|went|did))`;
const UNDONE = `(?:(?:${NEVER} ${GAP}|${ISNT} ${ISNT_GAP})|${MEANT} ${NICE_GAP})`;
const NOT = new RegExp(`\\b${UNDONE}${MOVE}(?! (?:much|far|long|a lot|as|so|that|very|too|for long|${MORE}|enough|until|till|before|without|all)\\b)${JOINED}(?: (?:for|about|around|like|maybe|full|an?|at|half|\\d+(?:\\.\\d+)?|hours?|minutes?|miles?|and a half|pace)(?= |,|$))*|\\b${MOVE}(?: class| session)? (?:(?:was|got) cancel+ed|(?:didn't|never) happen(?:ed)?)\\b`, 'g');
const ANYWAY = /^[^,]{0,25}?(?:,| (?=(?:but|and|so)\b)) ?(?:(?:but|and|so|then|i|we|still|finally|eventually|actually) )*(?:did|went)(?: (?:it|that|so|one|anyway|though|today|eventually|finally|in the end|after all))*\s*(?:,|$)/;        // "... but I did"
const LESS = /^[^,]{0,25}?(?:,| (?=(?:but|and|so)\b)) ?((?:(?:but|and|so|i|we|it was) )*(?:only|just|ended up|managed|made it|did|got|more like|stopped|lasted)\b[^,]*(?:\d|half|\bmile)[^,]*)/;                       // "... but only did 20 minutes"
const DID = /^(?:(?:but|and|so|i|we|still|finally|eventually|actually) )*(?:did|went)(?: (?:it|that|so|one|anyway|though|today|eventually|finally|in the end|after all))*$/;
const WAS_TO = new RegExp(`\\b${MEANT}`);
const DIDNT = /^(?:(?:but|and|though|i|we|today) )*(?:not (?:today|me|this time)|(?:didn't|did not|couldn't|could not|haven't|have not|wasn't able to|skipped it)(?: (?:today|tonight|this time|go|do it|do that|do any|feel like it|feel up to it|get to(?: it)?|manage(?: it)?|make it|have time|at all))*)$/;
function done(t) {                                            // without what he did not do. not = there was some of that
  let not = false;
  const rest = t.replace(NOT, (m, pos) => {
    const after = t.slice(pos + m.length), less = LESS.exec(after);
    if (ANYWAY.test(after)) return m;
    if (less && less[1].search(MOVES) < 0) return ` ${m.match(MOVES)[0]} `;
    not = true;
    return ' ';
  });
  return { rest, not };
}
const AGAIN = /\b(?:another|again|more|second|later|then|afternoon|evening|tonight|night)\b/;
const PARTS = [/\bmorning\b/, /\b(?:noon|midday|lunch\w*)\b/, /\bafternoon\b/, /\b(?:evening|tonight|night|dinner|supper)\b/];
function mentions(t) {
  const out = [];
  let loose = '';                                              // "30 minutes, walking": said before the word it belongs to
  for (const atom of done(t).rest.split(/,|\s(?=(?:and|but|then|plus|followed|after|before)\b(?! a half))/)) {
    if (ASIDE.test(atom) && atom.search(KIND) < 0) continue;
    let m = [...atom.matchAll(KIND)].map((x) => ({ kind: Object.keys(KINDS).find((k) => x.groups[k.replace(' ', '_')]), at: x.index, end: x.index + x[0].length, word: x[0] }));
    if (m.some((x) => x.word !== 'treadmill' && x.word !== 'steps')) m = m.filter((x) => x.word !== 'treadmill' && x.word !== 'steps');      // "ran on the treadmill"
    m = m.filter((x, i) => !i || x.kind !== m[i - 1].kind);
    m = m.filter((x, i) => !(m[i + 1] && m[i + 1].kind === 'stairs' && /^ (?:(?:up|down|the|my|our|an?|and|some|few|flights?|of|\d+) )*$/.test(atom.slice(x.end, m[i + 1].at))));       // "walked up the stairs"
    if (!m.length) { if (out.length) out[out.length - 1].t += `, ${atom}`; else loose += `${atom}, `; continue; }
    const first = atom.slice(0, m[0].at).search(LENGTH) >= 0;                                   // "20 minutes of walking 10 minutes of yoga"
    m.forEach((x, i) => out.push({ kind: x.kind, t: atom.slice(!i ? 0 : first ? m[i - 1].end : x.at, i === m.length - 1 ? undefined : first ? x.end : m[i + 1].at) }));
    if (loose) { out[0].t = loose + out[0].t; loose = ''; }
  }
  return { out, loose };
}
function details(t) {
  const r = rate(t), n = [...t.matchAll(/\b(\d|a couple(?: of)?)(?: (?:\d+[ -]minute|[a-z]+))?(?: [a-z]+)? (?:walks|runs|jogs|times|sessions|classes|hikes|rides|swims|strolls)\b/g)].map((m) => +m[1] || 2).pop();
  let minutes = lengths(r.rest), { mile, shown } = r, times = n || (/\btwice\b/.test(t) ? 2 : 1);
  if (minutes === null) { const b = /(?:^|[,.] ?)\s*(?:about |maybe |like |for )*(\d+)\s*(?=$|[,.])/.exec(r.rest.trim()); if (b && +b[1] > 0) minutes = +b[1]; }
  if (minutes === null) { const b = /\bfor (?:about |like |maybe |around )*(\d+)\s*(?=$|,)/.exec(r.rest); if (b && +b[1] >= 5) minutes = +b[1]; }                // "yoga for twenty"
  if (times > 1 && minutes && (/\b(?:each|apiece)\b/.test(t) || /\b\d \d+[ -]minute\b/.test(t) || /\b(?:minutes?|hours?) (?:twice|\d times)\b|\b(?:twice|\d times)(?: today)? for\b/.test(t))) minutes *= times;
  if (times === 1) times = Math.max(1, PARTS.filter((p) => p.test(t)).length);
  if (minutes === null && mile && r.miles) minutes = Math.round(mile * r.miles);                // "2 miles at a 20-minute pace"
  const miles = r.miles && Math.round(r.miles * (times > 1 && /\b(?:each|apiece)\b/.test(t) ? times : 1) * 100) / 100;
  if (!shown && miles) shown = `${miles} mile${miles === 1 ? '' : 's'}`;
  if (!mile && minutes && miles && minutes / miles >= 4 && minutes / miles <= 90) mile = tenth(minutes / miles);
  return { times, minutes, pace: (PACE.find((p) => p[1].test(t)) || [null])[0], mile, miles, shown };
}
function add(list, b, another) {
  const a = list.find((x) => x.kind === b.kind);
  if (!a) { list.push(b); return; }
  if (!another && (!a.minutes || !b.minutes || a.minutes === b.minutes)) {                      // the same one, said again or with more detail
    Object.assign(a, { times: Math.max(a.times, b.times), minutes: a.minutes || b.minutes, pace: b.pace || a.pace, miles: b.miles || a.miles, ...(b.mile || !a.shown ? { mile: b.mile || a.mile, shown: b.shown } : {}) });
    return;
  }
  const mile = a.mile && b.mile && a.minutes && b.minutes ? tenth((a.minutes + b.minutes) / (a.minutes / a.mile + b.minutes / b.mile)) : null;         // total time over total distance
  const miles = a.miles && b.miles ? Math.round((a.miles + b.miles) * 100) / 100 : null;
  Object.assign(a, { times: a.times + b.times, minutes: (a.minutes || 0) + (b.minutes || 0) || null, pace: a.pace && b.pace && a.pace !== b.pace ? 'mixed' : a.pace || b.pace, mile, miles, shown: mile ? `${mile} min/mile` : miles && `${miles} miles` });
}
function activities(t) {
  const { out, loose } = mentions(t), list = [];
  for (const { kind, t: said } of out) add(list, { kind, ...details(said) }, AGAIN.test(said));
  return { list, loose };
}
const long = (min) => (min >= 90 && min % 30 === 0 ? `${min / 60} hours` : `${min} min`);
const title = (a) => a.kind.charAt(0).toUpperCase() + a.kind.slice(1) + (a.times > 1 ? ` ×${a.times}` : '');
const describe = (a) => [title(a) + (a.minutes ? `${a.times > 1 ? ',' : ''} ${long(a.minutes)}` : ''), a.shown || a.pace].filter(Boolean).join(', ');
/* The exercise of several check-ins as one day's (for history.js, which keeps no words to read again). */
function together(lists) {
  const list = [];
  for (const b of lists.flat()) add(list, { ...b }, false);
  return { list, show: list.map(describe).join(' + ') || 'None' };
}
const READ = {
  scale(t, q) {
    const n = scores(t), h = q === 'sleep' && /\b(\d+(?:\.\d+)?)(?: (?:to|or) \d+)? hours?\b/.exec(t), more = h ? { hours: +h[1] } : {};
    if (n.length === 1 && doubtful(t, n[0])) return { ok: false, show: `${n[0]}? 10 is best`, doubt: n[0], ...more };
    return n.length === 1 ? { ok: true, show: String(n[0]), value: n[0], ...more } : { ok: false, show: n.length ? `${n.slice(0, 3).join(' or ')}?` : 'What number?', ...more };
  },
  exercise(t) {
    const { list, loose } = activities(t);
    if (list.length) {                                         // brief: when it is too long for the screen, what he did matters more than how long
      const all = list.map(describe).join(' + '), some = list.map((a) => title(a) + (a.minutes ? ` ${long(a.minutes)}` : '')).join(' + ');
      return { ok: true, show: all, ...(all.length > 32 ? { brief: some.length > 32 ? list.map(title).join(' + ') : some } : {}), value: true, list, text: nice(t) };
    }
    const min = lengths(rate(loose).rest);
    if (min === null && done(t).not) return { ok: true, show: 'None', value: false, list, text: nice(t) };
    if (min === null && /\b(?:no|nope|nah|none|didn't|did not|not today|nothing|couldn't|rest day|rested|skipped|took it easy|sat around|stayed in bed)\b/.test(t)) return { ok: true, show: 'None', value: false, list, text: nice(t) };
    return { ok: false, show: min ? `${long(min)}, what kind?` : 'What kind?', value: true, list, minutes: min, text: nice(t) };
  },
  medicines: (t) => ({ ok: true, show: nice(t), value: true, text: nice(t) }),                  // his own words, as they are
  other(t) {
    t = t.toLowerCase();
    const left = t.replace(DONE, ' ').replace(/\b(?:no|nope|nah|none|nothing|not|really|else|unusual|other|notes?|than|that|to|add|report|new|much|today|just|i|don't|think|so|but|everything|is|was|fine|normal|good|out of the ordinary|special|happened|weird|strange|odd|different|anything|can|of|major|big|at all|it|it's|all|the same|as usual|worth mentioning|comes to mind|for)\b/g, ' ');
    if (!/[a-z]{2}/.test(left)) return { ok: true, show: 'Nothing', value: false };
    if (YES.test(t.trim()) && t.trim().split(' ').length < 3) return { ok: false, show: 'What was it?' };
    const text = nice(t.replace(/,? (?:and |but )?(?:no|nope|nothing(?: else)?)$/, '')), n = OXYGEN.test(t) ? [...t.replace(/\b\d+ ?(?:minutes?|hours?|times?|pounds|degrees|beats)\b/g, ' ').replace(/\b(?:heart rate|pulse(?! ?ox)|temperature|weight?|blood pressure)\b[^,]*/g, ' ').matchAll(/(?<![\d.])\d+(?:\.\d+)?/g)].map(Number).filter((x) => x >= 50 && x <= 100) : [];
    return { ok: true, show: text, value: true, text, ...(n.length ? { oxygen: [Math.min(...n), Math.max(...n)] } : {}) };
  },
};
const OXYGEN = /\b(?:oxygen|o2|sats?|saturations?|pulse,? ?ox\w*|oxi?meter|spo2)\b/;
const read = (q, t) => READ[SCALE[q] ? 'scale' : q](t, q);
/* "Terrible, a nine" does not fit a scale where 10 is the best, and "shortness of breath was a seven" could mean either, so the number is checked, not believed. */
const FINE = 'good|great|fine|easy|perfect|excellent|wonderful|amazing', POOR = `bad|badly|poorly|terribl[ey]|awful|horrible|hard|rough|lousy|insomnia|restless|toss(?:ed|ing)|nightmares?|up all night|trouble|problems?|short of breath|winded|wheezing|wheezy|out of puff|gasping|(?:low|no|little) energy|${WORN}`;
const FLIP = new RegExp(`\\b(?:not|wasn't|isn't|never|nothing|no|without|didn't) (?:\\w+ ){0,2}?(?:(${FINE}|well|energetic)|(${POOR}))\\b`, 'g');
function doubtful(t, n) {
  const s = t.replace(/\ba (?:good|great) (?=\d)/g, ' ').replace(/\bno energy\b/g, 'low energy').replace(FLIP, (m, fine) => (fine ? ' bad ' : ' good '))
    .replace(new RegExp(`\\b(?:a (?:little|bit)|slightly|somewhat|kind of|sort of) (?:${POOR})\\b`, 'g'), ' ');
  if (/\b(?:shortness of breath|breathlessness|(?:trouble|difficulty) breathing|wheezing)\b/.test(t)) return true;
  const fine = new RegExp(`\\b(?:${FINE}|slept (?:\\w+ )?well|like a (?:baby|log|rock)|soundly|lots of energy)\\b`).test(s), poor = new RegExp(`\\b(?:${POOR})\\b`).test(s);
  return (fine && !poor && n <= 3) || (poor && !fine && n >= 7);
}

const KEY_OF = (t) => { const m = [...t.matchAll(KEY)][0]; return m ? ORDER.find((k) => m.groups[k]) : null; };
/* A few words where a number was asked for: "for" is a four. Otherwise the words themselves, so the screen asks again. */
const ALIKE = { for: 4, fore: 4, vor: 4, do: 2, to: 2, too: 2, won: 1, want: 1, ate: 8, late: 8, hate: 8, x: 6, sex: 6, sicks: 6, vive: 5, then: 10, tree: 3, free: 3 };
const bare = (t) => t.replace(/^(?:(?:an?|the|about|maybe|like|um|uh|it's|it was) )+/, '');
function attempt(t, guess) {
  const w = bare(t).replace(/[^a-z]/g, '');
  return Object.hasOwn(ALIKE, w) ? String(ALIKE[w]) : guess != null ? String(guess) : t;
}
const short = (t) => !ASIDE.test(t) && bare(t).split(' ').length <= 2 && !scores(t).length && t.search(KEY) < 0 && !NO.test(t) && !YES.test(t) && !DONE.test(t);

/* "I walked 30 minutes." "Twenty minutes." That is the pace, not more walking. */
const PLAIN = new RegExp(`^(?:um |uh |at |for )*${ABOUT}(\\d+(?:\\.\\d+)?)(${MIN})?$`);
function asPace(had, t) {
  const a = activities(had).list.pop(), m = PLAIN.exec(t);
  return a && a.kind !== 'yoga' && a.minutes && !a.mile && !a.pace && m && +m[1] !== a.minutes && +m[1] >= 10 && +m[1] <= 45 ? `${m[1]} minute pace` : t;
}
/* Does this piece, which names no topic, add to the exercise just mentioned? "Twenty minutes." "Slow." */
const adds = (t) => (minutes(t) !== null || rate(t).mile !== null || rate(t).miles !== null || PLAIN.test(t) || /\b(?:slow\w*|easy|brisk\w*|fast|leisurely|twice|\d times)\b/.test(t)) && t.split(' ').length < 9;

/* Could this piece, which names no topic, be an answer to question q? "strong" leaves out a plain yes or no. */
function fits(q, t, strong) {
  if (SCALE[q]) return scores(t).length > 0;
  if (!strong && (NO.test(t) || YES.test(t))) return true;
  if (q === 'medicines') return /\b(?:same|usual|chang\w*|extra|missed|skipped)\b/.test(t);
  if (q === 'exercise') return minutes(t) !== null || /\b(?:not today|rest day)\b/.test(t);
  return !strong;
}

/* ---------- things said to the page itself, not answers ---------- */
const clean = (s) => s.toLowerCase().replace(/\u2019/g, "'").replace(/[^a-z' ]+/g, ' ').replace(/\s+/g, ' ').trim()
  .replace(/^(.{3,}?)(?: \1)+(?: \S+){0,2}$/, '$1').replace(/^((\S+) .+) \2$/, '$1')                                              // a small speech model sometimes repeats itself
  .replace(/^(?:(?:okay|ok|um|uh|so|and|now|please|hey|can you|could you|would you) )+(?=\S)/, '').replace(/ (?:please|now|to me|sir)$/, '');
const NAMES = { breathing: 'breathing', sleep: 'sleep', sleeping: 'sleep', overall: 'overall', 'overall score': 'overall', exercise: 'exercise', walk: 'exercise', walking: 'exercise', run: 'exercise', yoga: 'exercise', pace: 'exercise',
  medicines: 'medicines', medicine: 'medicines', medications: 'medicines', medication: 'medicines', meds: 'medicines', pills: 'medicines', other: 'other', others: 'other', 'other notes': 'other', 'other note': 'other', notes: 'other', 'anything else': 'other' };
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
      return { do: c ? c[0] : 'change', q: change ? NAMES[change[1]] : null, rest: before ? before.rest : m[1] };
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
  const state = (q) => (got[q] ? read(q, got[q]) : null);
  const answered = (q) => { const s = state(q); return !!(s && s.ok); };
  const next = () => {                      // the first open question after the last one, then any skipped earlier
    const from = last ? ORDER.indexOf(last) + 1 : 0;
    return [...ORDER.slice(from), ...ORDER.slice(0, from)].find((q) => !answered(q)) || null;
  };
  const put = (q, t, fresh, inSentence) => {
    if (got[q] && !fresh && !inSentence) {
      if (q === 'exercise') t = asPace(got[q], t);
      if (got[q].includes(t) && !AGAIN.test(t)) { last = q; return; }
    }
    from[q] = fresh || !got[q] ? [now] : [...new Set([...from[q], now])];
    got[q] = fresh || !got[q] ? t : `${got[q]}, ${t}`; last = q;
  };
  let target = null;

  for (const [n, piece] of pieces.entries()) {
    const told = command(piece.text), all = notNow(tidy(told ? told.rest : piece.text));
    now = n;
    if (!all.trim()) continue;
    if (piece.q) {                          // tapped: this replaces the old answer
      const t = all.replace(/[.?!;]+(?=\s|$)/g, ',').replace(/\s+/g, ' ').trim().replace(/,$/, '');
      if (!FILLER.test(t)) {
        const q = piece.q;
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
      if (fix && last && SCALE[last] && got[last] && +fix[1] <= 10) {
        put(last, /^(?:or|maybe)\b/.test(s) ? `${got[last]} or ${fix[1]}` : fix[1], true);
        continue;
      }
      const redo = /^(?:no|nope|wait|actually|sorry|i mean|make that)\b[\s,]+(.*)$/.exec(s);         // "No, 40 minutes" changes how long
      if (redo && last === 'exercise' && got[last] && minutes(got[last]) && minutes(redo[1]) && redo[1].search(KEY) < 0) {
        const m = [...rate(got[last]).rest.matchAll(LENGTH)].pop();                                 // the last length said is the one being corrected
        put(last, got[last].slice(0, m.index) + ` ${redo[1]} ` + got[last].slice(m.index + m[0].length), true);
        continue;
      }
      const unsure = last && SCALE[last] ? state(last) : null;                          // "8? 10 is worst": "yes" or "no"
      if (unsure && unsure.doubt !== undefined && s.split(' ').length < 4 && !scores(s).length && (YES.test(s) || /^(?:right|correct|that's right)$/.test(s) || NO.test(s))) { put(last, NO.test(s) ? 'no' : String(unsure.doubt), true); continue; }
      const open = last && SCALE[last] && got[last] && !answered(last) ? last : next();
      if (SCALE[open] && short(s) && !ORDER.some((q) => q !== 'other' && fits(q, s, true))) { put(open, attempt(s, piece.guess), true); continue; }
      // "No, my breathing was a 5" or "Change my sleep to 6": about that only, and instead of what was said before (notes are only ever added to)
      const over = /^(?:(?:no|nope|yes|yeah)\b[\s,]+(?=(?:my|the|i|i'm|i've|actually|change|fix)\b)|(?:wait|actually|sorry|i mean|oh)\b[\s,]+|(?:change|fix|correct|redo) (?:my |the )?)+(?=(.*))/.exec(s), named = over && KEY_OF(over[1]), instead = named && !OPEN[named] && !(named === 'exercise' && got.exercise && activities(got.exercise).list.length > 1);
      if (named) s = OPEN[named] && got[named] ? `${over[0].split(/[\s,]/)[0]} ${over[1]}` : over[1];
      let aside = false, cur = null;        // the question this sentence is on so far
      const before = {};                    // what was said about each question before this sentence
      const seen = new Set(), scored = new Set();          // questions this sentence mentioned, and gave a number for
      for (const part of cut(s)) {
        const { q: named, t } = part;
        if (FILLER.test(t)) continue;
        let q = named || (ASIDE.test(t) ? 'other' : aside && DIDNT.test(t) ? 'exercise' : null);          // "My wife ran but I didn't"
        aside = ASIDE.test(t);
        if (!q && cur === 'exercise' && (DID.test(t) || (t === 'no' && WAS_TO.test(got[cur]))) && done(got[cur]).not) q = cur;                                  // "I didn't want to walk but I did"
        if (!q && cur && !(BARE.test(t) && scored.has(cur)) && !((NO.test(t) || YES.test(t)) && answered(cur) && t.split(' ').length < 3 && !/\b(?:problems?|trouble|issues?)\b/.test(t))) q = cur;
        if (!q && last === 'exercise' && got.exercise && adds(t)) q = last;
        if (!q && last && got[last] && !answered(last) && completes(last, got[last], t)) q = last;
        if (!q && OPEN[last] && !cur && from[last].includes(n) && /^(?:it|that|they|which|those|these)\b/.test(t) && !DONE.test(t)) q = last;       // "I took two puffs. It helped."
        if (!q) { const n = next(); if (n && fits(n, t)) q = n; }
        if (!q) q = ORDER.find((k) => k !== 'other' && !answered(k) && fits(k, t, true)) || null;
        if (!q && !DONE.test(t) && !NO.test(t) && !YES.test(t)) q = next() === 'medicines' ? 'medicines' : 'other';       // a medicine's name can be any word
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
    const a = state(q);
    if (a) answers[q] = Object.assign(a, { said: got[q].toLowerCase(), from: from[q] });
  }
  return { answers, next: next() };
}
/* Does this piece fill the gap in a half-finished answer? */
function completes(q, had, t) {
  if (SCALE[q]) return scores(t).length === 1;                 // "5 or 6?" is settled by the next number
  return read(q, `${had}, ${t}`).ok;
}
const WHO = new RegExp(`^(?:me|${THEM}|(?:my|our|the) dogs?)$`);
const BEFORE = new RegExp(`(?<=^|\\s)(?:(?:i|we) )?${UNDONE}$`);
/* Cuts a sentence into pieces, each about one question at most. */
function cut(s) {
  const out = [];
  s = s.replace(/\boverall,? (?=(?:my |the )?(?:breath|sle(?:ep|pt)|lungs?))/g, '').replace(/\b((?:breath\w*|sle(?:ep|pt)\w*)(?: [a-z']+){0,4}) overall\b/g, '$1')            // "my breathing overall was a 6" is about breathing
    .replace(/\b((?:breath\w*|sle(?:ep|pt)\w*)[^,]*\d) overall(?=$|,| and\b)/g, '$1');
  let who = '';                                                // "my wife and I walked" stays together
  for (let atom of s.split(/\s*,\s*(?:(?:and|but|so|because|plus)\s+)?|\s+(?:and|but|so|because|plus)\s+(?!a half)|\s+(?=then\s)/)) {
    if (!atom.trim()) continue;
    if (WHO.test(atom)) { who = `${who}${atom.trim()} and `; continue; }
    if (who) { if (/^i\b/.test(atom) || /^me /.test(who)) atom = who + atom; else out.push({ q: null, t: who.slice(0, -5) }); who = ''; }
    const marks = [];
    for (const m of atom.matchAll(KEY)) {
      const q = ORDER.find((k) => m.groups[k]);
      const lead = SCALE[q] ? /(?:^|\s)(\d+(?:\.\d+)?) (?:for|on|with|in) (?:my |the )?$/.exec(atom.slice(0, m.index)) : q === 'exercise' ? BEFORE.exec(atom.slice(0, m.index)) : null;   // "6 for breathing", "I didn't go for a walk"
      if (!marks.length || marks[marks.length - 1].q !== q) marks.push({ q, at: lead ? lead.index : m.index });
    }
    if (!marks.length) { out.push({ q: null, t: atom.trim() }); continue; }
    if (/\ban? (?:10|\d)(?:\.\d+)? $/.test(atom.slice(0, marks[0].at)) && (!SCALE[marks[0].q] || scores(atom.slice(marks[0].at, marks[1] && marks[1].at)).length)) out.push({ q: null, t: atom.slice(0, marks[0].at).trim() });     // "so an 8 medicines the same", "a 3 overall a 5"
    else marks[0].at = 0;
    marks.forEach((k, i) => out.push({ q: k.q, t: atom.slice(k.at, i + 1 < marks.length ? marks[i + 1].at : undefined).trim().replace(/ (?:or|and)$/, '') }));
  }
  if (who) out.push({ q: null, t: who.slice(0, -5) });
  return out;
}

root.understand = understand; root.command = command; root.starts = starts; root.together = together;
root.QUESTION_ORDER = ORDER;
if (typeof module !== 'undefined' && module.exports) {
  module.exports = { understand, command, starts, together, ORDER };
  if (require.main === module) {            // used by pc/checkin.py: a list of check-ins in, a list of answers out
    let text = '';
    process.stdin.setEncoding('utf8').on('data', (d) => { text += d; }).on('end', () => process.stdout.write(JSON.stringify(JSON.parse(text).map((p) => understand(p).answers))));
  }
}
})(typeof globalThis !== 'undefined' ? globalThis : self);
