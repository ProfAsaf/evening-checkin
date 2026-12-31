"""The page opens from the phone's saved copy, so this checks that a new version still gets there by itself.

    python tests/update.py <empty work folder> [folder with an older version of the page]
"""
import os
import re
import shutil
import sys
import time
from pathlib import Path

from _site import REPO, SITE, chrome, done, ok, serve, speak
from playwright.sync_api import sync_playwright

NOW = int(re.search(r"APP_VERSION = (\d+)", (REPO / "app.js").read_text(encoding="utf-8")).group(1))
wav, _ = speak([3.0, "Hello."])
srv, URL = serve()


clock = [time.time() - 3600]


def publish(source, version):
    """Puts a version of the page on the test site."""
    for f in ("index.html", "app.js", "sw.js", "understand.js", "talk.js", "history.js", "ears.js", "mic.js", "style.css"):
        if (source / f).exists():
            shutil.copy(source / f, SITE / f)
        else:
            (SITE / f).unlink(missing_ok=True)              # an older version did not have it yet
    for f, rx in (("app.js", r"APP_VERSION = \d+"), ("sw.js", r"checkin-v\d+")):
        s = (SITE / f).read_text(encoding="utf-8")
        (SITE / f).write_text(re.sub(rx, lambda m: re.sub(r"\d+$", str(version), m.group()), s), encoding="utf-8")
    # this small server tells versions apart by whole seconds, so two in the same second would look the same to the browser
    clock[0] += 2
    for f in SITE.glob("*.*"):
        os.utime(f, (clock[0], clock[0]))


with sync_playwright() as p:
    ctx = chrome(p, wav)
    page = ctx.pages[0]
    page.add_init_script("localStorage.setItem('checkin-ears', 'off'); sessionStorage.visits = +(sessionStorage.visits || 0) + 1;")

    def until(expr, seconds=15):
        t0 = time.time()
        while time.time() - t0 < seconds:
            try:
                if page.evaluate(expr):
                    return True
            except Exception:                               # the page is just reloading
                pass
            page.wait_for_timeout(50)
        return False

    shown = lambda v: f"typeof APP_VERSION !== 'undefined' && APP_VERSION === {v} && screen === 'home'"
    saved = lambda v: f"caches.keys().then((k) => k.filter((x) => /-v/.test(x)).join() === 'checkin-v{v}')"
    before = NOW - 1
    if len(sys.argv) > 2:
        publish(Path(sys.argv[2]), before)
    else:
        publish(REPO, before)
    page.goto(URL)
    ok("the older version opens and is saved", until(shown(before)) and until(saved(before)))
    page.reload()
    until("!!navigator.serviceWorker.controller")

    publish(REPO, NOW)
    page.goto(URL)
    ok("the next visit ends up on the new version by itself", until(shown(NOW)) and until(saved(NOW)), page.evaluate("caches.keys().then((k) => [APP_VERSION, screen, k, !!navigator.serviceWorker.controller])"))
    page.wait_for_timeout(1500)
    n = page.evaluate("+sessionStorage.visits")
    page.wait_for_timeout(1500)
    ok("and then stays put", page.evaluate("+sessionStorage.visits") == n and page.evaluate(f"APP_VERSION") == NOW)

    publish(REPO, NOW + 5)
    (SITE / "app.js").write_text((SITE / "app.js").read_text(encoding="utf-8").replace(f"APP_VERSION = {NOW + 5}", f"APP_VERSION = {NOW}"), encoding="utf-8")
    page.goto(URL)
    page.wait_for_timeout(2500)
    ok("a version that is only half there is left alone", page.evaluate("APP_VERSION") == NOW and until(saved(NOW)))
    publish(REPO, NOW)

    ctx.set_offline(True)
    t0 = time.time()
    page.goto(URL)
    ok("it opens without a connection", until(shown(NOW)))
    ctx.set_offline(False)

    page.goto(URL)
    until(shown(NOW))
    page.evaluate("localStorage.setItem('checkin-heard', HEARD)")          # no introduction
    page.click("#start")
    ok("a check-in is running", until("phase === 'listening'"))
    publish(REPO, NOW + 1)
    page.evaluate("navigator.serviceWorker.getRegistration().then((r) => r.update())")
    until(saved(NOW + 1))
    page.wait_for_timeout(1000)
    ok("a new version never interrupts a check-in", page.evaluate("phase === 'listening'") and page.evaluate("APP_VERSION") == NOW)
    page.goto(URL)
    ok("it is there the next time", until(shown(NOW + 1)), page.evaluate("""Promise.all([caches.keys(), navigator.serviceWorker.getRegistration()]).then(([k, r]) => [APP_VERSION, screen, phase, k, document.hidden,
        { ...sessionStorage }, ...['installing', 'waiting', 'active'].map((x) => r[x] && x + ' ' + r[x].state), (navigator.serviceWorker.controller || {}).state])"""))
    ctx.close()
done()
