// Quick entry: turn a sentence typed or dictated in English / Hindi / Hinglish into draft entries.
//
//   "Ramesh ne 5000 diye, hotel mein 1800 kharcha"
//   -> [ receive 5000 from Ramesh, expense 1800 Hotel & Eating out ]
//
// Rule based and fully local - no network, no model. It only ever produces *drafts*: the app shows
// each one on a confirmation card and nothing is saved until it is approved. Whatever cannot be
// worked out is reported as an `issue` so the app can ask instead of guessing.

const DEVANAGARI_DIGITS = '०१२३४५६७८९';

const MULT = {
  k: 1e3, hazaar: 1e3, hajar: 1e3, hazar: 1e3, thousand: 1e3, 'हज़ार': 1e3, 'हजार': 1e3,
  lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, 'लाख': 1e5,
  crore: 1e7, karod: 1e7, 'करोड़': 1e7, 'करोड': 1e7,
  sau: 100, hundred: 100, 'सौ': 100,
};

const WORDNUM = {
  ek: 1, one: 1, 'एक': 1, do: 2, two: 2, 'दो': 2, teen: 3, three: 3, 'तीन': 3,
  char: 4, chaar: 4, four: 4, 'चार': 4, paanch: 5, panch: 5, five: 5, 'पांच': 5, 'पाँच': 5,
  chhe: 6, chheh: 6, che: 6, six: 6, 'छह': 6, 'छः': 6, saat: 7, seven: 7, 'सात': 7,
  aath: 8, eight: 8, 'आठ': 8, nau: 9, nine: 9, 'नौ': 9, das: 10, ten: 10, 'दस': 10,
  bees: 20, twenty: 20, 'बीस': 20, pachees: 25, 'पच्चीस': 25, tees: 30, thirty: 30, 'तीस': 30,
  chalis: 40, forty: 40, 'चालीस': 40, pachas: 50, fifty: 50, 'पचास': 50,
  dedh: 1.5, 'डेढ़': 1.5, dhai: 2.5, 'ढाई': 2.5,
};

const MONTHS = /^(jan|feb|mar|apr|may|jun|jul|aug|sep|sept|oct|nov|dec)[a-z]*$/;

const CATEGORY_WORDS = [
  ['Hotel & Eating out', ['hotel', 'restaurant', 'dhaba', 'cafe', 'canteen', 'bhojanalay', 'होटल', 'रेस्टोरेंट', 'ढाबा', 'zomato', 'swiggy', 'dominos', 'mcdonalds', 'kfc', 'pizza', 'bakery', 'sweets']],
  ['Food & Groceries', ['kirana', 'grocery', 'groceries', 'sabzi', 'sabji', 'vegetable', 'vegetables', 'doodh', 'milk', 'ration', 'atta', 'dal', 'chawal', 'khana', 'fruit', 'fruits', 'phal', 'bigbasket', 'blinkit', 'zepto', 'dmart', 'jiomart', 'grofers', 'supermarket', 'bazaar', 'mart', 'provision', 'kirana', 'किराना', 'सब्जी', 'सब्ज़ी', 'दूध', 'राशन', 'खाना', 'फल']],
  ['Bills & Utilities', ['bill', 'bijli', 'electricity', 'light', 'recharge', 'wifi', 'internet', 'gas', 'cylinder', 'pani', 'water', 'rent', 'kiraya', 'maintenance', 'jio', 'airtel', 'vodafone', 'bsnl', 'mseb', 'mahavitaran', 'tatapower', 'adani', 'broadband', 'dth', 'insurance', 'lic', 'बिल', 'बिजली', 'रिचार्ज', 'गैस', 'पानी', 'किराया']],
  ['Travel & Fuel', ['petrol', 'diesel', 'fuel', 'taxi', 'cab', 'auto', 'bus', 'train', 'ticket', 'flight', 'toll', 'parking', 'ola', 'uber', 'irctc', 'redbus', 'fastag', 'hpcl', 'bpcl', 'iocl', 'indianoil', 'pump', 'rapido', 'पेट्रोल', 'डीज़ल', 'डीजल', 'टैक्सी', 'टिकट']],
  ['Medical', ['medicine', 'medicines', 'dawai', 'dawa', 'davai', 'doctor', 'hospital', 'clinic', 'medical', 'dental', 'pharmacy', 'pharmeasy', 'apollo', 'netmeds', '1mg', 'lab', 'diagnostic', 'chemist', 'dental', 'test', 'दवाई', 'दवा', 'डॉक्टर', 'अस्पताल']],
  ['Education', ['fees', 'fee', 'school', 'college', 'tuition', 'books', 'book', 'exam', 'फीस', 'स्कूल', 'कॉलेज', 'किताब']],
  ['Gifts & Functions', ['shaadi', 'wedding', 'gift', 'function', 'puja', 'pooja', 'festival', 'diwali', 'birthday', 'party', 'shagun', 'शादी', 'गिफ्ट', 'पूजा', 'त्योहार', 'शगुन']],
  ['Shopping', ['kapde', 'clothes', 'shopping', 'shoes', 'jute', 'mall', 'amazon', 'flipkart', 'myntra', 'ajio', 'meesho', 'store', 'textiles', 'fashion', 'कपड़े', 'शॉपिंग', 'जूते']],
];

const EXPENSE_WORDS = ['kharcha', 'kharch', 'kharche', 'expense', 'spent', 'spend', 'bought', 'khareeda', 'kharida', 'liya', 'खर्च', 'खर्चा', 'खरीदा'];
const INCOME_WORDS = ['salary', 'tankhwah', 'tankha', 'pension', 'income', 'bonus', 'तनख्वाह', 'तनख़्वाह', 'सैलरी', 'पेंशन', 'आमदनी'];
const UDHAR = ['udhar', 'udhaar', 'loan', 'karz', 'karza', 'lend', 'lent', 'borrow', 'borrowed', 'उधार', 'कर्ज', 'कर्ज़', 'लोन'];
const GIVE_VERBS = ['diye', 'diya', 'di', 'dediya', 'dediye', 'dedi', 'de', 'diyea', 'दिए', 'दिये', 'दिया', 'दी', 'दे', 'gave', 'give', 'paid', 'pay', 'sent', 'send', 'lent'];
const GET_VERBS = ['mile', 'mila', 'mili', 'aaye', 'aaya', 'aayi', 'jama', 'bhare', 'bhara', 'bhari', 'bhar', 'lautaye', 'lautaya', 'wapas', 'vapas', 'received', 'got', 'मिले', 'मिला', 'मिली', 'आए', 'आया', 'जमा', 'भरे', 'भरा', 'वापस', 'लौटाए', 'लौटाया'];
const TAKE_VERBS = ['liye', 'liya', 'li', 'le', 'borrowed', 'लिए', 'लिया', 'ली', 'लिये'];
const NE = ['ne', 'ने'];
const KO = ['ko', 'को', 'to'];
const SE = ['se', 'से', 'from'];
const STOP = new Set([
  'aaj', 'kal', 'parso', 'today', 'yesterday', 'ne', 'ko', 'se', 'ka', 'ki', 'ke', 'me', 'mein', 'mai', 'main', 'par', 'pe', 'for', 'the', 'a', 'an', 'to', 'from', 'of', 'and', 'aur', 'rs', 'rupees',
  'rupaye', 'rupay', 'rupee', 'inr', 'hai', 'tha', 'thi', 'hum', 'humne', 'maine', 'mujhe', 'humko', 'me', 'us', 'we', 'i', 'my', 'our', 'bhi', 'phir', 'then', 'also', 'ji', 'bhai', 'bhaiya', 'sahab', 'shri', 'mr', 'mrs', 'uncle', 'aunty', 'kaka', 'mama', 'dada', 'चाचा', 'आज', 'कल', 'परसों', 'ने', 'को', 'से', 'का', 'की', 'के', 'में', 'पर', 'और', 'भी', 'जी', 'भाई', 'रुपये', 'रुपए', 'है', 'था', 'थी', 'हमने', 'मैंने', 'हमको',
]);

const norm = (s) => String(s).normalize('NFC').toLowerCase().replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
export const words = (s) => norm(s).match(/[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}.,'’-]*/gu) || [];
const clean = (w) => w.replace(/^[.,'’-]+|[.,'’-]+$/g, '');
const hasAny = (ws, list) => ws.some((w) => list.includes(w));

// ---------- amounts ----------

function numeric(token) {
  const t = clean(token.replace(/^₹|^rs\.?/, '')).replace(/,/g, '');
  if (!/^\d+(\.\d+)?(k)?$/.test(t)) return null;
  return t.endsWith('k') ? { v: Number(t.slice(0, -1)), mult: 1e3 } : { v: Number(t), mult: 1 };
}

/** The first amount mentioned in a clause: { paise, used: Set(token index) } or null. */
export function findAmount(ws) {
  for (let i = 0; i < ws.length; i++) {
    const w = clean(ws[i]);
    let v = null;
    let n = 1;
    const num = numeric(ws[i]);
    if (num) {
      if (ws[i + 1] && MONTHS.test(clean(ws[i + 1]))) continue; // "18 march" is a date
      if (clean(ws[i - 1] ?? '') === 'tarikh') continue;
      v = num.v * num.mult;
      const m = MULT[clean(ws[i + 1] ?? '')];
      if (m && num.mult === 1) { v *= m; n = 2; }
    } else if (w in WORDNUM && MULT[clean(ws[i + 1] ?? '')]) {
      v = WORDNUM[w] * MULT[clean(ws[i + 1])];
      n = 2;
    } else if (w in MULT && w !== 'k' && !(i > 0 && (numeric(ws[i - 1]) || clean(ws[i - 1]) in WORDNUM))) {
      v = MULT[w]; // a bare "hazaar" / "sau" means one of them
    }
    if (v && v > 0 && v < 1e10) {
      const used = new Set();
      for (let j = 0; j < n; j++) used.add(i + j);
      return { paise: Math.round(v * 100), used };
    }
  }
  return null;
}

// ---------- people ----------

const nameTokens = (name) => words(name).map(clean).filter((w) => w.length > 1 && !STOP.has(w));

export function matchPeople(ws, people) {
  const set = new Set(ws.map(clean));
  const scored = [];
  for (const p of people) {
    const toks = nameTokens(p.name);
    if (toks.length === 0) continue;
    const hits = toks.filter((t) => set.has(t)).length;
    if (hits === 0) continue;
    // all tokens present beats first name only; first-name matches need >= 3 letters
    const score = hits === toks.length ? 10 + hits : toks[0] && set.has(toks[0]) && toks[0].length >= 3 ? 5 : hits > 0 && toks.some((t) => set.has(t) && t.length >= 4) ? 3 : 0;
    if (score > 0) scored.push({ p, score, tokens: toks.filter((t) => set.has(t)) });
  }
  scored.sort((a, b) => b.score - a.score);
  if (scored.length === 0) return { best: null, candidates: [], tokens: [] };
  const top = scored.filter((s) => s.score === scored[0].score);
  return { best: top.length === 1 ? top[0].p : null, candidates: top.map((s) => s.p), tokens: top[0].tokens };
}

/** An unfamiliar word right before ne / ko / se is most likely a new person's name. */
function unknownNameBefore(ws, particles, knownTokens) {
  for (let i = 1; i < ws.length; i++) {
    if (particles.includes(clean(ws[i]))) {
      const w = clean(ws[i - 1]);
      if (w && !STOP.has(w) && !knownTokens.has(w) && !/^\d/.test(w) && !(w in MULT) && !(w in WORDNUM) && !CATEGORY_LOOKUP.has(w) && w.length > 1) return w;
    }
  }
  return null;
}

const CATEGORY_LOOKUP = new Map();
for (const [cat, list] of CATEGORY_WORDS) for (const w of list) CATEGORY_LOOKUP.set(w, cat);

export function guessCategory(ws, categories) {
  for (const w of ws) {
    const cat = CATEGORY_LOOKUP.get(clean(w));
    if (cat) return { category: categories.includes(cat) ? cat : categories.includes('Other') ? 'Other' : categories[0], guessed: true };
  }
  return { category: categories.includes('Other') ? 'Other' : categories[0], guessed: false };
}

// ---------- dates ----------

function parseDate(ws, today) {
  const shift = (n) => {
    const [y, m, d] = today.split('-').map(Number);
    const t = new Date(Date.UTC(y, m - 1, d + n));
    return `${t.getUTCFullYear()}-${String(t.getUTCMonth() + 1).padStart(2, '0')}-${String(t.getUTCDate()).padStart(2, '0')}`;
  };
  if (hasAny(ws, ['kal', 'yesterday', 'कल'])) return shift(-1);
  if (hasAny(ws, ['parso', 'परसों'])) return shift(-2);
  return today;
}

// ---------- clauses ----------

export function splitClauses(text) {
  return String(text)
    .replace(/\s+/g, ' ')
    .split(/[,;\n]|\.(?=\s|$)|\s(?:aur|and|then|phir|और|फिर)\s/gi)
    .map((s) => s.trim())
    .filter(Boolean);
}

/**
 * @param {string} text
 * @param {{people: {id:number,name:string}[], loans: {id:number,person_id:number,direction:string,status:string,start_date:string,totalOwed:number}[], categories: string[], today: string}} ctx
 * @returns {{items: object[], ignored: string[]}}
 */
export function parseQuickEntry(text, ctx) {
  const items = [];
  const ignored = [];
  const categories = ctx.categories?.length ? ctx.categories : ['Other'];
  const active = (ctx.loans || []).filter((l) => l.status === 'active');

  for (const clause of splitClauses(text)) {
    const ws = words(clause);
    const amount = findAmount(ws);
    if (!amount) { ignored.push(clause); continue; }

    const rest = ws.filter((_, i) => !amount.used.has(i));
    const { best, candidates, tokens } = matchPeople(rest, ctx.people || []);
    const date = parseDate(rest, ctx.today);
    const item = { clause, amount: amount.paise, date, person_id: null, candidates: [], loan_id: null, loans: [], category: null, issues: [] };

    const hasNe = hasAny(rest, NE);
    const hasKo = hasAny(rest, KO);
    const hasSe = hasAny(rest, SE);
    const english = !hasNe && !hasKo && !/\b(ne|ko)\b/.test(norm(clause));
    const udhar = hasAny(rest, UDHAR);
    const gives = hasAny(rest, GIVE_VERBS);
    const gets = hasAny(rest, GET_VERBS);
    const takes = hasAny(rest, TAKE_VERBS);
    const known = new Set(tokens);
    const unknown = !best && candidates.length === 0 ? unknownNameBefore(rest, [...NE, ...KO, ...(hasSe ? SE.slice(0, 2) : [])], known) : null;

    const someone = best || candidates.length > 0 || unknown;

    if (!someone) {
      // No person: household money.
      if (hasAny(rest, INCOME_WORDS) || (gets && !hasAny(rest, EXPENSE_WORDS) && !guessCategory(rest, categories).guessed)) {
        item.kind = 'income';
        item.category = hasAny(rest, INCOME_WORDS) ? rest.map(clean).find((w) => INCOME_WORDS.includes(w)) : null;
      } else {
        item.kind = 'expense';
        const g = guessCategory(rest, categories);
        item.category = g.category;
        if (!g.guessed) item.issues.push('category_guess');
      }
      items.push(item);
      continue;
    }

    // A person is involved.
    if (best) item.person_id = best.id;
    else if (candidates.length > 1) { item.candidates = candidates.map((p) => ({ id: p.id, name: p.name })); item.issues.push('person_ambiguous'); }
    else if (unknown) { item.new_person_name = unknown.charAt(0).toUpperCase() + unknown.slice(1); item.issues.push('person_unknown'); }

    const pid = best?.id;
    const personLoans = pid ? active.filter((l) => l.person_id === pid) : [];
    const lentLoans = personLoans.filter((l) => l.direction === 'lent');
    const borrowedLoans = personLoans.filter((l) => l.direction === 'borrowed');

    // Who is the giver? "<P> ne ... diye" / "P paid" / "received from P" = P gives us.
    // "<P> ko ... diye" / "paid P" / "lent P" = we give P.
    let pGivesUs;
    if (hasNe) pGivesUs = true;
    else if (hasKo) pGivesUs = false;
    else if (hasSe && (gets || takes || udhar || !gives)) pGivesUs = true;
    else if (english && hasAny(rest, ['received', 'got'])) pGivesUs = true;
    else if (english && hasAny(rest, ['borrowed'])) pGivesUs = true;
    else if (english && hasAny(rest, ['paid', 'gave', 'sent', 'lent', 'give', 'pay', 'send']) && !hasAny(rest, ['me', 'us'])) {
      // "paid Ramesh 3000": person comes after the verb.
      const verbIdx = rest.findIndex((w) => ['paid', 'gave', 'sent', 'lent', 'give', 'pay', 'send'].includes(clean(w)));
      const personIdx = rest.findIndex((w) => tokens.includes(clean(w)));
      pGivesUs = personIdx >= 0 && verbIdx >= 0 ? personIdx < verbIdx : false;
    } else pGivesUs = gets && !gives ? true : false;

    if (pGivesUs) {
      const asLender = udhar || takes || hasAny(rest, ['borrowed', 'लिया', 'लिए']) || (!pid ? false : lentLoans.length === 0 && borrowedLoans.length > 0);
      if (asLender || (pid && lentLoans.length === 0 && udhar)) {
        item.kind = 'borrow';
      } else {
        item.kind = 'receive';
        if (pid) {
          item.loans = lentLoans.map((l) => ({ id: l.id, start_date: l.start_date, totalOwed: l.totalOwed }));
          if (lentLoans.length === 1) item.loan_id = lentLoans[0].id;
          else if (lentLoans.length > 1) item.issues.push('loan_ambiguous');
          else { item.kind = 'borrow'; item.issues.push('no_open_loan'); }
        } else if (item.new_person_name) item.issues.push('no_open_loan');
      }
    } else if (pid && borrowedLoans.length > 0 && lentLoans.length === 0 && !udhar) {
      item.kind = 'repay';
      item.loans = borrowedLoans.map((l) => ({ id: l.id, start_date: l.start_date, totalOwed: l.totalOwed }));
      if (borrowedLoans.length === 1) item.loan_id = borrowedLoans[0].id;
      else item.issues.push('loan_ambiguous');
    } else {
      item.kind = 'lend';
      if (pid && borrowedLoans.length > 0 && lentLoans.length === 0 && udhar) item.issues.push('lend_or_repay');
      if (pid && lentLoans.length > 0) item.issues.push('lend_new_or_topup');
      item.loans = lentLoans.map((l) => ({ id: l.id, start_date: l.start_date, totalOwed: l.totalOwed }));
    }
    items.push(item);
  }
  return { items, ignored };
}
