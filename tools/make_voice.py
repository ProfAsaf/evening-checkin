"""Record the spoken questions in a natural voice with Kokoro, a free open-source voice that runs on this computer.

    <python with kokoro_onnx and soundfile> tools/make_voice.py <folder with kokoro-v1.0.onnx and voices-v1.0.bin> [voice]

Writes voice/questions.mp3 and prints when each question starts, for CUES in app.js.
"""
import sys
from pathlib import Path

import numpy as np
import soundfile as sf
from kokoro_onnx import Kokoro

LINES = [
    "How was your breathing? Zero to ten. Ten is the worst.",
    "How tired are you? Zero to ten.",
    "Any changes to your medicines?",
    "Did you exercise? How long, and at what pace?",
    "Did you check your oxygen?",
    "Any trouble sleeping?",
    "And anything else unusual?",
]
model, voice = Path(sys.argv[1]), (sys.argv[2:] or ["af_heart"])[0]
out = Path(sys.argv[3]) if len(sys.argv) > 3 else Path(__file__).resolve().parent.parent / "voice" / "questions.mp3"
k = Kokoro(str(model / "kokoro-v1.0.onnx"), str(model / "voices-v1.0.bin"))
parts, cues, at = [], [], 0.0
for line in LINES:
    x, sr = k.create(line, voice=voice, speed=1.0, lang="en-us")
    loud = np.flatnonzero(np.abs(x) > 0.01)
    x = x[max(0, loud[0] - int(sr * 0.04)):loud[-1] + int(sr * 0.12)]
    cues.append(round(at, 2))
    parts += [x, np.zeros(int(sr * 0.4), np.float32)]
    at += len(x) / sr + 0.4
y = np.concatenate(parts[:-1])
y = np.concatenate([y / np.abs(y).max() * 0.9, np.zeros(int(sr * 0.1), np.float32)])
sf.write(str(out), y, sr, format="MP3")
print(f"{voice}: {len(y) / sr:.1f} seconds, {out.stat().st_size / 1000:.0f} KB, CUES = {cues}")
