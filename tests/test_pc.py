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
