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

## Import a bank or PhonePe statement

Add (＋) → **Import statement**, then pick the file. On an Android phone the file picker shows Downloads, Drive and
WhatsApp, so a statement can be downloaded and picked straight away.

* **PhonePe:** open PhonePe → History → *Download statement* → PDF.
* **Bank:** net banking / the bank app → Account statement → PDF, Excel or CSV. Bank PDFs are often locked (customer
  ID, date of birth, phone number...). The app asks for the password; it is used once and never stored.
* Old `.xls` files must be opened in Excel and saved as `.xlsx` or `.csv`.

Nothing is saved until you review it. Each line is suggested as a payment received / repaid, a loan given or taken,
an expense (with a category), income, or *skip*:

* A name that matches someone in *People* becomes a payment on their loan.
* Shops (Swiggy, DMart, Jio, petrol pumps ...) become categorised expenses. Cash withdrawals are skipped by default,
  because the day's spending is already written down as it happens.
* Lines that look like something already typed by hand (same amount, within 3 days) are unticked.
* **Remember** makes the next statement need fewer taps. The same line is never imported twice, so overlapping
  statements are safe.
* If the layout is unfamiliar, the app asks which column is the date, the amount and so on, once.

The readers were written and tested against **synthetic sample files** (see `server/test/fixtures`, regenerate with
`python3 server/test/fixtures/make_fixtures.py`), not real statements. Banks word and lay out their files differently,
so the first real statement may need a fix. If something is wrong, send a copy with names and numbers blanked out.

## Hosting it online (free tiers)

The app is one Node process with its data in one SQLite file, so it needs a host that keeps a **disk**.

| Option | Fits? |
| --- | --- |
| Free VM (Google Cloud e2-micro in a US region, Oracle Cloud free tier, Azure B1s for the first 12 months) | **Yes, runs unchanged.** |
| Vercel / Netlify / Cloudflare Pages | No. They are serverless with no persistent disk. It would need a rewrite onto a hosted database (for example Supabase Postgres). |

On a VM: install Node 22.13 or newer, `git clone`, `npm install`, `npm run build`, then run
`PORT=8787 HOST=127.0.0.1 DATA_DIR=/var/lib/sule-khaata npm start` under `systemd`. Put **Caddy** in front for free
automatic HTTPS (`yourname.duckdns.org { reverse_proxy 127.0.0.1:8787 }`). HTTPS is needed for the phone's
"Install app" prompt. Set `BACKUP_DIR` to a second location and copy backups off the machine now and then.

Think about this before putting money records on the internet: the PIN is the only lock, the data sits on someone
else's machine, and statements contain bank details. Use a long PIN, keep the address private, and keep backups.
For the most privacy, Tailscale (see above) gives HTTPS to the family's own devices without opening anything publicly.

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
