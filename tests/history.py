"""The History screen with made-up answers: what it shows, that it fits, and that tapping works. Needs no voice.

    python tests/history.py <empty work folder>
"""
import random
from datetime import date, timedelta

from _site import SHOTS, chrome, done, ok, serve, speak
from playwright.sync_api import sync_playwright

wav, _ = speak(["Hello."])
srv, URL = serve()
TODAY = date(2026, 12, 23)


def made_up(n, seed=4):
    """n days of answers, with gaps, days without exercise, and lengths left out."""
    r, rows = random.Random(seed), []
    clip = lambda x: max(1, min(10, round(x)))
    for i in range(n):
        day, base = TODAY - timedelta(i), 6.4 - i * 0.012
        if i and r.random() < 0.13:
            continue
        kind = r.choice(["walk", "walk", "walk", "yoga", None, None])
        minutes = None if r.random() < 0.15 else r.choice([10, 15, 20, 25, 30, 40])
        a = [{"kind": kind, "times": 1, "minutes": minutes, "miles": round(minutes / 20, 1) if kind == "walk" and minutes and r.random() < 0.4 else None}] if kind else []
        row = {"id": f"id{i}", "day": day.isoformat(), "at": f"{day.isoformat()}T21:00:00Z", "breathing": clip(base + (0.8 if kind else -0.4) + r.gauss(0, 1)),
               "sleep": clip(base + r.gauss(0.3, 1.6)), "overall": clip(base + r.gauss(0, 1.1)), "exercise": a}
        if i == 3:
            row.pop("sleep")
        rows.append(row)
    return rows


with sync_playwright() as p:
    ctx = chrome(p, wav)
    page = ctx.pages[0]
    errors = []
    page.on("pageerror", lambda e: errors.append(str(e)))
    page.on("console", lambda m: errors.append(m.text) if m.type == "error" else None)
    page.add_init_script("localStorage.setItem('checkin-ears', 'off')")
    page.clock.install(time=f"{TODAY}T21:30:00")

    def until(expr, seconds=10):
        for _ in range(seconds * 20):
            if page.evaluate(expr):
                return
            page.wait_for_timeout(50)
        page.screenshot(path=SHOTS / "stuck.png")
        raise TimeoutError(expr)

    def fill(rows):
        page.evaluate("(rows) => store('readwrite', (s) => { s.clear(); rows.forEach((r) => s.put(r)); }, ANSWERS)", rows)

    def open_it():
        if page.evaluate("screen") != "home":
            page.click("#closePast")
        until("screen === 'home'")
        page.click("#openPast")
        until("screen === 'past'")

    def fits(name):
        page.screenshot(path=SHOTS / f"{name}.png", full_page=True)
        wide = page.evaluate("""[...document.querySelectorAll('#past *')].filter((e) => { const r = e.getBoundingClientRect(); return r.width && (r.right > innerWidth + 0.5 || r.left < -0.5); }).map((e) => e.outerHTML.slice(0, 90))""")
        # labels under a chart must not run into each other
        close = page.evaluate("""[...document.querySelectorAll('.chart')].flatMap((c) => { const t = [...c.querySelectorAll('.slot .tick')].map((e) => e.getBoundingClientRect()); return t.slice(1).filter((r, i) => r.left < t[i].right + 1).map((r) => r.left); }).length""")
        ok(f"{name}: nothing sticks out or overlaps", not wide and not close and page.evaluate("document.documentElement.scrollWidth <= innerWidth"), (wide, close))

    page.goto(URL)
    until("screen === 'home'")
    page.screenshot(path=SHOTS / "home.png")
    open_it()
    ok("empty: says so, and shows no charts", page.inner_text("#pastNote").startswith("Nothing here yet") and page.locator(".card").count() == 0 and page.locator("#spans").is_hidden())
    page.screenshot(path=SHOTS / "empty.png")

    fill(made_up(1))
    open_it()
    ok("one evening is enough to start", page.locator(".card").count() == 4 and "average" not in page.inner_text(".card"), page.inner_text("#charts"))
    fits("one_day")

    fill(made_up(400))
    open_it()
    week = page.inner_text("#charts")
    print(week.replace("\n", " | "))
    ok("a week: four charts, seven places each", page.locator(".card").count() == 4 and page.locator(".card:first-child .slot").count() == 7)
    ok("and the last one is tonight", page.locator(".card:first-child .slot").last.text_content().endswith("Wed"), page.locator(".card:first-child .slot").last.text_content())
    fits("week")
    page.locator(".card .slot").nth(3).locator("path").click()
    ok("a tapped day shows all of that day", page.inner_text("#pickedDay") == "Sun, Dec 20" and page.inner_text("#pickedWords").split("\n")[::2] == ["Breathing 6 Overall 5", "Walk"], page.inner_text("#picked"))
    ok("in every chart", page.locator(".picked").count() == 4)
    ok("the box does not cover the chart that was tapped", page.evaluate("document.querySelector('.chart').getBoundingClientRect().bottom <= $('picked').getBoundingClientRect().top && document.querySelector('.chart').getBoundingClientRect().top >= 0"))
    page.screenshot(path=SHOTS / "week_picked.png")
    page.click("#laterDay")
    ok("the arrows go on to the next day", page.inner_text("#pickedDay") == "Mon, Dec 21")
    for _ in range(2):
        page.click("#laterDay")
    ok("and stop at the last", page.locator("#laterDay").is_disabled() and page.inner_text("#pickedDay") == "Wed, Dec 23")
    page.click("#closeDay")
    ok("and it closes", page.locator("#picked").is_hidden() and page.locator(".chart .picked").count() == 0)

    page.click("#spans button:nth-child(2)")
    ok("a month: thirty days, and exercise days beside the others", page.locator(".card:first-child .slot").count() == 30 and page.locator(".across").count() == 4, page.inner_text("#charts"))
    print(page.inner_text("#charts").replace("\n", " | "))
    fits("month")
    page.locator(".card:nth-child(2) svg").click(position={"x": 200, "y": 100})
    page.screenshot(path=SHOTS / "month_picked.png")
    n = page.locator("#days li").count()
    page.click("#moreDays")
    ok("each day in words, a few at a time", n == 7 and page.locator("#days li").count() > 20 and page.locator("#moreDays").is_hidden(), n)
    page.click("#spans button:nth-child(3)")
    ok("a year: twelve months", page.locator(".card:first-child .slot").count() == 12)
    fits("year")
    page.locator(".card:first-child .slot").nth(10).locator("path").click()
    ok("a tapped month shows its averages", page.inner_text("#pickedDay") == "November 2026" and "Averages of" in page.inner_text("#pickedWords"), page.inner_text("#picked"))
    page.screenshot(path=SHOTS / "year_picked.png")

    for w, h in ((320, 568), (430, 932)):
        page.set_viewport_size({"width": w, "height": h})
        page.wait_for_timeout(100)
        for i, name in enumerate(("week", "month", "year")):
            page.click(f"#spans button:nth-child({i + 1})")
            fits(f"{name}_{w}")
    page.set_viewport_size({"width": 375, "height": 553})
    page.evaluate("localStorage.setItem('checkin-light', 'on'); colors(); 0")
    page.click("#spans button:nth-child(2)")
    fits("light")
    page.evaluate("localStorage.setItem('checkin-light', 'off'); colors(); 0")

    page.evaluate("store('readwrite', (s) => s.put({ id: 'old', rev: 1, day: '2026-12-01', status: 'complete', sentAt: 1, sealed: {} }))")
    open_it()
    ok("recordings from before are counted, not hidden", page.inner_text("#older").startswith("1 older check-in is not shown"), page.inner_text("#older"))
    fill([{"id": "a", "day": "2026-08-01", "at": "2026-08-01T21:00:00Z", "breathing": 5}])
    open_it()
    ok("nothing this week: says so", page.inner_text("#pastNote") == "No check-ins in this time." and page.locator("#spans").is_visible())

    hide = lambda v: page.evaluate(f"Object.defineProperty(document, 'hidden', {{ value: {v}, configurable: true }}); document.dispatchEvent(new Event('visibilitychange')); 0")
    hide("true")
    hide("false")
    ok("a short look elsewhere keeps the place", page.evaluate("screen") == "past")
    hide("true")
    page.clock.fast_forward(3600_000)
    hide("false")
    until("screen === 'home'")
    ok("the next evening starts with the big button again", page.locator("#start").is_visible())
    ok("no page errors", not errors, errors)
    ctx.close()
done()
