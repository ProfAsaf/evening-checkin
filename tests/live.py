"""Live answers, for real: a made-up voice, Chrome, and the speech model that runs in the page.

    python tests/live.py <empty work folder>
"""
import time

from _site import SHOTS, chrome, done, ok, serve, speak
from playwright.sync_api import sync_playwright

wav, at = speak([0.8, "Breathing was about a six.", 1.2, "Sleep, maybe a seven.", 1.2, "Overall a five.", 1.2,
                 "I walked for thirty minutes at a twenty minute pace, and did yoga.", 1.2, "I took an extra albuterol around three.", 5.0,
                 "Four.", 4.0, "Nothing else.", 3.0])
srv, URL = serve()
with sync_playwright() as p:
    ctx = chrome(p, wav)
    page = ctx.pages[0]
    errors, asked = [], []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    ctx.on("request", lambda r: asked.append(r.url))

    def until(expr, seconds=30):
        t0 = time.time()
        while time.time() - t0 < seconds:
            if page.evaluate(expr):
                return time.time() - t0
            page.wait_for_timeout(50)
        page.screenshot(path=SHOTS / "stuck.png")
        raise TimeoutError(f"{expr}: {page.evaluate('[screen, phase, earsState]')} {errors}")

    def table():
        return page.evaluate("Object.fromEntries(QUESTIONS.map(({q}) => [q, rows[q].lastChild.textContent]))")

    # every change of the words under the list and of the "Other" row, with the time
    page.add_init_script("""window.said = []; window.unusual = new Set(); addEventListener('DOMContentLoaded', () => setInterval(() => {
        const t = document.getElementById('words').textContent; if (t && (!said.length || said[said.length - 1] !== t)) said.push(t);
        if (phase === 'listening' && rows.other) unusual.add(rows.other.lastChild.textContent); }, 20))""")
    page.goto(URL)
    until("earsState !== 'loading' && earsState !== 'off'")
    ok("the speech model starts in the page", page.evaluate("earsState") == "ready", errors)
    page.evaluate("localStorage.setItem('checkin-heard', HEARD)")
    page.click("#start")
    until("phase === 'listening'")
    t0 = time.time()
    page.screenshot(path=SHOTS / "live0.png")
    shown = {}
    want = {"breathing": "6", "sleep": "7", "overall": "5", "exercise": "Walk 30 min, 20 min/mile + Yoga", "medicines": "I took an extra albuterol around 3"}
    while time.time() - t0 < at[5] - 2.2:
        for q, a in table().items():
            if a == want.get(q) and q not in shown:
                shown[q] = time.time() - t0
        page.wait_for_timeout(60)
    print("filled in after (seconds):", {q: round(s, 1) for q, s in shown.items()}, "| phrases began at", [round(x, 1) for x in at])
    ok("answers fill in while he talks", set(shown) == set(want), table())
    said = page.evaluate("said")
    ok("the words show while he is still talking", any(t.startswith("I walked") and t.endswith("…") for t in said), said)
    ok("and in full when he stops", any("did yoga" in t and not t.endswith("…") for t in said), said)
    ok("half a sentence is never taken for a note", page.evaluate("[...unusual]") == ["anything?"], page.evaluate("[...unusual]"))
    page.screenshot(path=SHOTS / "live1.png")
    while time.time() - t0 < at[5] - 1.0:
        page.wait_for_timeout(30)
    page.click("#questions li:nth-child(1) button")
    ok("a tapped answer asks again", table()["breathing"] == "Say it now")
    page.screenshot(path=SHOTS / "live2.png")
    until("rows.breathing.lastChild.textContent === '4'", 8)
    ok("and only that answer changes", {k: v for k, v in table().items() if k != "other"} == {**want, "breathing": "4"} and page.evaluate("redo === null"), table())
    until("settled()", 12)
    ok("when all is answered it says so", page.inner_text("#micText") == "All answered" and table()["other"] == "Nothing", table())
    page.screenshot(path=SHOTS / "live3.png")
    h = page.evaluate("[document.documentElement.scrollHeight, innerHeight, document.documentElement.scrollWidth, innerWidth]")
    ok("all six fit a small iPhone", h[0] <= h[1] and h[2] <= h[3], h)
    saved = page.evaluate("JSON.stringify({ marks: clip.marks, heard: pieces(), took: [...heard.values()].map(m => m.cost).pop() })")
    print("kept with the recording:", saved)
    page.click("#finish")
    until("screen === 'home'")
    ok("the model is not blamed when nothing went wrong", page.evaluate("[localStorage.getItem('checkin-ears'), localStorage.getItem('checkin-ears-busy')]") == ["0", None])
    page.click("#openPast")
    until("screen === 'past'")
    ok("and History has exactly those answers", page.inner_text("#days").split("\n")[2:] == ["Breathing 4 Sleep 7 Overall 5", "", want["exercise"]], page.inner_text("#days").split("\n"))
    page.evaluate("settings()")
    ok("Settings tells how fast this phone is", "seconds" in page.inner_text("#speed"), page.evaluate("$('speed').textContent"))
    page.reload()
    until("earsState === 'ready'")
    ok("the model is kept, not downloaded again", sum(u.endswith("decoder.onnx") for u in asked) == 1, [u for u in asked if "ears" in u])
    ok("nothing but this site was contacted", all(u.startswith((URL, "blob:")) for u in asked), [u for u in asked if not u.startswith(URL)])
    ok("no page errors", not errors, errors)
    ctx.close()
done()
