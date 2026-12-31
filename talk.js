/* What the page says out loud, as a list of recorded replies (voice/replies.bin, made by tools/make_voice.py).
   Answers in the person's own words are played back in their own voice: { ids } points at what the phone just heard. */
(function (root) {
'use strict';
/* have = the recorded replies by name. A number and its unit are one recording if there is one, else put together. */
function number(x, unit, have) {
  const whole = unit ? `${x} ${unit}` : String(x);
  if (have[whole]) return [whole];
  const n = Math.floor(x), d = String(Math.round((x - n) * 100) / 100).slice(2);        // 0.25 -> "2", "5"
  return [String(Math.min(n, 100)), ...(d ? ['point', ...d] : []), ...(unit ? [unit] : [])];
}
function time(min, have) {
  if (min <= 90) return number(min, 'minutes', have);
  if (min % 30 === 0) return number(min / 60, 'hours', have);
  return [...number(Math.floor(min / 60), 'hours', have), 'and', ...number(min % 60, 'minutes', have)];
}
function missing(a, have) {                 // what is still unclear about a half-finished answer
  const two = /^([\d.]+) or ([\d.]+)/.exec(a.show);
  if (two) return [...number(+two[1], '', have), 'or', ...number(+two[2], '', have)];
  return [/10 is best$/.test(a.show) ? 'best' : /what number\?$/i.test(a.show) ? 'what number' : /what kind\?$/i.test(a.show) ? 'what kind' : 'what was it'];
}
function pace(a, have) {
  const m = /^([\d.]+) (min\/mile|mph|miles?)$/.exec(a.shown || '');
  return m ? number(+m[1], { 'min/mile': 'per mile', mph: 'mph' }[m[2]] || 'miles', have) : a.pace && have[a.pace] ? [a.pace] : [];
}
const activity = (a, have) => [a.kind, ...(a.times > 1 ? [`${Math.min(a.times, 9)} times`] : []), ...(a.minutes ? time(a.minutes, have) : []), ...pace(a, have)];
function sayAnswer(q, a, have) {
  if (!a.ok) return [q, ...missing(a, have)];
  if (q === 'exercise') return [q, ...(a.value ? a.list.flatMap((x) => activity(x, have)) : ['none'])];
  if (q === 'medicines' || q === 'other') return [q, ...(!a.value ? ['nothing'] : a.ids && a.ids.length ? ['you said', { ids: a.ids }] : ['noted'])];
  return [q, ...number(a.value, '', have)];
}
function sayLeft(order, answers, have) {
  const left = order.filter((q) => !(answers[q] && answers[q].ok));
  if (!left.length) return ['all'];
  return ['left', ...left.flatMap((q, i) => [...(i && i === left.length - 1 ? ['and'] : []), q, ...(answers[q] ? missing(answers[q], have) : [])]), 'go ahead'];
}
function sayBack(order, answers, have) {
  const got = order.filter((q) => answers[q]);
  if (!got.length) return ['nothing yet', 'go ahead'];
  return ['have', ...got.flatMap((q) => sayAnswer(q, answers[q], have)), order.every((q) => answers[q] && answers[q].ok) ? 'right' : 'go ahead'];
}
Object.assign(root, { sayLeft, sayBack });
if (typeof module !== 'undefined' && module.exports) module.exports = { sayLeft, sayBack };
})(typeof globalThis !== 'undefined' ? globalThis : self);
