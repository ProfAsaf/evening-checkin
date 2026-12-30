// What people say -> what the screen shows. Run: node --test tests/understand.test.js
const test = require('node:test');
const assert = require('node:assert');
const { understand, command, starts, ORDER } = require('../understand.js');
const { sayLeft, sayBack } = require('../talk.js');
const replies = require('../voice/replies.json');
const show = (said) => {
  const r = understand((Array.isArray(said) ? said : [said]).map((x) => (typeof x === 'string' ? { text: x } : x))).answers;
  return Object.fromEntries(Object.entries(r).map(([q, a]) => [q, (a.ok ? '' : '~') + a.show]));      // ~ means still asking
};
const cases = [
  // as heard by the phone's speech model from made-up speakers (labeled, one word at a time, all in one go, with corrections)
  [['Breathing was about a sixth.', 'Tiredness maybe a seven', 'I took an extra albuterol around three.', 'I walk for 20 minutes pretty slow', 'My oxygen was 94.', 'I slept badly I kept waking up', 'Nothing else.'],
    { breathing: '6', fatigue: '7', medicines: 'I took an extra albuterol around 3', exercise: '20 min, easy', oxygen: '94%', sleep: 'Trouble', other: 'Nothing' }],
  [['Five', '8', 'No changes', 'No not today', "I didn't check.", 'No, I slept fine.', "Nope that's it"],
    { breathing: '5', fatigue: '8', medicines: 'No change', exercise: 'None', oxygen: 'Not checked', sleep: 'No trouble', other: 'Nothing' }],
  [['My breathing was okay afore and I was really tired like an ate same medicines. I rode the bike for half an hour at a moderate pace. Oxygen was ninety-six and I slept fine.'],
    { breathing: '4', fatigue: '8', medicines: 'No change', exercise: '30 min, moderate', oxygen: '96%', sleep: 'No trouble' }],
  [['Breathing arm six', 'No seven.', 'Tired of three', 'I skipped my pregnice on this morning.', 'No exercise', 'Oxygen 93 then 97 after resting.', 'No trouble sleeping.', 'I had a headache and it was really smoky outside.'],
    { breathing: '7', fatigue: '3', medicines: 'I skipped my pregnice on this morning', exercise: 'None', oxygen: '93 to 97%', sleep: 'No trouble', other: 'I had a headache, it was really smoky outside' }],
  // bare answers in order
  [['Six.', 'Eight.', 'Same.', 'Yes.', 'Twenty minutes.', 'Slow.', 'Ninety five.', 'Yes.', 'No.'],
    { breathing: '6', fatigue: '8', medicines: 'No change', exercise: '20 min, easy', oxygen: '95%', sleep: 'Trouble', other: 'Nothing' }],
  ['Six, seven, no changes, walked an hour and a half at a brisk pace, ninety two percent, slept okay.',
    { breathing: '6', fatigue: '7', medicines: 'No change', exercise: '1.5 hours, hard', oxygen: '92%', sleep: 'No trouble' }],
  // the same thing said again, or one more
  [['Tiredness, maybe a seven.', 'Tiredness, maybe an eight.'], { fatigue: '8' }],
  [['I walked for twenty minutes.', 'Twenty minutes, slow.'], { exercise: '20 min, easy' }],
  [['I walked for twenty minutes, slowly.', 'I walked for twenty minutes, slowly.'], { exercise: '20 min, easy' }],
  [['I walked for twenty minutes, slowly.', 'Then I walked another twenty minutes, slowly.'], { exercise: '40 min, easy' }],
  ['I walked for ten minutes in the morning and ten minutes at night, slowly.', { exercise: '20 min, easy' }],
  // pace as a number: its minutes are not time spent walking
  ['I walked for 30 minutes at 20 minute pace.', { exercise: '30 min, 20 min/mile' }],
  ['I walked for thirty minutes at a twenty-minute pace.', { exercise: '30 min, 20 min/mile' }],
  ['Walked 30 minutes 20 minute miles', { exercise: '30 min, 20 min/mile' }],
  ['I walked 30 minutes at an eighteen and a half minute mile pace.', { exercise: '30 min, 18.5 min/mile' }],
  ['I walked for 30 minutes at an 18:30 pace.', { exercise: '30 min, 18.5 min/mile' }],
  ['I walked for half an hour, 20 minutes a mile.', { exercise: '30 min, 20 min/mile' }],
  ['I walked for half an hour, about 20 to 22 minutes per mile.', { exercise: '30 min, 21 min/mile' }],
  ['Walked for 30 minutes and my pace was about 20 minutes.', { exercise: '30 min, 20 min/mile' }],
  ['I walked for 30 minutes at 20 minutes.', { exercise: '30 min, 20 min/mile' }],
  ['I walked at a 20 minute pace for 30 minutes.', { exercise: '30 min, 20 min/mile' }],
  ['I walked for 20 minutes at a 20 minute pace.', { exercise: '20 min, 20 min/mile' }],
  ['I walked for half an hour at about three miles an hour.', { exercise: '30 min, 3 mph' }],
  ['Treadmill for an hour at 2.5 mph.', { exercise: '60 min, 2.5 mph' }],
  ['I did two miles in forty minutes.', { exercise: '40 min, 2 miles' }],
  ['I walked a mile and a half in 30 minutes.', { exercise: '30 min, 1.5 miles' }],
  ['I walked 2 miles at a 20 minute pace.', { exercise: '40 min, 20 min/mile' }],
  ['I walked for 30 minutes, pace was slow.', { exercise: '30 min, easy' }],
  ['I walked for 30 minutes at a slow pace.', { exercise: '30 min, easy' }],
  ['I walked at a slow pace for 30 minutes.', { exercise: '30 min, easy' }],
  [['I walked for 30 minutes.', 'Twenty minute pace.'], { exercise: '30 min, 20 min/mile' }],
  [['I walked for 30 minutes.', 'Twenty minutes.'], { exercise: '30 min, 20 min/mile' }],
  [['I walked for 30 minutes.', 'About 20.', 'My oxygen was 95.'], { exercise: '30 min, 20 min/mile', oxygen: '95%' }],
  [['I walked for 30 minutes at a 20 minute pace.', 'I walked for 30 minutes at a 20 minute pace.'], { exercise: '30 min, 20 min/mile' }],
  [['I walked for 30 minutes at a 20 minute pace.', 'No, 40 minutes.'], { exercise: '40 min, 20 min/mile' }],
  [['I walked for 50 minutes.', { text: 'Thirty minutes at a twenty minute pace.', q: 'exercise', tap: 1 }], { exercise: '30 min, 20 min/mile' }],
  [['Six.', 'Seven.', 'No changes.', 'I walked for 30 minutes at 20 minute pace.', '94.', 'Slept fine.', 'Nothing.'],
    { breathing: '6', fatigue: '7', medicines: 'No change', exercise: '30 min, 20 min/mile', oxygen: '94%', sleep: 'No trouble', other: 'Nothing' }],
  ['Breathing 5, tired 6, same meds, walked 30 minutes at a 20 minute pace, oxygen 94, slept fine.',
    { breathing: '5', fatigue: '6', medicines: 'No change', exercise: '30 min, 20 min/mile', oxygen: '94%', sleep: 'No trouble' }],
  [['I walked for 30 minutes.', 'Add an 18 and a half minute mile pace.'], { exercise: '30 min, 18.5 min/mile' }],
  ['I walked at a 20 minute pace.', { exercise: '~20 min/mile, how long?' }],
  ['I walked two miles.', { exercise: '~How long?' }],
  // still asking
  ['Breathing was a five or a six.', { breathing: '~5 or 6?' }],
  ['Breathing was a five in the morning and an eight at night.', { breathing: '~5 or 8?' }],
  ['Breathing was pretty bad.', { breathing: '~What number?' }],
  ['I walked a little.', { exercise: '~How long?' }],
  ['I walked for 10 minutes.', { exercise: '~10 min, what pace?' }],
  ['Checked my oxygen.', { oxygen: '~What number?' }],
  // numbers that are not scores
  ['I took 2 pills at 9.', { medicines: 'I took 2 pills at 9' }],
  ['Breathing 5. Tired 6. I only slept 4 hours. Two kids visited.', { breathing: '5', fatigue: '6', sleep: 'Trouble, 4 hours', other: '2 kids visited' }],
  ['Breathing was hard on two occasions.', { breathing: '~What number?' }],
  ['Oxygen was 95 and my heart rate was 88.', { oxygen: '95%', other: 'My heart rate was 88' }],
  // a lone word where a number is expected: sound-alikes and the phone's best guess, or ask again
  [['For,', 'Ate.', 'Same.'], { breathing: '4', fatigue: '8', medicines: 'No change' }],
  [[{ text: 'Vixen.', guess: 6 }, { text: 'Nate.', guess: null }], { breathing: '6', fatigue: '~What number?' }],
  [[{ text: 'Vixen.', guess: null }, 'Six.', 'Seven.'], { breathing: '6', fatigue: '7' }],
  ['Pretty bad.', { breathing: '~What number?' }],
  [['Breathing 5.', 'Tired 6.', { text: 'For,', q: 'breathing', tap: 1 }], { breathing: '4', fatigue: '6' }],
  // corrections by name, and yes or no in front of an answer to another question
  [['Oxygen was 94.', 'No, my oxygen was 96.'], { oxygen: '96%' }],
  [['Oxygen was 94.', 'Change my oxygen to 96.'], { oxygen: '96%' }],
  [['I slept badly.', 'Actually, I slept fine.'], { sleep: 'No trouble' }],
  [['No, I slept fine.'], { sleep: 'No trouble' }],
  [['No exercise.', 'No trouble sleeping.', 'No medicine changes.'], { exercise: 'None', sleep: 'No trouble', medicines: 'No change' }],
  [['Yes, I slept badly.'], { sleep: 'Trouble' }],
  // commands are not answers
  [['Breathing six.', 'Anything else?', 'Tired, four.', 'Read it back.', "I'm done."], { breathing: '6', fatigue: '4' }],
  [['Breathing six. Tired four. Same medicines. No exercise. Oxygen 94. Slept fine. Anything else?'], { breathing: '6', fatigue: '4', medicines: 'No change', exercise: 'None', oxygen: '94%', sleep: 'No trouble' }],
  [['Slept fine.', 'Nothing else. Done.'], { sleep: 'No trouble', other: 'Nothing' }],
  // wording
  ['Eight for breathing and nine for tiredness.', { breathing: '8', fatigue: '9' }],
  ["I didn't miss any pills.", { medicines: 'No change' }],
  ['I took all my pills. I took a short walk, fifteen minutes, nice and easy.', { medicines: 'No change', exercise: '15 min, easy' }],
  ["I didn't sleep well.", { sleep: 'Trouble' }],
  ['Slept great, no problems.', { sleep: 'No trouble' }],
  [['Um, okay, so let me see.', 'Breathing is a two.'], { breathing: '2' }],
  [['Breathing was a five or a six.', 'Six.', 'Tired, a four.'], { breathing: '6', fatigue: '4' }],
  // said again
  [['Breathing six.', 'Tired four.', 'Breathing is a seven.'], { breathing: '7', fatigue: '4' }],
  [['Breathing six.', 'Tired four.', { text: 'Five.', q: 'breathing', tap: 1 }, 'No changes.'], { breathing: '5', fatigue: '4', medicines: 'No change' }],
  [['No changes.', { text: 'Actually I missed my morning dose.', q: 'medicines', tap: 1 }], { medicines: 'Actually I missed my morning dose' }],
  [[{ text: 'Walked.', q: 'exercise', tap: 1 }, { text: 'Ten minutes, slow.', q: 'exercise', tap: 1 }], { exercise: '10 min, easy' }],
];
// scores and medicines only, over many ways of putting it. null = must stay open
const talk = [
  ['Breathing was about a six. Tiredness, maybe a seven. Same medicines. Nothing unusual.', 6, 7, 'same'],
  ['Breathing 4, tired 8, I took an extra albuterol around 3, slept badly.', 4, 8, 'changed'],
  ['Six. Eight. Same as usual. Good day.', 6, 8, 'same'],
  ['Um, a five and a seven. No changes. I walked for 20 minutes.', 5, 7, 'same'],
  ['Breathing? A three. Tired? Probably a nine out of ten. I skipped my prednisone. Woke up at 4.', 3, 9, 'changed'],
  ["I'd say a six for breathing and an eight for tiredness. I didn't miss any pills.", 6, 8, 'same'],
  ['My breathing was okay, a 4, and I was really tired, like an 8. Used my rescue inhaler 2 times.', 4, 8, 'changed'],
  ['Breathing six and a half. Tiredness 7/10. Meds the same.', 6.5, 7, 'same'],
  ['Breathing 2. And a 5.', 2, 5],
  ["OK so breathing today was not too bad I'd say a 4 tiredness I was pretty wiped out so an 8 medicines all the same", 4, 8, 'same'],
  ['Seven and a six. Took prednisone 10 milligrams instead of 20.', 7, 6, 'changed'],
  ['Breathing 5, tiredness 5, no change to medicines, I had 2 beers and walked up 3 flights of stairs.', 5, 5, 'same'],
  ['Not good. 8 for breathing, 9 for tired. Had to use the inhaler 4 times.', 8, 9, 'changed'],
  ['Breathing 5. Tiredness 6. I was tired because I only got 4 hours. Two kids were visiting.', 5, 6],
  ['Breathing a 4 most of the day. Tired, a 6 at night.', 4, 6],
  ['On a scale of zero to ten, breathing is a one. Tiredness is a two.', 1, 2],
  ['Breathing, uh, 6. No, 7. Tired, 5.', 7, 5],
  ['Breathing was a five or a six. Tired, seven.', null, 7],
  ['Breathing was bad. I took 2 pills at 9. Tired 7.', null, 7, 'changed'],
  ['Breathing 3. My energy was a 2.', 3, null],
  ['Breathing 3. I slept 5 hours, woke at 6.', 3, null],
  ['Breathing 3. Tired. My oxygen was 9.', 3, null],
  ['Breathing was hard on two occasions. Tired 5.', null, 5],
  ['I was tired today, like a 7. Breathing was fine, maybe a 2 or 3.', null, 7],
  ['Yesterday was a 3, today a 6. Tired about the same, 5.', null, 5],
];
for (const [said, breathing, fatigue, meds] of talk) test(said.slice(0, 90), () => {
  const a = understand([{ text: said }]).answers, v = (q) => (a[q] && a[q].ok ? a[q].value : null);
  assert.deepStrictEqual([v('breathing'), v('fatigue'), v('medicines')], [breathing, fatigue, meds || null], JSON.stringify(a));
});
for (const [said, want] of cases) test(JSON.stringify(said).slice(0, 90), () => assert.deepStrictEqual(show(said), want));

// commands, as the phone's speech model wrote them for fourteen made-up voices
const orders = { left: ['Anything else?', 'Anything else', 'Anything else, sir?', "What's left?", "What's left? What's", 'What left?', 'OK, what else?', 'Slept fine. Anything else?', 'Is that everything?'],
  read: ['Read it back', 'Read it back.', 'Read it back. Read it back.', 'Read it back read it back read it back read it back', 'Can you read it back, please?', 'Read my answers back.', 'What do you have?'],
  done: ['Done.', "I'm done", 'I am done.', 'Done done done done done done', 'Done it.', "Nope, I'm done.", 'Okay, done.'], help: ['What can I say?', 'Help.'] };
for (const [want, says] of Object.entries(orders)) for (const t of says) test(`${want}: ${t}`, () => assert.strictEqual((command(t) || {}).do, want));
for (const t of ['Nothing else.', 'I took an extra pill.', 'I walked and I was done in ten minutes.', 'Anything else? No.', 'I had a headache.', 'No change.', "That's it.", 'I stopped my prednisone.', 'I changed my breathing exercises.', ''])
  test(`not a command: ${t}`, () => assert.strictEqual(command(t), null));
test('change', () => { for (const [t, q] of [['Change breathing', 'breathing'], ['Change my oxygen,', 'oxygen'], ['Fix my medicines.', 'medicines'], ['Redo tiredness', 'fatigue']]) assert.deepStrictEqual([command(t).do, command(t).q], ['change', q]); });
test('record starts it', () => {
  for (const t of ['Record.', 'Record record', 'Record record record record record record', 'Record,', 'Start recording.', 'Start recording start recording start', 'Okay, record.', 'Check-in.', 'Go.', 'Keep going.']) assert.ok(starts(t), t);
  for (const t of ['', 'You', 'Thank you.', 'I broke a record today.', 'They keep records.', 'What time is it?', 'Good evening.']) assert.ok(!starts(t), t);
});

// what is said out loud: every part must exist as a recording
const spoken = (list) => list.map((x) => { if (typeof x === 'object') return `<own words ${x.ids}>`; assert.ok(replies[x], `no recording of "${x}"`); return x; }).join(' ');
const hear = (said) => { const a = understand(said.map((text) => ({ text }))).answers; for (const x of Object.values(a)) x.ids = x.from; return a; };
test('read back', () => {
  const a = hear(['Breathing six and a half.', 'Tired, five or six.', 'I took an extra albuterol.', 'Walked 30 minutes at a 20 minute pace.', 'Oxygen 91, then 95.', 'Slept badly, five hours.', 'It was smoky.']);
  assert.strictEqual(spoken(sayBack(ORDER, a, replies)), 'have breathing 6.5 fatigue 5 or 6 medicines you said <own words 2> exercise 30 minutes 20 per mile oxygen 91 to 95 percent sleep trouble 5 hours other you said <own words 6>');
  assert.strictEqual(spoken(sayLeft(ORDER, a, replies)), 'left fatigue 5 or 6');
  const b = hear(['4', '7', 'Same', 'I walked for 100 minutes, slowly', "Didn't check", 'Slept fine', 'Nothing']);
  assert.strictEqual(spoken(sayBack(ORDER, b, replies)), 'have breathing 4 fatigue 7 medicines no change exercise 1 hours and 40 minutes easy oxygen not checked sleep no trouble other nothing right');
  assert.strictEqual(spoken(sayLeft(ORDER, b, replies)), 'all');
  assert.strictEqual(spoken(sayLeft(ORDER, hear(['Breathing 4', 'I walked for 20 minutes']), replies)), 'left fatigue medicines exercise what pace oxygen sleep and other');
  assert.strictEqual(spoken(sayBack(ORDER, {}, replies)), 'nothing yet');
});
test('every number and unit can be said', () => {
  for (let n = 0; n <= 10; n += 0.1) spoken(sayBack(ORDER, { breathing: { ok: true, value: Math.round(n * 10) / 10 } }, replies));
  for (let n = 50; n <= 100; n++) spoken(sayBack(ORDER, { oxygen: { ok: true, checked: true, low: n, high: n } }, replies));
  for (let n = 1; n <= 600; n++) for (const how of ['18.5 min/mile', '4 min/mile', '90 min/mile', '2.7 mph', '3 mph', '1 mile', '7.3 miles']) spoken(sayBack(ORDER, { exercise: { ok: true, value: true, minutes: n, show: `x, ${how}` } }, replies));
});
