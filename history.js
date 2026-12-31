/* The History screen: past answers as a few large, simple charts.
   The first half works on plain data and is tested by itself. The second half draws. Nothing here is saved or sent anywhere. */
(function (root) {
'use strict';
const SCORES = ['breathing', 'sleep', 'overall'], NAMES = { breathing: 'Breathing', sleep: 'Sleep', overall: 'Overall' };
const add = root.together || require('./understand.js').together;

/* ---------- days ---------- */
const at = (key) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d || 1, 12); };
const keyOf = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const move = (key, n) => { const d = at(key); d.setDate(d.getDate() + n); return keyOf(d); };
const say = (key, how) => at(key).toLocaleDateString('en-US', how);

/* What is kept of one check-in: the clear scores, and the exercise as facts (kind, minutes, distance, pace). Never his words: not the notes, and not
   the sentence the exercise came from. This is stored readable, so it must stay that way. */
const FACTS = ['kind', 'times', 'minutes', 'miles', 'mile', 'pace', 'shown'];
function keep(entry, answers) {
  const row = { id: entry.id, day: entry.day, at: entry.started_at };
  for (const q of SCORES) if (answers[q] && answers[q].ok) row[q] = answers[q].value;
  if (answers.exercise && answers.exercise.ok) row.exercise = answers.exercise.list.map((a) => Object.fromEntries(FACTS.map((k) => [k, a[k]])));
  return row;
}
/* One record per day. As on the PC: the latest score wins, and exercise adds up. */
function days(rows) {
  const out = new Map();
  for (const r of [...rows].sort((a, b) => (a.at < b.at ? -1 : 1))) {
    if (!out.has(r.day)) out.set(r.day, { day: r.day, moves: [] });
    const d = out.get(r.day);
    for (const q of SCORES) if (r[q] !== undefined) d[q] = r[q];
    if (r.exercise) d.moves.push(r.exercise);
  }
  for (const d of out.values()) {
    if (d.moves.length) d.exercise = add(d.moves);                             // an empty list is "none"; no exercise at all is "not answered"
    delete d.moves;
  }
  return out;
}

/* ---------- numbers ---------- */
const mean = (list) => (list.length ? list.reduce((a, v) => a + v, 0) / list.length : null);
const round = (x) => String(Math.round(x * 10) / 10);
const long = (min) => { const m = Math.round(min); return m <= 90 ? `${m} min` : `${Math.floor(m / 60)} h${m % 60 ? ` ${m % 60} min` : ''}`; };
const count = (n, one) => `${n} ${one}${n === 1 ? '' : 's'}`;
const SPANS = { week: { n: 7, before: 'the week before', enough: 3 }, month: { n: 30, before: 'the month before', enough: 8 }, year: { n: 12, before: 'the year before', enough: 30 } };
/* The places along the bottom of every chart: days, or months for a year. The last one is `end`, or the day before if `end` has no answers yet. */
function slots(map, span, end, back = 0) {
  const n = SPANS[span].n, last = map.has(end) ? end : move(end, -1);
  if (span !== 'year') return Array.from({ length: n }, (_, i) => { const key = move(last, i - n + 1 - back * n); return { key, days: map.has(key) ? [map.get(key)] : [] }; });
  const d = at(last), all = [...map.values()];
  return Array.from({ length: n }, (_, i) => { const key = keyOf(new Date(d.getFullYear(), d.getMonth() + i - n + 1 - back * n, 1, 12)).slice(0, 7); return { key, days: all.filter((x) => x.day.startsWith(key)) }; });
}
const values = (list, q) => list.flatMap((s) => s.days).map((d) => d[q]).filter((v) => v !== undefined);
function score(now, past, span, q) {
  const v = values(now, q), old = values(past, q), a = mean(v), b = mean(old), { before, enough } = SPANS[span];
  const change = a !== null && v.length >= enough && old.length >= enough ? (Math.abs(a - b) < 0.5 ? `About the same as before (${round(b)})` : `${a > b ? 'Up' : 'Down'} from ${round(b)} ${before}`) : '';
  return { average: a, n: v.length, change, points: now.map((s) => mean(values([s], q))) };
}
const total = (list, key) => list.reduce((a, x) => a + (x[key] || 0), 0);
function exercise(now, span) {
  const all = values(now, 'exercise'), did = all.filter((x) => x.list.length), kinds = new Map();
  for (const x of did) for (const a of x.list) { const k = kinds.get(a.kind) || { kind: a.kind, days: 0, minutes: 0, timed: 0, miles: 0, measured: 0 }; k.days += 1; k.minutes += a.minutes || 0; k.timed += a.minutes ? 1 : 0; k.miles += a.miles || 0; k.measured += a.miles ? 1 : 0; kinds.set(a.kind, k); }
  const points = now.map((s) => {                              // minutes a day, or how many days in a month
    const e = values([s], 'exercise'), yes = e.filter((x) => x.list.length);
    if (!e.length) return { value: null };
    if (span === 'year') return { value: yes.length };
    return { value: total(e[0].list, 'minutes'), some: yes.length > 0 && e[0].list.some((a) => !a.minutes) };
  });
  return { answered: all.length, active: did.length, minutes: did.reduce((a, x) => a + total(x.list, 'minutes'), 0), kinds: [...kinds.values()].sort((a, b) => b.days - a.days || b.minutes - a.minutes), points };
}
/* The same scores on days with and without exercise. Only with at least five days of each, or it says more than it knows. */
function sideBySide(now) {
  const all = now.flatMap((s) => s.days).filter((d) => d.exercise), out = [];
  for (const q of ['breathing', 'overall']) {
    const part = (yes) => all.filter((d) => (d.exercise.list.length > 0) === yes && d[q] !== undefined).map((d) => d[q]), a = part(true), b = part(false);
    if (a.length >= 5 && b.length >= 5) out.push({ q, with: { average: mean(a), n: a.length }, without: { average: mean(b), n: b.length } });
  }
  return out;
}
Object.assign(root, { keep });
if (typeof module !== 'undefined' && module.exports) { module.exports = { keep, days, slots, score, exercise, sideBySide, long, move }; return; }

/* ---------- drawing ---------- */
const make = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text !== undefined) e.textContent = text; return e; };
const svg = (tag, attrs, text) => { const e = document.createElementNS('http://www.w3.org/2000/svg', tag); for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, v); if (text !== undefined) e.textContent = text; return e; };
const $ = (id) => document.getElementById(id);
let map = new Map(), end = '', older = 0, span = 'week', now = [], picked = -1, listed = 0;

const label = (s) => (span === 'year' ? say(s.key, { month: 'long', year: 'numeric' }) : say(s.key, { weekday: 'short', month: 'short', day: 'numeric' }));
/* What is written under the bars: every day of a week, every seventh of a month, every month's first letter. */
function below(s, i) {
  if (span === 'week') return say(s.key, { weekday: 'short' });
  if (span === 'year') return say(s.key, { month: 'narrow' });
  return (now.length - 1 - i) % 7 === 0 && i > 1 ? say(s.key, { month: 'numeric', day: 'numeric' }) : '';
}
/* Columns from zero. No answer leaves a small gray dot, which is not a zero. */
function columns(points, top, ticks, name, full) {
  const W = Math.max(240, $('charts').clientWidth), side = span === 'week' ? 0 : 30, H = 200, y0 = 164, high = 130, step = (W - side) / points.length, wide = Math.min(34, step - Math.max(2, step * 0.24));
  const y = (v) => y0 - (v / top) * high, x = (i) => step * (i + 0.5);
  const box = svg('svg', { viewBox: `0 0 ${W} ${H}`, width: W, height: H, role: 'img', class: 'chart' });
  box.append(svg('title', {}, name));
  if (side) for (const t of ticks) box.append(svg('line', { x1: 0, x2: W - side, y1: y(t), y2: y(t), class: 'grid' }), svg('text', { x: W, y: y(t) + 6, class: 'tick', 'text-anchor': 'end' }, t));
  points.forEach((p, i) => {
    const g = svg('g', { class: `slot${i === picked ? ' picked' : ''}` }), left = x(i) - wide / 2;
    if (full && span === 'week') g.append(svg('rect', { x: left, y: y(top), width: wide, height: high, rx: 4, class: 'full' }));         // how high 10 would be
    if (p.value === null) g.append(svg('circle', { cx: x(i), cy: y0 - 7, r: Math.min(5, wide / 2), class: 'gap' }));
    else {
      const h = Math.max(3, y0 - y(p.value)), r = Math.min(4, h, wide / 2);
      if (p.value || !p.some) g.append(svg('path', { d: `M${left},${y0}v${r - h}q0,${-r} ${r},${-r}h${wide - 2 * r}q${r},0 ${r},${r}v${h - r}z`, class: 'bar' }));
      else g.append(svg('circle', { cx: x(i), cy: y0 - 12, r: Math.min(9, wide / 2), class: 'bar' }));
      if ((span === 'week' || i === picked) && (p.value || !p.some)) g.append(svg('text', { x: Math.max(12, x(i)), y: y0 - h - 8, class: 'value', 'text-anchor': 'middle' }, round(p.value)));
    }
    const text = below(now[i], i);
    if (text) g.append(svg('text', { x: x(i), y: H - 10, class: 'tick', 'text-anchor': 'middle' }, text));
    box.append(g);
  });
  box.append(svg('line', { x1: 0, x2: W - side, y1: y0, y2: y0, class: 'base' }));
  box.onclick = (e) => { const r = box.getBoundingClientRect(), i = Math.floor((e.clientX - r.left) * (W / r.width) / step); if (i < 0 || i >= now.length) return;
    const nth = [...document.querySelectorAll('.chart')].indexOf(box);
    pick(i === picked ? -1 : i);
    if (picked >= 0) window.scrollBy(0, Math.max(0, document.querySelectorAll('.chart')[nth].getBoundingClientRect().bottom + 8 - $('picked').getBoundingClientRect().top));      // the box must not cover what was tapped
  };
  return box;
}
function card(title, big, unit) {
  const c = make('section', 'card'), head = make('div', 'head');
  head.append(make('h2', '', title), make('strong', '', big));
  if (unit) head.lastChild.append(make('small', '', unit));
  c.append(head);
  return c;
}
/* For a screen reader, a chart is a sentence. */
const spoken = (name, points, unit) => `${name}. ${span === 'month' ? `${count(points.filter((p) => p.value !== null).length, 'day')} of 30 answered` : points.map((p, i) => `${label(now[i])}: ${p.value === null ? 'no answer' : p.some && !p.value ? 'yes, length not said' : round(p.value) + unit}`).join(', ')}.`;
function scoreCard(q) {
  const r = score(now, slots(map, span, end, 1), span, q), c = card(NAMES[q], r.average === null ? '–' : round(r.average), r.n > 1 ? ' average' : '');
  if (r.change) c.append(make('p', 'change', r.change));
  const points = r.points.map((value) => ({ value }));
  c.append(columns(points, 10, [5, 10], spoken(NAMES[q], points, ''), true));
  return c;
}
function exerciseCard() {
  const r = exercise(now, span), c = card('Exercise', r.answered ? String(r.active) : '–', r.answered ? ` ${r.active === 1 ? 'day' : 'days'} of ${r.answered}` : '');
  const most = Math.max(...r.points.map((p) => p.value || 0)), top = [5, 10, 20, 30, 60, 90, 120, 180, 240, 360, 480, 720, 1440].find((t) => t >= most) || most;
  c.append(make('p', 'change', span === 'year' ? 'Days with exercise in each month' : 'Minutes each day'));
  c.append(columns(r.points, top, [top / 2, top], spoken(span === 'year' ? 'Days with exercise in each month' : 'Minutes of exercise', r.points, '')));
  if (r.points.some((p) => p.some && !p.value)) { const k = make('p', 'key', 'Exercised, length not said'); k.prepend(make('i')); c.append(k); }
  if (r.kinds.length) {
    const list = make('ul', 'kinds');
    for (const k of r.kinds) {
      const li = make('li');
      li.append(make('b', '', k.kind.charAt(0).toUpperCase() + k.kind.slice(1)), make('span', '', [count(k.days, 'day'), k.minutes && long(k.minutes) + (k.timed < k.days ? ' or more' : ''), k.measured === k.days && count(Math.round(k.miles * 100) / 100, 'mile')].filter(Boolean).join(', ')));
      list.append(li);
    }
    c.append(list);
  }
  return c;
}
function sideCard() {
  const both = sideBySide(now);
  if (!both.length) return [];
  const c = make('section', 'card');
  c.append(make('h2', '', 'Days with and without exercise'));
  for (const { q, with: a, without: b } of both) {
    c.append(make('h3', '', NAMES[q]));
    for (const [text, r, cls] of [['With exercise', a, ''], ['Without', b, 'plain']]) {
      const row = make('div', `across ${cls}`), bar = make('i');
      bar.style.width = `${r.average * 10}%`;
      const track = make('div', 'track'); track.append(bar);
      row.append(make('span', '', `${text} (${count(r.n, 'day')})`), make('b', '', round(r.average)), track);
      c.append(row);
    }
  }
  c.append(make('p', 'change', 'This shows what happened together, not what caused it.'));
  return [c];
}
/* One day in words. The same for the box at the bottom and the list. */
function inWords(d) {
  const out = [], had = SCORES.filter((q) => d[q] !== undefined);
  if (had.length) { const p = make('p', 'scores'); for (const q of had) { const s = make('span', '', `${NAMES[q]} `); s.append(make('b', '', round(d[q]))); p.append(s, ' '); } out.push(p); }
  if (d.exercise) out.push(make('p', '', d.exercise.list.length ? d.exercise.show : 'No exercise'));
  return out.length ? out : [make('p', '', 'Recorded, without scores or exercise.')];
}
function slotWords(s) {
  if (span !== 'year') return s.days.length ? inWords(s.days[0]) : [make('p', '', 'No check-in')];
  if (!s.days.length) return [make('p', '', 'No check-ins')];
  const averages = Object.fromEntries(SCORES.map((q) => [q, mean(values([s], q))]).filter(([, v]) => v !== null)), e = exercise([s], 'year');
  return [...(Object.keys(averages).length ? inWords(averages) : []), ...(e.answered ? [make('p', '', `Exercise on ${count(e.active, 'day')} of ${e.answered}${e.minutes ? `, ${long(e.minutes)} in all` : ''}`)] : []), make('p', 'what', `Averages of ${count(s.days.length, 'check-in')}`)];
}
function pick(i) {
  picked = i;
  charts();
  $('picked').hidden = i < 0;
  if (i < 0) return;
  $('pickedDay').textContent = label(now[i]);
  $('pickedWords').replaceChildren(...slotWords(now[i]));
  $('earlierDay').disabled = i === 0; $('laterDay').disabled = i === now.length - 1;
}
function charts() {
  $('charts').replaceChildren(...SCORES.map(scoreCard), exerciseCard(), ...sideCard());
}
function list(more) {
  const all = now.flatMap((s) => s.days).sort((a, b) => (a.day < b.day ? 1 : -1));
  listed = more ? listed + 30 : 7;
  $('days').replaceChildren(...all.slice(0, listed).map((d) => { const li = make('li'); li.append(make('h3', '', say(d.day, { weekday: 'short', month: 'short', day: 'numeric' })), ...inWords(d)); return li; }));
  $('moreDays').hidden = all.length <= listed;
}
function draw(which) {
  span = which; now = slots(map, span, end); picked = -1;
  const any = map.size > 0, here = now.some((s) => s.days.length);
  document.querySelectorAll('#spans button').forEach((b) => b.setAttribute('aria-pressed', String(b.dataset.span === span)));
  $('spans').hidden = $('daysTitle').hidden = !any;
  $('picked').hidden = true;
  $('pastNote').textContent = !any ? 'Nothing here yet. Your answers will show up here after your next check-in.' : here ? '' : 'No check-ins in this time.';
  $('daysTitle').hidden = !here;
  if (here) charts(); else $('charts').replaceChildren();
  list();
  $('older').textContent = older ? `${count(older, 'older check-in')} ${older === 1 ? 'is' : 'are'} not shown. ${older === 1 ? 'It was' : 'They were'} saved before this screen existed, and only the computer can open ${older === 1 ? 'it' : 'them'}.` : '';
}
/* rows = what keep() kept, today = the day this evening counts for, locked = how many recordings have no row here */
root.drawPast = (rows, today, locked) => { map = days(rows); end = today; older = locked; draw('week'); };
document.querySelectorAll('#spans button').forEach((b) => { b.onclick = () => draw(b.dataset.span); });
$('earlierDay').onclick = () => pick(picked - 1);
$('laterDay').onclick = () => pick(picked + 1);
$('closeDay').onclick = () => pick(-1);
$('moreDays').onclick = () => list(true);
let width = 0;
window.addEventListener('resize', () => { const w = $('charts').clientWidth; if (w && w !== width && $('charts').childElementCount) { width = w; charts(); } });       // the phone was turned
})(typeof globalThis !== 'undefined' ? globalThis : self);
