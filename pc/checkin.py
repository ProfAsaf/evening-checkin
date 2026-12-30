"""Evening check-in: the private half, run on the receiver's PC.

    python pc/checkin.py setup     once: make the key pair and the private folder
    python pc/checkin.py model     once: download the speech model (the only step that uses the internet)
    python pc/checkin.py run       unlock new files in the inbox, transcribe them, rebuild the tables
    python pc/checkin.py show      print the most recent days

Everything personal lives in one folder outside Dropbox (default: <your user folder>/HealthCheckin):
    private_key.pem   opens the recordings. Lose it and unopened recordings are gone. Keep a backup.
    inbox/            put the files you are sent here
    entries/ audio/ transcripts/
    days.parquet      one row per day      answers.parquet   one row per answer, with the words used
    medicines.txt     one medicine per line: name = other name, brand name
"""
import argparse
import base64
import getpass
import json
import os
import re
import sys
import time
from datetime import date, timedelta
from difflib import SequenceMatcher
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
HOME = Path(os.environ.get("CHECKIN_HOME") or Path.home() / "HealthCheckin")
MODEL = "large-v3-turbo"
SYNCED = ("dropbox", "onedrive", "google drive", "icloud")
EXT = {"audio/mp4": "m4a", "audio/webm": "webm", "audio/ogg": "ogg", "audio/aac": "aac"}


# ---------- setup ----------
def check_private(folder):
    hit = next((p for p in Path(folder).resolve().parts if any(s in p.lower() for s in SYNCED)), None)
    if hit:
        sys.exit(f"Stopped: {folder} is inside '{hit}', which copies files to the cloud. Set CHECKIN_HOME to a folder that is not synced.")


def setup(passphrase=None, config=REPO / "config.js"):
    from cryptography.hazmat.primitives import serialization as ser
    from cryptography.hazmat.primitives.asymmetric import rsa
    check_private(HOME)
    pem = HOME / "private_key.pem"
    if pem.exists():
        sys.exit(f"A key already exists at {pem}. Replacing it would make earlier recordings unreadable, so nothing was changed.")
    if passphrase is None:
        passphrase = getpass.getpass("Choose a passphrase for the key (nothing shows as you type; press Enter for none): ")
        if passphrase and getpass.getpass("Type it again: ") != passphrase:
            sys.exit("The two did not match. Nothing was changed.")
    for d in ("inbox", "entries", "audio", "transcripts"):
        (HOME / d).mkdir(parents=True, exist_ok=True)
    key = rsa.generate_private_key(public_exponent=65537, key_size=3072)
    enc = ser.BestAvailableEncryption(passphrase.encode()) if passphrase else ser.NoEncryption()
    with open(pem, "xb") as f:
        f.write(key.private_bytes(ser.Encoding.PEM, ser.PrivateFormat.PKCS8, enc))
    pub = base64.b64encode(key.public_key().public_bytes(ser.Encoding.DER, ser.PublicFormat.SubjectPublicKeyInfo)).decode()
    text = Path(config).read_text(encoding="utf-8")
    Path(config).write_text(re.sub(r'CHECKIN_PUBLIC_KEY = "[^"]*"', f'CHECKIN_PUBLIC_KEY = "{pub}"', text), encoding="utf-8", newline="\n")
    meds = HOME / "medicines.txt"
    if not meds.exists():
        meds.write_text((REPO / "pc" / "medicines.example.txt").read_text(encoding="utf-8"), encoding="utf-8")
    print(f"Done.\n  Private folder: {HOME}\n  Public key written to: {config}\nBack up {pem} somewhere safe, such as a password manager. List their medicines in {meds}.")


def load_key():
    from cryptography.hazmat.primitives.serialization import load_pem_private_key
    pem = HOME / "private_key.pem"
    if not pem.exists():
        sys.exit("No key yet. Run: python pc/checkin.py setup")
    raw = pem.read_bytes()
    try:
        return load_pem_private_key(raw, None)
    except TypeError:
        try:
            return load_pem_private_key(raw, (os.environ.get("CHECKIN_PASSPHRASE") or getpass.getpass("Key passphrase: ")).encode())
        except ValueError:
            sys.exit("That passphrase did not open the key.")


# ---------- unlock ----------
def unlock(item, key):
    from cryptography.hazmat.primitives import hashes
    from cryptography.hazmat.primitives.asymmetric import padding
    from cryptography.hazmat.primitives.ciphers.aead import AESGCM
    b = {k: base64.b64decode(item[k]) for k in ("wk", "iv", "ct")}
    aes = key.decrypt(b["wk"], padding.OAEP(padding.MGF1(hashes.SHA256()), hashes.SHA256(), None))
    e = json.loads(AESGCM(aes).decrypt(b["iv"], b["ct"], f"checkin-v1|{item['id']}".encode()))
    if e["id"] != item["id"] or not re.fullmatch(r"[0-9a-f-]{36}", e["id"]):
        raise ValueError("entry id does not match")
    date.fromisoformat(e["day"])
    return e


def ingest(key):
    """Unlock every file in the inbox. Returns (new or updated entries, problems)."""
    new, problems = 0, []
    for f in sorted((HOME / "inbox").iterdir()):
        if not f.is_file():
            continue
        try:
            data = json.loads(f.read_text(encoding="utf-8-sig"))
            assert data["format"] == "evening-checkin"
            items = data["entries"]
        except Exception:
            problems.append(f"{f.name}: not a check-in file")
            continue
        for item in items:
            try:
                e = unlock(item, key)
            except Exception:
                problems.append(f"{f.name}: one check-in could not be unlocked (made with a different key, or damaged)")
                continue
            path = HOME / "entries" / f"{e['id']}.json"
            if path.exists() and json.loads(path.read_text(encoding="utf-8"))["rev"] >= e["rev"]:
                continue                                    # the same check-in, sent again
            for a in e["answers"]:
                for n, c in enumerate(a.get("clips", [])):
                    ext = EXT.get(c["mime"].split(";")[0], "bin")
                    c["file"] = f"{e['day']}_{e['id'][:8]}_{re.sub(r'[^a-z]', '', a['q'])}_{n + 1}.{ext}"
                    (HOME / "audio" / c["file"]).write_bytes(base64.b64decode(c.pop("audio")))
                    (HOME / "transcripts" / f"{c['file']}.json").unlink(missing_ok=True)
            path.write_text(json.dumps(e, indent=1), encoding="utf-8")
            new += 1
    return new, problems


# ---------- transcribe ----------
def read_medicines():
    f = HOME / "medicines.txt"
    meds = {}
    for line in f.read_text(encoding="utf-8").splitlines() if f.exists() else []:
        line = line.split("#")[0].strip()
        if line:
            name, _, other = line.partition("=")
            meds[name.strip().lower()] = [name.strip().lower()] + [o.strip().lower() for o in other.split(",") if o.strip()]
    return meds


def read_audio(path):
    """Any recording as 16 kHz mono samples. (faster-whisper 1.2's own reader breaks with PyAV 19.)"""
    import av
    import numpy as np
    out = []
    with av.open(str(path)) as box:
        to16k = av.AudioResampler(format="s16", layout="mono", rate=16000)
        for frame in box.decode(audio=0):
            out += [f.to_ndarray().reshape(-1) for f in to16k.resample(frame)]
        out += [f.to_ndarray().reshape(-1) for f in to16k.resample(None)]
    return np.concatenate(out).astype(np.float32) / 32768 if out else np.zeros(0, np.float32)


def whisper():
    """The speech model, from this PC's own copy. local_files_only means it cannot go online."""
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        return None
    try:
        model = WhisperModel(MODEL, device="cpu", compute_type="int8", local_files_only=True)
    except Exception:
        return None
    meds = sorted({n for names in read_medicines().values() for n in names})
    prompt = f"A spoken health diary. Medicines: {', '.join(meds)}." if meds else None

    def go(path):
        audio = read_audio(path)
        if len(audio) < 1600:                               # under a tenth of a second
            return {"text": "", "unsure": False}
        segs, _ = model.transcribe(audio, language="en", initial_prompt=prompt, vad_filter=True, condition_on_previous_text=False)
        segs = list(segs)
        return {"text": " ".join(s.text.strip() for s in segs),
                "unsure": any(s.avg_logprob < -0.9 or s.no_speech_prob > 0.6 for s in segs)}
    return go


def transcribe(go):
    todo = [p for p in sorted((HOME / "audio").iterdir()) if not (HOME / "transcripts" / f"{p.name}.json").exists()]
    for n, p in enumerate(todo, 1):
        print(f"  transcribing {n} of {len(todo)}", flush=True)
        (HOME / "transcripts" / f"{p.name}.json").write_text(json.dumps(go(p)), encoding="utf-8")
    return len(todo)


# ---------- words to columns: plain rules, no AI, nothing guessed ----------
NUM = {w: i for i, w in enumerate("zero one two three four five six seven eight nine ten".split())}


def parse_score(text):
    """'about a seven' -> (7.0, None). Anything unclear -> (None, reason), for a person to settle."""
    t = re.sub(r"(?:out\s+of|/)\s*(?:10|ten)\b", " ", (text or "").lower())
    t = re.sub(r"\band a half\b|\bpoint five\b", " .5 ", t)
    found = []
    for m in re.finditer(r"\b(\d+(?:\.\d+)?|" + "|".join(NUM) + r")\b(\s+\.5)?", t):
        w = m.group(1)
        if w == "one" and len(t.split()) > 3 and not re.search(r"\b(?:a|was|is|say|it's|about|maybe)\s+one\b", t):
            continue                                        # "that was a bad one" is not a score
        found.append((NUM[w] if w in NUM else float(w)) + (0.5 if m.group(2) else 0))
    vals = sorted(set(found))
    if not vals:
        return None, "no number heard"
    if len(vals) > 1:
        return None, "more than one number"
    return (float(vals[0]), None) if vals[0] <= 10 else (None, "number above 10")


def find_medicines(text, meds):
    """(certain, guesses). A guess is a near-miss spelling, such as 'albuteral'. Mentioned does not mean taken."""
    words = re.findall(r"[a-z0-9-]+", (text or "").lower())
    sure, guess = [], []
    for name, names in meds.items():
        best = 0
        for alias in names:
            k = len(alias.split())
            for i in range(len(words) - k + 1):
                got = " ".join(words[i:i + k])
                best = max(best, 1 if got == alias else SequenceMatcher(None, got, alias).ratio() if len(alias) >= 6 else 0)
        if best == 1:
            sure.append(name)
        elif best >= 0.8:
            guess.append(name)
    return sure, guess


TOPICS = {
    "sleep": r"sle(?:ep|pt)\w*|insomnia|nap(?:ped|s)?|woke|awake|bedtime",
    "activity": r"walk\w*|exercis\w*|stairs|gym|ran|running|workout|climb\w*|errands|clean(?:ed|ing)|travel\w*|flight|drove",
    "illness": r"sick|ill|cold|flu|fever|cough\w*|infection|covid|sore throat|congest\w*|headache|nause\w*",
    "stress": r"stress\w*|anxi\w*|worr\w*|upset|panic\w*|argu\w*|overwhelm\w*",
    "food_drink": r"ate|eat\w*|meal|dinner|lunch|breakfast|alcohol|wine|beer|drinks?|drank|coffee|caffeine",
    "air_weather": r"smok[ey]\w*|pollen|dust\w*|humid\w*|hot|heat|weather|air quality|allerg\w*|mold|perfume",
}


# ---------- tables ----------
def build(today=None):
    import duckdb
    import pandas as pd
    meds = read_medicines()
    entries = sorted((json.loads(p.read_text(encoding="utf-8")) for p in (HOME / "entries").glob("*.json")), key=lambda e: e["started_at"])
    if not entries:
        return None
    answers, days = [], {}
    for e in entries:
        d = days.setdefault(e["day"], {"day": e["day"], "status": "too_tired", "n_checkins": 0, "check": []})
        d["n_checkins"] += 1
        d["recorded_late"] = d.get("recorded_late", False) or e["late"]
        d["recorded_at"] = e["started_at"]
        rank = ["too_tired", "partial", "complete"]
        d["status"] = max(d["status"], e["status"], key=rank.index)
        d["said_too_tired"] = d.get("said_too_tired", False) or e["status"] == "too_tired"
        for a in e["answers"]:
            text, unsure, waiting = [], False, False
            for c in a.get("clips", []):
                t = HOME / "transcripts" / f"{c['file']}.json"
                if not t.exists():
                    waiting = True
                    continue
                t = json.loads(t.read_text(encoding="utf-8"))
                text.append(t["text"])
                unsure |= t["unsure"]
            text = " ".join(x for x in text if x).strip()
            q, tap = a["q"], a["tap"]
            answers.append({"day": e["day"], "entry_id": e["id"], "question": q, "tapped": None if tap is None else str(tap), "words": text or None,
                            "unsure": unsure, "not_transcribed": waiting, "seconds": sum(c["seconds"] for c in a.get("clips", [])),
                            "files": "; ".join(c["file"] for c in a.get("clips", []))})
            if waiting and tap is None:
                d["check"].append(f"{q}: not transcribed yet")
            if q in ("breathing", "fatigue"):
                if tap is not None:
                    score, why, src = float(tap), None, "tapped"
                elif waiting:
                    continue
                else:
                    (score, why), src = parse_score(text), "spoken"
                if score is not None:
                    d[f"{q}_0_10"], d[f"{q}_source"] = score, src       # a later check-in the same day wins
                    if unsure and src == "spoken":
                        d["check"].append(f"{q}: number was hard to hear")
                else:
                    d["check"].append(f"{q}: {why}")
                continue
            if tap is not None:
                d["medicines_as_usual" if q == "medicines" else "nothing_to_add"] = True
            if tap is None and text:
                if q == "medicines":
                    d["medicines_as_usual"] = False
                note = "medicine_note" if q == "medicines" else "day_note"
                d[note] = " / ".join(x for x in (d.get(note), text) if x)
                if unsure:
                    d["check"].append(f"{q}: parts were hard to hear")
    rows = []
    first, last = date.fromisoformat(min(days)), max(date.fromisoformat(max(days)), today or date.min)
    for n in range((last - first).days + 1):
        k = (first + timedelta(n)).isoformat()
        d = days.get(k, {"day": k, "status": "missing", "n_checkins": 0, "check": []})   # a skipped day is data too
        words = " ".join(x for x in (d.get("medicine_note"), d.get("day_note")) if x)
        sure, guess = find_medicines(words, meds)
        r = {c: d.get(c) for c in ("day", "status", "breathing_0_10", "breathing_source", "fatigue_0_10", "fatigue_source", "medicines_as_usual", "medicine_note")}
        r |= {"medicines_mentioned": "; ".join(sure) or None, "medicines_maybe": "; ".join(guess) or None, "day_note": d.get("day_note"), "nothing_to_add": d.get("nothing_to_add")}
        for t, rx in TOPICS.items():                        # blank = no words to search, which is not the same as "no"
            r[f"mentions_{t}"] = bool(re.search(rf"\b(?:{rx})\b", words, re.I)) if words else None
        r |= {"said_too_tired": d.get("said_too_tired"), "recorded_late": d.get("recorded_late"), "recorded_at": d.get("recorded_at"), "n_checkins": d["n_checkins"],
              "needs_check": "; ".join(d["check"]) or None}
        rows.append(r)
    con = duckdb.connect()
    day_df, ans_df = pd.DataFrame(rows), pd.DataFrame(answers, columns=["day", "entry_id", "question", "tapped", "words", "unsure", "not_transcribed", "seconds", "files"])
    for c in day_df.columns:
        if c.startswith("mentions_") or c in ("medicines_as_usual", "nothing_to_add", "said_too_tired", "recorded_late"):
            day_df[c] = day_df[c].astype("boolean")
        elif c.endswith("_0_10"):
            day_df[c] = day_df[c].astype("float64")
        elif c != "n_checkins":
            day_df[c] = day_df[c].astype("string")
    for c in ("tapped", "words"):
        ans_df[c] = ans_df[c].astype("string")
    for df, name in ((day_df, "days"), (ans_df, "answers")):
        con.register("t", df)
        out = str(HOME / f"{name}.parquet").replace("'", "''")
        con.execute(f"COPY (SELECT * REPLACE (CAST(day AS DATE) AS day) FROM t ORDER BY day) TO '{out}' (FORMAT parquet)")
        con.unregister("t")
    return day_df


def show(n=14):
    import duckdb
    f = HOME / "days.parquet"
    if not f.exists():
        sys.exit("No table yet. Run: python pc/checkin.py run")
    path = str(f).replace("'", "''")
    duckdb.sql(f"SELECT day, status, breathing_0_10 AS breathing, fatigue_0_10 AS fatigue, medicines_as_usual AS usual_meds, medicines_mentioned, day_note, needs_check "
               f"FROM '{path}' ORDER BY day DESC LIMIT {int(n)}").show(max_width=200)


def run(go=None, today=None):
    check_private(HOME)
    new, problems = ingest(load_key())
    print(f"{new} new or updated check-in(s).")
    go = go or whisper()
    waiting = [p for p in (HOME / "audio").iterdir() if not (HOME / "transcripts" / f"{p.name}.json").exists()]
    if go:
        transcribe(go)
    elif waiting:
        problems.append(f"{len(waiting)} recording(s) not transcribed: the speech model is not installed. Run: python pc/checkin.py model")
    build(today or date.today() - timedelta(1))
    for p in problems:
        print("  !", p)
    print(f"Tables are in {HOME}")
    return problems


def get_model():
    try:
        from faster_whisper import WhisperModel
    except ImportError:
        sys.exit("First run: python -m pip install -r pc/requirements.txt")
    from faster_whisper.utils import download_model
    print("Downloading the speech model (about 1.6 GB)...", flush=True)
    for wait in (3, 5, 10, 20, 30, 0):                      # a dropped connection is common; finished files are kept between tries
        try:
            download_model(MODEL)
            break
        except Exception as e:
            why = str(e.__cause__ or e).splitlines()[0]
            if not wait:
                sys.exit(f"The download kept failing: {why}\nTry again later or on another network. It picks up where it stopped.")
            print(f"  connection dropped ({why}); trying again in {wait} seconds", flush=True)
            time.sleep(wait)
    WhisperModel(MODEL, device="cpu", compute_type="int8", local_files_only=True)
    print("The speech model is on this PC. From now on, transcribing works offline.")


if __name__ == "__main__":
    ap = argparse.ArgumentParser(description=__doc__, formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("command", choices=["setup", "model", "run", "show"])
    {"setup": setup, "model": get_model, "run": run, "show": show}[ap.parse_args().command]()
