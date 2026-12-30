# Evening check-in

A one-minute spoken diary for someone who doesn't have the energy to keep one. Four questions each evening: breathing (0 to 10), tiredness (0 to 10), medicine changes, and how the day went. Tap or talk. On bad days there is a single "Too tired" button.

**The code is public. The data never is.** Recordings are encrypted on the phone the moment each answer ends. Only the private key, kept on the receiver's computer, can open them. The page has no server, no accounts, no analytics and no AI service, and its security policy stops the browser from sending data to any other site.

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

Then publish this folder with GitHub Pages. `config.js` holds only the public half of the key, which can lock recordings but not open them.

## Set up the iPhone (once)

1. Open the page **in Safari** and tap Start. Allow the microphone, then set it to Allow for this website in Safari's page menu so it stops asking. Don't add the page to the Home Screen: the microphone is less reliable there, and the icon keeps its own separate storage.
2. In Apple's Shortcuts app, open Automation and add a new one: **Time of Day**, for example 8:30 pm, daily.
3. Choose to be asked before it runs, so it arrives as a notification. (Apple's wording varies by iOS version.)
4. For the action, choose **Open URLs** and enter the page address.

Each evening: tap the notification, answer, tap Send. Sending weekly also works, but don't leave it much longer: Safari can clear a page's saved data after about a week without use.

## Each time files arrive

Save them in `HealthCheckin/inbox`, then:

```
python pc/checkin.py run
python pc/checkin.py show
```

`days.parquet` has one row per day, including the missed days. `answers.parquet` has the words behind each row.

- A score comes only from what the person tapped or said. If it is unclear ("a six or a seven"), the cell stays blank and `needs_check` says why.
- `medicines_mentioned` means mentioned, not taken: "I skipped my prednisone" counts. Read the note.
- `mentions_sleep` and the like are simple word matches. Blank means there were no words to search, which is not the same as "no".

## Tests

```
python -m pytest -q
python tests/e2e.py <empty work folder>
```

The second runs the page in Chrome with a computer-made voice and a throwaway key.
