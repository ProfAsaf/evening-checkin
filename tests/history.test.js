'use strict';
const test = require('node:test'), assert = require('node:assert');
const { keep, days, slots, score, exercise, sideBySide, long, move } = require('../history.js');
const { understand } = require('../understand.js');

const hear = (id, day, said, hour = 21) => keep({ id, day, started_at: `${day}T${hour}:00:00Z` }, understand(said.map((text) => ({ text }))).answers);
const scoreOf = (rows, span, q, end = '2026-12-23') => { const m = days(rows); return score(slots(m, span, end), slots(m, span, end, 1), span, q); };
const many = (from, n, make) => Array.from({ length: n }, (_, i) => { const day = move(from, i); return { id: day, day, at: `${day}T21:00:00Z`, ...make(i) }; });
const did = (list) => list.map((a) => ({ times: 1, ...a }));

test('only clear scores and exercise facts are kept', () => {
  const r = hear('a', '2026-12-23', ['Breathing six.', 'Sleep, five or six.', 'Overall a seven.', 'I walked for 20 minutes.', 'Same as usual.', 'Nothing else.']);
  assert.deepStrictEqual([r.breathing, r.sleep, r.overall, r.exercise[0].minutes], [6, undefined, 7, 20]);
  assert.deepStrictEqual(Object.keys(hear('a', '2026-12-23', [])), ['id', 'day', 'at']);
  assert.strictEqual(hear('a', '2026-12-23', ['I exercised for 20 minutes.']).exercise, undefined);
});
test('none of his words are kept, because this part is stored readable', () => {
  const said = ['Breathing was awful, a two.', 'Slept badly because of Dave, a three.', 'Overall a four.', 'I walked for twenty minutes slowly with Susan at Riverside, then got dizzy, and did yoga.', 'I took an extra albuterol and my prednisone.', 'My oxygen was 91 and I cried.'];
  const r = hear('a', '2026-12-23', said), words = new Set(JSON.stringify(r).toLowerCase().match(/[a-z]+/g));
  for (const w of words) assert.ok(['id', 'a', 'day', 'at', 't', 'z', 'breathing', 'sleep', 'overall', 'exercise', 'kind', 'walk', 'yoga', 'times', 'minutes', 'miles', 'mile', 'pace', 'shown', 'easy', 'null'].includes(w), w);
  assert.deepStrictEqual([r.breathing, r.sleep, r.overall, r.exercise.map((a) => a.kind).join()], [2, 3, 4, 'walk,yoga']);
});
test('two check-ins on one day: the latest score, and exercise added up as on the PC', () => {
  const two = (first, second) => days([hear('b', '2026-12-23', second, 22), hear('a', '2026-12-23', first, 20)]).get('2026-12-23');
  const d = two(['Breathing six.', 'Overall five.', 'I walked for 20 minutes.'], ['Breathing four.', 'I did yoga for 15 minutes.']);
  assert.deepStrictEqual([d.breathing, d.overall, d.exercise.show], [4, 5, 'Walk 20 min + Yoga 15 min']);
  // the PC reads the sentences again, all together: the result must be the same
  for (const [x, y] of [['I walked for 20 minutes.', 'I walked for 10 minutes.'], ['I walked.', 'I walked for 10 minutes.'], ['I walked for 30 minutes at a 20 minute pace.', 'I did yoga.'], ['No exercise.', 'I walked for 10 minutes.'], ['I ran two miles.', 'I walked for 10 minutes, slowly.'], ['No exercise.', 'No exercise.']]) {
    const again = understand([x, y].map((text) => ({ text, q: 'exercise', tap: 1 }))).answers.exercise;
    assert.strictEqual(two([x], [y]).exercise.show, again.show, `${x} ${y}`);
  }
  assert.deepStrictEqual(days([hear('a', '2026-12-23', ['No exercise.'])]).get('2026-12-23').exercise.list, []);
  assert.strictEqual(days([hear('a', '2026-12-23', ['Breathing six.'])]).get('2026-12-23').exercise, undefined);
});
test('a week ends tonight, or yesterday if tonight is not answered yet', () => {
  const m = days(many('2026-12-20', 3, () => ({ breathing: 5 })));
  assert.deepStrictEqual(slots(m, 'week', '2026-12-22').map((s) => s.key), ['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22']);
  assert.strictEqual(slots(m, 'week', '2026-12-23').pop().key, '2026-12-22');
  assert.strictEqual(slots(m, 'week', '2026-12-22', 1).pop().key, '2026-12-15');
  assert.deepStrictEqual(slots(days(many('2026-03-05', 5, () => ({ sleep: 5 }))), 'month', '2026-03-09').filter((s) => s.days.length).length, 5);       // across the change to summer time
});
test('a year is twelve months, across New Year', () => {
  const y = slots(days(many('2026-12-25', 14, () => ({ breathing: 5 }))), 'year', '2027-01-07');
  assert.deepStrictEqual([y.length, y[0].key, y[10].key, y[11].key, y[10].days.length, y[11].days.length], [12, '2026-02', '2026-12', '2027-01', 7, 7]);
  assert.strictEqual(slots(days(many('2026-12-31', 1, () => ({ breathing: 5 }))), 'year', '2026-12-31', 1)[11].key, '2025-12');
});
test('averages leave out days without an answer, and compare only when there is enough', () => {
  const week = many('2026-12-17', 7, (i) => (i === 2 ? { sleep: 3 } : { breathing: 6 + (i % 2), sleep: 3 }));
  const r = scoreOf(week, 'week', 'breathing');
  assert.deepStrictEqual([r.n, Math.round(r.average * 100) / 100, r.points[2], r.change], [6, 6.5, null, '']);
  const before = (v, n = 7) => many('2026-12-10', n, () => ({ breathing: v }));
  assert.strictEqual(scoreOf([...week, ...before(4)], 'week', 'breathing').change, 'Up from 4 the week before');
  assert.strictEqual(scoreOf([...week, ...before(8)], 'week', 'breathing').change, 'Down from 8 the week before');
  assert.strictEqual(scoreOf([...week, ...before(6)], 'week', 'breathing').change, 'Up from 6 the week before');
  assert.strictEqual(scoreOf([...week, ...before(7, 6)], 'week', 'breathing').change, 'Down from 7 the week before');
  assert.strictEqual(scoreOf([...week, ...many('2026-12-10', 7, (i) => ({ breathing: 6 + (i % 2) }))], 'week', 'breathing').change, 'About the same as before (6.4)');
  assert.strictEqual(scoreOf([...week, ...before(4, 2)], 'week', 'breathing').change, '');
  assert.strictEqual(scoreOf([], 'week', 'breathing').average, null);
});
test('exercise: days, minutes, and what was not said', () => {
  const m = days(many('2026-12-17', 7, (i) => [{ exercise: did([{ kind: 'walk', minutes: 30, miles: 1.5 }]) }, { exercise: did([{ kind: 'walk', minutes: null }, { kind: 'yoga', minutes: 20 }]) }, { exercise: did([]) }, { breathing: 5 }, { exercise: did([{ kind: 'run', minutes: null, miles: 5 }]) }, { sleep: 4 }, {}][i]));
  const r = exercise(slots(m, 'week', '2026-12-23'), 'week');
  assert.deepStrictEqual([r.answered, r.active, r.minutes], [4, 3, 50]);
  assert.deepStrictEqual(r.kinds.map((k) => [k.kind, k.days, k.minutes, k.timed, k.miles, k.measured]), [['walk', 2, 30, 1, 1.5, 1], ['yoga', 1, 20, 1, 0, 0], ['run', 1, 0, 0, 5, 1]]);
  assert.deepStrictEqual(r.points.map((p) => [p.value, !!p.some]), [[30, false], [20, true], [0, false], [null, false], [0, true], [null, false], [null, false]]);
  assert.deepStrictEqual(exercise(slots(m, 'year', '2026-12-23'), 'year').points.map((p) => p.value), [...Array(11).fill(null), 3]);
});
test('with and without exercise: only with at least five days of each', () => {
  const rows = (n) => many('2026-12-01', n, (i) => ({ breathing: i % 2 ? 4 : 8, exercise: did(i % 2 ? [] : [{ kind: 'walk', minutes: 10 }]) }));
  const side = (n) => sideBySide(slots(days(rows(n)), 'month', move('2026-12-01', n - 1)));
  assert.deepStrictEqual(side(9), []);
  assert.deepStrictEqual(side(10), [{ q: 'breathing', with: { average: 8, n: 5 }, without: { average: 4, n: 5 } }]);
});
test('lengths in words', () => assert.deepStrictEqual([30, 90, 91, 120, 370].map(long), ['30 min', '90 min', '1 h 31 min', '2 h', '6 h 10 min']));
