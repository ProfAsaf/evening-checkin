"""The whole path with a computer-made voice and a throwaway key: page -> encrypted file -> PC tables.

    python tests/e2e.py <empty work folder>      (needs: pip install playwright, and Google Chrome)
"""
import functools
import http.server
import json
import os
import shutil
import subprocess
import sys
import threading
from pathlib import Path

from playwright.sync_api import sync_playwright

REPO = Path(__file__).resolve().parent.parent
WORK = Path(sys.argv[1]).resolve()
SHOTS = WORK / "shots"
SITE = WORK / "site"
for d in (SHOTS, WORK / "profile"):
    d.mkdir(parents=True, exist_ok=True)
os.environ["CHECKIN_HOME"] = str(WORK / "home")
sys.path.insert(0, str(REPO / "pc"))
import checkin as pc

shutil.copytree(REPO, SITE, ignore=shutil.ignore_patterns(".git", "tests", "pc"), dirs_exist_ok=True)
pc.setup(passphrase="", config=SITE / "config.js")

wav = WORK / "voice.wav"
subprocess.run(["powershell", "-NoProfile", "-Command",
                "Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; "
                f"$s.SetOutputToWaveFile('{wav}'); $s.Speak('About a six. I slept badly, and took my albuterol at noon.'); $s.Dispose()"], check=True)

# Give the test profile Chrome's saved answer to "is the Windows password blank?", so Chrome does not try to sign in to find out.
state = json.loads((Path(os.environ["LOCALAPPDATA"]) / "Google/Chrome/User Data/Local State").read_text(encoding="utf-8"))["password_manager"]
(WORK / "profile" / "Local State").write_text(json.dumps({"password_manager": {k: state[k] for k in ("os_password_blank", "os_password_last_changed")}}))


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(SITE)))
threading.Thread(target=srv.serve_forever, daemon=True).start()
URL = f"http://localhost:{srv.server_port}/"
checks = []


def ok(name, cond, extra=""):
    checks.append(bool(cond))
    print(("ok    " if cond else "FAIL  ") + name, extra if not cond else "", flush=True)


with sync_playwright() as p:
    ctx = p.chromium.launch_persistent_context(
        str(WORK / "profile"), channel="chrome", headless=True, viewport={"width": 390, "height": 760}, device_scale_factor=2, color_scheme="dark", accept_downloads=True,
        args=["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", f"--use-file-for-fake-audio-capture={wav}"])
    page = ctx.pages[0]
    asked, errors = [], []
    ctx.on("request", lambda r: asked.append(r.url))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    # the evening before, at 9 pm; time then runs normally
    page.clock.install(time="2026-03-10T21:00:00")
    page.add_init_script("Object.defineProperty(navigator, 'canShare', {value: undefined, configurable: true});")
    page.goto(URL)
    page.wait_for_selector("#home:not([hidden])")
    page.screenshot(path=SHOTS / "1_home.png")

    def until(expr, seconds=15):                                      # wait_for_function needs eval, which the page forbids
        for _ in range(seconds * 20):
            if page.evaluate(expr):
                return
            page.wait_for_timeout(50)
        raise TimeoutError(expr)

    def listening(step):
        until(f"document.getElementById('step').textContent.startsWith('{step} ') && document.getElementById('micText').textContent === 'Listening'")

    page.click("#start")
    until("document.getElementById('next').textContent === 'Answer now'")
    page.click("#next")                                               # talking over the question
    listening(1)
    ok("answering early starts listening instead of skipping", page.inner_text("#step") == "1 of 4" and page.inner_text("#next") == "Next")
    page.wait_for_timeout(1200)
    page.screenshot(path=SHOTS / "2_breathing.png")
    page.click("#scoreGrid button:nth-child(5)")                      # tap 4
    listening(2)                                                      # this question is read out in full
    ok("a tapped number moves on", page.inner_text("#step") == "2 of 4")
    page.evaluate("localStorage.setItem('checkin-aloud', 'off')")     # the rest without the voice, to save time
    page.wait_for_timeout(9000)                                       # long enough to hold the looping phrase whole
    page.click("#next")                                               # fatigue: spoken only
    listening(3)
    page.screenshot(path=SHOTS / "3_medicines.png")
    page.click("#quick")                                              # same as usual
    listening(4)
    page.wait_for_timeout(9000)
    # a phone call arrives in the middle of the last answer
    page.evaluate("Object.defineProperty(document, 'hidden', {value: true, configurable: true}); document.dispatchEvent(new Event('visibilitychange'))")
    until("document.getElementById('next').textContent === 'Carry on'")
    page.evaluate("Object.defineProperty(document, 'hidden', {value: false, configurable: true})")
    page.screenshot(path=SHOTS / "4_paused.png")
    page.click("#next")
    listening(4)
    page.wait_for_timeout(3000)
    page.click("#next")
    page.wait_for_selector("#done:not([hidden])")
    page.screenshot(path=SHOTS / "5_done.png")

    raw = page.evaluate("allRows().then(r => JSON.stringify(r))")
    ok("only encrypted answers are stored on the phone", "audio" not in raw and "answers" not in raw and '"sealed"' in raw)
    with page.expect_download() as dl:
        page.click("#send")
    f1 = WORK / "home" / "inbox" / "first.txt"
    dl.value.save_as(f1)
    page.wait_for_selector("#home:not([hidden])")
    ok("nothing left to send afterwards", page.is_hidden("#homeSend"))

    # after midnight still counts as the evening before
    page.clock.set_system_time("2026-03-12T01:30:00")
    page.reload()
    page.wait_for_selector("#home:not([hidden])")
    page.click("#tooTired")
    page.wait_for_selector("#done:not([hidden])")
    page.click("#doneHome")
    # next morning, yesterday was missed
    page.clock.set_system_time("2026-03-13T08:00:00")
    page.reload()
    page.wait_for_selector("#dayPick:not([hidden])")
    ok("a missed evening is offered next morning", page.get_attribute("[data-day=yesterday]", "aria-pressed") == "true")
    page.screenshot(path=SHOTS / "6_morning.png")
    page.click("#start")
    listening(1)
    ok("and the question says yesterday", "yesterday" in page.inner_text("#question"))
    page.click("#scoreGrid button:nth-child(10)")                     # tap 9
    listening(2)
    page.wait_for_timeout(300)
    page.click("#stopHere")
    page.wait_for_selector("#done:not([hidden])")

    # closing the share sheet must not mark anything as sent; a finished share must
    page.evaluate("Object.defineProperty(navigator, 'canShare', {value: () => true, configurable: true}); Object.defineProperty(navigator, 'share', {value: () => Promise.reject(new DOMException('', 'AbortError')), configurable: true})")
    page.click("#send")
    page.wait_for_timeout(300)
    ok("closing the share sheet keeps them unsent", page.evaluate("allRows().then(r => r.filter(x => !x.sentAt).length)") == 2)
    page.evaluate("Object.defineProperty(navigator, 'share', {value: async (d) => { window.shared = await d.files[0].text(); }, configurable: true})")
    page.click("#send")
    page.wait_for_selector("#home:not([hidden])")
    (WORK / "home" / "inbox" / "second.txt").write_text(page.evaluate("window.shared"))
    ok("a finished share marks them sent", page.evaluate("allRows().then(r => r.filter(x => !x.sentAt).length)") == 0)

    blocked = page.evaluate("fetch('https://example.com/').then(() => 'sent', () => 'blocked')")
    ok("the browser blocks sending data to another site", blocked == "blocked")
    ok("only the page's own files were requested", all(u.startswith((URL, "blob:")) for u in asked if "example.com" not in u), asked)
    errors = [e for e in errors if "example.com" not in e and "Content Security Policy" not in e]
    ok("no page errors", not errors, errors)

    # delete needs two taps, and works
    page.click("#openSettings")
    page.screenshot(path=SHOTS / "7_settings.png")
    page.click("#wipe")
    kept = page.evaluate("allRows().then(r => r.length)")
    page.click("#wipe")
    until("document.getElementById('settingsNote').textContent.includes('is deleted')")
    ok("delete asks twice, then deletes", kept == 3 and page.evaluate("allRows().then(r => r.length)") == 0)

    # offline
    srv.shutdown()
    srv.server_close()
    page.reload()
    page.wait_for_selector("#home:not([hidden])", timeout=15000)
    ok("opens with no connection", True)

    # PC side. Transcription is stood in for here; the audio itself is checked for real sound.
    shutil.copy(f1, f1.with_name("sent_twice.txt"))
    (f1.parent / "junk.txt").write_text("hello")
    real = pc.whisper()
    problems = pc.run(real or (lambda path: {"text": "About a six. I slept badly, and took my albuterol at noon.", "unsure": False}))
    ok("a stray file is reported, not fatal", problems == ["junk.txt: not a check-in file"], problems)
    clips = sorted((WORK / "home" / "audio").iterdir())
    import base64
    sound = page.evaluate("""async (list) => { const c = new AudioContext(); const out = [];
        for (const b of list) { try { const a = await c.decodeAudioData(bytes(b).buffer); const d = a.getChannelData(0); out.push([a.duration, d.reduce((m, v) => Math.max(m, Math.abs(v)), 0)]); } catch (e) { out.push([0, 0]); } } return out; }""",
                          [base64.b64encode(q.read_bytes()).decode() for q in clips])
    long = [(q.name, s) for q, s in zip(clips, sound) if s[0] > 2]
    print('   ', [(q.name[20:], q.stat().st_size, round(s[0], 1), round(s[1], 2)) for q, s in zip(clips, sound)])
    ok("unlocked recordings play and contain sound", len(long) == 3 and all(s[1] > 0.05 for _, s in long))
    ctx.close()

import duckdb
t = duckdb.sql(f"SELECT * FROM '{(WORK / 'home' / 'days.parquet').as_posix()}' ORDER BY day LIMIT 3").df()
print(t.iloc[:, :12].to_string())
print("transcribed by:", "Whisper" if real else "a stand-in (speech model not installed)")
ok("days are right", list(t.day.astype(str).str[:10]) == ["2026-03-10", "2026-03-11", "2026-03-12"] and list(t.status) == ["complete", "too_tired", "partial"])
ok("tapped and spoken scores land in the table", list(t.breathing_0_10.astype(object))[0::2] == [4, 9] and t.fatigue_0_10[0] == 6 and t.fatigue_source[0] == "spoken")
ok("medicine and sleep are picked out", t.medicines_mentioned[0] == "albuterol" and bool(t.mentions_sleep[0]) and bool(t.medicines_as_usual[0]))
ok("the morning entry is marked late", bool(t.recorded_late[2]) and not bool(t.recorded_late[1]))
print(f"{sum(checks)} of {len(checks)} passed")
sys.exit(0 if all(checks) else 1)
