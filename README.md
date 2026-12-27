# Sule Khaata

A private lending and household ledger for home use. It tracks money lent and borrowed (with interest, part
payments, penalties and carry-forward) and daily expenses, replacing the paper register. Hindi and English.

* **Online:** the app and its API run on Vercel, the data is in a Supabase Postgres database (both free plans).
* **On the phone:** an installable web app, which also keeps daily copies of all the data on the phone.
* **On a PC, for testing:** the same app with a small Postgres built in. Nothing extra to install.
* Design and the rules for interest/penalty: [docs/DESIGN.md](docs/DESIGN.md).

## Try it on a PC (test data, separate from the real khaata)

1. Install **Node.js 22 LTS or newer** from <https://nodejs.org>.
2. Double-click **`start.bat`**, or run `npm install`, `npm run build`, `npm start`. Open <http://localhost:8787>.

Without `DATABASE_URL` the data goes to an embedded Postgres (PGlite) in `data/pg`. Delete that folder to start again.
To test against your own Postgres server instead, set `DATABASE_URL=postgres://user:pass@localhost:5432/khaata`.

## Put it on the phone's home screen

Open the app in Chrome (Android) or Safari (iPhone), then *Settings -> Put it on the home screen* in
the app shows the exact steps (Android also gets a one-tap **Install** button). For a full installed
app the address must be **https** - plain `http://192.168...` over Wi-Fi only creates a shortcut.
The Vercel address is https.

## Quick entry (write or speak)

**Home -> What happened today?** (or **Add**). Type, or tap the microphone on the phone keyboard and speak, in English,
Hindi or Hinglish, for example:

> Suresh ne 5000 diye, hotel mein 1800 kharcha, Kishore ko 15000 udhar diye

Cards appear under the text while you write or speak - payment received, expense, new loan. Commas are not needed. It asks
about anything unclear (two people called Ramesh, a person with two loans, an unknown name) and
saves nothing until you tap **Save entries**. It understands amounts like `5k`, `1.5 lakh`, `paanch
hazaar`, `५०००`, dates like *kal* (yesterday), and "ne / ko / se" to tell who gave to whom.

* The text is read by fixed rules inside the app itself (`server/src/parse.js`, shared with the server), so it is
  instant. No AI service is used and none sees it.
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

## How it is hosted

`vercel.json` builds the web app and sends `/api/*` to `api/index.js`. Vercel and Supabase are both in Mumbai.
Settings on the Vercel project (production only):

| Variable | What it is |
| --- | --- |
| `DATABASE_URL` | Supabase *transaction pooler* address (port 6543), user `khaata_app` |
| `SETUP_CODE` | Asked once, when the first PIN is chosen, so a stranger cannot claim the app |
| `CRON_SECRET` | Lets Vercel's daily job (1:05 am India time) add the interest that fell due |

* Tables are created and upgraded by the app itself (`server/src/schema.js`), in a `khaata` schema that Supabase's
  public web API does not serve.
* Uploads are limited to 4.4 MB by Vercel.
* Supabase pauses a free project after about a week without use; reopen it from the Supabase dashboard.

## Backups

Supabase's free plan makes no backups, so the app does:

* **Every day the app is opened**, the phone keeps a full copy (the last 7 days). If the server cannot be reached, the
  first screen offers to save that copy as a file. It is not encrypted and is lost if the browser's data is cleared.
* **Settings -> Download a backup** saves a file. Do this monthly and keep it off the phone.
* **Settings -> Restore from a backup file** replaces everything with that file (a copy of the current data is
  downloaded first). It also loads the online data into a PC test copy. The PIN and edit history are not in backups.
* On a PC, a daily file goes to `data/backups` and to `BACKUP_DIR` if that is set.

## Development

```
npm install
npm run dev      # API on :8787, web app on :5173 with hot reload
npm test         # all tests, on the embedded Postgres; set TEST_DATABASE_URL to use a real server
npm run check-strings -w client   # every text exists in English and Hindi
```

* `server/src/engine.js` - the pure ledger/interest engine (most important file, fully tested).
* `server/src/ledger.js` - applies the engine to the database; `app.js` - REST API.
* `client/src` - React screens; `strings.js` holds all text.

## Security notes

* Everything except login needs a session obtained with the PIN (6-12 digits, scrypt-hashed). Five wrong tries from
  one address, or 60 from everywhere, lock login for up to 15 minutes. Phones already logged in are not affected.
* The PIN is the only lock and the address is public: pick one that is not a birthday or phone number.
* Entries are never hard-deleted by the app; all edits are recorded in `audit_log`.
