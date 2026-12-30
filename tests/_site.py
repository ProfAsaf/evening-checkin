"""Shared by the browser tests: a copy of the page with a throwaway key, a local web server, and a computer-made voice."""
import functools
import http.server
import json
import os
import shutil
import subprocess
import sys
import threading
import wave
from pathlib import Path

REPO = Path(__file__).resolve().parent.parent
WORK = Path(sys.argv[1]).resolve()
SHOTS = WORK / "shots"
SITE = WORK / "site"
for d in (SHOTS, WORK / "profile"):
    d.mkdir(parents=True, exist_ok=True)
os.environ["CHECKIN_HOME"] = str(WORK / "home")
sys.path.insert(0, str(REPO / "pc"))
import checkin as pc

shutil.copytree(REPO, SITE, ignore=shutil.ignore_patterns(".git", "tests", "pc"), dirs_exist_ok=True)
pc.setup(passphrase="", config=SITE / "config.js")

# Give the test profile Chrome's saved answer to "is the Windows password blank?", so Chrome does not try to sign in to find out.
state = json.loads((Path(os.environ["LOCALAPPDATA"]) / "Google/Chrome/User Data/Local State").read_text(encoding="utf-8"))["password_manager"]
(WORK / "profile" / "Local State").write_text(json.dumps({"password_manager": {k: state[k] for k in ("os_password_blank", "os_password_last_changed")}}))


def speak(parts, name="voice.wav"):
    """Phrases (text) and pauses (seconds) as one recording. Returns the file and when each phrase starts."""
    says = [p for p in parts if isinstance(p, str)]
    lines = "".join(f"$s.SetOutputToWaveFile('{WORK / f'say{i}.wav'}'); $s.Speak('{t}'); " for i, t in enumerate(says))
    subprocess.run(["powershell", "-NoProfile", "-Command",
                    f"Add-Type -AssemblyName System.Speech; $s = New-Object System.Speech.Synthesis.SpeechSynthesizer; {lines}$s.Dispose()"], check=True)
    out, starts, n, rate = bytearray(), [], 0, 22050
    for p in parts:
        if isinstance(p, str):
            starts.append(len(out) / 2 / rate)
            with wave.open(str(WORK / f"say{n}.wav")) as w:
                rate = w.getframerate()
                out += w.readframes(w.getnframes())
            n += 1
        else:
            out += bytes(2 * int(rate * p))
    with wave.open(str(WORK / name), "wb") as w:
        w.setparams((1, 2, rate, 0, "NONE", ""))
        w.writeframes(bytes(out))
    return WORK / name, starts


class Quiet(http.server.SimpleHTTPRequestHandler):
    def log_message(self, *a):
        pass


def serve():
    srv = http.server.ThreadingHTTPServer(("127.0.0.1", 0), functools.partial(Quiet, directory=str(SITE)))
    threading.Thread(target=srv.serve_forever, daemon=True).start()
    return srv, f"http://localhost:{srv.server_port}/"


def chrome(p, wav, flags=(), **more):
    return p.chromium.launch_persistent_context(
        str(WORK / "profile"), channel="chrome", headless=True, viewport={"width": 375, "height": 553}, device_scale_factor=2, color_scheme="dark", accept_downloads=True,
        args=["--use-fake-ui-for-media-stream", "--use-fake-device-for-media-stream", f"--use-file-for-fake-audio-capture={wav}%noloop", *flags], **more)


checks = []


def ok(name, cond, extra=""):
    checks.append(bool(cond))
    print(("ok    " if cond else "FAIL  ") + name, extra if not cond else "", flush=True)


def done():
    print(f"{sum(checks)} of {len(checks)} passed")
    sys.exit(0 if all(checks) else 1)
