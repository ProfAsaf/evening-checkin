/* What the page says out loud, as a list of recorded replies (voice/replies.bin, made by tools/make_voice.py).
   Answers in the person's own words are played back in their own voice: { ids } points at what the phone just heard. */
(function (root) {
'use strict';
const ASKS = { 'What number?': 'what number', 'How long?': 'how long', 'Any change?': 'any change', 'What changed?': 'what changed', 'Any trouble?': 'any trouble', 'What was it?': 'what was it' };

/* have = the recorded replies by name. A number and its unit are one recording if there is one, else put together. */
function number(x, unit, have) {
  const whole = unit ? `${x} ${unit}` : String(x);
  if (have[whole]) return [whole];
  const n = Math.floor(x), d = Math.round((x - n) * 10);
  return [String(Math.min(n, 100)), ...(d ? ['point', String(d)] : []), ...(unit ? [unit] : [])];
}
function time(min, have) {
  if (min <= 90) return number(min, 'minutes', have);
  if (min % 30 === 0) return number(min / 60, 'hours', have);
  return [...number(Math.floor(min / 60), 'hours', have), 'and', ...number(min % 60, 'minutes', have)];
}
function missing(a, have) {                 // what is still unclear about a half-finished answer
  const two = /^(?:Energy )?([\d.]+) or ([\d.]+)/.exec(a.show);
  if (two) return [...number(+two[1], '', have), 'or', ...number(+two[2], '', have)];
  if (/10 is worst$/.test(a.show)) return ['worst'];
  return [/what number\?$/.test(a.show) ? 'what number' : /what pace\?$/.test(a.show) ? 'what pace' : /how long\?$/i.test(a.show) ? 'how long' : ASKS[a.show] || 'what was it'];
}
const called = (q, a) => (a && !a.ok && /^Energy/.test(a.show) ? 'energy' : q);            // ask in the word he used
function pace(a, have) {
  const m = /, ([\d.]+) (min\/mile|mph|miles?)$/.exec(a.show);
  return m ? number(+m[1], { 'min/mile': 'per mile', mph: 'mph' }[m[2]] || 'miles', have) : a.pace ? [a.pace] : [];
}
function sayAnswer(q, a, have) {
  const own = () => (a.ids && a.ids.length ? ['you said', { ids: a.ids }] : ['noted']);
  if (!a.ok) return [called(q, a), ...missing(a, have)];
  if (q === 'medicines') return [q, ...(a.value === 'same' ? ['no change'] : own())];
  if (q === 'exercise') return [q, ...(a.value ? [...time(a.minutes, have), ...pace(a, have)] : ['none'])];
  if (q === 'oxygen') return [q, ...(!a.checked ? ['not checked'] : a.low === a.high ? number(a.low, 'percent', have) : [...number(a.low, '', have), 'to', ...number(a.high, 'percent', have)])];
  if (q === 'sleep') return [q, ...(a.trouble ? ['trouble', ...(a.hours ? number(a.hours, 'hours', have) : [])] : ['no trouble'])];
  if (q === 'other') return [q, ...(a.value ? own() : ['nothing'])];
  return [q, ...number(a.value, '', have), ...(a.energy !== undefined ? ['energy', ...number(a.energy, '', have)] : [])];
}
function sayLeft(order, answers, have) {
  const left = order.filter((q) => !(answers[q] && answers[q].ok));
  if (!left.length) return ['all'];
  return ['left', ...left.flatMap((q, i) => [...(i && i === left.length - 1 ? ['and'] : []), called(q, answers[q]), ...(answers[q] ? missing(answers[q], have) : [])]), 'go ahead'];
}
function sayBack(order, answers, have) {
  const got = order.filter((q) => answers[q]);
  if (!got.length) return ['nothing yet', 'go ahead'];
  return ['have', ...got.flatMap((q) => sayAnswer(q, answers[q], have)), order.every((q) => answers[q] && answers[q].ok) ? 'right' : 'go ahead'];
}
Object.assign(root, { sayLeft, sayBack });
if (typeof module !== 'undefined' && module.exports) module.exports = { sayLeft, sayBack };
})(typeof globalThis !== 'undefined' ? globalThis : self);
