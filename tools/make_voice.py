"""Record everything the page says, in a natural voice, with Kokoro: a free open-source voice that runs on this computer.

    <python with kokoro_onnx and soundfile> tools/make_voice.py <folder with kokoro-v1.0.onnx and voices-v1.0.bin> questions
        voice/questions.mp3: the questions, read the first time. Prints when each one starts, for QUESTIONS and TIPS in app.js.
    ... replies <work folder> [k/n]     the short replies, one file each. Run a few parts side by side (0/4, 1/4, ...).
    ... pack <work folder>              puts them into voice/replies.bin, with voice/replies.json saying where each one is
"""
import json
import os
import sys
from pathlib import Path

import numpy as np
import soundfile as sf

VOICE = "af_heart"
OUT = Path(__file__).resolve().parent.parent / "voice"

QUESTIONS = [
    "How was your breathing, from one to ten? Ten is the best.",
    "How did you sleep? One to ten.",
    "How did you feel overall? One to ten.",
    "Did you walk, run, or do yoga?",
    "Anything about your medicine? Just say it.",
    "Any other notes?",
    "If you lose track, say: what's left?",                  # from here on: tips, only the first time
    "To hear your answers, say: read it back.",
    "When you finish, say: done.",
    "Now wait for the tone, then just talk.",
]

ONES = "zero one two three four five six seven eight nine ten eleven twelve thirteen fourteen fifteen sixteen seventeen eighteen nineteen".split()
TENS = "twenty thirty forty fifty sixty seventy eighty ninety".split()


# the names in KINDS in understand.js
KINDS = {"walk": "Walking", "run": "Running", "yoga": "Yoga", "bike": "Biking", "swim": "Swimming", "stretching": "Stretching", "weights": "Weights", "gym": "The gym", "rehab": "Rehab", "dancing": "Dancing",
         "golf": "Golf", "tennis": "Tennis", "pilates": "Pilates", "tai chi": "Tai chi", "elliptical": "The elliptical", "rowing": "Rowing", "stairs": "Stairs", "gardening": "Gardening", "housework": "Housework"}


def spell(x):
    n = int(x)
    w = ONES[n] if n < 20 else "one hundred" if n == 100 else TENS[n // 10 - 2] + ("-" + ONES[n % 10] if n % 10 else "")
    return w + (" point five" if x != n else "")


def key(x):
    return str(int(x)) if x == int(x) else str(x)


def replies():
    half = lambda a, b: [x / 2 for x in range(int(a * 2), int(b * 2) + 1)]
    r = {key(x): f"{spell(x)}." for x in [*range(101), *(n + 0.5 for n in range(10))]}
    r |= {f"{n} minutes": f"{spell(n)} minute{'s' * (n != 1)}." for n in range(1, 91)}
    r |= {f"{n} per mile": f"{spell(n)} minutes a mile." for n in range(8, 46)}
    r |= {f"{key(x)} mph": f"{spell(x)} mile{'s' * (x != 1)} an hour." for x in half(1, 8)}
    r |= {f"{key(x)} hours": f"{spell(x)} hour{'s' * (x != 1)}." for x in half(1, 12)}
    r |= {f"{key(x)} miles": f"{'half a mile' if x == 0.5 else 'one mile' if x == 1 else spell(x) + ' miles'}." for x in half(0.5, 6)}
    r |= {u: f"{u}." for u in ("minutes", "hours", "miles", "point")}
    r |= {f"{n} times": f"{'twice' if n == 2 else spell(n) + ' times'}." for n in range(2, 10)}
    r |= {name: f"{text}," for name, text in KINDS.items()}
    return r | {
        "per mile": "minutes a mile.", "mph": "miles an hour.", "to": "to,", "or": "or,", "and": "and,",
        "breathing": "Breathing,", "sleep": "Sleep,", "overall": "Overall...", "exercise": "Exercise,", "medicines": "Medicine,", "other": "Other,",
        "easy": "at an easy pace.", "moderate": "at a moderate pace.", "hard": "at a hard pace.",
        "none": "None.", "nothing": "Nothing.", "best": "Ten is the best. What number?", "you said": "You said:", "noted": "I have a note.",
        "what number": "What number?", "what kind": "Walk, run, or yoga?", "what was it": "What was it?",
        "ready": "Say record, when you're ready.", "keep going": "It paused. Say record, to keep going.",
        "left": "Still to answer:", "all": "That's everything. When you finish, say done.", "have": "Here's what I have.", "nothing yet": "No answers yet.", "right": "If that's right, say done.",
        "go ahead": "Go ahead.", "saved": "Saved.", "not heard": "I didn't hear anything.", "not saved": "It wasn't saved. Please ask someone to look at the screen.",
        "help": "You can say: what's left, read it back, change breathing, or done.",
    }


def speaker():
    import onnxruntime as ort
    from kokoro_onnx import Kokoro
    o = ort.SessionOptions()
    o.intra_op_num_threads = 2
    k = Kokoro.from_session(ort.InferenceSession(str(Path(sys.argv[1]) / "kokoro-v1.0.onnx"), sess_options=o, providers=["CPUExecutionProvider"]), str(Path(sys.argv[1]) / "voices-v1.0.bin"))

    def say(text):
        sounds = k.tokenizer.phonemize(text, "en-us").replace("ɹˈɛkɚd", "ɹᵻkˈɔːɹd")       # "to record", not "a record"
        x, sr = k.create(sounds, voice=VOICE, speed=1.0, lang="en-us", is_phonemes=True)
        loud = np.flatnonzero(np.abs(x) > 0.01)
        x = x[max(0, loud[0] - int(sr * 0.04)):loud[-1] + int(sr * 0.12)]
        return x / np.abs(x).max() * 0.85, sr
    return say


if __name__ == "__main__":
    what = sys.argv[2]
    if what == "questions":
        say, parts, cues, at = speaker(), [], [], 0.0
        for line in QUESTIONS:
            x, sr = say(line)
            cues.append(round(at, 2))
            parts += [x, np.zeros(int(sr * 0.4), np.float32)]
            at += len(x) / sr + 0.4
        y = np.concatenate(parts)
        sf.write(str(OUT / "questions.mp3"), y, sr, format="MP3")
        print(f"{len(y) / sr:.1f} seconds, starts: {cues}")
    if what == "replies":
        work = Path(sys.argv[3])
        work.mkdir(parents=True, exist_ok=True)
        part, of = (int(x) for x in (sys.argv[4:] or ["0/1"])[0].split("/"))
        say = speaker()
        for name, text in list(replies().items())[part::of]:
            f = work / f"{name}.mp3"
            if not f.exists():
                x, sr = say(text)
                sf.write(str(f) + ".tmp", x, sr, format="MP3", compression_level=0.7)
                os.replace(str(f) + ".tmp", f)
    if what == "pack":
        where, blob = {}, bytearray()
        for name in replies():
            b = (Path(sys.argv[3]) / f"{name}.mp3").read_bytes()
            where[name] = [len(blob), len(b)]
            blob += b
        (OUT / "replies.bin").write_bytes(blob)
        (OUT / "replies.json").write_text(json.dumps(where, separators=(",", ":")), encoding="utf-8", newline="\n")
        print(len(where), "replies,", round(len(blob) / 1e6, 2), "MB")
