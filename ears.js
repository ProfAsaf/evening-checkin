/* Works out the words on the phone itself, a phrase at a time, so the answers can appear while the person talks.
   Sound comes in from the page, text goes back to the page, and nothing goes anywhere else.
   The recording does not depend on this: if anything here fails, the page still records as usual. */
import * as ort from './ears/run.js';
const STORE = 'checkin-ears-1';            // where the phone keeps the files after the first download
const FILES = { 'run.wasm': 14848852, 'encoder.onnx': 20513063, 'decoder.onnx': 42498870, 'words.json': 309552 };
const post = (m) => self.postMessage(m);
const wait = (ms) => new Promise((ok) => setTimeout(ok, ms));
const bell = new MessageChannel(); let rung = null;          // like wait(0), but browsers slow that one down
bell.port1.onmessage = () => rung();
const breathe = () => new Promise((ok) => { rung = ok; bell.port2.postMessage(0); });

/* ---------- loading ---------- */
async function download(url, size, progress) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error(`${r.status} for ${url}`);
  const all = new Uint8Array(size), reader = r.body.getReader();
  let n = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    if (n + value.length > size) throw new Error('wrong size');
    all.set(value, n); n += value.length; progress(n);
  }
  if (n !== size) throw new Error('cut short');
  return all.buffer;
}
let encoder, decoder, words, past0;
async function load() {
  const total = Object.values(FILES).reduce((a, b) => a + b);
  let before = 0, box = null;
  try { box = await caches.open(STORE); } catch (e) { /* works without, but downloads again next time */ }
  const get = async (name) => {
    const url = new URL('ears/' + name, self.location.href).href, size = FILES[name];
    let buf = null;
    try { const kept = box && await box.match(url); if (kept) buf = await kept.arrayBuffer(); } catch (e) { buf = null; }
    if (buf && buf.byteLength !== size) buf = null;
    for (let n = 0; !buf; n++) {
      try { buf = await download(url, size, (b) => post({ kind: 'progress', part: (before + b) / total })); } catch (e) { if (n >= 5) throw e; await wait(2000 * (n + 1)); continue; }
      try { if (box) await box.put(url, new Response(buf)); } catch (e) { /* no room to keep it */ }
    }
    before += size;
    return buf;
  };
  ort.env.wasm.numThreads = 1;
  ort.env.wasm.wasmBinary = await get('run.wasm');
  const how = { executionProviders: ['wasm'], graphOptimizationLevel: 'basic', logSeverityLevel: 3 };        // higher levels cannot open this decoder
  encoder = await ort.InferenceSession.create(new Uint8Array(await get('encoder.onnx')), how);
  decoder = await ort.InferenceSession.create(new Uint8Array(await get('decoder.onnx')), how);
  words = JSON.parse(new TextDecoder().decode(await get('words.json')));
  past0 = decoder.inputNames.filter((n) => n.startsWith('past'));
  busy = true;                                                  // one at a time: sound may already be coming in
  await transcribe(new Float32Array(16000));                    // the first run is slow, so it happens now
  const t0 = performance.now();
  await transcribe(new Float32Array(16000));
  cost = (performance.now() - t0) / 1000 * 1.5;                 // speech has more words in it than silence
  busy = false;
  post({ kind: 'ready' });
  work();                                                       // whatever was said while this was loading
}

/* ---------- sound to words ---------- */
const empty = () => new ort.Tensor('float32', new Float32Array(0), [1, 8, 0, 52]);
const long = (v) => new ort.Tensor('int64', BigInt64Array.from([BigInt(v)]), [1, 1]);
/* old() says whether something newer is waiting; then this is dropped (null). */
async function transcribe(x, old) {
  const heard = Object.values(await encoder.run({ input_values: new ort.Tensor('float32', x, [1, x.length]) }))[0];
  const past = Object.fromEntries(past0.map((n) => [n, empty()]));
  const out = [];
  let id = 1, guess = null;
  for (let n = 0, most = Math.ceil(x.length / 16000 * 6.5) + 4; n < most; n++) {
    const r = await decoder.run({ input_ids: long(id), encoder_hidden_states: heard, use_cache_branch: new ort.Tensor('bool', Uint8Array.of(n ? 1 : 0), [1]), ...past });
    const scores = r.logits.data;
    if (!n && x.length < 28000) guess = likely(scores);
    id = 0;
    for (let i = 1; i < scores.length; i++) if (scores[i] > scores[id]) id = i;
    if (id === 2) break;
    out.push(id);
    await breathe();                                            // let new sound in between words
    if (old && old()) return null;
    for (const k of past0) if (!n || !k.includes('.encoder.')) past[k] = r[k.replace('past_key_values', 'present')];
  }
  // a word said once sometimes comes out over and over
  return { text: spell(out).replace(/\b(\S+?[.,]?)(?: \1){2,}(?: \S+)?$/i, '$1'), guess };
}
/* For a very short sound: which number from 0 to 10 fits it best? Null unless one stands out clearly.
   The model is good with phrases and shaky with a lone "six". A blank is asked again, so it is better than a wrong number. */
let numbers = null;
function likely(scores) {
  if (!words) return null;
  if (!numbers) {
    const at = new Map(words.map((w, i) => [w, i]));
    numbers = 'zero one two three four five six seven eight nine ten'.split(' ').map((w, i) => [w, w[0].toUpperCase() + w.slice(1), w.toUpperCase(), String(i)]
      .flatMap((v) => ['\u2581' + v, v]).map((v) => at.get(v)).filter((v) => v !== undefined));
  }
  let top = -Infinity, sum = 0;
  for (const v of scores) top = Math.max(top, v);
  for (const v of scores) sum += Math.exp(v - top);
  const p = numbers.map((ids) => ids.reduce((a, i) => a + Math.exp(scores[i] - top), 0) / sum), best = Math.max(...p);
  return best >= 0.004 && best / p.reduce((a, b) => a + b) >= 0.8 ? p.indexOf(best) : null;
}
function spell(ids) {
  const b = [], enc = new TextEncoder();
  for (const i of ids) {
    const w = words[i] || '', hex = /^<0x([0-9A-F]{2})>$/.exec(w);
    if (hex) b.push(parseInt(hex[1], 16)); else b.push(...enc.encode(w.replace(/\u2581/g, ' ')));
  }
  return new TextDecoder().decode(Uint8Array.from(b)).trim();
}

/* ---------- any sample rate to 16,000 a second ---------- */
const REACH = 24, STEPS = 32;
let step = 3, at = 0, left = new Float32Array(0), taps = [];
function setRate(rate) {
  step = rate / 16000; at = REACH; left = new Float32Array(REACH); taps = [];
  const cut = Math.min(1, 1 / step) * 0.92;
  for (let p = 0; p <= STEPS; p++) {
    const h = new Float32Array(2 * REACH + 1); let sum = 0;
    for (let k = -REACH; k <= REACH; k++) {
      const t = k - p / STEPS, w = Math.abs(t) < REACH + 1 ? 0.5 + 0.5 * Math.cos(Math.PI * t / (REACH + 1)) : 0;
      h[k + REACH] = w * (t === 0 ? cut : Math.sin(Math.PI * t * cut) / (Math.PI * t)); sum += h[k + REACH];
    }
    taps.push(h.map((v) => v / sum));
  }
}
function to16k(x) {
  const all = new Float32Array(left.length + x.length); all.set(left); all.set(x, left.length);
  const out = [];
  for (; at + REACH + 1 < all.length; at += step) {
    const c = Math.floor(at), h = taps[Math.round((at - c) * STEPS)]; let v = 0;
    for (let k = -REACH; k <= REACH; k++) v += all[c + k] * h[k + REACH];
    out.push(v);
  }
  const drop = Math.max(0, Math.floor(at) - REACH);
  left = all.slice(drop); at -= drop;
  return out;
}

/* ---------- cutting at pauses ---------- */
const FRAME = 480, PAUSE = 20, QUICK = 12, KEEP = 9, TAIL = 5, MOST = 500;       // in frames of 0.03 s: 0.6 s of quiet ends a phrase, KEEP of it stays with the phrase, after TAIL of it the words are worked out, 15 s is the longest
let frame = new Float32Array(FRAME), fill = 0, levels = [], limit = 0.012, before = [], seg = null, ids = 0, target = { q: null, tap: 0 };
let kept = new Map();                      // the last few minutes of phrases, so the page can play the person's own words back
let pause = PAUSE;                         // shorter while waiting for "record", so that it starts sooner
let jobs = [], busy = false, cost = 1, flushing = false;
function start(rate, quick) { setRate(rate); pause = quick ? QUICK : PAUSE; target = { q: null, tap: 0 }; fill = 0; levels = []; limit = 0.012; before = []; seg = null; jobs = []; flushing = false; }
function hear(x) {
  for (const v of to16k(x)) {
    frame[fill++] = v;
    if (fill === FRAME) { listen(frame); frame = new Float32Array(FRAME); fill = 0; }
  }
  work();
}
function listen(f) {
  let peak = 0;
  for (const v of f) peak = Math.max(peak, Math.abs(v));
  levels.push(peak); if (levels.length > 400) levels.shift();
  if (levels.length % 10 === 0) {
    const s = [...levels].sort((a, b) => a - b);
    limit = Math.max(0.012, Math.min(s[Math.floor(s.length * 0.15)] * 3, s[Math.floor(s.length * 0.95)] * 0.35));
  }
  const on = peak > limit;
  if (!seg) {
    before.push(f); if (before.length > KEEP) before.shift();
    if (!on) return;
    seg = { id: ++ids, ...target, frames: before, peaks: before.map(() => 0), loud: 1, quiet: 0, tried: 0 }; before = [];
    return;
  }
  seg.frames.push(f); seg.peaks.push(peak);
  if (on) { seg.loud++; seg.quiet = 0; } else if (++seg.quiet >= pause) return close(end(seg));
  if (seg.frames.length >= MOST) {                          // talking without a pause: cut at the quietest moment lately
    let q = MOST - 100;
    for (let i = q; i < MOST - 5; i++) if (seg.peaks[i] < seg.peaks[q]) q = i;
    const rest = { frames: seg.frames.slice(q), peaks: seg.peaks.slice(q) };
    close(q);
    seg = { id: ++ids, ...target, ...rest, loud: rest.frames.length, quiet: 0, tried: 0 };
  }
}
function close(n) {
  const s = seg; seg = null;
  if (!s) return;
  if (n === undefined) n = s.frames.length;
  jobs.push({ s, n, quick: pause === QUICK, real: s.loud >= 4 });                                      // shorter than that is a click, not a word
}
const end = (s) => s.frames.length - s.quiet + KEEP;
function join(frames) { const x = new Float32Array(frames.length * FRAME); frames.forEach((f, i) => x.set(f, i * FRAME)); return x; }
/* The first n pieces of a phrase. The last of them may still be on their way: the quiet so far then stands in for the rest of the quiet. */
function sound(s, n) {
  const have = join(s.frames.slice(0, n)), x = new Float32Array(n * FRAME), turn = 2 * FRAME;
  x.set(have);
  for (let i = have.length; i < x.length; i++) { const k = (i - have.length) % (2 * turn); x[i] = have[have.length - 1 - (k < turn ? k : 2 * turn - 1 - k)]; }
  return x;
}
/* What to work out next. A finished phrase first. Then a phrase that has just gone quiet: most likely it is finished, so its answer can
   show before the pause is long enough to be sure, and nothing is worked out twice. Then a look at a sentence still going on: all of it,
   or, once that would take over 0.8 s, the last 3 s or more, which is only good for showing the words. With less it makes words up.
   A slow phone skips what would take over 1 s. */
function nextJob() {
  if (jobs.length) return { ...jobs.shift(), final: true };
  if (!seg || seg.loud < 4) return null;
  const s = seg, n = end(s), all = s.frames.length, room = Math.max(100, Math.floor(0.8 / cost / 0.03)), took = Math.min(all, room) * 0.03 * cost, quick = pause === QUICK;
  if (s.quiet >= TAIL) return s.seen && s.seen.n === n ? null : { s, n, quick, real: true };
  if (quick || s.quiet > 2 || took > 1 || (all - s.tried) * 0.03 < Math.max(s.tried ? 0.5 : 0.8, 1.5 * took)) return null;
  s.tried = all;
  return { s, n: all, quick, real: true, mid: true, from: Math.max(0, all - room) };
}
async function work() {
  if (busy || !encoder || !words) return;
  busy = true;
  try {
    for (let job; (job = nextJob());) {
      const { s, n, final } = job;
      let got = !job.real ? { text: '', guess: null } : s.seen && s.seen.n === n ? s.seen : null;
      if (!got) {
        const x = job.mid ? join(s.frames.slice(job.from, n)) : sound(s, n), t0 = performance.now();
        const old = () => jobs.length ? jobs[0].s !== s || jobs[0].n !== n : seg !== s || (s.quiet >= TAIL && end(s) !== n);
        got = await transcribe(x, final ? null : old);
        if (!got) continue;
        cost = cost * 0.5 + 0.5 * (performance.now() - t0) / (x.length / 16);
        if (!job.mid) { s.seen = { ...got, n }; s.tried = Math.max(s.tried, n); }
      }
      if (job.quick && pause !== QUICK) continue;           // said while waiting for "record", and the check-in has started since
      if (final && got.text) { kept.set(s.id, sound(s, n)); for (let k = [...kept.values()].reduce((a, x) => a + x.length, 0); k > 16000 * 240;) { const [id, x] = kept.entries().next().value; kept.delete(id); k -= x.length; } }
      post({ kind: 'heard', id: s.id, q: s.q, tap: s.tap, text: got.text, guess: got.guess, final: !!final, mid: !final && (job.mid || (seg === s && s.quiet < TAIL)), part: job.from > 0, cost });       // mid: he is still talking
      await breathe();                                      // let new sound in
    }
  } catch (e) { post({ kind: 'failed', why: String(e && e.message || e) }); }
  busy = false;
  if (flushing && !jobs.length) { flushing = false; post({ kind: 'flushed' }); }
}
self.onmessage = ({ data }) => {
  if (data instanceof Float32Array) return hear(data);
  if (data.kind === 'start') start(data.rate, data.quick);
  if (data.kind === 'mark') { close(); target = { q: data.q, tap: data.tap }; work(); }
  if (data.kind === 'sound') post({ kind: 'sound', id: data.id, x: kept.get(data.id) || null });
  if (data.kind === 'forget') kept.delete(data.id);
  if (data.kind === 'flush') { close(); flushing = true; work(); }
};
load().catch((e) => post({ kind: 'failed', why: String(e && e.message || e) }));
