"""Rules and tables, on made-up entries. Run: python -m pytest -q"""
import json
import sys
from datetime import date
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pc"))
import checkin as c


@pytest.mark.parametrize("text,want", [
    ("Seven.", 7), ("7 out of 10", 7), ("7/10", 7), ("six out of ten", 6), ("about a 6.5", 6.5), ("six and a half", 6.5), ("Zero", 0), ("ten", 10), ("One.", 1),
    ("I'd say it was one", 1), ("Um, probably a four today, stairs were hard.", 4), ("eight, yeah, eight", 8),
])
def test_clear_scores(text, want):
    assert c.parse_score(text) == (want, None)


@pytest.mark.parametrize("text", ["", "a six or a seven", "it was a really bad one", "pretty rough", "seven, no, eight", "15"])
def test_unclear_scores_are_left_for_a_person(text):
    score, why = c.parse_score(text)
    assert score is None and why


MEDS = {"albuterol": ["albuterol", "ventolin", "rescue inhaler"], "prednisone": ["prednisone"]}


@pytest.mark.parametrize("text,breathing,fatigue,usual", [
    ("Breathing was about a six. Tiredness, maybe a seven. Same medicines. Nothing unusual.", 6, 7, True),
    ("Breathing 4, tired 8, I took an extra albuterol around 3, slept badly.", 4, 8, False),
    ("Six. Eight. Same as usual. Good day.", 6, 8, True),
    ("Um, a five and a seven. No changes. I walked for 20 minutes.", 5, 7, True),
    ("Breathing? A three. Tired? Probably a nine out of ten. I skipped my prednisone. Woke up at 4.", 3, 9, False),
    ("I'd say a six for breathing and an eight for tiredness. I didn't miss any pills.", 6, 8, True),
    ("My breathing was okay, a 4, and I was really tired, like an 8. Used my rescue inhaler 2 times.", 4, 8, False),
    ("Breathing six and a half. Tiredness 7/10. Meds the same.", 6.5, 7, True),
    ("Breathing 2. And a 5.", 2, 5, None),
    ("OK so breathing today was not too bad I'd say a 4 tiredness I was pretty wiped out so an 8 medicines all the same", 4, 8, True),
    ("Seven and a six. Took prednisone 10 milligrams instead of 20.", 7, 6, False),
    ("Breathing 5, tiredness 5, no change to medicines, I had 2 beers and walked up 3 flights of stairs.", 5, 5, True),
    ("Not good. 8 for breathing, 9 for tired. Had to use the inhaler 4 times.", 8, 9, None),
    ("Breathing 5. Tiredness 6. I was tired because I only got 4 hours. Two kids were visiting.", 5, 6, None),
    ("Breathing a 4 most of the day. Tired, a 6 at night.", 4, 6, None),
    ("On a scale of zero to ten, breathing is a one. Tiredness is a two.", 1, 2, None),
])
def test_one_recording_with_all_answers(text, breathing, fatigue, usual):
    got = c.parse_talk(text, MEDS)
    assert (got["breathing"][0], got["fatigue"][0], got["as_usual"]) == (breathing, fatigue, usual), got


@pytest.mark.parametrize("text,q", [
    ("Breathing was a five or a six. Tired, seven.", "breathing"),
    ("Breathing was bad. I took 2 pills at 9. Tired 7.", "breathing"),
    ("It was a rough one. Breathing was hard.", "breathing"),
    ("Breathing 3. My energy was a 2.", "fatigue"),
    ("Breathing 3. I slept 5 hours, woke at 6.", "fatigue"),
    ("Four, six, eight. Same meds.", "breathing"),
    ("Breathing 3. Tired. My oxygen was 9.", "fatigue"),
    ("Breathing, uh, 6. No, 7. Tired, 5.", "breathing"),
    ("Breathing was hard on two occasions. Tired 5.", "breathing"),
    ("I was tired today, like a 7. Breathing was fine, maybe a 2 or 3.", "breathing"),
    ("Yesterday was a 3, today a 6. Tired about the same, 5.", "breathing"),
    ("Five.", "breathing"),
])
def test_unclear_talk_stays_empty(text, q):
    got = c.parse_talk(text, MEDS)
    assert q not in got and got["why"][q], got


def test_medicines():
    meds = {"albuterol": ["albuterol", "ventolin", "rescue inhaler"], "prednisone": ["prednisone"]}
    assert c.find_medicines("Used my rescue inhaler twice", meds) == (["albuterol"], [])
    assert c.find_medicines("took albuteral at noon", meds) == ([], ["albuterol"])
    assert c.find_medicines("nothing really, slept fine", meds) == ([], [])


@pytest.mark.parametrize("bad", [r"C:\Users\x\My Dropbox\h", r"C:\Users\x\OneDrive\h"])
def test_synced_folders_are_refused(bad):
    with pytest.raises(SystemExit):
        c.check_private(bad)


def entry(n, day, status="complete", answers=(), late=False):
    return {"id": f"00000000-0000-0000-0000-{n:012d}", "rev": 1, "day": day, "status": status, "late": late, "started_at": f"{day}T2{n % 4}:00:00Z", "answers": list(answers)}


def test_days_table(tmp_path, monkeypatch):
    monkeypatch.setattr(c, "HOME", tmp_path)
    for d in ("entries", "transcripts"):
        (tmp_path / d).mkdir()
    (tmp_path / "medicines.txt").write_text("albuterol = ventolin\n")

    def said(name, text, unsure=False):
        (tmp_path / "transcripts" / f"{name}.json").write_text(json.dumps({"text": text, "unsure": unsure}))
        return [{"file": name, "seconds": 3}]
    es = [
        entry(0, "2026-01-01", answers=[{"q": "breathing", "tap": 3, "clips": []}, {"q": "fatigue", "tap": None, "clips": said("a", "five or six")},
                                        {"q": "medicines", "tap": "as_usual", "clips": []}, {"q": "day", "tap": None, "clips": said("b", "Slept badly and took ventolin.")}]),
        entry(1, "2026-01-01", answers=[{"q": "breathing", "tap": 6, "clips": []}]),
        entry(2, "2026-01-03", status="too_tired"),
        entry(3, "2026-01-04", late=True, answers=[{"q": "breathing", "tap": None, "clips": [{"file": "zz", "seconds": 2}]}]),
    ]
    for e in es:
        (tmp_path / "entries" / f"{e['id']}.json").write_text(json.dumps(e))
    t = c.build(date(2026, 1, 5)).set_index("day")
    assert list(t.status) == ["complete", "missing", "too_tired", "complete", "missing"]
    a = t.loc["2026-01-01"]
    assert a.breathing_0_10 == 6 and a.n_checkins == 2                       # the later one wins
    assert t.isna().loc["2026-01-01", "fatigue_0_10"] and "fatigue: more than one number" in a.needs_check
    assert a.medicines_as_usual and a.medicines_mentioned == "albuterol" and a.mentions_sleep and not a.mentions_stress
    assert t.isna().loc["2026-01-02", "mentions_sleep"]                      # no words is blank, not "no"
    assert "not transcribed yet" in t.loc["2026-01-04"].needs_check and t.loc["2026-01-04"].recorded_late
    import duckdb
    assert duckdb.sql(f"SELECT count(*), typeof(any_value(day)) FROM '{(tmp_path / 'days.parquet').as_posix()}'").fetchone() == (5, "DATE")


def test_audio_is_read_at_16k_mono(tmp_path):
    pytest.importorskip("av")
    import wave
    import numpy as np
    f = tmp_path / "tone.wav"
    tone = (np.sin(np.arange(44100 * 2) * 2 * np.pi * 440 / 44100) * 16000).astype(np.int16)
    with wave.open(str(f), "wb") as w:
        w.setnchannels(2)
        w.setsampwidth(2)
        w.setframerate(44100)
        w.writeframes(np.repeat(tone, 2).tobytes())
    x = c.read_audio(f)
    assert abs(len(x) - 32000) < 50 and x.dtype == np.float32 and 0.4 < abs(x).max() < 0.75


def test_adding_more_later_the_same_day(tmp_path, monkeypatch):
    monkeypatch.setattr(c, "HOME", tmp_path)
    for d in ("entries", "transcripts"):
        (tmp_path / d).mkdir()
    said = ["Breathing 4. Tired 6. Same meds.", "I forgot, I took an extra pill at 9. Three and four.", "Breathing got worse, a 7."]
    for n, text in enumerate(said):
        (tmp_path / "transcripts" / f"{n}.json").write_text(json.dumps({"text": text, "unsure": False}))
        e = entry(n, "2026-01-01", answers=[{"q": "all", "tap": None, "clips": [{"file": str(n), "seconds": 9}]}])
        (tmp_path / "entries" / f"{e['id']}.json").write_text(json.dumps(e))
    d = c.build(date(2026, 1, 1)).iloc[0]
    assert (d.breathing_0_10, d.breathing_source, d.fatigue_0_10) == (7, "spoken", 6)   # labeled updates win, loose numbers do not
    assert not d.medicines_as_usual and not d.isna().day_note
    assert d.isna().needs_check


def test_connect_gives_the_phone_a_write_only_key(tmp_path, monkeypatch):
    pytest.importorskip("segno")
    home, box = tmp_path / "home", tmp_path / "box"
    home.mkdir()
    (home / "private_key.pem").write_text("x")
    monkeypatch.setattr(c, "HOME", home)
    monkeypatch.setattr(c, "SYNCED", ("nowhere",))
    monkeypatch.setattr(c, "dropbox_apps", lambda: [box / "Apps"])
    granted = {"scope": "files.content.write account_info.read"}
    opened, seen = [], []

    def post(url, data, headers=None):
        if "oauth2" in url:
            assert b"code_verifier=" in data and b"secret" not in data
            return {"access_token": "a", "refresh_token": "the-refresh-token", **granted}
        f = box / "Apps" / "checkin" / json.loads(headers["Dropbox-API-Arg"])["path"].strip("/")
        f.parent.mkdir(parents=True, exist_ok=True)
        f.write_bytes(data)

    def ask(q):
        seen.append((home / "scan_with_phone.png").exists())
        return "abcdefghij12345" if "App key" in q else "code"
    monkeypatch.setattr(c, "post", post)
    c.connect(ask=ask, open_file=opened.append, wait=1)
    assert "scope=files.content.write&" in opened[0] and "code_challenge_method=S256" in opened[0]
    assert c.settings()["dropbox_folder"] == str(box / "Apps" / "checkin")
    assert seen[-1] and not (home / "scan_with_phone.png").exists()                      # shown, then deleted
    assert "the-refresh-token" not in (home / "settings.json").read_text()
    granted["scope"] += " files.content.read"
    with pytest.raises(SystemExit, match="not read them"):
        c.connect(ask=ask, open_file=opened.append, wait=1)
