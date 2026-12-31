"""The whole path with a computer-made voice and a throwaway key: page -> encrypted upload -> PC tables.
Dropbox is played by a stand-in that saves what it is sent into a folder.

    python tests/e2e.py <empty work folder> [--whisper]      (needs: pip install playwright, and Google Chrome)
"""
import json
import sys

from _site import SHOTS, SITE, WORK, checks, chrome, ok, pc, serve, speak
from playwright.sync_api import sync_playwright

SAID = ["Breathing was about a four.", "I slept well, a seven.", "Overall a six.", "I walked for ten minutes, slowly, and did yoga.", "I took an extra albuterol around three."]
wav, _ = speak([x for t in SAID for x in (t, 0.7)])
srv, URL = serve()

with sync_playwright() as p:
    ctx = chrome(p, wav)
    page = ctx.pages[0]
    asked, errors, uploads = [], [], []
    box = WORK / "box" / "Apps" / "checkin"
    box.mkdir(parents=True)
    mode = {"now": "ok"}
    cors = {"Access-Control-Allow-Origin": "*", "Access-Control-Allow-Headers": "*, Authorization"}

    def dropbox(route):
        r = route.request
        if mode["now"] == "offline":
            return route.abort()
        if r.method == "OPTIONS":
            return route.fulfill(status=200, headers=cors)
        if mode["now"] == "refused":
            return route.fulfill(status=400, headers=cors, json={"error": "invalid_grant"})
        if "oauth2/token" in r.url:
            assert "refresh_token=phone-key" in r.post_data and "client_id=abcdefghij12345" in r.post_data
            return route.fulfill(status=200, headers=cors, json={"access_token": "short", "expires_in": 14400})
        assert r.headers["authorization"] == "Bearer short"
        name = json.loads(r.headers["dropbox-api-arg"])["path"].strip("/")
        (box / name).write_bytes(r.post_data_buffer)
        uploads.append(name)
        route.fulfill(status=200, headers=cors, json={"name": name})

    ctx.route("https://*.dropboxapi.com/**", dropbox)
    ctx.on("request", lambda r: asked.append(r.url))
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.clock.install(time="2026-03-10T21:00:00")

    def until(expr, seconds=20):                                      # wait_for_function needs eval, which the page forbids
        for _ in range(seconds * 20):
            if page.evaluate(expr):
                return
            page.wait_for_timeout(50)
        page.screenshot(path=SHOTS / "stuck.png")
        raise TimeoutError(expr)

    def on(screen):
        until(f"screen === '{screen}'")

    def fits(name):
        page.screenshot(path=SHOTS / f"{name}.png")
        h = page.evaluate("[document.documentElement.scrollHeight, innerHeight, document.documentElement.scrollWidth, innerWidth]")
        ok(f"{name} fits a small iPhone", h[0] <= h[1] and h[2] <= h[3], h)

    page.goto(URL)
    on("home")
    seen = page.inner_text("#home").split("\n")
    ok("home is one big button (and History and Settings)", [x for x in seen if x.strip() and not x.startswith("Getting live")] == ["Settings", "Evening check-in", "History"], seen)
    fits("1_home")

    # scan the setup code
    import base64
    link = base64.urlsafe_b64encode(json.dumps({"k": "abcdefghij12345", "r": "phone-key"}).encode()).decode().rstrip("=")
    page.goto(URL + "#connect=" + link)
    until("document.getElementById('messageTitle').textContent === 'Connected'")
    ok("setup code connects and is wiped from the address", page.url == URL and uploads == ["connected.txt"], (page.url, uploads))
    page.click("#messageMain")

    # first check-in: the questions are read aloud, then one recording
    until("earsState === 'ready' && voice.src", 40)
    page.click("#start")
    until("!voice.paused && rows.sleep.classList.contains('now')")
    page.screenshot(path=SHOTS / "2_asking.png")
    ok("questions are read aloud the first time", page.inner_text("#micText") == "Wait for the tone" and page.inner_text("#finish") == "Skip")
    page.click("#finish")
    until("phase === 'listening'")
    page.wait_for_timeout(1500)
    ok("the screen is kept awake", page.evaluate("!!(wake && !wake.released)"))
    fits("3_listening")
    page.wait_for_timeout(13500)
    page.click("#finish")
    on("home")
    until("document.getElementById('note').textContent === 'Sent'")
    ok("done for today, and sent by itself", page.inner_text("#doneTitle") == "Done for today" and page.inner_text("#start") == "Add more" and len(uploads) == 2)
    ok("the screen may sleep again", page.evaluate("wake === null"))
    fits("4_done")
    raw = page.evaluate("allRows().then(r => JSON.stringify(r))")
    ok("only encrypted recordings are stored and sent", all("clips" not in x and '"ct"' in x for x in (raw, (box / uploads[1]).read_text())))

    # History shows what was just answered, from answers that stay here
    page.click("#openPast")
    on("past")
    print("   history:", page.inner_text("#days").replace("\n", " | "))
    shown = page.evaluate("Object.entries(earlier).filter(([q, a]) => a.ok && !['medicines', 'other'].includes(q)).map(([q, a]) => a.show)")          # the voice starts before the tone here, so the phone may miss the first words
    ok("what the phone showed tonight is in History", len(shown) >= 2 and all(x in page.inner_text("#days") for x in shown) and page.locator("#days li").count() == 1, shown)
    row = page.evaluate("store('readonly', (s) => s.getAll(), ANSWERS)")
    ok("only scores and exercise are kept for it, no sound and no words", len(row) == 1 and set(row[0]) <= {"id", "day", "at", "breathing", "sleep", "overall", "exercise"} and "albuterol" not in json.dumps(row), row)
    ok("and they are not sent", len(uploads) == 2 and page.evaluate("fileText([]).length") < 100 and "albuterol" not in (box / uploads[1]).read_text())
    page.click("#closePast")
    on("home")

    # add more, with no connection; a phone call interrupts
    mode["now"] = "offline"
    page.evaluate("window.realKeep = keep; window.keep = () => { throw new Error('history is broken'); }; 0")
    page.click("#start")
    until("phase === 'listening'")
    ok("questions are not read the second time", page.evaluate("localStorage.getItem('checkin-heard') === HEARD"))
    page.wait_for_timeout(2500)
    page.evaluate("Object.defineProperty(document, 'hidden', {value: true, configurable: true}); document.dispatchEvent(new Event('visibilitychange'))")
    until("phase === 'paused'")
    page.evaluate("Object.defineProperty(document, 'hidden', {value: false, configurable: true})")
    fits("5_paused")
    page.click("#more")
    until("phase === 'listening'")
    page.wait_for_timeout(2000)
    page.click("#finish")
    until("document.getElementById('note').textContent.startsWith('Saved. It will send later')")
    ok("no connection: kept on the phone", len(uploads) == 2)
    ok("a fault in History never costs a check-in", page.evaluate("allRows().then(r => r.length)") == 2 and page.evaluate("store('readonly', (s) => s.count(), ANSWERS)") == 1)
    page.evaluate("window.keep = realKeep; 0")
    mode["now"] = "ok"
    page.evaluate("window.dispatchEvent(new Event('online'))")
    until("document.getElementById('note').textContent === 'Sent'")
    ok("sent by itself once the connection is back", len(uploads) == 3)

    # nothing heard
    page.click("#start")
    until("phase === 'listening'")
    page.evaluate("analyser = { getByteTimeDomainData: (a) => a.fill(128) }; clip.peak = 0; 0")
    page.wait_for_timeout(300)
    page.click("#finish")
    on("message")
    ok("silence is noticed, not saved", page.inner_text("#messageTitle") == "I did not hear you" and page.evaluate("allRows().then(r => r.length)") == 2)
    fits("6_not_heard")
    # he talks, then forgets to press Done
    page.click("#messageMain")
    until("phase === 'listening'")
    page.wait_for_timeout(1500)
    page.evaluate("analyser = { getByteTimeDomainData: (a) => a.fill(128) }; clip.peak = 0.5; 0")        # he spoke, then it went quiet
    page.clock.fast_forward(60000)
    page.wait_for_timeout(200)
    still = page.evaluate("phase")
    page.clock.fast_forward(20000)
    on("home")
    until("document.getElementById('note').textContent === 'Sent'")
    ok("a forgotten Done finishes by itself, but not during a long pause", still == "listening" and len(uploads) == 4, (still, uploads))

    # the evening of the 11th is missed; next morning it is asked about first
    page.clock.set_system_time("2026-03-12T08:00:00")
    page.reload()
    on("home")
    ok("a missed evening is offered next morning", page.inner_text("#startDay") == "for yesterday")
    page.screenshot(path=SHOTS / "7_morning.png")
    page.click("#start")
    until("phase === 'listening'")
    page.wait_for_timeout(2500)
    mode["now"] = "refused"
    page.evaluate("access = null; 0")
    page.click("#finish")
    until("document.getElementById('note').textContent.includes('sending has stopped')")
    ok("a cut-off connection says so", page.inner_text("#doneTitle") == "Yesterday is saved" and page.inner_text("#start") == "Now today")
    fits("8_yesterday_saved")
    mode["now"] = "ok"
    page.clock.set_system_time("2026-03-13T01:30:00")
    page.reload()
    on("home")
    ok("after midnight still counts as the evening before", page.evaluate("day") == "2026-03-12")
    until("allRows().then(r => r.every(x => x.sentAt))")

    blocked = page.evaluate("fetch('https://example.com/').then(() => 'sent', () => 'blocked')")
    ok("the browser blocks sending to anywhere but Dropbox", blocked == "blocked")
    others = [u for u in asked if not u.startswith((URL, "blob:", "https://api.dropboxapi.com/oauth2/token", "https://content.dropboxapi.com/2/files/upload")) and "example.com" not in u]
    ok("no other site was contacted", not others, others)
    errors = [e for e in errors if "example.com" not in e and "Content Security Policy" not in e and "Failed to load resource" not in e]
    ok("no page errors", not errors, errors)

    # settings
    page.click("#openSettings")
    on("settings")
    page.screenshot(path=SHOTS / "9_settings.png", full_page=True)
    back = lambda: page.evaluate("getComputedStyle(document.body).backgroundColor")
    page.emulate_media(color_scheme="light")
    ok("dark even on a phone set to light", back() == "rgb(11, 17, 20)", back())
    page.click("#light")
    ok("light if chosen in Settings", back() == "rgb(247, 248, 245)" and page.evaluate("localStorage.getItem('checkin-light')") == "on", back())
    page.screenshot(path=SHOTS / "10_settings_light.png", full_page=True)
    page.click("#light")
    ok("and dark again", back() == "rgb(11, 17, 20)")
    page.emulate_media(color_scheme="dark")
    page.evaluate("Object.defineProperty(navigator, 'canShare', {value: undefined, configurable: true}); 0")
    with page.expect_download() as dl:
        page.click("#byHand")
    (WORK / "home" / "inbox" / "junk.txt").write_text("hello")
    dl.value.save_as(WORK / "home" / "inbox" / "by_hand.txt")          # the same check-ins again, by hand
    page.click("#disconnect")
    until("armed === 'disconnect'")
    page.click("#disconnect")
    until("document.getElementById('sending').textContent === 'Not set up'")
    page.click("#wipe")
    until("armed === 'wipe'")
    kept = page.evaluate("allRows().then(r => r.length)")
    page.click("#wipe")
    until("document.getElementById('settingsNote').textContent.includes('is deleted')")
    ok("turning off and deleting each ask twice", kept == 4 and page.evaluate("allRows().then(r => r.length)") == 0, kept)
    ok("deleting empties History too", page.evaluate("store('readonly', (s) => s.count(), ANSWERS)") == 0)

    srv.shutdown()
    srv.server_close()
    page.reload()
    on("home")
    ok("opens with no connection", True)
    ctx.close()

(WORK / "home" / "settings.json").write_text(json.dumps({"dropbox_folder": str(box)}))
real = pc.whisper() if "--whisper" in sys.argv else None              # slower: about 10 seconds a clip
problems = pc.run(real or (lambda path, marks: {"pieces": [{"text": x, "q": None, "tap": 0} for x in SAID], "unsure": False}), today=pc.date(2026, 3, 12))
ok("a stray file is reported, not fatal", problems == ["junk.txt: not a check-in file"], problems)
import duckdb
t = duckdb.sql(f"SELECT * FROM '{(WORK / 'home' / 'days.parquet').as_posix()}' ORDER BY day").df()
print("transcribed by:", "Whisper" if real else "a stand-in")
for q in duckdb.sql(f"SELECT day::VARCHAR, question, answer, on_phone, words FROM '{(WORK / 'home' / 'answers.parquet').as_posix()}'").fetchall():
    print("   ", q)
print(t[["day", "status", "breathing_1_10", "sleep_1_10", "overall_1_10", "exercise", "medicine_note", "medicines_mentioned", "needs_check"]].to_string())
ok("days are right", list(t.day.astype(str).str[:10]) == ["2026-03-10", "2026-03-11", "2026-03-12"] and list(t.status) == ["complete", "complete", "missing"] and t.n_checkins[0] == 3)
ok("scores land in the right columns", (t.breathing_1_10[0], t.sleep_1_10[0], t.overall_1_10[0]) == (4, 7, 6))
ok("medicine and exercise are picked out", t.medicines_mentioned[0] == "albuterol" and (t.walk_minutes[0], t.yoga_times[0], t.exercise_pace[0]) == (10, 1, "easy"), t.exercise[0])
ok("the morning entry is marked late", bool(t.recorded_late[1]) and not bool(t.recorded_late[0]))
print(f"{sum(checks)} of {len(checks)} passed")
sys.exit(0 if all(checks) else 1)
