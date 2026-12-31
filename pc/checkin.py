"""Evening check-in: the private half, run on the receiver's PC.

    python pc/checkin.py setup     once: make the key pair and the private folder
    python pc/checkin.py model     once: download the speech model (the only step that uses the internet)
    python pc/checkin.py connect   once: set up automatic sending from the phone, through a Dropbox folder
    python pc/checkin.py run       unlock new check-ins, transcribe them, rebuild the tables
    python pc/checkin.py show      print the most recent days

Everything personal lives in one folder outside Dropbox (default: <your user folder>/HealthCheckin):
    private_key.pem   opens the recordings. Lose it and unopened recordings are gone. Keep a backup.
    inbox/            files sent by hand go here (automatic ones are read from the Dropbox folder)
    entries/ audio/ transcripts/
    days.parquet      one row per day      answers.parquet   one row per answer: the words, what the phone showed,
                                                          and the recording and second where it was said
    medicines.txt     one medicine per line: name = other name, brand name
"""
import argparse
import base64
import getpass
import json
import os
import re
import shutil
import subprocess
import sys
import time
from datetime import date, timedelta
from difflib import SequenceMatcher
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
HOME = Path(os.environ.get("CHECKIN_HOME") or Path.home() / "HealthCheckin")
MODEL = "large-v3-turbo"
PAGE = "https://profasaf.github.io/evening-checkin/"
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


# ---------- automatic sending ----------
def post(url, data, headers=None):
    import urllib.request
    import urllib.error
    try:
        with urllib.request.urlopen(urllib.request.Request(url, data=data, headers=headers or {}), timeout=30) as r:
            return json.loads(r.read())
    except urllib.error.HTTPError as e:
        sys.exit(f"Dropbox said no ({e.code}): {e.read().decode(errors='replace')[:300]}")


def settings():
    f = HOME / "settings.json"
    return json.loads(f.read_text(encoding="utf-8")) if f.exists() else {}


def dropbox_apps():
    """The Apps folder of each Dropbox on this PC, whether or not it exists yet."""
    info = Path(os.environ.get("LOCALAPPDATA", "")) / "Dropbox" / "info.json"
    return [Path(v["path"]) / "Apps" for v in json.loads(info.read_text(encoding="utf-8")).values()] if info.exists() else []


def connect(ask=input, open_file=None, wait=60):
    """Get a key that can add files to one Dropbox folder, but not read them, and hand it to the phone as a QR code."""
    import hashlib
    import secrets
    import urllib.parse
    import webbrowser
    import segno
    check_private(HOME)
    if not (HOME / "private_key.pem").exists():
        sys.exit("First run: python pc/checkin.py setup")
    app = ask("App key of your Dropbox app (from its Settings page): ").strip()
    if not re.fullmatch(r"[a-z0-9]{10,20}", app):
        sys.exit("That does not look like an app key: it is about 15 small letters and digits. (Not the app secret.)")
    verifier = secrets.token_urlsafe(48)
    challenge = base64.urlsafe_b64encode(hashlib.sha256(verifier.encode()).digest()).decode().rstrip("=")
    url = "https://www.dropbox.com/oauth2/authorize?" + urllib.parse.urlencode({
        "client_id": app, "response_type": "code", "token_access_type": "offline", "scope": "files.content.write",
        "code_challenge": challenge, "code_challenge_method": "S256"})
    (open_file or webbrowser.open)(url)
    print(f"A Dropbox page is opening. Allow the app, then copy the code it shows.\n  (If nothing opened: {url})")
    got = post("https://api.dropboxapi.com/oauth2/token", urllib.parse.urlencode({
        "grant_type": "authorization_code", "code": ask("Code from Dropbox: ").strip(), "code_verifier": verifier, "client_id": app}).encode())
    scopes = set(got.get("scope", "").split())
    if "files.content.write" not in scopes or "files.content.read" in scopes:
        sys.exit(f"Stopped: the phone should be able to add files and not read them, but Dropbox granted: {', '.join(sorted(scopes)) or 'nothing'}.\n"
                 "In the app's Permissions tab, tick files.content.write, press Submit, then run this again.")
    empty = json.dumps({"format": "evening-checkin", "v": 1, "entries": []}).encode()
    name = f"connected-{secrets.token_hex(4)}.txt"
    post("https://content.dropboxapi.com/2/files/upload", empty, {
        "Authorization": "Bearer " + got["access_token"], "Content-Type": "application/octet-stream",
        "Dropbox-API-Arg": json.dumps({"path": "/" + name, "mode": "overwrite", "mute": True})})
    print("Dropbox works. Waiting for the new folder to appear on this PC...", flush=True)
    folder = None
    for _ in range(max(1, wait)):
        if any((a.parent / name).exists() for a in dropbox_apps()):
            sys.exit("Stopped: this app can reach your whole Dropbox. Make a new one and choose 'App folder', then run this again.")
        folder = next((p.parent for a in dropbox_apps() if a.exists() for p in a.glob(f"*/{name}")), None)
        if folder:
            break
        time.sleep(1)
    if not folder:
        folder = Path(ask("It has not appeared yet. Paste the folder's path, usually Dropbox\\Apps\\<app name>: ").strip().strip('"'))
        if not folder.is_dir():
            sys.exit("That folder does not exist. Nothing was changed.")
    (HOME / "settings.json").write_text(json.dumps({**settings(), "dropbox_folder": str(folder)}, indent=1), encoding="utf-8")
    code = base64.urlsafe_b64encode(json.dumps({"k": app, "r": got["refresh_token"]}, separators=(",", ":")).encode()).decode().rstrip("=")
    png = HOME / "scan_with_phone.png"
    try:
        segno.make(f"{PAGE}#connect={code}", error="m").save(str(png), scale=8, border=4)
        (open_file or os.startfile)(str(png))
        ask(f"Check-ins will arrive in {folder}\nPoint the iPhone's camera at the picture that opened, and tap the link. When the phone says Connected, press Enter here: ")
    finally:
        png.unlink(missing_ok=True)                         # the picture is a key to the folder, so it does not stay around
    print("Done. The picture has been deleted.")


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
    """Unlock every new file in the inbox and the Dropbox folder. Returns (new or updated entries, problems)."""
    new, problems, files = 0, [], list((HOME / "inbox").iterdir())
    auto = settings().get("dropbox_folder")
    if auto and Path(auto).is_dir():
        files += Path(auto).glob("*.txt")
    elif auto:
        problems.append(f"the Dropbox folder is missing: {auto}")
    have = {p.stem: json.loads(p.read_text(encoding="utf-8"))["rev"] for p in (HOME / "entries").glob("*.json")}
    for f in sorted(files):
        if not f.is_file():
            continue
        known = re.fullmatch(r"([0-9a-f-]{36})-(\d+)", f.stem)
        if known and have.get(known[1], -1) >= int(known[2]):
            continue                                        # unlocked before; no need to open it again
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

    def hear(audio):
        """[[phrase, second it starts]], unsure. A pause ends a phrase, as it does on the phone."""
        if len(audio) < 1600:                               # under a tenth of a second
            return [], False
        segs, _ = model.transcribe(audio, language="en", initial_prompt=prompt, vad_filter=True, condition_on_previous_text=False, word_timestamps=True)
        segs, out, end = list(segs), [], None
        for w in (w for s in segs for w in s.words):
            if end is None or w.start - end > 0.6:
                out.append(["", w.start])
            out[-1][0] += w.word
            end = w.end
        return [(x.strip(), at) for x, at in out if x.strip()], any(s.avg_logprob < -0.9 or s.no_speech_prob > 0.6 for s in segs)

    def go(path, marks=()):
        audio, pieces, unsure = read_audio(path), [], False
        for here, after in zip([{"at": 0, "q": None, "tap": 0}, *marks], [*marks, None]):
            if here["q"] == "phone":                        # the page was talking, not the person
                continue
            phrases, bad = hear(audio[int(here["at"] * 16000):int(after["at"] * 16000) if after else None])
            pieces += [{"text": x, "q": here["q"], "tap": here["tap"], "at": round(here["at"] + at, 1)} for x, at in phrases]
            unsure |= bad
        return {"pieces": pieces, "unsure": unsure}
    return go


def recordings():
    """(file name, where answers were tapped) for every recording."""
    for p in sorted((HOME / "entries").glob("*.json")):
        for a in json.loads(p.read_text(encoding="utf-8"))["answers"]:
            for c in a.get("clips", []):
                yield c["file"], c.get("marks", [])


def transcribe(go):
    todo = [(f, m) for f, m in recordings() if not (HOME / "transcripts" / f"{f}.json").exists()]
    for n, (f, marks) in enumerate(todo, 1):
        print(f"  transcribing {n} of {len(todo)}", flush=True)
        (HOME / "transcripts" / f"{f}.json").write_text(json.dumps(go(HOME / "audio" / f, marks)), encoding="utf-8")
    return len(todo)


# ---------- words to columns: plain rules, no AI, nothing guessed ----------
QUESTIONS = ("breathing", "sleep", "overall", "exercise", "medicines", "other")
# Before version 8 of the page, 10 was the worst, and tiredness and oxygen had their own questions. Those check-ins keep their old
# rules, and their scores go to columns of their own (old_...), so that the two scales never mix.
CHANGED, OLD_QUESTIONS = 8, ("breathing", "fatigue", "medicines", "exercise", "oxygen", "sleep", "other")


def understand(checkins, rules="understand.js"):
    """What the phone's own rules (understand.js) make of each list of phrases. One set of rules, so phone and PC cannot drift apart."""
    if not checkins:
        return []
    node = shutil.which("node")
    if not node:
        sys.exit("Node.js is needed to read the answers. Install it from nodejs.org, then run this again. Nothing was lost.")
    got = subprocess.run([node, str(REPO / rules)], input=json.dumps(checkins), capture_output=True, text=True, encoding="utf-8")
    if got.returncode:
        sys.exit(f"{rules} failed: {got.stderr[-500:]}")
    return json.loads(got.stdout)


def same(a, b):
    """Do two readings of an answer agree on the part that gets analyzed?"""
    keys = ("value", "minutes", "pace", "mile", "checked", "low", "high", "trouble", "hours")
    did = lambda x: [[y.get(k) for k in ("kind", "times", "minutes", "pace", "mile")] for y in x.get("list") or []]
    far = all(x["miles"] == y["miles"] for x, y in zip(a.get("list") or [], b.get("list") or []) if "miles" in x and "miles" in y)       # not kept before version 9
    return all(a.get(k) == b.get(k) for k in keys) and did(a) == did(b) and far


def from_before(q, a):
    """An answer to an old question, and the place it has now."""
    if q in ("breathing", "fatigue", "sleep"):
        return f"old_{q}", a
    if q == "oxygen":
        return "other", {"ok": a["ok"], "show": a["show"], "value": True, "text": f"Oxygen: {a['show']}", **({"oxygen": [a["low"], a["high"]]} if a.get("low") else {})}
    return q, {**a, "value": True} if q == "medicines" else a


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
    "tired": r"tired\w*|fatigue\w*|exhaust\w*|worn out|wiped|drained|sleepy|weak|sluggish|(?:low|no|little) energy",
    "illness": r"sick|ill|cold|flu|fever|cough\w*|infection|covid|sore throat|congest\w*|headache|nause\w*",
    "stress": r"stress\w*|anxi\w*|worr\w*|upset|panic\w*|argu\w*|overwhelm\w*",
    "food_drink": r"ate|eat\w*|meal|dinner|lunch|breakfast|alcohol|wine|beer|drinks?|drank|coffee|caffeine",
    "air_weather": r"smok[ey]\w*|pollen|dust\w*|humid\w*|hot|heat|weather|air quality|allerg\w*|mold|perfume",
}
# "I wasn't tired", "no cough or fever". Food is left out: "I didn't eat much" is worth knowing.
NOT_SO = re.compile(r"\b(?:no|not|nor|without|neither|\w+n't|never (?:got|felt|feel|was))(?: (?:at all|really|very|too|so|that|all that|particularly|especially|even|feel|feeling|felt|been|be|being|get|getting|got|have|having|had|any|an?|much|many|longer|or|nor|sort of|kind of|signs? of|bit|the least|my|of|cough\w*|fever|cold|sick|ill|flu|tired|weak|sleepy|stressed|worried|anxious|upset|headache|congest\w*|nause\w*|pollen|smoke|dust|hot|humid))* $")


def mentions(topic, words):
    """Whether he spoke of it as something he had."""
    words = re.sub(r"\s+", " ", words.lower().replace("\u2019", "'"))
    for part in re.split(r"[.!?;/]|\b(?:but|because|although|though|except|just)\b", words):
        part = re.sub(r", (\w+)(?=(?:, \w+)*,? (?:or|nor)\b)", r" or \1", part).replace(", or ", " or ").replace(", nor ", " nor ")          # "no cough, fever, or chills"
        for m in re.finditer(rf"\b(?:{TOPICS[topic]})\b", part):
            if topic == "food_drink" or not NOT_SO.search(part[:m.start()]):
                return True
    return False


# ---------- tables ----------
def joined(old, new):
    """Two check-ins on one day: notes add up, and "nothing" does not cancel an earlier note."""
    if not (new.get("value") and old.get("value")):
        return new if new.get("value") else old
    o2 = [*(old.get("oxygen") or []), *(new.get("oxygen") or [])]
    return {**old, **new, "text": " / ".join(dict.fromkeys(x for x in (old.get("text"), new.get("text")) if x)), **({"oxygen": [min(o2), max(o2)]} if o2 else {})}


def build(today=None):
    import duckdb
    import pandas as pd
    meds = read_medicines()
    entries = sorted((json.loads(p.read_text(encoding="utf-8")) for p in (HOME / "entries").glob("*.json")), key=lambda e: e["started_at"])
    if not entries:
        return None
    answers, days, order = [], {}, ["too_tired", "partial", "complete"]
    said, waiting, unsure = [], [], []                      # for each check-in: its phrases, not transcribed yet, hard to hear
    for e in entries:
        pieces, wait, bad = [], False, False
        for a in e["answers"]:
            q = {"confounds": "other"}.get(a["q"], a["q"])
            if a["tap"] is not None:                        # the first version of the page had answers to tap
                pieces.append({"text": "same" if q == "medicines" else str(a["tap"]), "q": q, "tap": len(pieces) + 1})
            for c in a.get("clips", []):
                t = HOME / "transcripts" / f"{c['file']}.json"
                if not t.exists():
                    wait = True
                    continue
                t = json.loads(t.read_text(encoding="utf-8"))
                bad |= t["unsure"]
                for x in t.get("pieces") or [{"text": t.get("text", ""), "q": None, "tap": 0}]:
                    pieces.append({**(x if q == "all" else {"text": x["text"], "q": q, "tap": len(pieces) + 1}), "file": c["file"], "at": x.get("at")})
        said.append([x for x in pieces if x["text"]])
        waiting.append(wait)
        unsure.append(bad)
    before = [e.get("app", 0) < CHANGED for e in entries]
    read = {is_old: iter(understand([p for p, old in zip(said, before) if old == is_old], rules)) for is_old, rules in ((True, "pc/rules_before_v8.js"), (False, "understand.js"))}
    for e, pieces, wait, bad, is_old in zip(entries, said, waiting, unsure, before):
        got = next(read[is_old])
        d = days.setdefault(e["day"], {"status": "too_tired", "n_checkins": 0, "check": [], "got": {}, "words": [], "exercise": []})
        d["old"] = d.get("old", False) or is_old
        d["n_checkins"] += 1
        d["recorded_late"] = d.get("recorded_late", False) or e["late"]
        d["recorded_at"] = e["started_at"]
        d["status"] = max(d["status"], e["status"], key=order.index)
        words = " ".join(x["text"] for x in pieces)
        d["words"].append(words)
        clips = [c for a in e["answers"] for c in a.get("clips", [])]
        if wait:
            d["check"].append("not transcribed yet")
        elif clips and not words:
            d["check"].append("no words heard")
        if bad:
            d["check"].append("parts were hard to hear")
        screen = e.get("screen") or {}
        for q in OLD_QUESTIONS if is_old else QUESTIONS:
            mine, his = got.get(q), screen.get(q)           # from the better transcript, and what he saw on the phone
            if his and his["ok"] and not (mine and mine["ok"]):
                mine = his
                if not wait:
                    d["check"].append(f"{q}: only the phone caught this ({his['show']})")
            elif his and his["ok"] and not same(mine, his):
                d["check"].append(f"{q}: the phone showed {his['show']}, the recording says {mine['show']}")
            if mine:
                where = [pieces[i] for i in mine.get("from", []) if mine is not his and i < len(pieces)]
                answers.append({"day": e["day"], "entry_id": e["id"], "question": q + (" (old)" if is_old else ""), "answer": mine["show"] if mine["ok"] else None, "words": mine.get("said"),
                                "on_phone": his["show"] if his and his["ok"] else None, "recorded_at": e["started_at"], "files": "; ".join(c["file"] for c in clips),
                                "starts_at": next((x["at"] for x in where if x.get("at") is not None), None)})
                if q == "exercise" and mine.get("said"):
                    d["exercise"].append((is_old, mine["said"]))
                if is_old:
                    q, mine = from_before(q, mine)
                old = d["got"].get(q)
                if q in ("medicines", "other") and old and old["ok"] and mine["ok"]:
                    mine = joined(old, mine)
                if mine["ok"] or not (old and old["ok"]):   # a later answer replaces an earlier one, unless it is unclear
                    d["got"][q] = mine
    # several check-ins on one day, or an old one: the exercise is read once more, all of it together
    again = [d for d in days.values() if len(d["exercise"]) > 1 or any(is_old for is_old, _ in d["exercise"])]
    for d, got in zip(again, understand([[{"text": x, "q": "exercise", "tap": 1} for _, x in d["exercise"]] for d in again])):
        if "exercise" in got:
            d["got"]["exercise"] = got["exercise"]
    rows = []
    first, last = date.fromisoformat(min(days)), max(date.fromisoformat(max(days)), today or date.min)
    for n in range((last - first).days + 1):
        k = (first + timedelta(n)).isoformat()
        d = days.get(k, {"status": "missing", "n_checkins": 0, "check": [], "got": {}, "words": [], "old": False})      # a skipped day is data too
        g = {q: a for q, a in d["got"].items() if a["ok"]}
        v = lambda q, key="value": g.get(q, {}).get(key)
        did = v("exercise", "list")                         # [] is "none", and None is not answered
        of = lambda kind, key: None if did is None else next((a.get(key) for a in did if a["kind"] == kind), 0 if key == "times" else None)
        paces = {a["pace"] for a in did or [] if a.get("pace")}
        o2 = v("other", "oxygen") or [None, None]
        words = " / ".join(x for x in d["words"] if x)
        sure, guess = find_medicines(words, meds)
        r = {"day": k, "status": d["status"], "breathing_1_10": v("breathing"), "sleep_1_10": v("sleep"), "overall_1_10": v("overall"), "sleep_hours": d["got"].get("sleep", {}).get("hours"),
             "exercised": v("exercise"), "exercise": g["exercise"]["show"] if did else None,
             **{f"{kind}_{name}": of(kind, key) for kind in ("walk", "run", "yoga") for name, key in (("times", "times"), ("minutes", "minutes"), ("miles", "miles"), ("min_per_mile", "mile")) if kind != "yoga" or "mile" not in key},
             "exercise_minutes": sum(a["minutes"] or 0 for a in did) or None if did else None, "exercise_pace": "mixed" if len(paces) > 1 else next(iter(paces), None),
             "medicine_note": v("medicines", "text"), "medicines_mentioned": "; ".join(sure) or None, "medicines_maybe": "; ".join(guess) or None,
             "other_note": v("other", "text"), "oxygen_low": o2[0], "oxygen_high": o2[1], "all_words": words or None}
        if any(before):                                     # from before version 8: 10 was the worst
            r |= {"old_breathing_0_10": v("old_breathing"), "old_fatigue_0_10": v("old_fatigue"), "old_sleep_trouble": v("old_sleep", "trouble")}
        for t in TOPICS:                                    # blank = no words to search, which is not the same as "no"
            r[f"mentions_{t}"] = mentions(t, words) if words else None
        if d["n_checkins"]:
            d["check"] += [f"{q}: {a['show']}" for q, a in d["got"].items() if not a["ok"]]
        r |= {"not_answered": "; ".join(q for q in QUESTIONS if q not in d["got"] and not (d["old"] and (q == "overall" or f"old_{q}" in d["got"]))) if d["n_checkins"] else None,
              "recorded_late": d.get("recorded_late"), "recorded_at": d.get("recorded_at"), "n_checkins": d["n_checkins"],
              "needs_check": "; ".join(dict.fromkeys(d["check"])) or None}
        r["not_answered"] = r["not_answered"] or None
        rows.append(r)
    con = duckdb.connect()
    day_df, ans_df = pd.DataFrame(rows), pd.DataFrame(answers, columns=["day", "entry_id", "question", "answer", "words", "on_phone", "recorded_at", "files", "starts_at"])
    for c in day_df.columns:
        if c.startswith("mentions_") or c in ("recorded_late", "exercised", "old_sleep_trouble"):
            day_df[c] = day_df[c].astype("boolean")
        elif c.endswith(("_1_10", "_0_10", "_times", "_minutes", "_miles", "_low", "_high", "_hours", "_per_mile")):
            day_df[c] = day_df[c].astype("float64")
        elif c != "n_checkins":
            day_df[c] = day_df[c].astype("string")
    for c in ans_df.columns:
        ans_df[c] = ans_df[c].astype("float64" if c == "starts_at" else "string")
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
    duckdb.sql(f"SELECT day, status, breathing_1_10 AS breathing, sleep_1_10 AS sleep, overall_1_10 AS overall, exercise, medicine_note, other_note, needs_check "
               f"FROM '{path}' ORDER BY day DESC LIMIT {int(n)}").show(max_width=200)


def run(go=None, today=None):
    check_private(HOME)
    new, problems = ingest(load_key())
    print(f"{new} new or updated check-in(s).")
    go = go or whisper()
    waiting = [f for f, _ in recordings() if not (HOME / "transcripts" / f"{f}.json").exists()]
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
    ap.add_argument("command", choices=["setup", "model", "connect", "run", "show"])
    {"setup": setup, "model": get_model, "connect": connect, "run": run, "show": show}[ap.parse_args().command]()
