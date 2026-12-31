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


@pytest.mark.parametrize("topic,yes,no", [
    ("tired", ["I was tired.", "Not great, tired all day.", "I've never been so tired.", "I didn't walk because I was tired.", "I wasn't tired this morning but I was exhausted tonight.", "I had no energy."],
     ["I wasn't tired at all.", "I wasn\u2019t really tired today.", "I don't feel weak or tired.", "I never got tired.", "I slept."]),
    ("illness", ["No fever but I had a cough.", "I couldn't stop coughing.", "I can't shake this cold.", "No exercise, I was sick."], ["No cough today.", "No cough, fever, or chills.", "I haven't been sick."]),
    ("stress", ["I'm worried about my breathing."], ["I was not stressed."]),
    ("food_drink", ["I didn't eat much."], ["I walked."]),
])
def test_word_matches(topic, yes, no):
    assert [t for t in yes if not c.mentions(topic, t)] == [] and [t for t in no if c.mentions(topic, t)] == []


@pytest.mark.parametrize("bad", [r"C:\Users\x\My Dropbox\h", r"C:\Users\x\OneDrive\h"])
def test_synced_folders_are_refused(bad):
    with pytest.raises(SystemExit):
        c.check_private(bad)


def entry(n, day, status="complete", answers=(), late=False):
    return {"id": f"00000000-0000-0000-0000-{n:012d}", "rev": 1, "app": 8, "day": day, "status": status, "late": late, "started_at": f"{day}T2{n % 4}:00:00Z", "answers": list(answers)}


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
    full = ["Breathing was a six.", "I slept five hours, a five or six.", "Overall a four.", "I walked twice, twenty minutes each, slowly, and did yoga.", "I took ventolin twice.", "It was smoky and my oxygen was 91, then 95."]
    home(tmp_path, monkeypatch, [
        {**entry(0, "2026-01-01"), **talk("a")},
        entry(2, "2026-01-03", status="too_tired"),
        {**entry(3, "2026-01-04", late=True), **talk("zz")},
        {**entry(0, "2026-01-05"), **talk("b"), "id": "00000000-0000-0000-0000-000000000005"},
    ], {"a": full, "b": ["Two.", "Three.", "Four.", "No.", "Same.", "Nothing."]})
    t = c.build(date(2026, 1, 6)).set_index("day")
    blank = t.isna()
    assert list(t.status) == ["complete", "missing", "too_tired", "complete", "complete", "missing"]
    a = t.loc["2026-01-01"]
    assert (a.breathing_1_10, a.overall_1_10, a.sleep_hours) == (6, 4, 5) and blank.loc["2026-01-01", "sleep_1_10"] and "sleep: 5 or 6?" in a.needs_check
    assert a.medicines_mentioned == "albuterol" and "ventolin twice" in a.medicine_note
    assert (a.exercised, a.exercise, a.exercise_minutes, a.exercise_pace) == (True, "Walk ×2, 40 min, easy + Yoga", 40, "easy")
    assert (a.walk_times, a.walk_minutes, a.run_times, a.yoga_times) == (2, 40, 0, 1) and blank.loc["2026-01-01", ["run_minutes", "yoga_minutes", "walk_min_per_mile"]].all()
    assert (a.oxygen_low, a.oxygen_high) == (91, 95)
    assert a.mentions_air_weather and not a.mentions_stress and "smoky" in a.other_note
    b = t.loc["2026-01-05"]
    assert (b.breathing_1_10, b.sleep_1_10, b.overall_1_10, b.exercised, b.walk_times, b.medicine_note) == (2, 3, 4, False, 0, "Same")
    assert blank.loc["2026-01-05", ["exercise", "exercise_minutes", "oxygen_low", "other_note", "needs_check", "not_answered"]].all()
    assert blank.loc["2026-01-02", ["mentions_stress", "walk_times"]].all()   # no words is blank, not "no"
    assert "not transcribed yet" in t.loc["2026-01-04"].needs_check and t.loc["2026-01-04"].recorded_late
    assert not any(x.startswith("old_") for x in t.columns)
    import duckdb
    assert duckdb.sql(f"SELECT count(*), typeof(any_value(day)) FROM '{(tmp_path / 'days.parquet').as_posix()}'").fetchone() == (6, "DATE")


def test_what_he_saw_is_compared_with_the_recording(tmp_path, monkeypatch):
    walk = {"kind": "walk", "times": 1, "minutes": 30, "pace": None, "mile": None}
    saw = {"breathing": {"ok": True, "show": "4", "value": 4}, "sleep": {"ok": True, "show": "7", "value": 7}, "exercise": {"ok": True, "show": "Walk 30 min", "value": True, "list": [walk]},
           "medicines": {"ok": True, "show": "I took my pills", "value": True, "text": "I took my pills"}, "overall": {"ok": False, "show": "What number?"}, "other": {"ok": True, "show": "Smoky", "value": True, "text": "Smoky"}}
    home(tmp_path, monkeypatch, [{**entry(0, "2026-01-01"), **talk("a", screen=saw)}], {"a": ["Breathing was a five.", "Sleep, a seven.", "I walked 40 minutes.", "I took all my pills."]})
    d = c.build(date(2026, 1, 1)).iloc[0]
    assert (d.breathing_1_10, d.sleep_1_10, d.walk_minutes, d.medicine_note, d.other_note) == (5, 7, 40, "I took all my pills", "Smoky")
    assert "breathing: the phone showed 4, the recording says 5" in d.needs_check and "exercise: the phone showed Walk 30 min, the recording says Walk 40 min" in d.needs_check
    assert "other: only the phone caught this (Smoky)" in d.needs_check and "sleep" not in d.needs_check and "medicines" not in d.needs_check
    assert d.not_answered == "overall"


def test_an_answer_said_again_replaces_the_first(tmp_path, monkeypatch):
    again = {"pieces": [{"text": "Breathing six. Sleep five.", "q": None, "tap": 0}, {"text": "Four.", "q": "breathing", "tap": 1}, {"text": "Overall three.", "q": None, "tap": 0}], "unsure": False}
    home(tmp_path, monkeypatch, [{**entry(0, "2026-01-01"), **talk("a")}], {"a": again})
    d = c.build(date(2026, 1, 1)).iloc[0]
    assert (d.breathing_1_10, d.sleep_1_10, d.overall_1_10) == (4, 5, 3)


def test_scores_from_when_10_was_the_worst_stay_apart(tmp_path, monkeypatch):
    old = {**entry(0, "2026-01-01"), **talk("a"), "app": 7}
    home(tmp_path, monkeypatch, [old, {**entry(1, "2026-01-02"), **talk("b")}], {
        "a": ["Six.", "Eight.", "Same medicines.", "I walked for 30 minutes at a 20 minute pace.", "Ninety four.", "Slept badly.", "It was smoky."], "b": ["Six.", "Eight.", "Seven."]})
    a, b = (r for _, r in c.build().iterrows())
    blank = lambda r, *names: all(r.isna()[n] for n in names)
    assert (a.old_breathing_0_10, a.old_fatigue_0_10, a.old_sleep_trouble) == (6, 8, True) and blank(a, "breathing_1_10", "sleep_1_10", "overall_1_10", "needs_check", "not_answered")
    assert (a.walk_minutes, a.walk_min_per_mile, a.oxygen_low, a.medicine_note) == (30, 20, 94, "Same medicines") and "smoky" in a.other_note.lower()
    assert (b.breathing_1_10, b.sleep_1_10, b.overall_1_10) == (6, 8, 7) and blank(b, "old_breathing_0_10", "old_fatigue_0_10", "old_sleep_trouble")


def test_where_each_answer_was_said(tmp_path, monkeypatch):
    said = {"pieces": [{"text": "Breathing six.", "q": None, "tap": 0, "at": 1.2}, {"text": "I took the new inhaler.", "q": None, "tap": 0, "at": 14.5}], "unsure": False}
    home(tmp_path, monkeypatch, [{**entry(0, "2026-01-01"), **talk("a.m4a")}], {"a.m4a": said})
    c.build(date(2026, 1, 1))
    import duckdb
    assert duckdb.sql(f"SELECT question, files, starts_at FROM '{(tmp_path / 'answers.parquet').as_posix()}'").fetchall() == [("breathing", "a.m4a", 1.2), ("medicines", "a.m4a", 14.5)]


def test_recordings_from_the_first_version_still_work(tmp_path, monkeypatch):
    old = [{"q": "breathing", "tap": 3, "clips": []}, {"q": "fatigue", "tap": None, "clips": [{"file": "a", "seconds": 3}]}, {"q": "medicines", "tap": "as_usual", "clips": []}]
    e = entry(0, "2026-01-01", answers=old)
    del e["app"]
    home(tmp_path, monkeypatch, [e], {"a": {"text": "about a seven", "unsure": False}})
    d = c.build(date(2026, 1, 1)).iloc[0]
    assert (d.old_breathing_0_10, d.old_fatigue_0_10, d.medicine_note) == (3, 7, "Same")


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


def test_only_what_he_did_counts_as_exercise(tmp_path, monkeypatch):
    saw = {"exercise": {"ok": True, "show": "Walk 40 min, 2 miles", "value": True, "list": [{"kind": "walk", "times": 1, "minutes": 40, "pace": None, "mile": 20}]}}        # from a phone that is still on version 8
    home(tmp_path, monkeypatch, [{**entry(n, f"2026-01-0{n + 1}"), **talk(str(n), **({"screen": saw} if n == 2 else {}))} for n in range(3)], {
        "0": ["I ran five miles, and my wife walked for an hour.", "I wasn't tired."], "1": ["I skipped my walk.", "I ran some errands."], "2": ["I walked two miles in forty minutes."]})
    a, b, d = (r for _, r in c.build(date(2026, 1, 3)).iterrows())
    assert (a.exercise, a.run_miles, a.run_times, a.walk_times, a.other_note, a.mentions_tired) == ("Run, 5 miles", 5, 1, 0, "My wife walked for an hour", False)
    assert (b.exercised, b.run_times, b.other_note) == (False, 0, "I ran some errands") and c.build(date(2026, 1, 3)).isna().iloc[1][["exercise", "medicine_note"]].all()
    assert (d.walk_miles, d.walk_minutes, d.walk_min_per_mile) == (2, 40, 20) and "exercise" not in str(d.needs_check)


def test_adding_more_later_the_same_day(tmp_path, monkeypatch):
    home(tmp_path, monkeypatch, [{**entry(n, "2026-01-01"), **talk(str(n))} for n in range(3)], {
        "0": ["Breathing 4. Sleep 6. Took my pills. Walked ten minutes, slow."], "1": ["I forgot, I took an extra pill at 9. Walked another twenty minutes, slow. And I did yoga."], "2": ["Breathing got better, a 7. No exercise."]})
    d = c.build(date(2026, 1, 1)).iloc[0]
    assert (d.breathing_1_10, d.sleep_1_10, d.walk_times, d.walk_minutes, d.yoga_times, d.exercise_pace) == (7, 6, 2, 30, 1, "easy")       # a later "no exercise" does not cancel it
    assert "Took my pills" in d.medicine_note and "extra pill" in d.medicine_note
    assert d.isna().needs_check


def test_pace_is_minutes_per_mile_however_it_was_said(tmp_path, monkeypatch):
    home(tmp_path, monkeypatch, [{**entry(n, f"2026-01-0{d}"), **talk(str(n))} for n, d in ((0, 1), (1, 2), (2, 3), (3, 4), (5, 4))], {
        "0": ["I walked for 30 minutes at 20 minute pace."], "1": ["Half an hour on the treadmill at 3 miles an hour."], "2": ["Walked two miles in 40 minutes, pretty slow."],
        "3": ["Walked 20 minutes at a 20 minute pace."], "5": ["Then I walked 30 minutes at a 15 minute pace."]})
    t = c.build(date(2026, 1, 4))
    assert list(t.walk_minutes) == [30, 30, 40, 50] and list(t.walk_min_per_mile) == [20, 20, 20, 16.7] and list(t.walk_times) == [1, 1, 1, 2]
    assert t.exercise_pace[2] == "easy" and t.isna().exercise_pace[0] and t.isna().needs_check.all()
    c.show()


def test_a_number_that_does_not_fit_the_words_stays_blank(tmp_path, monkeypatch):
    home(tmp_path, monkeypatch, [{**entry(0, "2026-01-01"), **talk("a")}], {"a": ["Breathing was terrible, an eight.", "My energy was a three."]})
    d = c.build().iloc[0]
    assert d.isna().breathing_1_10 and "breathing: 8? 10 is best" in d.needs_check and d.isna().overall_1_10 and "energy was a 3" in d.other_note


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
    assert c.whisper()("x", marks)["pieces"] == [{"text": "1-6", "q": None, "tap": 0, "at": 1.0}, {"text": "9-12", "q": "breathing", "tap": 1, "at": 9.0}]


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
