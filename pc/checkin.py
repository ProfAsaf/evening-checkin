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


BREATH = r"breath\w*|lungs?|wheez\w*|winded"
TIRED = r"tired\w*|fatigue\w*|exhaust\w*|worn out|sleepy|sleepiness"
MEDS = r"medicines?|medications?|meds|pills?|tablets?|dose[sd]?|inhalers?|nebuli[sz]er|puffs?|took|takes?|taken|taking|used|skipped|prescri\w*"
OTHER = r"sle(?:ep|pt)|woke|awake|nap(?:ped)?|walk\w*|ate|drank|energy|pain|oxygen|sat(?:s|uration)|heart rate|pulse|temperature|weigh\w*"
UNIT = (r"mg|milligrams?|mcg|micrograms?|ml|puffs?|pills?|tablets?|capsules?|doses?|times?|hours?|hrs?|minutes?|mins?|seconds?|days?|nights?|weeks?|months?|years?|"
        r"o'?clock|[ap]\.?m\b|percent|%|flights?|blocks?|miles?|steps?|stairs|feet|pounds|degrees|people|cups?|glasses|drinks?|more|extra|of|thing|or so (?:minutes|hours)|:\d")


# what may come right after a score. "A six, ..." and "a six today" pass; "two kids" does not
NEXT = (r"\s*(?:$|[.,;!?)-]|(?:and|or|but|so|then|today|tonight|yesterday|overall|now|right|maybe|probably|i|i'd|i'm|for|on|in|at|with|when|after|before|because|cause|most|all|"
        r"this|the|just|again|too|also|though|which|if|until|during|by|no|not|yeah|um|uh|as|it|my|ish|or so|same|nothing)\b)")


def parse_talk(text, meds=None):
    """Split one stretch of talking into the four answers. Whatever is unclear stays empty, with a reason."""
    t = re.sub(r"\s+", " ", (text or "").lower().replace("\u2019", "'"))
    t = re.sub(r"\b(?:zero|0|one|1)\s*(?:to|-)\s*(?:ten|10)\b", " ", t)              # the scale itself, "0 to 10"
    t = re.sub(r"\s*(?:out\s+of|/)\s*(?:10|ten)\b", "", t)
    t = re.sub(r"\b(\d+|" + "|".join(NUM) + r")\s+and a half\b", lambda m: f"{NUM.get(m[1], m[1])}.5", t)
    names = "|".join(re.escape(n) for ns in (meds or {}).values() for n in ns)
    num = r"(?<![\d.:$])(?:\d+(?:\.\d+)?|" + "|".join(NUM) + r")(?![\d:]|\.\d)\b"
    value = lambda w: float(NUM.get(w, w))
    found, loose, where = {"breathing": [], "fatigue": []}, [], {}
    topic_words = {"breathing": BREATH, "fatigue": TIRED, "medicines": MEDS + ("|" + names if names else ""), "other": OTHER}
    pat = re.compile(rf"(?P<pre>{num})\s+(?:for|on|with|in)\s+(?:my\s+|the\s+)?(?:(?P<pre_breathing>{BREATH})|(?P<pre_fatigue>{TIRED}))\b|"
                     + "|".join(rf"(?P<{k}>\b(?:{v})\b)" for k, v in topic_words.items()) + rf"|(?P<num>{num})|(?P<end>[.?!](?:\s|$))")
    topic, used = None, False
    for m in pat.finditer(t):
        kind = m.lastgroup if m["pre"] is None else "pre"
        if kind == "pre":                                   # "a six for breathing"
            q = "breathing" if m["pre_breathing"] else "fatigue"
            found[q].append(value(m["pre"]))
            where.setdefault(q, m.start())
            topic, used = q, True
        elif kind == "end":
            if re.match(r"\s*(?:no|nope|wait|actually|sorry|i mean|make that|or|maybe)\b[\s,]", t[m.end():]):
                continue                                    # "Six. No, seven." is still about the same thing
            if used or topic in ("medicines", "other"):     # "Breathing? A six." carries over; a finished answer does not
                topic, used = None, False
        elif kind == "num":
            w, before, after = m["num"], t[:m.start()], t[m.end():]
            if re.match(rf"[\s-]*(?:{UNIT})(?![a-z])", after) or re.search(r"\b(?:at|until|till|by|since)\s+$", before) or value(w) > 10:
                continue
            if not re.match(rf"{NEXT}|\s*(?:{BREATH}|{TIRED}|{topic_words['medicines']})\b", after):
                continue
            if w == "one" and not re.search(r"\b(?:an?|was|is|say|it's|about|maybe|like|breathing|tiredness|tired|fatigue)[\s,:]+$", before):
                continue                                    # "a bad one", "no one"
            if topic in found:
                found[topic].append(value(w))
                where.setdefault(topic, m.start())
                used = True
            elif topic is None:
                loose.append((m.start(), value(w)))
        else:
            topic, used = kind, False
    out = {"check": [], "why": {}}
    for q in found:
        vals = sorted(set(found[q]))
        if len(vals) == 1:
            out[q] = (vals[0], "spoken")
        elif vals:
            out["why"][q] = "more than one number"
    # numbers without a label count only if they fit the order on the screen: breathing first, then tiredness
    open_q = [q for q in found if not found[q]]
    if len(open_q) == 2 and len(loose) == 2:
        out["breathing"], out["fatigue"] = (loose[0][1], "by order"), (loose[1][1], "by order")
    elif len(open_q) == 1 and len(loose) == 1:
        q, other = open_q[0], next(k for k in found if k not in open_q)
        if (loose[0][0] < where[other]) == (q == "breathing"):
            out[q] = (loose[0][1], "by order")
    for q in found:
        if q not in out:
            out["why"].setdefault(q, "not sure which number" if loose else "no number heard")
    if not open_q and loose:
        out["check"].append("another number was said too")
    if re.search(rf"\benergy\b[^.?!]*?{num}", t) and "fatigue" not in out:
        out["why"]["fatigue"] = "gave a number for energy, which runs the other way"
    # medicines
    parts = [s.strip() for s in re.split(r"(?<=[.?!;])\s+", re.sub(r"\s+", " ", text or "")) if s.strip()]
    about = re.compile(rf"\b(?:{topic_words['medicines']})\b|^(?:the )?same\b|\bno (?:other )?changes?\b|\bas usual\b", re.I)
    med = [s for s in parts if about.search(s)]
    same = change = False
    for s in med:
        s2, n = re.subn(r"\b(?:no|not|nothing|didn't|did not|haven't|without)\s+(?:any\s+)?(?:extra|miss\w*|skip\w*|forg[eo]t\w*|chang\w*|new|different)\b", " ", s.lower())
        same |= bool(n) or bool(re.search(r"\b(?:same|usual|normal|no (?:other )?changes?)\b", s2))
        change |= bool(re.search(r"\b(?:extra|miss\w*|skip\w*|forgot\w*|instead|didn't|did not|stopp?\w*|start\w*|new|doubled?|ran out|twice|more|less|different|took|used|another)\b", s2))
    out["as_usual"] = False if change else True if same else None
    out["medicine_note"] = " ".join(med) or None
    return out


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
    answers, days, order = [], {}, ["too_tired", "partial", "complete"]
    for e in entries:
        d = days.setdefault(e["day"], {"day": e["day"], "status": "too_tired", "n_checkins": 0, "check": []})
        d["n_checkins"] += 1
        d["recorded_late"] = d.get("recorded_late", False) or e["late"]
        d["recorded_at"] = e["started_at"]
        d["status"] = max(d["status"], e["status"], key=order.index)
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
                d["check"].append("not transcribed yet" if q == "all" else f"{q}: not transcribed yet")
            if q == "all":                                  # one recording with all four answers
                if not text:
                    if not waiting:
                        d["check"].append("no words heard")
                    continue
                got = parse_talk(text, meds)
                for k in ("breathing", "fatigue"):
                    if k in got and not (got[k][1] == "by order" and f"{k}_0_10" in d):      # loose numbers never replace a labeled answer
                        d[f"{k}_0_10"], d[f"{k}_source"] = got[k]
                        d.setdefault("why", {}).pop(k, None)
                    elif f"{k}_0_10" not in d and k in got["why"]:
                        d.setdefault("why", {})[k] = got["why"][k]
                if got["as_usual"] is not None:             # any change that day outweighs "same as usual"
                    d["medicines_as_usual"] = got["as_usual"] and d.get("medicines_as_usual") is not False
                for col, new in (("medicine_note", got["medicine_note"]), ("day_note", text)):
                    d[col] = " / ".join(x for x in (d.get(col), new) if x) or None
                d["check"] += got["check"] + (["parts were hard to hear"] if unsure else [])
                continue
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
            if tap is not None and q == "medicines":
                d["medicines_as_usual"] = True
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
        d["check"] += [f"{q}: {why}" for q, why in d.get("why", {}).items()]
        words = " ".join(x for x in (d.get("medicine_note"), d.get("day_note")) if x)
        sure, guess = find_medicines(words, meds)
        r = {c: d.get(c) for c in ("day", "status", "breathing_0_10", "breathing_source", "fatigue_0_10", "fatigue_source", "medicines_as_usual", "medicine_note")}
        r |= {"medicines_mentioned": "; ".join(sure) or None, "medicines_maybe": "; ".join(guess) or None, "day_note": d.get("day_note")}
        for t, rx in TOPICS.items():                        # blank = no words to search, which is not the same as "no"
            r[f"mentions_{t}"] = bool(re.search(rf"\b(?:{rx})\b", words, re.I)) if words else None
        r |= {"recorded_late": d.get("recorded_late"), "recorded_at": d.get("recorded_at"), "n_checkins": d["n_checkins"],
              "needs_check": "; ".join(d["check"]) or None}
        rows.append(r)
    con = duckdb.connect()
    day_df, ans_df = pd.DataFrame(rows), pd.DataFrame(answers, columns=["day", "entry_id", "question", "tapped", "words", "unsure", "not_transcribed", "seconds", "files"])
    for c in day_df.columns:
        if c.startswith("mentions_") or c in ("medicines_as_usual", "recorded_late"):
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
    ap.add_argument("command", choices=["setup", "model", "connect", "run", "show"])
    {"setup": setup, "model": get_model, "connect": connect, "run": run, "show": show}[ap.parse_args().command]()
