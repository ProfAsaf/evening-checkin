# Evening check-in

A one-minute spoken diary for someone who doesn't have the energy to keep one. One big button. Press it, talk, and press Done. The screen shows four things to mention: breathing (0 to 10), tiredness (0 to 10), medicine changes, and anything unusual. The first time, it also reads them aloud.

**The code is public. The data never is.** Each recording is encrypted on the phone before it is saved or sent. Only the private key, kept on the receiver's computer, can open it. There are no accounts, no analytics and no AI service. If automatic sending is on, the encrypted recordings go to one folder in the receiver's own Dropbox, and the page's security policy stops the browser from sending data anywhere else.

This is a diary, not a medical device. Nobody is watching it live.

## Set up the computer (once)

```
python pc/checkin.py setup
python -m pip install -r pc/requirements.txt
python pc/checkin.py model
```

1. `setup` makes the key pair and a private folder, `HealthCheckin`, in your user folder. It refuses folders that sync to the cloud. **Back up `private_key.pem`**: without it, recordings cannot be opened.
2. The other two install the speech program (Whisper) and its model, about 1.6 GB. After that, transcribing works offline.
3. List the person's medicines in `HealthCheckin/medicines.txt`, so their names are recognized.

Then publish this folder with GitHub Pages, and set `PAGE` in `pc/checkin.py` to its address. `config.js` holds only the public half of the key, which can lock recordings but not open them.

## Set up automatic sending (once)

1. At [dropbox.com/developers/apps](https://www.dropbox.com/developers/apps), choose **Create app**, then **Scoped access**, then **App folder**, and give it a name.
2. In its **Permissions** tab, tick `files.content.write`, then press **Submit**.
3. Copy the **App key** from the **Settings** tab. (Not the app secret, which is never needed.)
4. Run `python pc/checkin.py connect` and follow it. It ends with a picture to scan with the iPhone's camera.

What the phone then holds is a key to that one folder. It can add, replace or delete files there. It cannot download them, and it cannot reach the rest of the Dropbox. To cut it off, remove the app under **Connected apps** in your Dropbox settings.

## Set up the iPhone (once)

1. Scan the picture from the step above. It must open **in Safari** and say Connected. Don't add the page to the Home Screen: the microphone is less reliable there, and the icon keeps its own separate storage.
2. Do one check-in together. Allow the microphone, then set it to Allow for this website in Safari's page menu so it stops asking.
3. In Apple's Shortcuts app, open Automation and add a new one: **Time of Day**, for example 8:30 pm, daily. Choose to be asked before it runs, so it arrives as a notification. For the action, choose **Open URLs** and enter the page address. (Apple's wording varies by iOS version.)

Safari can clear a page's saved data after about a week without use. Recordings already sent are safe, but the phone would need to be connected again.

## Whenever you want to look

```
python pc/checkin.py run
python pc/checkin.py show
```

`days.parquet` has one row per day, including the missed days. `answers.parquet` has the full words behind each row.

- Scores come only from numbers the person said. `spoken` means they said what the number was for. `by order` means they gave two bare numbers, taken as breathing then tiredness. Anything unclear ("a six or a seven") stays blank, and `needs_check` says why.
- `medicines_mentioned` means mentioned, not taken: "I skipped my prednisone" counts. Read the note.
- `mentions_sleep` and the like are simple word matches. Blank means there were no words to search, which is not the same as "no".
- If they add more later the same day, the latest score wins and the notes are joined.

## Tests

```
python -m pytest -q
python tests/e2e.py <empty work folder>
```

The second runs the page in Chrome with a computer-made voice, a throwaway key and a stand-in for Dropbox. Add `--whisper` to transcribe for real.
