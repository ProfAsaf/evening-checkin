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
  // a whole check-in: labeled, one number at a time, all in one go, without punctuation
  [['Breathing was about a sixth.', 'Sleep, maybe a seven', 'Overall a five.', 'I walk for 20 minutes pretty slow', 'I took an extra albuterol around three.', 'Nothing else.'],
    { breathing: '6', sleep: '7', overall: '5', exercise: 'Walk 20 min, easy', medicines: 'I took an extra albuterol around 3', other: 'Nothing' }],
  [['Six.', 'Seven.', 'Five.', 'Yoga.', 'Same as usual.', 'Nothing.'], { breathing: '6', sleep: '7', overall: '5', exercise: 'Yoga', medicines: 'Same as usual', other: 'Nothing' }],
  [['Six.', 'Seven.', 'Five.', 'No.', 'No.', 'Nope.'], { breathing: '6', sleep: '7', overall: '5', exercise: 'None', medicines: 'No', other: 'Nothing' }],
  ['Breathing was a six, sleep was a seven, overall a five, I walked and did yoga, took my usual pills, nothing else.',
    { breathing: '6', sleep: '7', overall: '5', exercise: 'Walk + Yoga', medicines: 'Took my usual pills', other: 'Nothing' }],
  ['breathing was a 6 sleep was a 7 overall a 5', { breathing: '6', sleep: '7', overall: '5' }],
  ['Breathing 6 sleep 7 overall 8 walked 30 minutes yoga 20 minutes no meds nothing else', { breathing: '6', sleep: '7', overall: '8', exercise: 'Walk 30 min + Yoga 20 min', medicines: 'No meds', other: 'Nothing' }],
  ['Six, seven, and an eight.', { breathing: '6', sleep: '7', overall: '8' }],
  // which score a number belongs to
  ['Over all a five.', { overall: '5' }],
  ['My breathing overall was a six.', { breathing: '6' }],
  ['Overall my breathing was a six.', { breathing: '6' }],
  [['Breathing was a 6 overall.', 'Overall a 7.'], { breathing: '6', overall: '7' }],
  ['Breathing today was a six.', { breathing: '6' }],
  ['My breathing felt good, a seven.', { breathing: '7' }],
  ['Overall, I felt pretty good, a seven.', { overall: '7' }],
  ['I felt good, a seven.', { overall: '7' }],
  ['I felt tired, a four.', { overall: '4' }],
  ['Low energy, maybe a two.', { overall: '2' }],
  ["I'm feeling about a six.", { overall: '6' }],
  ['It was a good day, an eight.', { overall: '8' }],
  ['Today was a six.', { overall: '6' }],
  ['I slept five hours, about a six.', { sleep: '6' }],
  ['Eight for breathing and nine for sleep.', { breathing: '8', sleep: '9' }],
  // no line of their own: kept as notes, and never turned into the overall score
  ['My energy was a three.', { other: 'My energy was a 3' }],
  [['My fatigue was a seven.', 'Overall a four.'], { overall: '4', other: 'My fatigue was a 7' }],
  ['My oxygen was 94.', { other: 'My oxygen was 94' }],
  // 10 is the best. Words that do not fit the number: asked, not believed
  ['Breathing was good, a two.', { breathing: '~2? 10 is best' }],
  ['Breathing was not good, an eight.', { breathing: '~8? 10 is best' }],
  ['Breathing was not too bad, a seven.', { breathing: '7' }],
  ['Breathing was pretty good, an eight.', { breathing: '8' }],
  ['Breathing was hard, a three.', { breathing: '3' }],
  ['Shortness of breath was a seven.', { breathing: '~7? 10 is best' }],
  ['Shortness of breath was a two.', { breathing: '~2? 10 is best' }],
  ['I was short of breath, a three.', { breathing: '3' }],
  ['I was exhausted, an eight.', { overall: '~8? 10 is best' }],
  ['I was a little tired, a seven.', { overall: '7' }],
  ['I slept great, a one.', { sleep: '~1? 10 is best' }],
  [['I slept terribly, a nine.', 'Yes.', 'Overall three.'], { sleep: '9', overall: '3' }],
  [['I slept terribly, a nine.', 'No.', 'Two.'], { sleep: '2' }],
  // still asking
  ['Breathing was a five or a six.', { breathing: '~5 or 6?' }],
  [['Breathing was a five or a six.', 'Six.'], { breathing: '6' }],
  ['Breathing was a five in the morning and an eight at night.', { breathing: '~5 or 8?' }],
  ['Breathing was pretty bad.', { breathing: '~What number?' }],
  ['Pretty bad.', { breathing: '~What number?' }],
  ['Slept okay.', { sleep: '~What number?' }],
  [['I slept like a log.', 'Nine.'], { sleep: '9' }],
  ['Zero.', { breathing: '~What number?' }],
  ['I woke up at 4.', { sleep: '~What number?' }],
  ['Breathing was hard on two occasions.', { breathing: '~What number?' }],
  // exercise: walking, running, yoga, one or more of each. Length and pace are kept when said, and not asked for
  ['I walked.', { exercise: 'Walk' }],
  ['Walk, run, and yoga.', { exercise: 'Walk + Run + Yoga' }],
  ['Walk run yoga', { exercise: 'Walk + Run + Yoga' }],
  ['I went for two walks and a run.', { exercise: 'Walk ×2 + Run' }],
  ['A couple of walks.', { exercise: 'Walk ×2' }],
  ['I walked twice and did yoga.', { exercise: 'Walk ×2 + Yoga' }],
  ['I walked this morning and again tonight.', { exercise: 'Walk ×2' }],
  ['I walked in the morning and I walked at night.', { exercise: 'Walk ×2' }],
  ['I went for a walk in the morning and a run in the afternoon.', { exercise: 'Walk + Run' }],
  ['Two twenty-minute walks.', { exercise: 'Walk ×2, 40 min' }],
  ['Walked twice, 20 minutes each.', { exercise: 'Walk ×2, 40 min' }],
  ['I walked for 20 minutes twice.', { exercise: 'Walk ×2, 40 min' }],
  ['Two walks, 40 minutes total.', { exercise: 'Walk ×2, 40 min' }],
  ['30 minute walk and 20 minutes of yoga', { exercise: 'Walk 30 min + Yoga 20 min' }],
  ['I walked for thirty minutes at a twenty minute pace and did yoga for twenty minutes.', { exercise: 'Walk 30 min, 20 min/mile + Yoga 20 min' }],
  ['Yoga and a two mile walk at a 20 minute pace.', { exercise: 'Yoga + Walk 40 min, 20 min/mile' }],
  ['I walked for thirty minutes and did yoga for twenty.', { exercise: 'Walk 30 min + Yoga 20 min' }],
  ['I walked an hour and a half.', { exercise: 'Walk 1.5 hours' }],
  ['I walked for ten minutes in the morning and ten minutes at night, slowly.', { exercise: 'Walk ×2, 20 min, easy' }],
  [['I walked for twenty minutes, slowly.', 'I walked for twenty minutes, slowly.'], { exercise: 'Walk 20 min, easy' }],
  [['I walked for twenty minutes, slowly.', 'Then I walked another twenty minutes, slowly.'], { exercise: 'Walk ×2, 40 min, easy' }],
  [['I walked.', 'Twenty minutes.', 'Slow.', 'No changes.'], { exercise: 'Walk 20 min, easy', medicines: 'No changes' }],
  [['I walked for 30 minutes.', 'Twenty minutes.'], { exercise: 'Walk 30 min, 20 min/mile' }],
  [['I walked for 30 minutes.', 'Twenty minute pace.'], { exercise: 'Walk 30 min, 20 min/mile' }],
  [['I walked for 30 minutes at a 20 minute pace.', 'No, 40 minutes.'], { exercise: 'Walk 40 min, 20 min/mile' }],
  [['I walked and did yoga.', 'No, I walked for 40 minutes.'], { exercise: 'Walk 40 min + Yoga' }],
  [['I walked.', 'No, I ran.'], { exercise: 'Run' }],
  ['No exercise.', { exercise: 'None' }],
  ['I took it easy.', { exercise: 'None' }],
  ['Nothing to-day I rested.', { exercise: 'None' }],
  ['I felt well rested, an eight.', { sleep: '8' }],
  ["Breathing was a nine's.", { breathing: '9' }],
  ["I didn't walk or run.", { exercise: 'None' }],
  ["I didn't walk but I did yoga.", { exercise: 'Yoga' }],
  ["I didn't walk much, ten minutes.", { exercise: 'Walk 10 min' }],
  ['Did some exercise.', { exercise: '~What kind?' }],
  [['I exercised for 20 minutes.', 'Yoga.'], { exercise: 'Yoga 20 min' }],
  ['Rode the bike for half an hour.', { exercise: 'Bike 30 min' }],
  ['I ran on the treadmill for 20 minutes.', { exercise: 'Run 20 min' }],
  // pace as a number: its minutes are not time spent walking
  ...['I walked for 30 minutes at 20 minute pace.', 'I walked for thirty minutes at a twenty-minute pace.', 'Walked 30 minutes 20 minute miles', 'I walked for half an hour, 20 minutes a mile.', 'Walked for 30 minutes and my pace was about 20 minutes.',
    'I walked for 30 minutes at 20 minutes.', 'I walked at a 20 minute pace for 30 minutes.'].map((x) => [x, { exercise: 'Walk 30 min, 20 min/mile' }]),
  ['I walked for 30 minutes at an 18:30 pace.', { exercise: 'Walk 30 min, 18.5 min/mile' }],
  ['I walked for half an hour, about 20 to 22 minutes per mile.', { exercise: 'Walk 30 min, 21 min/mile' }],
  ['I walked for half an hour at about three miles an hour.', { exercise: 'Walk 30 min, 3 mph' }],
  ['Treadmill for an hour at 2.5 mph.', { exercise: 'Walk 60 min, 2.5 mph' }],
  ['I walked two miles in forty minutes.', { exercise: 'Walk 40 min, 2 miles' }],
  ['I walked for 30 minutes at a slow pace.', { exercise: 'Walk 30 min, easy' }],
  [['I walked for 50 minutes.', { text: 'I walked for thirty minutes at a twenty minute pace.', q: 'exercise', tap: 1 }], { exercise: 'Walk 30 min, 20 min/mile' }],
  // someone else's, another day's, skipped or planned exercise: what else is on the screen
  ['I skipped my walk and my pills.', { exercise: 'None', medicines: 'Skipped my pills' }],
  ['I skipped my pills and my walk.', { exercise: 'None', medicines: 'I skipped my pills' }],
  ["I didn't take my pills or go for a walk.", { exercise: 'None', medicines: "I didn't take my pills" }],
  ['I forgot my pills and walked 20 minutes.', { exercise: 'Walk 20 min', medicines: 'I forgot my pills' }],
  ["Breathing 6 sleep 7 overall 8 I didn't go for a walk same medicines", { breathing: '6', sleep: '7', overall: '8', exercise: 'None', medicines: 'Same medicines' }],
  ['Breathing 6 walk tomorrow.', { breathing: '6' }],
  ["My wife went for a run but I didn't.", { exercise: 'None', other: 'My wife went for a run' }],
  ['I walked for 20 minutes and my wife ran for an hour.', { exercise: 'Walk 20 min', other: 'My wife ran for an hour' }],
  ['My wife and I went for a walk.', { exercise: 'Walk' }],
  ["I'm going to take a walk tomorrow.", { other: "I'm going to take a walk tomorrow" }],
  ['I got winded going up the stairs.', { breathing: '~What number?' }],
  [['Six.', 'Seven.', 'Five.', 'I ran some errands.', 'I walked.', 'About a mile.'], { breathing: '6', sleep: '7', overall: '5', exercise: 'Walk, 1 mile', other: 'I ran some errands' }],
  [['Six.', 'Seven.', 'Five.', 'I walked for 20 minutes.', 'My wife went for a run.', 'Same as usual.'], { breathing: '6', sleep: '7', overall: '5', exercise: 'Walk 20 min', medicines: 'Same as usual', other: 'My wife went for a run' }],
  [[{ text: 'My wife ran for an hour and I walked for 20 minutes.', q: 'exercise', tap: 1 }], { exercise: 'Walk 20 min' }],
  [[{ text: "I'm going to walk tomorrow.", q: 'exercise', tap: 1 }], { exercise: '~What kind?' }],
  // medicine: whatever he says, as he says it
  ['I took 2 pills at 9.', { medicines: 'I took 2 pills at 9' }],
  ["I didn't miss any pills.", { medicines: "I didn't miss any pills" }],
  ['Took prednisone 10 milligrams instead of 20.', { medicines: 'Took prednisone 10 milligrams instead of 20' }],
  ['I ran out of albuterol.', { medicines: 'I ran out of albuterol' }],
  ['Took melatonin last night.', { medicines: 'Took melatonin last night' }],
  ['I took two puffs. It helped a lot.', { medicines: 'I took 2 puffs, it helped a lot' }],
  [['I took one pill.', 'No, I took two pills.'], { medicines: 'I took one pill, no I took 2 pills' }],
  ['I took a 20 minute walk.', { exercise: 'Walk 20 min' }],
  ['I took a yoga class.', { exercise: 'Yoga' }],
  ['I took all my pills. I took a short walk, fifteen minutes, nice and easy.', { medicines: 'I took all my pills', exercise: 'Walk 15 min, easy' }],
  [['Six.', 'Seven.', 'Five.', 'Walked.', 'Trellagy and the blue one.', 'We had family over.'], { breathing: '6', sleep: '7', overall: '5', exercise: 'Walk', medicines: 'Trellagy, the blue one', other: 'We had family over' }],   // a name it does not know
  [['No changes.', { text: 'Actually I missed my morning dose.', q: 'medicines', tap: 1 }], { medicines: 'Actually I missed my morning dose' }],
  // other
  [['Six.', 'Seven.', 'Five.', 'Walked.', 'Nothing else.'], { breathing: '6', sleep: '7', overall: '5', exercise: 'Walk', other: 'Nothing' }],
  ['Nothing out of the ordinary.', { other: 'Nothing' }],
  [['Six.', 'My knee hurt.', 'Seven.'], { breathing: '6', sleep: '7', other: 'My knee hurt' }],
  ['My ankles were swollen.', { other: 'My ankles were swollen' }],
  ['Oxygen was 95 and my heart rate was 88.', { other: 'Oxygen was 95, my heart rate was 88' }],
  ['Breathing 5. Sleep 6. Two kids visited.', { breathing: '5', sleep: '6', other: '2 kids visited' }],
  // a lone word where a number is expected: sound-alikes and the phone's best guess, or ask again
  [['For,', 'Ate.', 'Six.'], { breathing: '4', sleep: '8', overall: '6' }],
  [[{ text: 'Vixen.', guess: 6 }, { text: 'Nate.', guess: null }], { breathing: '6', sleep: '~What number?' }],
  [[{ text: 'Vixen.', guess: null }, 'Six.', 'Seven.'], { breathing: '6', sleep: '7' }],
  [['Breathing 5.', 'Sleep 6.', { text: 'For,', q: 'breathing', tap: 1 }], { breathing: '4', sleep: '6' }],
  // corrections
  [['Breathing 5.', 'No, 6.', 'Sleep 4.'], { breathing: '6', sleep: '4' }],
  [['Breathing six.', 'Sleep four.', 'Breathing is a seven.'], { breathing: '7', sleep: '4' }],
  [['Breathing six.', 'Sleep four.', { text: 'Five.', q: 'breathing', tap: 1 }, 'Six.'], { breathing: '5', sleep: '4', overall: '6' }],
  [['Sleep was a four.', 'No, my sleep was a six.'], { sleep: '6' }],
  [['Sleep was a four.', 'Change my sleep to six.'], { sleep: '6' }],
  [['Um, okay, so let me see.', 'Breathing is a two.'], { breathing: '2' }],
  // commands are not answers
  [['Record.', 'Breathing six.', 'Anything else?', 'Sleep, four.', 'Read it back.', "I'm done."], { breathing: '6', sleep: '4' }],
  [['Breathing six. Sleep four. Overall five. No exercise. Same medicines. Anything else?'], { breathing: '6', sleep: '4', overall: '5', exercise: 'None', medicines: 'Same medicines' }],
  [['Yoga.', 'Nothing else. Done.'], { exercise: 'Yoga', other: 'Nothing' }],
];
// the three scores only, over many ways of putting it. null = must stay open
const talk = [
  ['Breathing was about a six. Sleep, maybe a seven. Overall a five. Same medicines. Nothing unusual.', 6, 7, 5],
  ['Breathing 4, sleep 8, overall 6, I took an extra albuterol around 3.', 4, 8, 6],
  ['Breathing? A three. Sleep? Probably a nine out of ten. I skipped my prednisone. Overall a 4.', 3, 9, 4],
  ["I'd say a six for breathing and an eight for sleep. I didn't miss any pills.", 6, 8, null],
  ['My breathing was okay, a 4, and I slept pretty well, like an 8. Used my rescue inhaler 2 times.', 4, 8, null],
  ['Breathing six and a half. Sleep 7/10. Overall about 7.', 6.5, 7, 7],
  ["OK so breathing today was not too bad I'd say a 6 sleep was rough so a 3 overall maybe a 5", 6, 3, 5],
  ['Breathing 5, sleep 5, overall 5, no change to medicines, I had 2 beers and walked up 3 flights of stairs.', 5, 5, 5],
  ['On a scale of one to ten, breathing is a one. Sleep is a two.', 1, 2, null],
  ['Breathing, uh, 6. No, 7. Sleep, 5.', 7, 5, null],
  ['Breathing was a five or a six. Sleep, seven.', null, 7, null],
  ['Breathing was bad. I took 2 pills at 9. Sleep 7.', null, 7, null],
  ['Breathing 3. I slept 5 hours, woke at 6.', 3, null, null],
  ['Breathing 3. My oxygen was 9. My energy was a 2.', 3, null, null],
  ['Breathing 4 most of the day. I slept badly, a 3, I was up at 2. Overall I was pretty wiped out, a 3.', 4, 3, 3],
];
for (const [said, breathing, sleep, overall] of talk) test(said.slice(0, 90), () => {
  const a = understand([{ text: said }]).answers, v = (q) => (a[q] && a[q].ok ? a[q].value : null);
  assert.deepStrictEqual([v('breathing'), v('sleep'), v('overall')], [breathing, sleep, overall], JSON.stringify(a));
});
for (const [said, want] of cases) test(JSON.stringify(said).slice(0, 90), () => assert.deepStrictEqual(show(said), want));

// Only what he did today is exercise: not a plan, a walk he skipped, yesterday's, someone else's, or errands. null = not an answer, so it is still asked
const did = {
  'None': ["I was going to go for a run but I didn't.", 'I should have gone for a walk.', 'I thought about going for a walk.', 'I meant to do yoga but I was too tired.', 'I skipped my walk.',
    'I skipped my morning walk today.', 'I skipped my walk and my pills.', 'I skipped my pills and my walk.', "My wife went for a run but I didn't.", 'I walked yesterday but not today.',
    "I usually walk but I didn't.", "I was going to walk and do yoga but I didn't.", 'I was too tired to go for a walk.', "I couldn't walk today.", "I didn't walk or do yoga.",
    "I didn't go for my usual 20 minute walk.", "I was going to walk for 30 minutes but I didn't.", 'I never got to go for a walk.', 'No energy for a walk.', 'I decided not to walk.', 'I did not exercise.',
    'I wanted to exercise.', 'My yoga class was cancelled.', "Breathing 6 sleep 7 overall 8 I didn't go for a walk same medicines", 'Breathing 6 sleep 7 overall 8 same medicines no exercise',
    "I didn't take my pills or go for a walk.", 'No walk today.', 'I rested.', 'It was too hot to walk.', 'I was going to walk, but no.', 'I missed yoga.', 'I cancelled my yoga class.', 'Not today.',
    "Didn't exercise.", 'I never made it out for a walk.', 'Not up for a walk today.', "I wasn't able to walk today.", "I wasn't up to walking.", "I didn't feel like walking.", "I didn't get a chance to walk.",
    "I didn't have time to walk.", "I haven't walked since Monday.", "I was planning on doing yoga but didn't.", 'I was hoping to go for a short walk but it rained.',
    "I could have gone for a walk but I didn't.", 'I wish I had gone for a walk.', "I would've walked but it was too hot.", "I'd have gone for a run but my knee hurt."],
  'null': ['I skipped my pills.', 'My wife went for a run.', 'My sister did yoga.', 'My wife and daughter went for a walk and did yoga.', 'The kids ran around all day.', 'He went for a run.',
    'I ran some errands.', 'I had to run to the store.', 'I ran to the pharmacy to get my pills.', 'I was running around all day.', 'I ran into my old boss.', 'I ran out of milk.', 'I ran late this morning.',
    'I had the runs.', 'I got winded going up the stairs.', 'I got winded walking up the stairs.', "I couldn't walk up the stairs without stopping.", "I'm going to walk tomorrow.", 'I walked yesterday.',
    "My legs are toast from yesterday's walk.", "I'll go for a walk tomorrow.", 'I walked and did yoga yesterday.', 'I used to run.', 'I should walk more.', 'I should have walked more.',
    'I need to exercise more.', 'My doctor wants me to walk more.', 'I watched golf on TV.', 'I drove my son to tennis.', 'I used my walker.', "I'm going to take a walk tomorrow.", 'My wife took a walk.',
    'My wife and son came over.', 'They went for a hike.', 'Our daughter had a tennis match.', 'I took my daughter to swim practice.', 'Someone was mowing outside.', 'The gardener came.',
    'I watched the kids swim.'],
  'Walk': ['My wife and I went for a walk.', 'I went for a walk with my wife.', 'My husband took me for a walk.', 'I walked to the store.', 'I got winded on my walk.', 'Yesterday I ran, today I walked.',
    'I walked yesterday and today.', 'I walked further than yesterday.', 'I did my usual walk.', 'I was going to run but I walked instead.', "I didn't want to walk but I did.",
    'I wanted to go for a walk so I did.', 'I was going to skip my walk but I went anyway.', "I didn't skip my walk.", 'I had no energy on my walk.', 'It was not a long walk.', 'I walked but not very far.',
    "I didn't walk far.", 'I walked instead of running.', 'I had to walk the dog.', 'I barely walked today.', "I went for a walk even though I didn't want to.", 'I walked, then took it easy.',
    'I thought about my wife during my walk.', 'I took my dog for a walk.', "I took a walk, didn't feel great.", 'I went for a walk, not too long.', 'Not much, just a short walk.', 'No running, just a walk.',
    "I didn't run, I walked.", "I didn't do anything except a short walk.", "I didn't sleep well but I walked.", "I couldn't sleep so I went for a walk.", 'I had no trouble walking today.',
    'I had no problem on my walk.', "I wasn't winded on my walk.", "I didn't get tired on my walk.", "I couldn't finish my walk.", "I couldn't walk very far.", 'I got to walk with my grandson.',
    'I went walking with my sister.', 'I walked my dog.', "I walked over to my friend's house.", 'I walked and my wife came with me.', 'My wife came with me on my walk.', 'She and I walked.',
    'We went for a walk, my son and I.', 'I walked while my wife ran.', 'Same walk as yesterday.', "I walked this morning, tomorrow I'll rest.", 'I went for my Monday walk.', 'I walked earlier today.',
    'I walked last night after dinner.', "I went for the walk I'd been wanting to do.", 'I was going for a walk when it started raining.', 'I missed my pills but I walked.',
    'I skipped lunch and went for a walk.', 'I skipped yoga and walked.', 'I skipped the gym and went for a walk instead.', 'Walk, no yoga.', 'I walked but no yoga.', "I walked, didn't do yoga.",
    'He walked with me.'],
  'Walk 20 min': ['My dog and I walked for 20 minutes.', 'I walked for 20 minutes and my wife ran for an hour.', 'I walked for 20 minutes, my wife ran for an hour.',
    'My wife ran for an hour and I walked for 20 minutes.', 'I ran a few errands and then I walked for 20 minutes.', "I walked 20 minutes and tomorrow I'm going to do yoga.",
    'I wanted to walk 30 minutes but only did 20 minutes.', 'I watched TV and walked 20 minutes on the treadmill.', "I'd say I walked 20 minutes.", 'I walked when it was cool, 20 minutes.',
    'My walk was 20 minutes.', 'We walked for 20 minutes.', 'Dog walk, twenty minutes.', 'Walked with my wife and my son for 20 minutes.', 'My wife and my son and I walked 20 minutes.',
    "I walked for 20 minutes but I didn't feel well.", 'I walked 20 minutes, my knee hurt.', 'I was going to rest but I walked 20 minutes.', 'I managed to walk for 20 minutes.',
    'I forced myself to walk 20 minutes.', 'I ended up walking 20 minutes.', "I walked to my sister's house and back, 20 minutes.", 'Me and my wife walked 20 minutes.', 'Same as yesterday, a 20 minute walk.',
    'Like yesterday I walked 20 minutes.', 'Better than yesterday, I walked 20 minutes.', 'I was sore from yesterday but I walked 20 minutes.', "I walked 20 minutes, I'll do more tomorrow.",
    'I ran errands and walked 20 minutes.', 'I should say I walked 20 minutes.', 'I would say I walked about 20 minutes.', 'I want to say 20 minutes of walking.', 'I might have walked 20 minutes.',
    "I could walk for 20 minutes today, that's good.", 'I had planned to walk and I did, 20 minutes.', 'I was walking for 20 minutes.', "I've been walking for 20 minutes a day.", 'I have walked 20 minutes.',
    "Walked twenty minutes. Wasn't tired at all.", 'I forgot my pills and walked 20 minutes.'],
  'Run': ['I ran around the block.', 'I ran to the park and back.', 'I felt great after my run.', 'I ran and my wife walked.', 'I went for a run.', 'I ran around the lake.', 'I ran by the river.',
    'I ran up the hill.', 'I went for a long run.'],
  'Stairs 10 min': ['I did the stairs for ten minutes.', 'I walked up the stairs for ten minutes.'],
  'Stairs': ['I climbed stairs for exercise.'],
  'Stairs ×2': ['I did the stairs twice.'],
  'Run, 5 miles': ['I ran five miles.'],
  'Walk, 1 mile': ['I walked about a mile.', 'I walked a mile, slowly.', 'No yoga but I walked for a mile.'],
  'Walk, 0.5 miles': ['I walked half a mile.'],
  'Walk, 1.5 miles': ['I walked a mile and a half.'],
  'Walk, 2 miles': ['I walked a couple of miles.'],
  'Walk ×2, 2 miles': ['I walked a mile this morning and a mile tonight.', 'Two walks, a mile each.'],
  'Walk ×2, 3 miles': ['I walked one mile in the morning and then I walked two miles at night.'],
  'Walk 40 min, 2 miles': ['I walked two miles in forty minutes.'],
  'Run 50 min, 10 min/mile': ['I ran five miles at a ten minute pace.'],
  'Yoga': ['I was going to walk but did yoga instead.', "I didn't walk and did yoga.", 'My wife joined me for yoga.', 'I did yoga with a friend.', "I went to my friend's yoga class.", 'Yoga. Not walking.',
    'Yoga, no walk.'],
  'Walk 10 min': ["I didn't walk 30 minutes, just 10 minutes.", 'I was able to walk for ten minutes.', 'I could only walk for ten minutes.', 'Nothing much, a ten minute walk.',
    "I didn't do much, I walked for 10 minutes.", "I couldn't walk more than ten minutes.", 'I tried to walk but only made it ten minutes.', 'The therapist had me walk for ten minutes.',
    'I had to walk to the bus, ten minutes.'],
  'Gym': ['I went to the gym after my wife went for a run.'],
  'Walk, easy': ['I walked slowly because I was tired.'],
  'Walk 15 min': ['I walked 15 minutes and had to stop to catch my breath.', 'I walked the dog for 15 minutes.'],
  'Walk 60 min': ["I can't believe I walked an hour.", 'I must have walked for an hour.'],
  'Walk 30 min': ['I walked 30 minutes even though I was going to rest.', 'I walked more than yesterday, 30 minutes.', 'I walked 30 minutes, more than yesterday.'],
  'Yoga 20 min': ['I wanted to rest, but I did yoga for 20 minutes.'],
  'Walk 5 min': ['The nurse walked with me for five minutes.'],
  'Run 10 min': ['I ran for ten minutes.', 'I ran around the track for ten minutes.'],
  'Run, 1.5 miles': ['I ran a mile and a half.'],
  'Run ×2': ['Two runs today.'],
  'Run + Walk 20 min': ['I ran and walked for 20 minutes.'],
  'Stairs + Yoga': ['Stairs and yoga.'],
  'Walk + Stairs': ['Walked and did stairs.'],
};
for (const [want, list] of Object.entries(did)) for (const said of list) test(said.slice(0, 90), () => {
  const got = show(said);
  assert.strictEqual(got.exercise || 'null', want);
  assert.doesNotMatch(JSON.stringify(got), /[A-Z]{2}/);               // the capitals the rules work with are never shown
});

// commands, as the phone's speech model wrote them for fourteen made-up voices
const orders = { left: ['Anything else?', 'Anything else', 'Anything else, sir?', "What's left?", "What's left? What's", 'What left?', 'OK, what else?', 'Slept fine. Anything else?', 'Is that everything?', 'What to laugh?', 'What do I still need to do?', 'What else do you need?', "What's next?", 'Next question.', 'What did I miss?', 'What am I forgetting?'],
  enough: ["That's it.", "No change. That's all for today.", 'Good night.'],
  read: ['Read it back', 'Read it back.', 'Read it back. Read it back.', 'Read it back read it back read it back read it back', 'Can you read it back, please?', 'Read my answers back.', 'What do you have?', 'What have I said?', 'Repeat my answers.'],
  done: ['Done.', "I'm done", 'I am done.', 'Done done done done done done', 'Done it.', "Nope, I'm done.", 'Okay, done.'], help: ['What can I say?', 'Help.'] };
for (const [want, says] of Object.entries(orders)) for (const t of says) test(`${want}: ${t}`, () => assert.strictEqual((command(t) || {}).do, want));
for (const t of ['Nothing else.', 'I took an extra pill.', 'I walked and I was done in ten minutes.', 'Anything else? No.', 'I had a headache.', 'No change.', 'I stopped my prednisone.', 'I changed my breathing exercises.', ''])
  test(`not a command: ${t}`, () => assert.strictEqual(command(t), null));
test('change', () => { for (const [t, q] of [['Change breathing', 'breathing'], ['Change my sleep,', 'sleep'], ['Fix my medicine.', 'medicines'], ['Redo overall', 'overall'], ['Change my walk.', 'exercise'], ['Change other.', 'other']]) assert.deepStrictEqual([command(t).do, command(t).q], ['change', q]); });
test('numbers inside notes are kept as numbers', () => {
  const o2 = (t) => understand([{ text: t }]).answers.other.oxygen;
  assert.deepStrictEqual([o2('My oxygen was 91, then 95.'), o2('My heart rate was 88 and my oxygen was ninety four.'), o2('My heart rate was 88.')], [[91, 95], [94, 94], undefined]);
  assert.strictEqual(understand([{ text: 'I slept five hours, a four.' }]).answers.sleep.hours, 5);
});
test('app.js and sw.js carry the same version, or phones would keep the old page', () => {
  const file = (f) => require('node:fs').readFileSync(`${__dirname}/../${f}`, 'utf8');
  assert.strictEqual(/APP_VERSION = (\d+)/.exec(file('app.js'))[1], /checkin-v(\d+)/.exec(file('sw.js'))[1]);
  for (const f of /const CORE = \[(.*)\]/.exec(file('sw.js'))[1].match(/[\w./-]+(?=')/g)) if (f !== './') file(f);
});
test('record starts it', () => {
  for (const t of ['Record.', 'Record record', 'Record record record record record record', 'Record,', 'Record please', 'Record plays.', 'Recorded.', 'Start recording.', 'Start recording start recording start', 'Okay, record.', 'Check-in.', 'Go.', 'Keep going.']) assert.ok(starts(t), t);
  for (const t of ['', 'You', 'Thank you.', 'I broke a record today.', 'They keep records.', 'What time is it?', 'Good evening.']) assert.ok(!starts(t), t);
});

// what is said out loud: every part must exist as a recording
const spoken = (list) => list.map((x) => { if (typeof x === 'object') return `<own words ${x.ids}>`; assert.ok(replies[x], `no recording of "${x}"`); return x; }).join(' ');
const hear = (said) => { const a = understand(said.map((text) => ({ text }))).answers; for (const x of Object.values(a)) x.ids = x.from; return a; };
test('read back', () => {
  const a = hear(['Breathing six and a half.', 'Sleep, five or six.', 'Overall was good, a two.', 'Walked twice, 30 minutes total at a 20 minute pace, and yoga.', 'I took an extra albuterol.', 'It was smoky.']);
  assert.strictEqual(spoken(sayBack(ORDER, a, replies)), 'have breathing 6.5 sleep 5 or 6 overall best exercise walk 2 times 30 minutes 20 per mile yoga medicines you said <own words 4> other you said <own words 5> go ahead');
  assert.strictEqual(spoken(sayLeft(ORDER, a, replies)), 'left sleep 5 or 6 and overall best go ahead');
  const b = hear(['4', '7', '5', 'I walked for 100 minutes, slowly', 'Same', 'Nothing']);
  assert.strictEqual(spoken(sayBack(ORDER, b, replies)), 'have breathing 4 sleep 7 overall 5 exercise walk 1 hours and 40 minutes easy medicines you said <own words 4> other nothing right');
  assert.strictEqual(spoken(sayLeft(ORDER, b, replies)), 'all');
  assert.strictEqual(spoken(sayLeft(ORDER, hear(['Breathing 4', 'I exercised for 20 minutes']), replies)), 'left sleep overall exercise what kind medicines and other go ahead');
  assert.strictEqual(spoken(sayBack(ORDER, {}, replies)), 'nothing yet go ahead');
  assert.strictEqual(spoken(sayBack(ORDER, hear(['No exercise']), replies)), 'have exercise none go ahead');
  assert.strictEqual(spoken(sayBack(ORDER, hear(['I walked half a mile and ran five miles.']), replies)), 'have exercise walk 0.5 miles run 5 miles go ahead');
  assert.strictEqual(spoken(sayBack(ORDER, hear(['I walked a quarter mile.']), replies)), 'have exercise walk 0 point 2 5 miles go ahead');
});
test('every number, unit and kind of exercise can be said', () => {
  for (let n = 1; n <= 10; n += 0.1) spoken(sayBack(ORDER, { breathing: { ok: true, value: Math.round(n * 10) / 10 } }, replies));
  for (let n = 1; n <= 600; n++) for (const shown of ['18.5 min/mile', '4 min/mile', '90 min/mile', '2.7 mph', '3 mph', '1 mile', '7.3 miles']) spoken(sayBack(ORDER, { exercise: { ok: true, value: true, list: [{ kind: 'walk', times: n, minutes: n, shown }] } }, replies));
  for (const w of ['walked', 'ran', 'yoga', 'biked', 'swam', 'stretching', 'weights', 'the gym', 'rehab', 'danced', 'golf', 'tennis', 'pilates', 'tai chi', 'the elliptical', 'rowing', 'the stairs', 'gardening', 'chores'])
    assert.notStrictEqual(spoken(sayBack(ORDER, hear([`I did ${w} twice`]), replies)), 'have exercise what kind go ahead', w);
});
