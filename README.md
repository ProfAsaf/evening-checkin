# Evening check-in

A one-minute spoken diary for someone who doesn't have the energy to keep one. One big button. Press it, talk, and press Done. The screen lists six things to mention: breathing, sleep and overall (each 1 to 10, and 10 is the best), exercise (walking, running, yoga, one or more of each), medicine, and anything else. The first time, a recorded voice also reads them aloud.

The words appear on the screen as the person says them, and the answers fill in as soon as they are clear. An answer in a paler color is still being worked out. If one is wrong, they tap it and say it again.

It also works without looking at the screen:

| Say | What happens |
|---|---|
| "Record" | starts a check-in, when the first screen says "or say record" |
| "What's left?" (or "anything else?") | says what is still to answer |
| "Read it back" | says the answers. Notes, such as a medicine change, are played in the person's own voice |
| "Change breathing" (or any other) | asks that one again |
| "Done" | saves and finishes |

Two soft notes mean "your turn to talk", and until then the screen says "Wait for the tone". Everyday words work too: "slept like a log, a nine", "two walks and yoga". If the words do not fit the number ("breathing was terrible, a 9"), the page asks instead of guessing. Medicine and other are kept in the person's own words. "Record" needs the microphone set to Allow for this website, and the page to be open. The microphone goes off after a minute and a half on the first screen, and nothing it hears there is kept.

**History** shows past answers as large bar charts, by week, month or year: the three scores, exercise, and how days with exercise compare with days without it. Tap a bar to see everything for that day. It uses what the phone understood, so the table on the computer is the more exact one.

**The code is public. The data never is.** Each recording is encrypted on the phone before it is saved or sent. Only the private key, kept on the receiver's computer, can open it. There are no accounts, no analytics and no AI service. The live answers come from a small speech model that runs on the phone itself. If automatic sending is on, the encrypted recordings go to one folder in the receiver's own Dropbox, and the page's security policy stops the browser from sending data anywhere else.

For History, the phone also keeps the scores and the exercise (kind, minutes, distance), and these are not encrypted: anyone who can open the phone can see them. It keeps no sound and none of the person's words, so medicine and other notes are not in History. So could another page on the same github.io address, if it were opened in the same browser. They are never sent, and "Delete everything on this phone" removes them. Recordings made before version 10 cannot be shown there, because only the computer can open them.

This is a diary, not a medical device. Nobody is watching it live.

## Set up the computer (once)

```
python pc/checkin.py setup
python -m pip install -r pc/requirements.txt
python pc/checkin.py model
```

1. `setup` makes the key pair and a private folder, `HealthCheckin`, in your user folder. It refuses folders that sync to the cloud. **Back up `private_key.pem`**: without it, recordings cannot be opened.
2. The other two install the speech program (Whisper) and its model, about 1.6 GB. After that, transcribing works offline.
3. Install [Node.js](https://nodejs.org) if you don't have it. The computer reads the answers with the same rules file as the phone (`understand.js`).
4. List the person's medicines in `HealthCheckin/medicines.txt`, so their names are recognized.

Then publish this folder with GitHub Pages, and set `PAGE` in `pc/checkin.py` to its address. `config.js` holds only the public half of the key, which can lock recordings but not open them.

## Set up automatic sending (once)

1. At [dropbox.com/developers/apps](https://www.dropbox.com/developers/apps), choose **Create app**, then **Scoped access**, then **App folder**, and give it a name.
2. In its **Permissions** tab, tick `files.content.write`, then press **Submit**.
3. Copy the **App key** from the **Settings** tab. (Not the app secret, which is never needed.)
4. Run `python pc/checkin.py connect` and follow it. It ends with a picture to scan with the iPhone's camera.

What the phone then holds is a key to that one folder. It can add, replace or delete files there. It cannot download them, and it cannot reach the rest of the Dropbox. To cut it off, remove the app under **Connected apps** in your Dropbox settings.

## Set up the iPhone (once)

1. Scan the picture from the step above. It must open **in Safari** and say Connected. Don't add the page to the Home Screen: the microphone is less reliable there, and the icon keeps its own separate storage.
2. On Wi-Fi, wait until "Getting live answers ready" reaches 100% and disappears. This is a one-time download of about 80 MB. The page can be used before then, without live answers.
3. Do one check-in together. Allow the microphone, then set it to Allow for this website in Safari's page menu so it stops asking.
4. In Apple's Shortcuts app, open Automation and add a new one: **Time of Day**, for example 8:30 pm, daily. Choose to be asked before it runs, so it arrives as a notification. For the action, choose **Open URLs** and enter the page address. (Apple's wording varies by iOS version.)
5. To open it by voice, also make a normal shortcut with the same **Open URLs** action and name it, for example, "Evening check-in". Then "Hey Siri, evening check-in" opens the page, and "record" starts it.

Safari can clear a page's saved data after about a week without use. Recordings already sent are safe, but History would start over, and the phone would need to be connected again and would download the speech model again.

## Whenever you want to look

```
python pc/checkin.py run
python pc/checkin.py show
```

`days.parquet` has one row per day, including the missed days. `answers.parquet` has one row per answer: the words behind it, and what the phone showed.

| Question | Columns |
|---|---|
| Breathing, sleep, overall | `breathing_1_10`, `sleep_1_10`, `overall_1_10`: 10 is always the best. `sleep_hours`, if mentioned |
| Exercise | `exercised`, `exercise` (all of it in words), and for each kind `walk_times`, `walk_minutes`, `walk_miles`, `walk_min_per_mile`, `run_...`, `yoga_...`. Length, distance and pace are kept if mentioned (`exercise_minutes`, `exercise_pace`), but not asked for. 0 times means exercise was answered without it. Only what he did today counts: a skipped or planned walk, yesterday's walk, someone else's run, and errands do not |
| Medicine | `medicine_note` (the words as said), `medicines_mentioned`, `medicines_maybe` |
| Other | `other_note`, `all_words`, `oxygen_low` and `oxygen_high` if an oxygen number was mentioned, and simple word matches such as `mentions_tired` ("I wasn't tired" does not count) |

- To listen to an answer, such as a medicine note, `answers.parquet` gives the recording (`files`, in the `audio` folder) and the second where it starts (`starts_at`).
- Check-ins from before version 8 had other questions, and 10 was the *worst*. Their scores are kept apart, in `old_breathing_0_10`, `old_fatigue_0_10` and `old_sleep_trouble`, and are read with the rules of that time (`pc/rules_before_v8.js`).
- The table uses the computer's transcript, which comes from a much larger speech model than the phone's. If the two disagree, `needs_check` says so.
- Nothing is guessed. An unclear answer ("a five or a six") stays blank, and `needs_check` says why. `not_answered` lists what wasn't mentioned.
- `medicines_mentioned` means mentioned, not taken: "I skipped my prednisone" counts. Read the note.
- If they add more later the same day, the latest score wins and the notes are joined.

## Tests

```
node --test tests/understand.test.js tests/history.test.js
python -m pytest -q
python tests/live.py <empty work folder>
python tests/voice.py <empty work folder>
python tests/update.py <empty work folder>
python tests/crash.py <empty work folder>
python tests/history.py <empty work folder>
python tests/e2e.py <empty work folder>
```

The first checks how spoken answers are read and how History adds them up, and the second the computer's tables. `live.py` tries the live answers with the real speech model, `voice.py` a whole check-in without touching the screen, and `update.py` that phones move to a new version by themselves. With every change, raise `APP_VERSION` in `app.js` and `CACHE` in `sw.js` together. `history.py` opens the History screen with made-up answers. `crash.py` checks that recording goes on if that model is too much for the phone. `e2e.py` runs the whole path: the page in Chrome with a computer-made voice, a throwaway key and a stand-in for Dropbox. Add `--whisper` to transcribe for real.

## Files made elsewhere

`ears/` holds the phone's speech model ([Moonshine](https://github.com/usefulsensors/moonshine), MIT) and the software that runs it (see `ears/README.md`). The questions and spoken replies in `voice/` were recorded with [Kokoro](https://huggingface.co/hexgrad/Kokoro-82M) (Apache 2.0). To change them, edit `tools/make_voice.py`, run it, and copy the times it prints into `QUESTIONS` and `TIPS` in `app.js`.
