"""If the speech model is too much for a phone, the page dies in the middle of a check-in. After two of those it must carry on without it.

    python tests/crash.py <empty work folder>
"""
import time

from _site import chrome, done, ok, serve, speak
from playwright.sync_api import sync_playwright

wav, _ = speak([0.5, "Breathing was about a six."])
srv, URL = serve()
with sync_playwright() as p:
    ctx = chrome(p, wav)
    page = ctx.pages[0]

    def until(expr, seconds=30):
        t0 = time.time()
        while time.time() - t0 < seconds:
            if page.evaluate(expr):
                return
            page.wait_for_timeout(50)
        raise TimeoutError(expr)

    page.goto(URL)
    page.evaluate("localStorage.setItem('checkin-heard', HEARD)")
    for n in range(2):
        until("earsState === 'ready' && phase === 'idle'")
        page.click("#start")
        until("phase === 'listening'")
        page.wait_for_timeout(300)
        died = []
        page.on("crash", lambda _: died.append(1))
        try:
            page.goto("chrome://crash", timeout=3000)
        except Exception:
            pass
        time.sleep(3)                                       # Chrome needs a moment before the same site opens again
        page = ctx.new_page()
        ok(f"the page really crashed ({n + 1})", died)
        page.goto(URL)
        until("screen === 'home' && earsState !== 'off'")
        ok(f"counted ({n + 1})", page.evaluate("localStorage.getItem('checkin-ears')") == str(n + 1), page.evaluate("JSON.stringify(localStorage)"))
    ok("the model is left off", page.evaluate("earsState") == "failed")
    page.click("#start")
    until("phase === 'listening'")
    page.wait_for_timeout(2500)
    page.click("#finish")
    until("screen === 'home'")
    ok("and a check-in still records", page.evaluate("allRows().then(r => r.some(x => x.status === 'complete'))"))
    page.click("#openSettings")
    until("screen === 'settings'")
    was = page.evaluate("document.getElementById('live').checked")
    page.click("#live")
    until("earsState === 'ready'")
    ok("Settings shows it is off, and can switch it on again", was is False)
    ctx.close()
done()
