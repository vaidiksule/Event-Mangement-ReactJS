# Sule Khaata - design notes

A private ledger for a family that lends and borrows money informally and keeps
household accounts. It replaces the paper register and the nightly writing session.

## Principles

1. **Everything is an entry.** Loans given, payments, interest, penalties, expenses. Balances are
   never typed in - they are replayed from entries, so arithmetic mistakes cannot creep in.
2. **Money is integer paise.** No floating point for rupees. Dates are `YYYY-MM-DD` strings.
3. **Rules are per loan and editable.** Interest rate, simple/compound, how a part payment is
   split, and the penalty are stored on each loan. Changing them only affects future months.
4. **Nothing is destroyed.** Deleting voids an entry; every change is written to `audit_log`.
5. **Free cloud, copies at home.** Vercel runs the app and Supabase Postgres holds the data; the phone keeps daily copies.

## How interest and penalty work (defaults - all changeable per loan)

Each loan has monthly *cycles* anchored on its start date (a loan given on the 5th is charged on
the 5th of every month; the 31st clamps to the last day of shorter months).

At the end of every cycle the server posts, automatically and exactly once:

* **Interest** = balance at the *start* of the cycle x monthly rate
  (`3% per month`, or `yearly / 12`). Options: `compound` adds unpaid interest to the balance;
  `daily` basis prorates mid-cycle repayments by days instead.
* **Penalty** (only when configured) = if the person paid less than the *agreed monthly payment*
  (default: that cycle's interest) during the cycle plus any grace days, the shortfall is charged
  either as a fixed amount or as a percentage of the shortfall. A payment in the grace days first
  makes up the shortfall of the month that just ended; only what is left counts for the new month.

A payment is split in the loan's allocation order (default: penalty, then interest, then
principal). Overpayment is kept as an advance credit and absorbed by the next charge.
Unpaid interest and penalty simply stay due, which is the "carried forward" of the paper register.

Edited or deleted automatic charges are *locked*: they are never silently recreated.
"Recalculate" on a loan unlocks them and recomputes from the current terms. On a closed loan it
recomputes only up to the day the loan was closed.

## Questions to ask your father (each one is a setting, so the answers can be applied later)

1. If someone pays less than the full amount due, what happens to the rest - does it just carry
   forward, or does interest also grow on it? *(simple vs compound)*
2. Do you charge a penalty for a short or late payment? If yes: a fixed amount, a percentage, or
   do you decide each time? *(penalty type)*
3. When someone pays, do you count it against interest first or the original amount first?
   *(allocation order)*
4. Is the 3% per month or per year? Is it always on the amount still pending?
   *(rate period, interest basis)*
5. Do you ever skip a month's interest or change someone's rate midway? *(waive / edit terms)*
6. If someone repays part of the principal in the middle of a month, do you still charge the full
   month's interest? *(start vs daily basis)*

## Data model

`people` - `loans` (terms) - `entries` (all money events; `kind` is one of `disbursement`,
`payment`, `interest`, `penalty`, `waiver`, `expense`, `income`) - `audit_log`, `settings`,
`sessions`. See `server/src/db.js`.

## Roadmap

* **Phase 1 (this code):** people, loans with per-loan terms, automatic monthly close, manual entry,
  register view, reports, PIN login, daily backups, Hindi/English.
* **Phase 1.5 (done):** quick entry - free text or keyboard dictation in English / Hindi /
  Hinglish becomes confirmation cards (`server/src/parse.js`); installable PWA with real icons.
* **Phase 2 (statement import done):** bank CSV / Excel / PDF and PhonePe PDF import with matching of credits to
  borrowers, remembered payees and de-duplication. Still to do: an in-app microphone button using local Whisper
  (the parser stays the same), and tuning the readers on real, redacted statements.
* **Phase 3:** printable PDF register, import of old paper pages from photos, reminders.
