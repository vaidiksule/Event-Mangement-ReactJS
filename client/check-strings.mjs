// Fails if a translation key used in the code is missing, or the two languages disagree.
import fs from 'node:fs';
import path from 'node:path';
import { STRINGS } from './src/strings.js';

const walk = (d) => fs.readdirSync(d, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(d, e.name)) : [path.join(d, e.name)]));
const src = walk(path.join(import.meta.dirname, 'src')).filter((f) => /\.(jsx?|mjs)$/.test(f) && !f.endsWith('strings.js')).map((f) => fs.readFileSync(f, 'utf8')).join('\n');

const used = new Set([...src.matchAll(/\bt\('([a-z_0-9]+)'/g)].map((m) => m[1]));
for (const k of ['payment', 'disbursement', 'interest', 'penalty', 'waiver']) used.add(`k_${k}`);
for (const k of ['receive', 'lend', 'expense', 'repay', 'borrow', 'income']) used.add(`t_${k}`);
for (const k of ['none', 'manual', 'fixed', 'percent']) used.add(`penalty_hint_${k}`);
for (const k of ['person_ambiguous', 'person_unknown', 'loan_ambiguous', 'no_open_loan', 'category_guess', 'lend_new_or_topup', 'lend_or_repay']) used.add(`i_${k}`);

for (const k of ['xls_unsupported', 'no_transactions', 'bad_file', 'too_big', 'generic', 'password_wrong']) used.add(`imp_err_${k}`);
for (const k of ['date', 'desc', 'debit', 'credit', 'amount', 'type']) used.add(`imp_col_${k}`);
for (const k of ['person_ambiguous']) used.add(`i_${k}`);

let bad = 0;
for (const lang of Object.keys(STRINGS)) {
  for (const k of used) if (!(k in STRINGS[lang])) { console.error(`[${lang}] missing: ${k}`); bad++; }
}
for (const k of Object.keys(STRINGS.en)) if (!(k in STRINGS.hi)) { console.error(`[hi] missing: ${k}`); bad++; }
for (const k of Object.keys(STRINGS.hi)) if (!(k in STRINGS.en)) { console.error(`[en] missing: ${k}`); bad++; }
if (bad) process.exit(1);
console.log(`strings OK (${Object.keys(STRINGS.en).length} keys, ${Object.keys(STRINGS).length} languages)`);
