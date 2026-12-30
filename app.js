/* Evening check-in. No libraries, no server.
   Each answer is recorded, encrypted with the public key in config.js, and kept in this browser
   until the person presses Send. Only the private key (on the receiver's PC) can open it. */
'use strict';
const $ = (id) => document.getElementById(id);
const APP_VERSION = 1;

/* ---------- the questions ---------- */
const QUESTIONS = [
  { id: 'breathing', scale: true, text: (d) => `How hard was breathing ${d}?`, hint: 'Tap a number, or say it and tap Next.',
    say: (d) => `How hard was breathing ${d}, from zero to ten? Ten is the worst.`, low: '0 = no trouble', high: '10 = worst' },
  { id: 'fatigue', scale: true, text: (d) => `How tired were you ${d}?`, hint: 'Tap a number, or say it and tap Next.',
    say: (d) => `How tired were you ${d}, from zero to ten? Ten is the worst.`, low: '0 = not tired', high: '10 = worst' },
  { id: 'medicines', text: () => 'Any change to your medicines?', hint: 'Say anything extra, missed or different, and about when.',
    say: () => 'Any change to your medicines? Anything extra, missed or different.', quick: 'Same as usual', quickValue: 'as_usual' },
  { id: 'day', text: (d) => (d === 'today' ? 'How was today?' : 'How was yesterday?'), hint: 'Anything unusual: sleep, activity, illness, stress, food, weather. Take your time.',
    say: (d) => `How was ${d}? Mention anything unusual, like sleep, activity, illness or stress.`, quick: 'Nothing to add', quickValue: 'nothing_to_add' },
];

/* ---------- days ---------- */
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shift = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n, 12);
const today = () => dayKey(new Date());
const yesterday = () => dayKey(shift(new Date(), -1));

/* ---------- storage: only encrypted answers, plus the day and whether it was sent ---------- */
let dbPromise;
function db() {
  return dbPromise || (dbPromise = new Promise((ok, no) => {
    const r = indexedDB.open('evening-checkin', 1);
    r.onupgradeneeded = () => r.result.createObjectStore('entries', { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { dbPromise = null; no(r.error); };
  }));
}
async function store(mode, fn) {
  const d = await db();
  return new Promise((ok, no) => {
    const t = d.transaction('entries', mode), r = fn(t.objectStore('entries'));
    t.oncomplete = () => ok(r && r.result);
    t.onerror = t.onabort = () => no(t.error);
  });
}
const allRows = () => store('readonly', (s) => s.getAll());

/* ---------- encryption: a fresh AES-256 key per save, locked with the RSA public key ---------- */
const bytes = (b64) => Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
function b64(buf) {
  const u = new Uint8Array(buf); let s = '';
  for (let i = 0; i < u.length; i += 0x8000) s += String.fromCharCode.apply(null, u.subarray(i, i + 0x8000));
  return btoa(s);
}
let publicKey;
async function lock(entry) {
  if (!publicKey) publicKey = await crypto.subtle.importKey('spki', bytes(window.CHECKIN_PUBLIC_KEY), { name: 'RSA-OAEP', hash: 'SHA-256' }, false, ['encrypt']);
  const key = await crypto.subtle.generateKey({ name: 'AES-GCM', length: 256 }, true, ['encrypt']);
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode('checkin-v1|' + entry.id) }, key,
    new TextEncoder().encode(JSON.stringify(entry)));
  const wk = await crypto.subtle.encrypt({ name: 'RSA-OAEP' }, publicKey, await crypto.subtle.exportKey('raw', key));
  return { wk: b64(wk), iv: b64(iv), ct: b64(ct) };
}
async function save(entry) {
  entry.rev += 1;
  entry.saved_at = new Date().toISOString();
  const sealed = await lock(entry);
  await store('readwrite', (s) => s.put({ id: entry.id, day: entry.day, status: entry.status, sentAt: null, sealed }));
}
function newEntry(day) {
  const now = new Date();
  return { id: crypto.randomUUID(), rev: 0, app: APP_VERSION, day, status: 'partial', started_at: now.toISOString(), local_time: now.toTimeString().slice(0, 5),
    utc_offset_min: -now.getTimezoneOffset(), late: day !== today() && now.getHours() >= 4, answers: [] };
}

/* ---------- screens ---------- */
let screen = '';
function show(id) {
  screen = id;
  document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== id; });
  window.scrollTo(0, 0);
}
function trouble(title, text, retry) {
  $('troubleTitle').textContent = title; $('troubleText').textContent = text;
  $('troubleRetry').hidden = !retry; $('troubleRetry').onclick = retry || null;
  show('trouble');
}

/* ---------- microphone ---------- */
let stream = null, audioCtx = null, analyser = null, clip = null;
const MIME = window.MediaRecorder ? ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '' : '';
const micLive = () => stream && stream.getAudioTracks().some((t) => t.readyState === 'live' && !t.muted);
async function openMic() {
  if (micLive()) return;
  closeMic();
  if (!navigator.mediaDevices || !window.MediaRecorder) throw Object.assign(new Error('no recorder'), { name: 'NotSupportedError' });
  // plain sound, without the phone-call clean-up, which can swallow quiet or breathy speech
  stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    audioCtx.resume();
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 1024;
    audioCtx.createMediaStreamSource(stream).connect(analyser);
  } catch (e) { analyser = null; }          // the meter is a nicety; recording works without it
}
function closeMic() { if (stream) stream.getTracks().forEach((t) => t.stop()); stream = null; analyser = null; }

function startClip() {
  const rec = new MediaRecorder(stream, Object.assign({ audioBitsPerSecond: 64000 }, MIME ? { mimeType: MIME } : {}));
  const c = { rec, chunks: [], t0: performance.now(), peak: 0 };
  c.finished = new Promise((ok) => { rec.onstop = ok; rec.onerror = ok; });
  rec.ondataavailable = (e) => { if (e.data && e.data.size) c.chunks.push(e.data); };
  rec.start(1000);                          // hand over sound every second, so an interruption loses little
  clip = c;
}
async function stopClip() {
  const c = clip; clip = null;
  if (!c) return null;
  const seconds = (performance.now() - c.t0) / 1000;
  if (c.rec.state !== 'inactive') { c.rec.stop(); }
  await Promise.race([c.finished, new Promise((ok) => setTimeout(ok, 3000))]);
  if (!c.chunks.length) return null;
  const blob = new Blob(c.chunks, { type: c.rec.mimeType || MIME });
  return { mime: blob.type, seconds: Math.round(seconds * 10) / 10, peak: analyser ? Math.round(c.peak * 1000) / 1000 : null, audio: b64(await blob.arrayBuffer()) };
}
const samples = new Uint8Array(1024), bars = [...document.querySelectorAll('#meter i')], shape = [.55, .8, 1, .8, .55];
function tick() {
  requestAnimationFrame(tick);
  if (screen !== 'ask') return;
  let peak = 0;
  if (clip && analyser) {
    analyser.getByteTimeDomainData(samples);
    for (const v of samples) peak = Math.max(peak, Math.abs(v - 128) / 128);
    clip.peak = Math.max(clip.peak, peak);
  }
  bars.forEach((b, i) => { b.style.transform = `scaleY(${Math.min(1, .14 + peak * 1.6 * shape[i])})`; });
}

/* ---------- reading the question aloud ---------- */
let stopSaying = null;
const aloud = () => localStorage.getItem('checkin-aloud') !== 'off';
function say(text) {
  const synth = window.speechSynthesis;
  if (!synth || !aloud()) return Promise.resolve();
  return new Promise((ok) => {
    stopSaying = ok;
    const u = new SpeechSynthesisUtterance(text); u.lang = 'en-US';
    let started = false;
    u.onstart = () => { started = true; };
    u.onend = u.onerror = ok;
    synth.cancel(); synth.speak(u);
    setTimeout(() => { if (!started) { synth.cancel(); ok(); } }, 1500);   // no voice available: carry on in silence
    setTimeout(ok, 12000);
  });
}
const hush = () => { if (window.speechSynthesis) speechSynthesis.cancel(); if (stopSaying) stopSaying(); };

/* ---------- the check-in ---------- */
let entry = null, at = 0, clips = [], turn = 0, busy = false, chosenDay = null;
const dayWord = () => (entry.day === today() || new Date().getHours() < 4 ? 'today' : 'yesterday');

async function begin() {
  if (busy) return;
  busy = true;
  hush();
  try { await openMic(); } catch (e) {
    busy = false;
    const blocked = e.name === 'NotAllowedError' || e.name === 'SecurityError';
    return trouble(blocked ? 'The microphone is off for this page' : 'The microphone did not start',
      blocked ? 'Tap the button beside the web address, open the website settings and set Microphone to Allow. Then try again.' : 'Close other apps that may be using it, such as a phone call, then try again.', begin);
  }
  entry = newEntry(chosenDay || defaultDay()); at = 0; clips = [];
  busy = false;
  askQuestion();
}

function setMic(on, text) { $('meter').classList.toggle('off', !on); $('micText').textContent = text; }

async function askQuestion() {
  const q = QUESTIONS[at], mine = ++turn, d = dayWord();
  $('step').textContent = `${at + 1} of ${QUESTIONS.length}`;
  $('question').textContent = q.text(d); $('hint').textContent = q.hint;
  $('scores').hidden = !q.scale; $('lowEnd').textContent = q.low || ''; $('highEnd').textContent = q.high || '';
  $('quick').hidden = !q.quick; $('quick').textContent = q.quick || '';
  // while the question is read out nothing is recorded yet, so the button must not skip past the answer
  $('next').textContent = 'Answer now'; $('next').onclick = hush;
  setMic(false, aloud() ? 'Asking…' : 'Starting…');
  show('ask'); $('question').focus({ preventScroll: true });
  await say(q.say(d));
  if (mine === turn) listen();
}
function listen() {
  try { startClip(); } catch (e) { return pause(); }
  $('next').textContent = at === QUESTIONS.length - 1 ? 'Finish' : 'Next';
  $('next').onclick = () => answer(null);
  setMic(true, 'Listening');
}
/* A call, a locked screen or another app stops the microphone: keep what was said and offer to carry on. */
async function pause() {
  if (screen !== 'ask' || !entry || busy) return;
  busy = true; turn++; hush();
  const c = await stopClip();
  if (c) clips.push(c);
  try { await save(snapshot()); } catch (e) { /* tried again at the next answer */ }
  closeMic();
  setMic(false, 'Paused. What you said is kept.');
  $('next').textContent = 'Carry on';
  $('next').onclick = resume;
  busy = false;
}
async function resume() {
  if (busy) return;
  busy = true;
  try { await openMic(); } catch (e) { busy = false; setMic(false, 'The microphone did not start. Tap Carry on again.'); return; }
  busy = false; turn++;
  listen();
}
/* the entry so far, including a question that is only half answered */
function snapshot() {
  if (clips.length) {
    const half = { q: QUESTIONS[at].id, tap: null, clips: clips.slice() };
    entry.answers = entry.answers.filter((a) => a.q !== half.q).concat(half);
  }
  return entry;
}
async function answer(tap, stop) {
  if (busy || !entry) return;
  busy = true; turn++; hush();
  const c = await stopClip();
  if (c && !(tap !== null && c.seconds < 1)) clips.push(c);      // a blip before a tap holds nothing
  const q = QUESTIONS[at];
  if (tap !== null || clips.length) entry.answers = entry.answers.filter((a) => a.q !== q.id).concat({ q: q.id, tap, clips });
  clips = [];
  const last = at === QUESTIONS.length - 1;
  if (stop) entry.stopped_at = q.id;
  if (last && !stop) entry.status = 'complete';
  try { await save(entry); } catch (e) {
    busy = false; closeMic();
    return trouble('This answer could not be saved', 'The phone may be out of space. Your answers are still here: free some space, then try again.', () => finishSave());
  }
  busy = false;
  if (last || stop) return finish();
  at += 1;
  if (!micLive()) { setTimeout(pause, 0); }
  askQuestion();
}
async function finishSave() {
  try { await save(entry); finish(); } catch (e) { $('troubleText').textContent = 'Still not saved. Free some space on the phone, then try again.'; }
}
function finish() {
  const quiet = entry.answers.filter((a) => a.tap === null && a.clips.length && a.clips.every((c) => c.peak !== null && c.peak < 0.02)).length;
  closeMic(); entry = null;
  done('Saved. Thank you.', quiet ? 'The microphone heard almost nothing on at least one answer. If you did speak, check that nothing covers the bottom of the phone.' : '');
}
async function tooTired() {
  if (busy) return;
  busy = true;
  const e = newEntry(chosenDay || defaultDay());
  e.status = 'too_tired';
  try { await save(e); done('Saved. Get some rest.', 'That counts as a check-in.'); }
  catch (err) { trouble('This could not be saved', 'The phone may be out of space.', tooTired); }
  busy = false;
}

/* ---------- sending ---------- */
let bundle = null;                         // built before the tap, because iPhone only opens the share sheet straight from one
const count = (n) => (n === 1 ? '1 check-in' : `${n} check-ins`);
async function prepare(everything) {
  const rows = (await allRows()).filter((r) => everything || !r.sentAt);
  bundle = rows.length ? {
    ids: rows.map((r) => r.id),
    file: new File([JSON.stringify({ format: 'evening-checkin', v: 1, entries: rows.map((r) => Object.assign({ id: r.id }, r.sealed)) })], `checkin-${today()}.txt`, { type: 'text/plain' }),
  } : null;
  return bundle ? bundle.ids.length : 0;
}
async function send() {
  if (!bundle || busy) return;
  const b = bundle; busy = true;
  try {
    if (navigator.canShare && navigator.canShare({ files: [b.file] })) await navigator.share({ files: [b.file] });
    else {
      const a = document.createElement('a'); a.href = URL.createObjectURL(b.file); a.download = b.file.name; a.click();
      setTimeout(() => URL.revokeObjectURL(a.href), 60000);
    }
    const rows = (await allRows()).filter((r) => b.ids.includes(r.id));
    await store('readwrite', (s) => { rows.forEach((r) => { r.sentAt = Date.now(); s.put(r); }); });
    busy = false;
    return home('Sent.');
  } catch (e) {
    busy = false;
    if (e.name !== 'AbortError') trouble('It was not sent', 'Your check-ins are still saved on this phone.', send);   // AbortError: they closed the share sheet
  }
}
async function done(title, text) {
  const n = await prepare(false);
  $('doneTitle').textContent = title;
  $('doneText').textContent = [text, n > 1 ? `${count(n)} waiting to be sent.` : ''].filter(Boolean).join(' ');
  $('send').hidden = !n;
  show('done');
}

/* ---------- home ---------- */
let recorded = new Set();
/* Up to 4 am still counts as last night. In the morning, offer yesterday if it was missed. */
function defaultDay() {
  const h = new Date().getHours();
  return h < 4 || (h < 12 && recorded.size && !recorded.has(yesterday())) ? yesterday() : today();
}
async function home(note) {
  if (!window.CHECKIN_PUBLIC_KEY) return trouble('Not set up yet', 'The person who set up this page still needs to add their key. Nothing can be recorded until then.');
  let rows;
  try { rows = await allRows(); } catch (e) { return trouble('This page cannot save here', 'Open it in a normal Safari tab, not a private one.', () => home()); }
  recorded = new Set(rows.map((r) => r.day));
  const h = new Date().getHours(), waiting = await prepare(false);
  chosenDay = defaultDay();
  $('homeDate').textContent = new Date().toLocaleDateString(undefined, { weekday: 'long', month: 'long', day: 'numeric' });
  $('dayPick').hidden = !(h >= 4 && h < 12);
  paintDay();
  $('homeSend').hidden = !waiting; $('homeSend').textContent = `Send ${count(waiting)}`;
  $('homeText').dataset.note = note || '';
  paintText();
  show('home');
}
function paintText() {
  const already = recorded.has(chosenDay), which = chosenDay === today() || new Date().getHours() < 4 ? 'Today' : 'Yesterday';
  $('homeText').textContent = [$('homeText').dataset.note, already ? `${which} is already saved. You can add more.` : 'Four short questions. Tap or talk.'].filter(Boolean).join(' ');
  $('start').textContent = already ? 'Add more' : 'Start';
  $('tooTired').hidden = already;
}
function paintDay() {
  document.querySelectorAll('#dayPick button').forEach((b) => b.setAttribute('aria-pressed', String((b.dataset.day === 'today' ? today() : yesterday()) === chosenDay)));
}

/* ---------- wiring ---------- */
for (let n = 0; n <= 10; n++) {
  const b = document.createElement('button'); b.textContent = n; b.onclick = () => answer(n);
  $('scoreGrid').append(b);
}
$('start').onclick = begin;
$('tooTired').onclick = tooTired;
$('quick').onclick = () => answer(QUESTIONS[at].quickValue);
$('stopHere').onclick = () => answer(null, true);
$('send').onclick = $('homeSend').onclick = send;
$('doneHome').onclick = $('troubleHome').onclick = () => home();
document.querySelectorAll('#dayPick button').forEach((b) => { b.onclick = () => { chosenDay = b.dataset.day === 'today' ? today() : yesterday(); paintDay(); paintText(); }; });
let wipeArmed = false;
$('openSettings').onclick = async () => {
  $('aloud').checked = aloud(); $('settingsNote').textContent = ''; wipeArmed = false; $('wipe').firstChild.textContent = 'Delete everything on this phone';
  const n = await prepare(true);
  $('resend').disabled = !n;
  show('settings');
};
$('closeSettings').onclick = () => home();
$('aloud').onchange = () => localStorage.setItem('checkin-aloud', $('aloud').checked ? 'on' : 'off');
$('resend').onclick = send;
$('wipe').onclick = async () => {
  const unsent = (await allRows()).filter((r) => !r.sentAt).length;
  if (!wipeArmed) {
    wipeArmed = true; $('wipe').firstChild.textContent = 'Tap again to delete for good';
    $('settingsNote').textContent = unsent ? `${count(unsent)} not sent yet will be lost.` : 'Check-ins you already sent are not affected.';
    return;
  }
  await store('readwrite', (s) => s.clear());
  await prepare(true); wipeArmed = false; $('resend').disabled = true;
  $('wipe').firstChild.textContent = 'Delete everything on this phone'; $('settingsNote').textContent = 'Everything on this phone is deleted.';
};
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); else if (screen === 'home') home(); });
window.addEventListener('pagehide', pause);

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
tick();
home();
