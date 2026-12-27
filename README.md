# Sule Khaata

A private lending and household ledger for home use. It tracks money lent and borrowed (with
interest, part payments, penalties and carry-forward) and daily expenses, replacing the paper
register. Everything runs on one computer - no cloud, no subscription. Hindi and English.

* Phone app: an installable web app (PWA) opened from the phone's browser on the home Wi-Fi.
* Data: one SQLite file at `data/sule-khaata.db`, backed up daily to `data/backups/`.
* Design and the rules for interest/penalty: [docs/DESIGN.md](docs/DESIGN.md).

## Run it (Windows laptop)

1. Install **Node.js 22 LTS or newer** from <https://nodejs.org>.
2. Double-click **`start.bat`**. The first run installs and builds (needs internet once).
3. The window prints two addresses. Open the first on the laptop. On the phone (same Wi-Fi) open
   the second, then use the browser menu -> *Add to Home screen*.
4. First visit: choose a 4-8 digit PIN.

Or from a terminal: `npm install`, `npm run build`, `npm start` (port 8787, override with `PORT`).

> Phones only allow microphone access (needed for the coming voice feature) on HTTPS. Install the
> free **Tailscale** app on both devices and run `tailscale serve --bg 8787` on the laptop to get a
> private HTTPS address that also works away from home.

## Put it on the phone's home screen

Open the app in Chrome (Android) or Safari (iPhone), then *Settings -> Put it on the home screen* in
the app shows the exact steps (Android also gets a one-tap **Install** button). For a full installed
app the address must be **https** - plain `http://192.168...` over Wi-Fi only creates a shortcut.
Tailscale (above) gives a free private https address and also works away from home.

## Quick entry (write or speak)

**Home -> Write or speak.** Type, or tap the microphone on the phone keyboard and speak, in English,
Hindi or Hinglish, for example:

> Suresh ne 5000 diye, hotel mein 1800 kharcha, Kishore ko 15000 udhar diye

The app splits this into drafts - payment received, expense, new loan - shows each on a card, asks
about anything unclear (two people called Ramesh, a person with two loans, an unknown name) and
saves nothing until you tap **Save all**. It understands amounts like `5k`, `1.5 lakh`, `paanch
hazaar`, `५०००`, dates like *kal* (yesterday), and "ne / ko / se" to tell who gave to whom.

* It runs entirely on the laptop (a rule-based parser - no cloud, no model download).
* **Privacy of the spoken words:** keyboard dictation is done by the phone's keyboard, not by this app.
  On Android, install the offline Hindi and English voice typing in Gboard settings
  (*Voice typing -> Offline speech recognition*) so the audio never leaves the phone.
* Names are matched as written, so keep people's names in the same script you dictate in.
  An unknown name is offered as a new person.
* Later phases can add a built-in microphone button using a local Whisper model.

## Backups

* A snapshot is written to `data/backups/` at start-up and every 12 hours (the newest 60 are kept).
* Set `BACKUP_DIR` to a USB drive or Google Drive folder for a second copy.
* *Settings -> Download a backup* saves a copy to the phone. To restore, stop the app and replace
  `data/sule-khaata.db` with a backup file.

## Development

```
npm install
npm run dev      # API on :8787, web app on :5173 with hot reload
npm test         # engine, quick-entry parser and API tests
npm run check-strings -w client   # every text exists in English and Hindi
```

* `server/src/engine.js` - the pure ledger/interest engine (most important file, fully tested).
* `server/src/ledger.js` - applies the engine to the database; `app.js` - REST API.
* `client/src` - React screens; `strings.js` holds all text.

## Security notes

* Everything except `/api/auth/*` requires a session token obtained with the PIN (scrypt-hashed;
  5 wrong tries lock for a minute). The PIN protects against someone else on the Wi-Fi, not against
  someone with access to the laptop itself. Do not expose the port to the internet - use Tailscale.
* Entries are never hard-deleted; all edits are recorded in `audit_log`.
