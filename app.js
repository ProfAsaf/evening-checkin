/* Evening check-in. No libraries, no server of its own.
   One recording per check-in, encrypted with the public key in config.js before it is saved or sent.
   Only the private key (on the receiver's PC) can open it. */
'use strict';
const $ = (id) => document.getElementById(id);
const APP_VERSION = 10;                   // the same number as CACHE in sw.js

const QUESTIONS = [                        // in the order understand.js expects bare answers; hint = what to say, cue = when voice/questions.mp3 asks it
  { q: 'breathing', name: 'Breathing', hint: '1 to 10', cue: 0 },
  { q: 'sleep', name: 'Sleep', hint: '1 to 10', cue: 3.47 },
  { q: 'overall', name: 'Overall', hint: '1 to 10', cue: 5.63 },
  { q: 'exercise', name: 'Exercise', hint: 'walk, run, yoga?', cue: 8.27 },
  { q: 'medicines', name: 'Medicine', hint: 'just say it', cue: 10.52 },
  { q: 'other', name: 'Other', hint: 'anything?', cue: 13.08 },
];
const SILENCE = 75, SETTLED = 25, LONGEST = 600;      // seconds: finish by itself after this much quiet, this much once everything is answered, or this long in all

/* ---------- days. Up to 4 am still counts as last night; before noon, a missed evening is asked about first ---------- */
const dayKey = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const today = () => dayKey(new Date());
const yesterday = () => { const d = new Date(); return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() - 1, 12)); };
function whichDay(rows) {
  const h = new Date().getHours(), days = new Set(rows.map((r) => r.day));
  return h < 4 || (h < 12 && days.size && !days.has(yesterday())) ? yesterday() : today();
}

/* ---------- storage: the recordings, encrypted, plus the day and whether each was sent. Apart from them, for History, the scores and exercise alone, which never leave this phone ---------- */
const RECORDINGS = ['evening-checkin', 'entries'], ANSWERS = ['checkin-history', 'answers'], opened = {};
function db([name, table]) {
  return opened[name] || (opened[name] = new Promise((ok, no) => {
    const r = indexedDB.open(name, 1);
    r.onupgradeneeded = () => r.result.createObjectStore(table, { keyPath: 'id' });
    r.onsuccess = () => ok(r.result);
    r.onerror = () => { delete opened[name]; no(r.error); };
  }));
}
async function store(mode, fn, where = RECORDINGS) {
  const d = await db(where);
  return new Promise((ok, no) => {
    const t = d.transaction(where[1], mode), r = fn(t.objectStore(where[1]));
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
  entry.heard = pieces(); entry.screen = answers;                       // what the phone made of it, to compare with the better transcript
  let row = null;
  try { row = keep(entry, answers); } catch (e) { /* History is an extra: it must never cost a check-in */ }
  const sealed = await lock(entry);
  await store('readwrite', (s) => s.put({ id: entry.id, rev: entry.rev, day: entry.day, status, sentAt: null, sealed }));
  if (row) store('readwrite', (s) => s.put(row), ANSWERS).catch(() => {});       // not waited for, either
}
function newEntry(day) {
  const now = new Date();
  return { id: crypto.randomUUID(), rev: 0, app: APP_VERSION, day, status: 'partial', earlier: Object.keys(earlier).length > 0, started_at: now.toISOString(), local_time: now.toTimeString().slice(0, 5),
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
  if (waiting && !canStart()) stopWaiting();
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
let opening = null;
const openMic = () => opening || (opening = reallyOpenMic().finally(() => { opening = null; }));
async function reallyOpenMic() {
  const open = stream && stream.getAudioTracks()[0];
  if (open && open.readyState === 'live' && !open.muted && micNode && ears) { ears.postMessage({ kind: 'start', rate: audioCtx.sampleRate, quick: !!waiting }); return; }      // already listening for "record"
  closeMic();
  if (!navigator.mediaDevices || !window.MediaRecorder) throw Object.assign(new Error('no recorder'), { name: 'NotSupportedError' });
  // plain sound, without the phone-call clean-up, which can swallow quiet or breathy speech
  const s = stream = await navigator.mediaDevices.getUserMedia({ audio: { echoCancellation: false, noiseSuppression: false, autoGainControl: true } });
  const t = s.getAudioTracks()[0], stopped = () => { if (stream === s) { stopWaiting(); pause(); } };
  t.addEventListener('ended', stopped);
  t.addEventListener('mute', () => setTimeout(() => { if (t.muted) stopped(); }, 1500));
  try {
    audioCtx = audioCtx || new (window.AudioContext || window.webkitAudioContext)();
    if (audioCtx.state !== 'running') await Promise.race([audioCtx.resume(), new Promise((ok) => setTimeout(ok, 1500))]);     // allowed without a tap while the microphone is on
    analyser = audioCtx.createAnalyser(); analyser.fftSize = 1024;
    const source = audioCtx.createMediaStreamSource(s);
    source.connect(analyser);
    await lendEars(source);
  } catch (e) { analyser = analyser || null; }          // the meter and live answers are extras; recording works without them
}
function closeMic() {
  const s = stream; stream = null; analyser = null;
  if (micNode) { micNode.port.onmessage = null; micNode.disconnect(); micNode = null; }
  if (s) s.getTracks().forEach((t) => t.stop());
}
function startClip() {
  const rec = new MediaRecorder(stream, Object.assign({ audioBitsPerSecond: 64000 }, MIME ? { mimeType: MIME } : {}));
  const c = { rec, chunks: [], t0: performance.now(), peak: 0, marks: [] };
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
  clips.push({ mime: blob.type, seconds: Math.round(seconds * 10) / 10, peak: analyser ? Math.round(c.peak * 1000) / 1000 : null, marks: c.marks, audio: b64(await blob.arrayBuffer()) });
}
const samples = new Uint8Array(1024), bars = [...document.querySelectorAll('#meter i')], shape = [.55, .8, 1, .8, .55];
let floor = 0.02, lastSound = 0;
function tick() {
  requestAnimationFrame(tick);
  if (screen !== 'ask') return;
  let peak = 0;
  const now = performance.now();
  if (talking) lastSound = now;
  if (phase === 'listening' && clip) {
    if (analyser) {
      analyser.getByteTimeDomainData(samples);
      for (const v of samples) peak = Math.max(peak, Math.abs(v - 128) / 128);
      clip.peak = Math.max(clip.peak, peak);
      floor = Math.max(0.01, peak < floor ? floor * 0.9 + peak * 0.1 : floor * 1.0005);     // learns the hum of the room
      if (peak > Math.max(0.03, floor * 2)) lastSound = now;
    } else lastSound = now;
    if (now - lastSound > (settled() ? SETTLED : SILENCE) * 1000 || now - clip.t0 > LONGEST * 1000) finish();        // he forgot to press Done
  }
  bars.forEach((b, i) => { b.style.transform = `scaleY(${Math.min(1, .18 + peak * 1.6 * shape[i])})`; });
}

/* ---------- live answers: ears.js turns sound into words on this phone, understand.js turns words into answers ---------- */
const EARS = 'checkin-ears', BUSY = 'checkin-ears-busy';      // EARS: 'off', or how often the page has died while the speech model was in use. BUSY: it is in use now
let ears = null, earsState = 'off', micNode = null, flushed = null;
let heard = new Map(), answers = {}, earlier = {}, earlierDay = null, redo = null, taps = 0, redoTimer = null;
const busy = (on) => { if (on) localStorage.setItem(BUSY, '1'); else localStorage.removeItem(BUSY); };
function startEars() {
  if (ears || localStorage.getItem(EARS) === 'off' || !window.Worker || !window.WebAssembly || !window.AudioWorkletNode) return;
  if (localStorage.getItem(BUSY)) localStorage.setItem(EARS, String((parseInt(localStorage.getItem(EARS), 10) || 0) + 1));      // the last visit ended in a crash
  busy(false);
  if (parseInt(localStorage.getItem(EARS), 10) >= 2) { earsState = 'failed'; return; }      // too much for this phone: carry on without
  busy(true); earsState = 'loading';
  try { ears = new Worker('ears.js', { type: 'module' }); } catch (e) { earsState = 'failed'; return; }
  ears.onerror = (e) => { e.preventDefault(); stopEars('failed'); };
  ears.onmessage = ({ data: m }) => {
    if (m.kind === 'progress') { onPhone = invited = false; if (waiting) stopWaiting(); }           // still downloading: that takes minutes, so do not promise to listen
    if (m.kind === 'progress') getting(`Getting live answers ready: ${Math.floor(m.part * 100)}%`);
    if (m.kind === 'ready') { earsState = 'ready'; busy(phase === 'listening'); getting(''); if (screen === 'settings') settings(); if (screen === 'ask') paint(); waitForRecord(); }
    if (m.kind === 'failed') stopEars('failed');
    if (m.kind === 'flushed' && flushed) flushed();
    if (m.kind === 'heard' && m.mid) m.text = m.text.replace(/(\b.{6,}?)[ ,.]+\1.*$/i, '$1').replace(/\s*\S+$/, '');           // the last word is probably only half said
    if (m.kind === 'sound' && ownWords.has(m.id)) ownWords.get(m.id)(m.x);
    const answering = !waiting && ['listening', 'saving', 'paused'].includes(phase);
    if (m.kind === 'heard' && !answering) ears.postMessage({ kind: 'forget', id: m.id });          // not part of a check-in
    if (m.kind === 'heard' && waiting && m.final) startOr(m.text);
    else if (m.kind === 'heard' && m.part) { if (answering) caption(m); }                          // only the end of a long sentence: shown, not used
    else if (m.kind === 'heard' && answering) {
      if (m.text) heard.set(m.id, m); else heard.delete(m.id);
      if (phase === 'listening') caption(m);
      work();
      if (m.final && m.text) localStorage.setItem('checkin-speed', String(m.cost));
      if (m.final && phase === 'listening') obey(command(m.text));
    }
  };
}
function stopEars(state) {
  if (waiting) stopWaiting();
  if (ears) ears.terminate();
  ears = null; earsState = state; getting(''); busy(false);
  if (flushed) flushed();
  if (screen === 'ask') { redo = null; caption(); paint(); }
}
const getting = (text) => { $('getting').textContent = text; };
/* The speech model takes a few seconds to open. If it is on this phone already, sound is collected meanwhile and nothing said is lost. */
let onPhone = false;
const checkPhone = caches.open('checkin-ears-1').then((b) => b.keys()).then((k) => { onPhone = k.length >= 4; }).catch(() => {});
const canHear = () => !!ears && (earsState === 'ready' || (earsState === 'loading' && onPhone));
async function lendEars(source) {
  if (!canHear()) return;
  if (!audioCtx.earsReady) { await audioCtx.audioWorklet.addModule('mic.js'); audioCtx.earsReady = true; }
  ears.postMessage({ kind: 'start', rate: audioCtx.sampleRate, quick: !!waiting });
  micNode = new AudioWorkletNode(audioCtx, 'mic', { numberOfInputs: 1, numberOfOutputs: 1 });
  micNode.port.onmessage = (e) => { if (ears && !talking && (phase === 'listening' || waiting)) ears.postMessage(e.data, [e.data.buffer]); };
  const mute = audioCtx.createGain(); mute.gain.value = 0;                     // must lead somewhere to run, but silently
  source.connect(micNode).connect(mute).connect(audioCtx.destination);
}
/* Wait for the last words, but not for long. */
function lastWords() {
  if (!ears || !micNode) return Promise.resolve();
  return new Promise((ok) => { const t = setTimeout(ok, 5000); flushed = () => { clearTimeout(t); flushed = null; ok(); }; ears.postMessage({ kind: 'flush' }); });
}
/* The words themselves, as they are being said. Not read out by a screen reader: the microphone would hear it. */
let captionTimer = null;
function caption(m) {
  clearTimeout(captionTimer);
  let t = m && phase === 'listening' && !talking ? m.text : '';
  if (t && m.part) t = '… ' + t.replace(/^\S+\s*/, '');                                         // it starts in the middle of a word
  if (t && m.mid) t += ' …';
  $('words').textContent = t.length > 38 ? '… ' + t.slice(t.indexOf(' ', t.length - 37) + 1) : t;         // the latest two lines
  $('ask').classList.toggle('talking', !!t);
  if (t && m.final) captionTimer = setTimeout(caption, 1500);
}
const inOrder = () => [...heard.values()].sort((a, b) => a.id - b.id);
const pieces = (list) => (list || inOrder()).map((m) => ({ text: m.text, q: m.q, tap: m.tap, guess: m.guess }));
const settled = () => QUESTIONS.every(({ q }) => (answers[q] || earlier[q] || {}).ok);
let next = null;
function work() {
  const u = understand(pieces()), all = inOrder();
  answers = u.answers; next = u.next;
  // while a sentence is still going on: show what is clear so far, paler, and do not ask yet about what is not
  if (all.some((m) => !m.final)) {
    const before = understand(pieces(all.filter((m) => m.final))).answers;
    for (const [q, a] of Object.entries(answers)) {
      const open = a.from.some((i) => !all[i].final);
      const mid = a.from.some((i) => all[i].mid);
      if (open && (!a.ok || (mid && (q === 'other' || q === 'medicines')))) { if (before[q]) answers[q] = before[q]; else delete answers[q]; } else a.soon = mid;
    }
  }
  for (const a of Object.values(answers)) a.ids = a.from.map((i) => (all[i] || {}).id);
  if (redo && [...heard.values()].some((m) => m.tap === taps && m.final) && answers[redo] && answers[redo].ok) endRedo();
  paint();
}
/* Tap an answer to say it again. What is said next belongs to that question, on the phone and later on the PC. */
function mark(q) {
  if (clip) clip.marks.push({ at: Math.round((performance.now() - clip.t0) / 10) / 100, q, tap: q ? taps : 0 });
  if (ears) ears.postMessage({ kind: 'mark', q, tap: q ? taps : 0 });
}
function again(q) {
  if (phase !== 'listening' || earsState !== 'ready') return;
  hush();
  if (redo === q) endRedo(); else { redo = q; taps++; mark(q); waitRedo(); }
  lastSound = performance.now();
  paint();
}
function waitRedo() { clearTimeout(redoTimer); redoTimer = setTimeout(() => { if (performance.now() - lastSound > 9000) { endRedo(); paint(); } else waitRedo(); }, 3000); }
function endRedo() { clearTimeout(redoTimer); if (redo) { redo = null; mark(null); } }
function paint() {
  const live = earsState === 'ready' && phase === 'listening', fresh = !Object.keys(earlier).length;
  for (const { q, hint } of QUESTIONS) {
    const a = answers[q] || earlier[q], b = rows[q];
    b.disabled = !live;
    b.className = redo === q ? 'now' : a ? (a.ok ? 'ok' : 'unsure') : '';
    if (live && !redo && q === next && fresh) b.classList.add('now');
    b.lastChild.textContent = redo === q ? 'Say it now' : a ? a.brief || a.show : hint;
    b.classList.toggle('soon', redo !== q && !!a && !!a.soon);
    b.classList.toggle('long', redo !== q && !!a && a.show.length > 16);
  }
  $('meter').classList.toggle('off', phase !== 'listening' || !!talking);
  document.querySelector('.listening').classList.toggle('on', phase === 'listening' && !talking);
  if (phase === 'listening') $('micText').textContent = talking ? 'Wait for the tone' : redo ? 'Listening' : settled() ? 'All answered' : Object.keys(answers).length ? 'Wrong? Tap it' : 'Listening';
}

/* ---------- reading the questions aloud, in a recorded voice: the first time, or every time if switched on in Settings ---------- */
const everyTime = () => localStorage.getItem('checkin-aloud') === 'every', HEARD = '6', TIPS = 14.48;       // raise HEARD when the questions change, so new ones are read once
let quiet = null;
const voice = new Audio();
// loaded whole, because Safari cannot play sound that a service worker hands over piece by piece
fetch('voice/questions.mp3').then((r) => (r.ok ? r.blob() : null)).then((b) => { if (b) voice.src = URL.createObjectURL(b); }, () => {});
async function sayAll() {
  const first = localStorage.getItem('checkin-heard') !== HEARD;
  if (!voice.src || !(everyTime() || first)) return;
  let timer;
  await new Promise((ok) => {
    let moved = Date.now(), at = -1;
    quiet = ok; voice.onended = voice.onerror = ok;
    voice.currentTime = 0;
    voice.play().catch(ok);
    timer = setInterval(() => {
      if (voice.currentTime !== at) { at = voice.currentTime; moved = Date.now(); } else if (Date.now() - moved > 3000) ok();     // stuck: carry on in silence
      const tips = at + 0.1 >= TIPS, n = tips ? -1 : QUESTIONS.filter((x) => x.cue <= at + 0.1).length - 1;
      if (tips && !first) ok();                             // how to use it is said only once
      QUESTIONS.forEach(({ q }, i) => rows[q].classList.toggle('now', i === n));
    }, 100);
  });
  clearInterval(timer); voice.pause(); quiet = null;
  if (phase === 'asking') localStorage.setItem('checkin-heard', HEARD);
}

/* ---------- talking back: recorded replies, and the person's own words. Nothing said here is taken for an answer ---------- */
let talking = null, replies = null, replyBytes = null;
const replySound = new Map(), ownWords = new Map();
const repliesIn = fetch('voice/replies.json').then((r) => r.json()).then(async (list) => { replyBytes = await (await fetch('voice/replies.bin')).arrayBuffer(); replies = list; }).catch(() => {});
async function soundOf(x) {
  if (typeof x === 'object') {                             // his own words, kept only in this phone's memory
    const parts = await Promise.all(x.ids.slice(-2).map((id) => new Promise((ok) => { ownWords.set(id, ok); setTimeout(ok, 1000, null); ears.postMessage({ kind: 'sound', id }); }).finally(() => ownWords.delete(id))));
    const good = parts.filter((p) => p && p.length < 16000 * 9);
    if (!good.length) return soundOf('noted');
    const all = new Float32Array(good.reduce((a, p) => a + p.length, 0));
    good.reduce((at, p) => { all.set(p, at); return at + p.length; }, 0);
    const top = all.reduce((a, v) => Math.max(a, Math.abs(v)), 0.01), b = audioCtx.createBuffer(1, all.length, 16000);
    b.copyToChannel(all.map((v) => v / top * 0.8), 0);
    return b;
  }
  if (x === 'tone') {                                       // two soft notes: your turn
    const r = audioCtx.sampleRate, b = audioCtx.createBuffer(1, Math.round(r * 0.3), r), d = b.getChannelData(0);
    for (let i = 0; i < d.length; i++) { const t = i / r, u = t < 0.13 ? t : t - 0.13; d[i] = 0.3 * Math.sin(2 * Math.PI * (t < 0.13 ? 660 : 880) * t) * Math.min(1, u * 100) * Math.exp(-u * 14); }
    return b;
  }
  if (!replySound.has(x)) { const [at, n] = replies[x]; replySound.set(x, await audioCtx.decodeAudioData(replyBytes.slice(at, at + n))); }
  return replySound.get(x);
}
function hush() { if (talking) talking.stop(); }
async function talk(list) {
  hush();
  if (!audioCtx || audioCtx.state !== 'running' || (!replies && list.some((x) => x !== 'tone'))) return;
  let stop, now = null;
  const stopped = new Promise((ok) => { stop = ok; }), me = talking = { stop: () => { me.off = true; if (now) try { now.stop(); } catch (e) { /* already over */ } stop(); } };
  aside('phone'); caption(); paint();
  try {
    const sounds = await Promise.all(list.map(soundOf));
    for (const b of sounds) {
      if (me.off) break;
      now = audioCtx.createBufferSource(); now.buffer = b; now.connect(audioCtx.destination);
      const over = new Promise((ok) => { now.onended = ok; setTimeout(ok, b.duration * 1000 + 1000); });
      now.start();
      await Promise.race([over, stopped]);
    }
    if (!me.off) await new Promise((ok) => setTimeout(ok, 150));                                    // let the room go quiet
  } catch (e) { /* a missing sound must not stop a check-in */ }
  if (talking !== me) return;                                // something else is being said by now
  talking = null;
  aside(redo);
  lastSound = performance.now();
  paint();
}
/* Marks a stretch of the recording as the page talking, so the PC skips it too. */
function aside(q) {
  if (clip) clip.marks.push({ at: Math.round((performance.now() - clip.t0) / 10) / 100, q, tap: q && q !== 'phone' ? taps : 0 });
  if (ears && q !== 'phone') ears.postMessage({ kind: 'mark', q, tap: q ? taps : 0 });
}
const known = () => Object.assign({}, earlier, answers), order = () => QUESTIONS.map((x) => x.q);
async function obey(c) {
  if (!c) return;
  if (redo) endRedo();
  if (c.do === 'done' || (c.do === 'enough' && settled())) return finish();
  if (c.do === 'left') await talk([...sayLeft(order(), known(), replies || {}), 'tone']);
  if (c.do === 'read') await talk([...sayBack(order(), known(), replies || {}), 'tone']);
  if (c.do === 'help') await talk(['help', 'tone']);
  if (c.do === 'change') { await talk([c.q, 'go ahead', 'tone']); if (phase === 'listening' && redo !== c.q) again(c.q); }
}

/* ---------- starting by voice: while the first screen says so, the microphone listens for "record". Nothing is kept ---------- */
const byVoice = () => localStorage.getItem('checkin-voice') !== 'off', WAIT = 90;       // seconds, then the microphone goes off
let waiting = null, invited = false, retry = false;
const canStart = () => phase === 'paused' ? screen === 'ask' : phase === 'idle' && (screen === 'home' || (screen === 'message' && retry));
async function waitForRecord() {
  await checkPhone;
  if (waiting || !byVoice() || !canHear() || document.hidden || !canStart()) return;
  const me = waiting = {};
  try {
    if ((await navigator.permissions.query({ name: 'microphone' })).state !== 'granted') throw new Error('would have to ask');      // never surprise him with a question
    await openMic();
    if (!micNode || audioCtx.state !== 'running') throw new Error('no sound yet');
  } catch (e) { if (waiting === me) stopWaiting(); return; }
  if (waiting !== me) { if (!waiting && canStart()) closeMic(); return; }
  me.timer = setTimeout(stopWaiting, WAIT * 1000);
  $('sayStart').textContent = 'or say “record”';
  const what = phase === 'paused' ? 'keep going' : invited ? null : 'ready';
  invited = true;
  if (!what) return;
  await Promise.race([repliesIn, new Promise((ok) => setTimeout(ok, 3000))]);
  if (waiting === me) await talk([what, 'tone']);
}
function stopWaiting() {
  if (!waiting) return;
  clearTimeout(waiting.timer); waiting = null; $('sayStart').textContent = '';
  if (phase === 'idle' || phase === 'paused') { hush(); closeMic(); }
}
function startOr(text) {
  const told = command(text);
  if (phase === 'paused' && told && told.do === 'done') { stopWaiting(); finish(); } else if (starts(text)) { if (phase === 'paused') more(); else begin(); }
}
/* Goes from listening for "record" to a check-in without letting go of the microphone. */
function handOver() { hush(); if (waiting) { clearTimeout(waiting.timer); waiting = null; $('sayStart').textContent = ''; } }
function more() { if (phase === 'paused') { handOver(); wakeUp(); listen(); } }
/* A last word before the microphone closes: on an iPhone set to silent, sound may only play while it is open. */
function sayAndClose(what) { talk([what]).finally(() => { if ((phase === 'idle' || phase === 'paused') && !waiting && !opening) closeMic(); }); }

/* ---------- the check-in ----------
   idle -> asking -> starting -> listening <-> paused -> saving -> idle */
const rows = Object.fromEntries(QUESTIONS.map(({ q }) => [q, document.createElement('button')]));
let phase = 'idle', entry = null, clips = [], day = null;
function setPhase(p) {
  phase = p;
  caption();
  const on = p === 'listening';
  $('micText').textContent = { asking: 'Wait for the tone', starting: 'Getting ready…', listening: 'Listening', paused: 'Paused. It is saved.', saving: 'Saving…' }[p] || '';
  $('finish').textContent = p === 'asking' ? 'Skip' : 'Done';
  $('finish').disabled = p === 'starting' || p === 'saving';
  $('more').hidden = p !== 'paused'; $('ask').classList.toggle('paused', p === 'paused');
  if (p === 'idle' && wake) { wake.release().catch(() => {}); wake = null; }
  if (ears && earsState === 'ready') busy(on);              // still set at the next visit only if the page died
  paint();
}
async function begin() {
  if (phase !== 'idle') return;
  handOver(); retry = false;
  if (earlierDay !== day) { earlier = {}; earlierDay = day; }
  entry = newEntry(day); clips = []; heard = new Map(); answers = {}; next = 'breathing'; redo = null;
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
  talk(['tone']);
}
/* A call or a locked screen stops the microphone: keep what was said, and let him finish or carry on. */
async function pause() {
  if (phase === 'asking') { entry = null; if (quiet) quiet(); setPhase('idle'); return home(); }
  if (phase !== 'listening') return;
  hush();
  setPhase('saving');
  endRedo();
  await stopClip(); closeMic();
  if (ears) ears.postMessage({ kind: 'flush' });           // the last words may still come in
  try { if (clips.length) await save('partial'); } catch (e) { /* tried again at Done */ }
  setPhase('paused');
  if (!document.hidden) waitForRecord();
}
async function finish() {
  if (phase !== 'listening' && phase !== 'paused') return;
  handOver(); endRedo();
  setPhase('saving');
  await Promise.all([stopClip(), lastWords()]);
  if (!clips.length || clips.every((c) => c.peak !== null && c.peak < 0.02)) {
    const { id, rev } = entry;
    if (rev) for (const where of [RECORDINGS, ANSWERS]) await store('readwrite', (s) => s.delete(id), where).catch(() => {});
    entry = null; setPhase('idle'); retry = true;
    message('I did not hear you', 'Make sure nothing covers the bottom of the phone.', 'Try again', begin);
    await talk(['not heard']);
    await waitForRecord();
    if (!waiting && phase === 'idle') closeMic();
    return;
  }
  try { await save('complete'); } catch (e) {
    setPhase('paused'); sayAndClose('not saved');
    return message('It could not be saved', 'The phone may be out of space. Free some up, then try again. Leave this page open.', 'Try again', () => { show('ask'); finish(); });
  }
  const saved = entry.day;
  earlier = Object.assign({}, earlier, answers);
  if (earsState === 'ready' && heard.size) localStorage.setItem(EARS, '0');      // a whole check-in went well
  entry = null; clips = []; setPhase('idle');
  home(saved);
  sayAndClose('saved');
}

/* ---------- home ---------- */
async function home(justSaved) {
  if (!window.CHECKIN_PUBLIC_KEY) return message('Not set up yet', 'The person who set up this page still needs to add their key.');
  let kept;
  retry = false;
  try { kept = await allRows(); } catch (e) { return message('This page cannot save here', 'Open it in a normal Safari tab, not a private one.'); }
  day = whichDay(kept);
  const mine = kept.filter((r) => r.day === day), late = day !== today() && new Date().getHours() >= 4;
  const other = justSaved && justSaved !== day;      // yesterday was just filled in, today is still open
  $('doneMark').hidden = !mine.length && !other;
  $('doneTitle').textContent = other ? 'Yesterday is saved' : mine.some((r) => r.status !== 'partial') ? 'Done for today' : 'Saved so far';
  $('startText').textContent = mine.length ? 'Add more' : other ? 'Now today' : 'Evening check-in';
  $('startDay').textContent = late ? 'for yesterday' : '';
  $('note').textContent = '';
  show('home');
  sendAndTell();
  startEars();
  if (!justSaved) waitForRecord();
}

/* ---------- history (drawn by history.js) ---------- */
async function past() {
  const [kept, all] = await Promise.all([store('readonly', (s) => s.getAll(), ANSWERS), allRows()]), ids = new Set(kept.map((r) => r.id));
  show('past');                              // first, because the charts are drawn to the width of the screen
  drawPast(kept, today(), all.filter((r) => !ids.has(r.id)).length);
}

/* ---------- settings ---------- */
function colors() {
  const light = localStorage.getItem('checkin-light') === 'on';
  document.documentElement.classList.toggle('light', light);
  document.querySelector('meta[name=theme-color]').content = light ? '#f7f8f5' : '#0b1114';
  $('light').checked = light;
}
let copy = null, armed = null;              // the copy is made before the tap, because iPhone only opens the share sheet straight from one
async function settings(note) {
  const rows = await allRows(), on = !!connection();
  copy = rows.length ? new File([fileText(rows)], `checkin-${today()}.txt`, { type: 'text/plain' }) : null;
  $('sending').textContent = on ? 'On' : 'Not set up';
  $('aloud').checked = everyTime(); $('live').checked = localStorage.getItem(EARS) !== 'off' && earsState !== 'failed';
  $('byVoice').checked = byVoice();
  const speed = parseFloat(localStorage.getItem('checkin-speed'));                              // seconds of work per second of talk
  $('speed').textContent = speed ? `Speed: this phone works out a short sentence in about ${Math.max(0.1, speed * 2.5).toFixed(1)} seconds.` : '';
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
for (const { q, name } of QUESTIONS) {
  const li = document.createElement('li'), b = rows[q], label = document.createElement('span');
  label.textContent = name; b.append(label, document.createElement('b')); b.onclick = () => again(q);
  li.append(b); $('questions').append(li);
}
$('start').onclick = begin;
$('finish').onclick = () => { if (phase === 'asking') { if (quiet) quiet(); } else finish(); };
$('more').onclick = more;
$('messageBack').onclick = () => (phase === 'paused' ? show('ask') : home());
$('openSettings').onclick = () => settings();
$('closeSettings').onclick = () => home();
$('openPast').onclick = () => past().catch(() => message('History did not open', 'Close this page and open it again.'));
$('closePast').onclick = $('closePast2').onclick = () => home();
$('aloud').onchange = () => localStorage.setItem('checkin-aloud', $('aloud').checked ? 'every' : 'first');
$('live').onchange = () => { stopEars('off'); localStorage.setItem(EARS, $('live').checked ? '0' : 'off'); startEars(); };
$('light').onchange = () => { localStorage.setItem('checkin-light', $('light').checked ? 'on' : 'off'); colors(); };
$('byVoice').onchange = () => localStorage.setItem('checkin-voice', $('byVoice').checked ? 'on' : 'off');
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
  twice('wipe', unsent ? `${unsent} not sent yet will be lost for good.` : 'Everything has been sent already.', async () => { for (const where of [RECORDINGS, ANSWERS]) await store('readwrite', (s) => s.clear(), where); earlier = {}; return 'Everything on this phone is deleted.'; });
};
let left = 0;                               // left open on History or Settings: the next evening should start with the big button again
document.addEventListener('visibilitychange', () => {
  if (document.hidden) { left = Date.now(); invited = false; stopWaiting(); pause(); } else if (screen === 'home' || (['past', 'settings'].includes(screen) && Date.now() - left > 300000)) home(); else waitForRecord();
});
window.addEventListener('pagehide', () => { busy(false); stopWaiting(); pause(); });
window.addEventListener('online', () => { if (screen === 'home') sendAndTell(); });
window.addEventListener('hashchange', () => { if (phase === 'idle') connectFromLink(); });

if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
if ('serviceWorker' in navigator && location.protocol !== 'file:') {
  // the saved copy opens at once; a newer version is fetched behind it and shown straight away, unless he is in the middle of something
  const reg = navigator.serviceWorker.register('sw.js').catch(() => null);
  const renew = async () => {
    const boss = navigator.serviceWorker.controller;
    if (boss && boss.state !== 'activated') await new Promise((ok) => boss.addEventListener('statechange', ok));      // still clearing away the old copy
    const saved = (await caches.keys()).filter((k) => k.startsWith('checkin-v')).join();
    if (!boss || !saved || saved.includes(`checkin-v${APP_VERSION}`) || phase !== 'idle' || screen !== 'home') return;
    if (sessionStorage.getItem('checkin-renewed') !== saved) { sessionStorage.setItem('checkin-renewed', saved); location.reload(); }       // once per version
  };
  const look = async () => { const r = await reg; if (!r || document.hidden) return; await r.update().catch(() => {}); renew(); };       // browsers put this off otherwise
  navigator.serviceWorker.addEventListener('controllerchange', renew);
  look(); document.addEventListener('visibilitychange', look);
}
colors();
tick();
connectFromLink().then((did) => { if (!did) home(); });
