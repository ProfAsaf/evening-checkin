/* Evening check-in. No libraries, no server of its own.
   One recording per check-in, encrypted with the public key in config.js before it is saved or sent.
   Only the private key (on the receiver's PC) can open it. */
'use strict';
const $ = (id) => document.getElementById(id);
const APP_VERSION = 2;

const QUESTIONS = [
  { text: 'Breathing, 0 to 10', small: '10 is the worst', say: 'Breathing, zero to ten. Ten is the worst.' },
  { text: 'Tiredness, 0 to 10', small: '10 is the worst', say: 'Tiredness, zero to ten.' },
  { text: 'Any medicine changes?', say: 'Any medicine changes?' },
  { text: 'Anything unusual?', say: 'Anything unusual?' },
];
const SILENCE = 75, LONGEST = 600;         // seconds: finish by itself after this much quiet, or this long in all

/* ---------- days. Up to 4 am still counts as last night; before noon, a missed evening is asked about first ---------- */
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => dayKey(new Date());
const yesterday = () => { const d = new Date(); return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12)); };
function whichDay(rows) {
  const h = new Date().getHours(), days = new Set(rows.map((r) => r.day));
  return h < 4 || (h < 12 && days.size && !days.has(yesterday())) ? yesterday() : today();
}

/* ---------- storage: only encrypted recordings, plus the day and whether each was sent ---------- */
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
async function save(status) {
  entry.rev += 1; entry.status = status; entry.saved_at = new Date().toISOString();
  entry.answers = [{ q: 'all', tap: null, clips }];
  const sealed = await lock(entry);
  await store('readwrite', (s) => s.put({ id: entry.id, rev: entry.rev, day: entry.day, status, sentAt: null, sealed }));
}
function newEntry(day) {
  const now = new Date();
  return { id: crypto.randomUUID(), rev: 0, app: APP_VERSION, day, status: 'partial', started_at: now.toISOString(), local_time: now.toTimeString().slice(0, 5),
    utc_offset_min: -now.getTimezoneOffset(), late: day !== today() && now.getHours() >= 4, answers: [] };
}
const fileText = (rows) => JSON.stringify({ format: 'evening-checkin', v: 1, entries: rows.map((r) => Object.assign({ id: r.id }, r.sealed)) });

/* ---------- automatic sending: into one Dropbox folder this phone may add to but not read ---------- */
const connection = () => { try { return JSON.parse(localStorage.getItem('checkin-dropbox')); } catch (e) { return null; } };
let access = null, sendingNow = null;
async function accessToken() {
  if (access && access.until > Date.now()) return access.token;
  const c = connection();
  const r = await fetch('https://api.dropboxapi.com/oauth2/token', { method: 'POST', signal: AbortSignal.timeout(30000),
    body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: c.r, client_id: c.k }) });
  if (r.status === 400 || r.status === 401) throw Object.assign(new Error('refused'), { refused: true });
  if (!r.ok) throw new Error('busy ' + r.status);
  const t = await r.json();
  access = { token: t.access_token, until: Date.now() + (t.expires_in - 120) * 1000 };
  return access.token;
}
async function put(name, text, again) {
  const r = await fetch('https://content.dropboxapi.com/2/files/upload', { method: 'POST', body: text, signal: AbortSignal.timeout(180000),
    headers: { 'Authorization': 'Bearer ' + await accessToken(), 'Content-Type': 'application/octet-stream',
      'Dropbox-API-Arg': JSON.stringify({ path: '/' + name, mode: 'overwrite', mute: true }) } });
  if (r.status === 401 && !again) { access = null; return put(name, text, true); }
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error('refused'), { refused: true });
  if (!r.ok) throw new Error('upload ' + r.status);
}
/* Send whatever has not been sent. Safe to call at any time; what fails stays on the phone and is tried again. */
function sendAll() {
  if (!connection()) return Promise.resolve('off');
  return sendingNow || (sendingNow = (async () => {
    try {
      for (;;) {                             // looks again each time, so a check-in saved meanwhile goes too
        const r = (await allRows()).find((x) => !x.sentAt);
        if (!r) return 'sent';
        await put(`${r.id}-${r.rev || 0}.txt`, fileText([r]));
        await store('readwrite', (s) => { const g = s.get(r.id); g.onsuccess = () => { if (g.result && g.result.rev === r.rev) s.put(Object.assign(g.result, { sentAt: Date.now() })); }; });
      }
    } catch (e) { return e.refused ? 'refused' : 'later'; }
  })().finally(() => { sendingNow = null; }));
}
async function sendAndTell() {
  if (!connection() || !(await allRows()).some((r) => !r.sentAt)) return;
  $('note').textContent = 'Sending…';
  const how = await sendAll();
  $('note').textContent = { sent: 'Sent', later: 'Saved. It will send later.', refused: 'Saved, but sending has stopped. Please tell the person who set this up.' }[how] || '';
}
/* The setup code (made by "checkin.py connect" on the PC) opens this page with the connection after the #, which browsers never send to a website. */
async function connectFromLink() {
  const m = /^#connect=([\w-]+)$/.exec(location.hash);
  if (!m) return false;
  history.replaceState(null, '', location.pathname);
  let c;
  try { c = JSON.parse(atob(m[1].replace(/-/g, '+').replace(/_/g, '/'))); } catch (e) { c = {}; }
  const old = connection();
  if (!c.k || !c.r) message('That code did not work', 'Make a new one on the computer and scan it again.');
  else if (old && old.r !== c.r) message('Already set up', 'To replace the connection, first turn off automatic sending in Settings, then scan the code again.');
  else {
    localStorage.setItem('checkin-dropbox', JSON.stringify({ k: c.k, r: c.r })); access = null;
    message('Connecting…', '');
    try { await put('connected.txt', fileText([])); message('Connected', 'Check-ins will now send by themselves.'); } catch (e) {
      localStorage.removeItem('checkin-dropbox');
      message('Not connected', e.refused ? 'Dropbox did not accept the code. Make a new one on the computer.' : 'Check the internet connection, then scan the code again.');
    }
  }
  return true;
}

/* ---------- screens ---------- */
let screen = '';
function show(id) {
  screen = id;
  document.querySelectorAll('.screen').forEach((s) => { s.hidden = s.id !== id; });
  window.scrollTo(0, 0);
}
function message(title, text, label, action) {
  $('messageTitle').textContent = title; $('messageText').textContent = text;
  $('messageMain').textContent = label || 'OK'; $('messageMain').onclick = action || (() => home());
  $('messageBack').hidden = !action;
  show('message');
}

/* ---------- microphone ---------- */
let stream = null, audioCtx = null, analyser = null, clip = null, wake = null;
const MIME = window.MediaRecorder ? ['audio/mp4', 'audio/webm;codecs=opus', 'audio/webm'].find((m) => MediaRecorder.isTypeSupported(m)) || '' : '';
/* Called straight from the tap: iPhone only allows sound and a screen that stays on when a tap asks for them. */
function wakeUp() {
  try { audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)(); audioCtx.resume(); } catch (e) { audioCtx = null; }
  // nobody touches the screen while talking, so without this the phone would lock itself and stop the recording
  if (navigator.wakeLock) navigator.wakeLock.request('screen').then((w) => { if (phase === 'idle') w.release(); else wake = w; }, () => {});
}
async function openMic() {
  closeMic();
  if (!navigator.mediaDevices || !window.MediaRecorder) throw Object.assign(new Error('no recorder'), { name: 'NotSupportedError' });
  // plain sound, without the phone-call clean-up, which can swallow quiet or breathy speech
  const s = stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  const t = s.getAudioTracks()[0], stopped = () => { if (stream === s) pause(); };
  t.addEventListener('ended', stopped);
  t.addEventListener('mute', () => setTimeout(() => { if (t.muted) stopped(); }, 1500));
  try {
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 1024;
    audioCtx.createMediaStreamSource(s).connect(analyser);
  } catch (e) { analyser = null; }          // the meter is a nicety; recording works without it
}
function closeMic() {
  const s = stream; stream = null; analyser = null;
  if (s) s.getTracks().forEach((t) => t.stop());
}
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
  if (!c) return;
  const seconds = (performance.now() - c.t0) / 1000;
  if (c.rec.state !== 'inactive') c.rec.stop();
  await Promise.race([c.finished, new Promise((ok) => setTimeout(ok, 3000))]);
  if (!c.chunks.length) return;
  const blob = new Blob(c.chunks, { type: c.rec.mimeType || MIME });
  clips.push({ mime: blob.type, seconds: Math.round(seconds * 10) / 10, peak: analyser ? Math.round(c.peak * 1000) / 1000 : null, audio: b64(await blob.arrayBuffer()) });
}
const samples = new Uint8Array(1024), bars = [...document.querySelectorAll('#meter i')], shape = [.55, .8, 1, .8, .55];
let floor = 0.02, lastSound = 0;
function tick() {
  requestAnimationFrame(tick);
  if (screen !== 'ask') return;
  let peak = 0;
  const now = performance.now();
  if (phase === 'listening' && clip) {
    if (analyser) {
      analyser.getByteTimeDomainData(samples);
      for (const v of samples) peak = Math.max(peak, Math.abs(v - 128) / 128);
      clip.peak = Math.max(clip.peak, peak);
      floor = Math.max(0.01, peak < floor ? floor * 0.9 + peak * 0.1 : floor * 1.0005);     // learns the hum of the room
      if (peak > Math.max(0.03, floor * 2)) lastSound = now;
    } else lastSound = now;
    if (now - lastSound > SILENCE * 1000 || now - clip.t0 > LONGEST * 1000) finish();        // he forgot to press Done
  }
  bars.forEach((b, i) => { b.style.transform = `scaleY(${Math.min(1, .18 + peak * 1.6 * shape[i])})`; });
}

/* ---------- reading the questions aloud: the first time, or every time if switched on in Settings ---------- */
const everyTime = () => localStorage.getItem('checkin-aloud') === 'every';
let quiet = null;
async function sayAll() {
  const synth = window.speechSynthesis;
  if (!synth || !(everyTime() || !localStorage.getItem('checkin-heard'))) return;
  const items = [...$('questions').children];
  let stop = false;
  const stopped = new Promise((ok) => { quiet = () => { stop = true; synth.cancel(); ok(); }; });
  synth.cancel();
  for (let i = 0; i < QUESTIONS.length && !stop; i++) {
    items.forEach((li, n) => li.classList.toggle('now', n === i));
    await Promise.race([stopped, new Promise((ok) => {
      const u = new SpeechSynthesisUtterance(QUESTIONS[i].say); u.lang = 'en-US'; u.rate = 1.05;
      let started = false;
      u.onstart = () => { started = true; };
      u.onend = u.onerror = ok;
      synth.speak(u);
      setTimeout(() => { if (!started) { stop = true; synth.cancel(); ok(); } }, 2000);      // no voice available: carry on in silence
      setTimeout(ok, 9000);
    })]);
  }
  items.forEach((li) => li.classList.remove('now'));
  quiet = null;
  localStorage.setItem('checkin-heard', '1');
}

/* ---------- the check-in ----------
   idle -> asking -> starting -> listening <-> paused -> saving -> idle */
let phase = 'idle', entry = null, clips = [], day = null;
function setPhase(p) {
  phase = p;
  const on = p === 'listening';
  $('meter').classList.toggle('off', !on);
  $('micText').textContent = { asking: 'Asking…', starting: 'Getting ready…', listening: 'Listening', paused: 'Paused. It is saved.', saving: 'Saving…' }[p] || '';
  $('finish').textContent = p === 'asking' ? 'Skip' : 'Done';
  $('finish').disabled = p === 'starting' || p === 'saving';
  $('more').hidden = p !== 'paused';
  if (p === 'idle' && wake) { wake.release().catch(() => {}); wake = null; }
}
async function begin() {
  if (phase !== 'idle') return;
  entry = newEntry(day); clips = [];
  setPhase('asking'); wakeUp(); show('ask');
  await sayAll();
  if (phase === 'asking') await listen();
}
async function listen() {
  setPhase('starting');
  try { await openMic(); startClip(); } catch (e) {
    closeMic();
    if (clips.length) return setPhase('paused');
    entry = null; setPhase('idle');
    const blocked = e.name === 'NotAllowedError' || e.name === 'SecurityError';
    return message(blocked ? 'The microphone is off' : 'The microphone did not start',
      blocked ? 'Tap the button beside the web address, open the website settings and set Microphone to Allow.' : 'Close other apps that may be using it, such as a phone call.', 'Try again', begin);
  }
  lastSound = performance.now();
  setPhase('listening');
}
/* A call or a locked screen stops the microphone: keep what was said, and let him finish or carry on. */
async function pause() {
  if (phase === 'asking') { entry = null; if (quiet) quiet(); setPhase('idle'); return home(); }
  if (phase !== 'listening') return;
  setPhase('saving');
  await stopClip(); closeMic();
  try { if (clips.length) await save('partial'); } catch (e) { /* tried again at Done */ }
  setPhase('paused');
}
async function finish() {
  if (phase !== 'listening' && phase !== 'paused') return;
  setPhase('saving');
  await stopClip(); closeMic();
  if (!clips.length || clips.every((c) => c.peak !== null && c.peak < 0.02)) {
    if (entry.rev) await store('readwrite', (s) => s.delete(entry.id)).catch(() => {});
    entry = null; setPhase('idle');
    return message('I did not hear you', 'Make sure nothing covers the bottom of the phone.', 'Try again', begin);
  }
  try { await save('complete'); } catch (e) {
    setPhase('paused');
    return message('It could not be saved', 'The phone may be out of space. Free some up, then try again. Leave this page open.', 'Try again', () => { show('ask'); finish(); });
  }
  const saved = entry.day;
  entry = null; clips = []; setPhase('idle');
  home(saved);
}

/* ---------- home ---------- */
async function home(justSaved) {
  if (!window.CHECKIN_PUBLIC_KEY) return message('Not set up yet', 'The person who set up this page still needs to add their key.');
  let rows;
  try { rows = await allRows(); } catch (e) { return message('This page cannot save here', 'Open it in a normal Safari tab, not a private one.'); }
  day = whichDay(rows);
  const mine = rows.filter((r) => r.day === day), late = day !== today() && new Date().getHours() >= 4;
  const other = justSaved && justSaved !== day;      // yesterday was just filled in, today is still open
  $('doneMark').hidden = !mine.length && !other;
  $('doneTitle').textContent = other ? 'Yesterday is saved' : mine.some((r) => r.status !== 'partial') ? 'Done for today' : 'Saved so far';
  $('startText').textContent = mine.length ? 'Add more' : other ? 'Now today' : 'Evening check-in';
  $('startDay').textContent = late ? 'for yesterday' : '';
  $('note').textContent = '';
  show('home');
  sendAndTell();
}

/* ---------- settings ---------- */
let copy = null, armed = null;              // the copy is made before the tap, because iPhone only opens the share sheet straight from one
async function settings(note) {
  const rows = await allRows(), on = !!connection();
  copy = rows.length ? new File([fileText(rows)], `checkin-${today()}.txt`, { type: 'text/plain' }) : null;
  $('sending').textContent = on ? 'On' : 'Not set up';
  $('aloud').checked = everyTime();
  $('byHand').disabled = !copy; $('disconnect').hidden = !on;
  $('disconnect').textContent = 'Turn off automatic sending'; $('wipe').textContent = 'Delete everything on this phone';
  $('settingsNote').textContent = note || ''; armed = null;
  show('settings');
}
/* the first tap warns, the second does it */
async function twice(id, warning, act) {
  if (armed !== id) { await settings(warning); armed = id; $(id).textContent = 'Tap again to confirm'; return; }
  await settings(await act());
}

/* ---------- wiring ---------- */
for (const q of QUESTIONS) {
  const li = document.createElement('li'); li.textContent = q.text;
  if (q.small) { const s = document.createElement('small'); s.textContent = q.small; li.append(s); }
  $('questions').append(li);
}
$('start').onclick = begin;
$('finish').onclick = () => { if (phase === 'asking') { if (quiet) quiet(); } else finish(); };
$('more').onclick = () => { if (phase === 'paused') { wakeUp(); listen(); } };
$('messageBack').onclick = () => (phase === 'paused' ? show('ask') : home());
$('openSettings').onclick = () => settings();
$('closeSettings').onclick = () => home();
$('aloud').onchange = () => localStorage.setItem('checkin-aloud', $('aloud').checked ? 'every' : 'first');
$('byHand').onclick = async () => {
  try {
    if (navigator.canShare && navigator.canShare({ files: [copy] })) return await navigator.share({ files: [copy] });
    const a = document.createElement('a'); a.href = URL.createObjectURL(copy); a.download = copy.name; a.click();
    setTimeout(() => URL.revokeObjectURL(a.href), 60000);
  } catch (e) { if (e.name !== 'AbortError') $('settingsNote').textContent = 'It was not sent. Everything is still saved on this phone.'; }
};
$('disconnect').onclick = () => twice('disconnect', 'Check-ins will stay on this phone until it is set up again.', () => { localStorage.removeItem('checkin-dropbox'); access = null; return 'Automatic sending is off.'; });
$('wipe').onclick = async () => {
  const unsent = (await allRows()).filter((r) => !r.sentAt).length;
  twice('wipe', unsent ? `${unsent} not sent yet will be lost for good.` : 'Everything has been sent already.', async () => { await store('readwrite', (s) => s.clear()); return 'Everything on this phone is deleted.'; });
};
document.addEventListener('visibilitychange', () => { if (document.hidden) pause(); else if (screen === 'home') home(); });
window.addEventListener('pagehide', pause);
window.addEventListener('online', () => { if (screen === 'home') sendAndTell(); });
window.addEventListener('hashchange', () => { if (phase === 'idle') connectFromLink(); });

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') navigator.serviceWorker.register('sw.js').catch(() => {});
tick();
connectFromLink().then((did) => { if (!did) home(); });
