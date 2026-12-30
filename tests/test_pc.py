"""Rules and tables, on made-up entries. Run: python -m pytest -q"""
import json
import sys
from datetime import date
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parent.parent / "pc"))
import checkin as c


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


def home(tmp_path, monkeypatch, entries, words):
    monkeypatch.setattr(c, "HOME", tmp_path)
    for d in ("entries", "transcripts", "audio"):
        (tmp_path / d).mkdir()
    (tmp_path / "medicines.txt").write_text("albuterol = ventolin\n")
    for name, t in words.items():
        t = t if isinstance(t, dict) else {"pieces": [{"text": x, "q": None, "tap": 0} for x in t], "unsure": False}
        (tmp_path / "transcripts" / f"{name}.json").write_text(json.dumps(t))
    for e in entries:
        (tmp_path / "entries" / f"{e['id']}.json").write_text(json.dumps(e))


def talk(*files, **more):
    return {"answers": [{"q": "all", "tap": None, "clips": [{"file": f, "seconds": 9} for f in files]}], **more}


def test_days_table(tmp_path, monkeypatch):
    full = ["Breathing was a six.", "Tired, a five or six.", "I took ventolin twice.", "Walked twenty minutes, slowly.", "Oxygen was 91, then 95.", "Slept badly, five hours.", "It was smoky."]
    home(tmp_path, monkeypatch, [
        {**entry(0, "2026-01-01"), **talk("a")},
        entry(2, "2026-01-03", status="too_tired"),
        {**entry(3, "2026-01-04", late=True), **talk("zz")},
        {**entry(0, "2026-01-05"), **talk("b"), "id": "00000000-0000-0000-0000-000000000005"},
    ], {"a": full, "b": ["Two.", "Three.", "Same.", "No.", "Didn't check.", "Slept fine.", "Nothing."]})
    t = c.build(date(2026, 1, 6)).set_index("day")
    blank = t.isna()
    assert list(t.status) == ["complete", "missing", "too_tired", "complete", "complete", "missing"]
    a = t.loc["2026-01-01"]
    assert a.breathing_0_10 == 6 and blank.loc["2026-01-01", "fatigue_0_10"] and "fatigue: 5 or 6?" in a.needs_check
    assert not a.medicines_as_usual and a.medicines_mentioned == "albuterol" and "ventolin" in a.medicine_note.lower()
    assert (a.exercised, a.exercise_minutes, a.exercise_pace) == (True, 20, "easy")
    assert (a.oxygen_checked, a.oxygen_low, a.oxygen_high) == (True, 91, 95)
    assert (a.sleep_trouble, a.sleep_hours) == (True, 5)
    assert a.mentions_air_weather and not a.mentions_stress and "smoky" in a.other_note
    b = t.loc["2026-01-05"]
    assert (b.breathing_0_10, b.fatigue_0_10, b.medicines_as_usual, b.exercised, b.oxygen_checked, b.sleep_trouble) == (2, 3, True, False, False, False)
    assert blank.loc["2026-01-05", ["exercise_minutes", "exercise_min_per_mile", "oxygen_low", "other_note", "needs_check", "not_answered"]].all()
    assert blank.loc["2026-01-02", "mentions_stress"]                        # no words is blank, not "no"
    assert "not transcribed yet" in t.loc["2026-01-04"].needs_check and t.loc["2026-01-04"].recorded_late
    import duckdb
    assert duckdb.sql(f"SELECT count(*), typeof(any_value(day)) FROM '{(tmp_path / 'days.parquet').as_posix()}'").fetchone() == (6, "DATE")


def test_what_he_saw_is_compared_with_the_recording(tmp_path, monkeypatch):
    saw = {"breathing": {"ok": True, "show": "4", "value": 4}, "fatigue": {"ok": True, "show": "7", "value": 7}, "oxygen": {"ok": True, "show": "95%", "checked": True, "low": 95, "high": 95},
           "sleep": {"ok": False, "show": "Any trouble?"}}
    home(tmp_path, monkeypatch, [{**entry(0, "2026-01-01"), **talk("a", screen=saw)}], {"a": ["Breathing was a five.", "Tired, a seven."]})
    d = c.build(date(2026, 1, 1)).iloc[0]
    assert (d.breathing_0_10, d.fatigue_0_10, d.oxygen_low) == (5, 7, 95)
    assert "breathing: the phone showed 4, the recording says 5" in d.needs_check and "oxygen: only the phone caught this (95%)" in d.needs_check and "fatigue" not in d.needs_check
    assert d.not_answered == "medicines; exercise; sleep; other"


def test_an_answer_said_again_replaces_the_first(tmp_path, monkeypatch):
    again = {"pieces": [{"text": "Breathing six. Tired five.", "q": None, "tap": 0}, {"text": "Four.", "q": "breathing", "tap": 1}, {"text": "Same medicines.", "q": None, "tap": 0}], "unsure": False}
    home(tmp_path, monkeypatch, [{**entry(0, "2026-01-01"), **talk("a")}], {"a": again})
    d = c.build(date(2026, 1, 1)).iloc[0]
    assert (d.breathing_0_10, d.fatigue_0_10, d.medicines_as_usual) == (4, 5, True)


def test_recordings_from_the_first_version_still_work(tmp_path, monkeypatch):
    old = [{"q": "breathing", "tap": 3, "clips": []}, {"q": "fatigue", "tap": None, "clips": [{"file": "a", "seconds": 3}]}, {"q": "medicines", "tap": "as_usual", "clips": []}]
    home(tmp_path, monkeypatch, [entry(0, "2026-01-01", answers=old)], {"a": {"text": "about a seven", "unsure": False}})
    d = c.build(date(2026, 1, 1)).iloc[0]
    assert (d.breathing_0_10, d.fatigue_0_10, d.medicines_as_usual) == (3, 7, True)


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
    home(tmp_path, monkeypatch, [{**entry(n, "2026-01-01"), **talk(str(n))} for n in range(3)], {
        "0": ["Breathing 4. Tired 6. Same meds. Walked ten minutes, slow."], "1": ["I forgot, I took an extra pill at 9. Walked another twenty minutes, slow."], "2": ["Breathing got worse, a 7. No other medicine changes."]})
    d = c.build(date(2026, 1, 1)).iloc[0]
    assert (d.breathing_0_10, d.fatigue_0_10, d.exercise_minutes, d.exercise_pace) == (7, 6, 30, "easy")
    assert not d.medicines_as_usual and "extra pill" in d.medicine_note            # a later "no changes" does not cancel it
    assert d.isna().needs_check


def test_pace_is_minutes_per_mile_however_it_was_said(tmp_path, monkeypatch):
    home(tmp_path, monkeypatch, [{**entry(n, f"2026-01-0{d}"), **talk(str(n))} for n, d in ((0, 1), (1, 2), (2, 3), (3, 4), (5, 4))], {
        "0": ["I walked for 30 minutes at 20 minute pace."], "1": ["Half an hour on the treadmill at 3 miles an hour."], "2": ["Two miles in 40 minutes, pretty slow."],
        "3": ["Walked 20 minutes at a 20 minute pace."], "5": ["Then I walked 30 minutes at a 15 minute pace."]})
    t = c.build(date(2026, 1, 4))
    assert list(t.exercise_minutes) == [30, 30, 40, 50] and list(t.exercise_min_per_mile) == [20, 20, 20, 16.7]
    assert t.exercise_pace[2] == "easy" and t.isna().exercise_pace[0] and t.isna().needs_check.all()
    c.show()


def test_energy_is_turned_around_and_kept_as_said(tmp_path, monkeypatch):
    home(tmp_path, monkeypatch, [{**entry(0, "2026-01-01"), **talk("a")}, {**entry(1, "2026-01-02"), **talk("b")}], {"a": ["Breathing 4.", "My energy was a three."], "b": ["Breathing was good, an eight.", "Fatigue 6."]})
    a, b = (r for _, r in c.build().iterrows())
    assert (a.fatigue_0_10, a.energy_0_10) == (7, 3)
    assert b.fatigue_0_10 == 6 and b.energy_0_10 != b.energy_0_10 and b.breathing_0_10 != b.breathing_0_10 and "breathing: 8? 10 is worst" in b.needs_check      # blank, and flagged


def test_tapped_parts_are_transcribed_separately(tmp_path, monkeypatch):
    e = {**entry(0, "2026-01-01"), **talk("a")}
    e["answers"][0]["clips"][0]["marks"] = [{"at": 5.0, "q": "breathing", "tap": 1}]
    home(tmp_path, monkeypatch, [e], {})
    seen = []
    assert c.transcribe(lambda path, marks: seen.append((path.name, marks)) or {"pieces": [], "unsure": False}) == 1
    assert seen == [("a", [{"at": 5.0, "q": "breathing", "tap": 1}])] and c.transcribe(None) == 0


def test_the_phones_own_voice_is_not_transcribed(monkeypatch):
    import types
    import numpy as np
    word = lambda x: types.SimpleNamespace(word=f" {int(x[0])}-{int(x[-1]) + 1}", start=0.0, end=0.5)              # "hears" which seconds it was given
    model = types.SimpleNamespace(transcribe=lambda x, **k: ([types.SimpleNamespace(words=[word(x)], avg_logprob=0, no_speech_prob=0)], None))
    monkeypatch.setitem(sys.modules, "faster_whisper", types.SimpleNamespace(WhisperModel=lambda *a, **k: model))
    monkeypatch.setattr(c, "read_medicines", dict)
    monkeypatch.setattr(c, "read_audio", lambda path: np.arange(20 * 16000) // 16000)
    marks = [{"at": 0.0, "q": "phone", "tap": 0}, {"at": 1.0, "q": None, "tap": 0}, {"at": 6.0, "q": "phone", "tap": 0}, {"at": 9.0, "q": "breathing", "tap": 1}, {"at": 12.0, "q": "phone", "tap": 0}]
    assert c.whisper()("x", marks)["pieces"] == [{"text": "1-6", "q": None, "tap": 0}, {"text": "9-12", "q": "breathing", "tap": 1}]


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
