"""A whole check-in without touching the screen: a made-up voice, Chrome, and the speech model that runs in the page.

    python tests/voice.py <empty work folder>
"""
import time

from _site import SHOTS, chrome, done, ok, serve, speak
from playwright.sync_api import sync_playwright

wav, at = speak([4.5, "Record.", 3.5, "Breathing was about a six.", 1.0, "Sleep was about a three.", 1.0, "I took an extra albuterol around three.", 1.0, "Anything else?", 9.5,
                 "Overall a five.", 1.0, "I walked twice and did yoga.", 1.0, "Nothing else.", 1.0, "Read it back.", 21.0, "Change breathing.", 4.5, "Four.", 2.5, "Done.", 3.0])
srv, URL = serve()
with sync_playwright() as p:
    # on an iPhone, sound needs no tap while the microphone is on; Chrome has to be told
    ctx = chrome(p, wav, flags=["--autoplay-policy=no-user-gesture-required"])
    ctx.grant_permissions(["microphone"], origin=URL.rstrip("/"))
    page = ctx.pages[0]
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.add_init_script("Date.prototype.getHours = () => 21")          # evening, whatever the time is: in the morning a check-in counts for yesterday
    page.add_init_script("""if (!localStorage.getItem('checkin-heard')) localStorage.setItem('checkin-voice', 'off');      // the first visit only fetches the speech model
        localStorage.setItem('checkin-heard', '6'); window.said = [];
        addEventListener('DOMContentLoaded', () => { const real = talk; talk = async (list) => { const s = { list, from: performance.now() }; said.push(s); await real(list); s.to = performance.now(); }; });""")

    def until(expr, seconds=30):
        t0 = time.time()
        while time.time() - t0 < seconds:
            if page.evaluate(expr):
                return
            page.wait_for_timeout(50)
        page.screenshot(path=SHOTS / "stuck.png")
        raise TimeoutError(f"{expr}: {page.evaluate('[screen, phase, earsState, JSON.stringify(said), JSON.stringify(pieces())]')} {errors}")

    def said(n):                                            # everything said out loud, tones left out
        until(f"said.filter((s) => s.to && s.list[0] !== 'tone').length > {n}", 40)
        s = page.evaluate(f"said.filter((s) => s.to && s.list[0] !== 'tone')[{n}]")
        return [x if isinstance(x, str) else "own words" for x in s["list"] if x != "tone"], (s["to"] - s["from"]) / 1000

    page.add_init_script("""addEventListener('DOMContentLoaded', () => new MutationObserver(() => { if (!window.micAt && document.getElementById('sayStart').textContent) window.micAt = performance.now(); if (!window.readyAt && earsState === 'ready') window.readyAt = performance.now(); }).observe(document.body, { subtree: true, childList: true, characterData: true, attributes: true }));
        setInterval(() => { if (!window.readyAt && typeof earsState !== 'undefined' && earsState === 'ready') window.readyAt = performance.now(); }, 20);""")
    page.goto(URL)
    until("earsState === 'ready'")
    page.evaluate("localStorage.removeItem('checkin-voice')")
    page.reload()
    until("document.getElementById('sayStart').textContent !== ''")
    t0 = time.time()
    page.screenshot(path=SHOTS / "voice_home.png")
    ok("the first screen invites him to say record", said(0)[0] == ["ready"])
    until("phase === 'listening'", 12)
    ok("saying record starts it", True)
    ok("the microphone does not wait for the speech model", page.evaluate("window.micAt < window.readyAt"), page.evaluate("[window.micAt, window.readyAt]"))
    print("listening after", page.evaluate("Math.round(window.micAt)"), "ms, speech model ready after", page.evaluate("Math.round(window.readyAt)"), "ms")
    ok("and what was heard before that is forgotten", page.evaluate("""new Promise((ok) => { const ids = [...Array(40).keys()], got = [];
        for (const id of ids) ownWords.set(id, (x) => { got.push(!!x); ownWords.delete(id); if (got.length === ids.length) ok(!got.some(Boolean)); });
        for (const id of ids) ears.postMessage({ kind: 'sound', id }); setTimeout(ok, 1500, 'no reply'); })""") is True)
    left = said(1)
    ok("anything else? says what is left", left[0] == ["left", "overall", "exercise", "and", "other", "go ahead"], left)
    back = said(2)
    want = ["have", "breathing", "6", "sleep", "3", "overall", "5", "exercise", "walk", "2 times", "yoga", "medicines", "you said", "own words", "other", "nothing", "right"]
    ok("read it back says every answer", back[0] == want, back)
    print("reading back took", round(back[1], 1), "seconds, asking what is left", round(left[1], 1))
    ok("change breathing asks that one again", said(3)[0] == ["breathing", "go ahead"])
    until("redo === 'breathing'", 5)
    until("answers.breathing.show === '4'", 12)
    marks = page.evaluate("JSON.stringify(clip.marks)")
    ok("the page's own talking is marked in the recording", marks.count("phone") >= 4, marks)
    ok("commands are not taken for answers", page.evaluate("Object.values(answers).map((a) => a.show).join(' | ')") == "4 | 3 | 5 | Walk ×2 + Yoga | I took an extra albuterol around 3 | Nothing", page.evaluate("JSON.stringify(answers)"))
    until("screen === 'home' && phase === 'idle'", 15)
    ok("done saves it and says so", said(4)[0] == ["saved"] and page.inner_text("#doneTitle") == "Done for today")
    page.wait_for_timeout(400)
    ok("then the microphone is off", page.evaluate("stream === null && waiting === null"))
    ok("the recording is kept", page.evaluate("allRows().then((r) => r.length === 1 && r[0].status === 'complete')"))
    page.reload()
    until("document.getElementById('sayStart').textContent !== ''")
    page.click("#openSettings")
    until("screen === 'settings'")
    ok("the microphone goes off on other screens", page.evaluate("stream === null && waiting === null"))
    page.screenshot(path=SHOTS / "voice_settings.png", full_page=True)
    page.click("#byVoice")
    page.click("#closeSettings")
    until("screen === 'home'")
    page.wait_for_timeout(1200)
    ok("and stays off when switched off in Settings", page.evaluate("stream === null && waiting === null"))
    ok("no page errors", not errors, errors)
    ctx.close()
done()
