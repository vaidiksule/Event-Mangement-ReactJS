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
  __proto__: null, k: 1e3, hazaar: 1e3, hajar: 1e3, hazar: 1e3, thousand: 1e3, 'हज़ार': 1e3, 'हजार': 1e3,
  lakh: 1e5, lakhs: 1e5, lac: 1e5, lacs: 1e5, 'लाख': 1e5,
  crore: 1e7, karod: 1e7, 'करोड़': 1e7, 'करोड': 1e7,
  sau: 100, so: 100, hundred: 100, 'सौ': 100,
};
for (const [w, v] of Object.entries(MULT)) MULT[w.normalize('NFC')] = v;

// Hindi has its own word for every number up to 99, and people spell them many ways in Roman letters.
const NUMBER_WORDS = {
  1: 'ek one एक', 2: 'do two दो', 3: 'teen tin three तीन', 4: 'char chaar four चार', 5: 'paanch panch paach five पांच पाँच',
  6: 'chhe chheh che chah chhah six छह छः छे', 7: 'saat seven सात', 8: 'aath eight आठ', 9: 'nau nine नौ', 10: 'das dus ten दस',
  11: 'gyarah gyara eleven ग्यारह', 12: 'barah bara baarah twelve बारह', 13: 'terah tera thirteen तेरह', 14: 'chaudah choudah fourteen चौदह',
  15: 'pandrah pandra pandhra fifteen पंद्रह पन्द्रह', 16: 'solah sola sixteen सोलह', 17: 'satrah satra seventeen सत्रह', 18: 'atharah athara attharah eighteen अठारह',
  19: 'unnis unnees nineteen उन्नीस', 20: 'bees bis twenty बीस', 21: 'ikkis ikkees इक्कीस', 22: 'bais baees बाईस बाइस', 23: 'teis teyis तेईस तेइस',
  24: 'chaubis chaubees चौबीस', 25: 'pachees pachis pacchis पच्चीस', 26: 'chhabbis chabbis छब्बीस', 27: 'sattais सत्ताईस सत्ताइस', 28: 'atthais athais अट्ठाईस अट्ठाइस',
  29: 'untis unatis उनतीस', 30: 'tees tis thirty तीस', 31: 'ikattis इकतीस', 32: 'battis बत्तीस', 33: 'taintis tentis तैंतीस', 34: 'chauntis चौंतीस',
  35: 'paintis pentis पैंतीस', 36: 'chhattis chattis छत्तीस', 37: 'saintis सैंतीस', 38: 'adtis अड़तीस', 39: 'untalis उनतालीस', 40: 'chalis chalees forty चालीस',
  41: 'iktalis इकतालीस', 42: 'bayalis bayaalis बयालीस', 43: 'taintalis तैंतालीस', 44: 'chauvalis chavalis चौवालीस', 45: 'paintalis pentalis पैंतालीस',
  46: 'chhiyalis छियालीस', 47: 'saintalis सैंतालीस', 48: 'adtalis अड़तालीस', 49: 'unchas उनचास', 50: 'pachas pachaas fifty पचास',
  51: 'ikyavan इक्यावन', 52: 'bavan बावन', 53: 'tirpan तिरपन', 54: 'chauvan चौवन', 55: 'pachpan पचपन', 56: 'chhappan chappan छप्पन',
  57: 'sattavan सत्तावन', 58: 'atthavan अट्ठावन', 59: 'unsath उनसठ', 60: 'saath sath sixty साठ', 61: 'iksath इकसठ', 62: 'basath बासठ',
  63: 'tirsath तिरसठ', 64: 'chausath चौंसठ', 65: 'painsath पैंसठ', 66: 'chhiyasath छियासठ', 67: 'sadsath सड़सठ', 68: 'adsath अड़सठ',
  69: 'unhattar उनहत्तर', 70: 'sattar seventy सत्तर', 71: 'ikhattar इकहत्तर', 72: 'bahattar बहत्तर', 73: 'tihattar तिहत्तर', 74: 'chauhattar चौहत्तर',
  75: 'pachhattar pachattar पचहत्तर', 76: 'chhihattar छिहत्तर', 77: 'satattar सतहत्तर', 78: 'athattar अठहत्तर', 79: 'unasi उन्यासी', 80: 'assi eighty अस्सी',
  81: 'ikyasi इक्यासी', 82: 'bayasi बयासी', 83: 'tirasi तिरासी', 84: 'chaurasi चौरासी', 85: 'pachasi पचासी', 86: 'chhiyasi छियासी',
  87: 'sattasi सत्तासी', 88: 'atthasi अट्ठासी', 89: 'navasi नवासी', 90: 'nabbe nabbey ninety नब्बे', 91: 'ikyanve इक्यानवे', 92: 'banve bayanve बानवे',
  93: 'tiranve तिरानवे', 94: 'chauranve चौरानवे', 95: 'pachanve पचानवे', 96: 'chhiyanve छियानवे', 97: 'sattanve सत्तानवे', 98: 'atthanve अट्ठानवे', 99: 'ninyanve निन्यानवे',
  1.5: 'dedh डेढ़ डेढ', 2.5: 'dhai adhai ढाई अढ़ाई',
};
const nfc = (s) => s.normalize('NFC');
const WORDNUM = Object.create(null);
for (const [n, list] of Object.entries(NUMBER_WORDS)) for (const w of list.split(' ')) WORDNUM[nfc(w)] = Number(n);
const ENGLISH_TENS = new Set(['twenty', 'thirty', 'forty', 'fifty', 'sixty', 'seventy', 'eighty', 'ninety']);
const ENGLISH_UNITS = new Set(['one', 'two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine']);
const FRACTION = { sadhe: 0.5, saadhe: 0.5, 'साढ़े': 0.5, 'साढे': 0.5, sava: 0.25, sawa: 0.25, 'सवा': 0.25, paune: -0.25, pone: -0.25, 'पौने': -0.25 };
for (const [w, v] of Object.entries(FRACTION)) FRACTION[nfc(w)] = v;
const RUPEES = new Set(['rs', 'rupees', 'rupee', 'rupaye', 'rupay', 'rupaiye', 'rupiya', 'rupaya', 'inr', 'रुपये', 'रुपए', 'रुपया', 'रूपये', 'रुपयों']);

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
const UDHAR = ['udhar', 'udhaar', 'udaar', 'udar', 'loan', 'karz', 'karza', 'lend', 'lent', 'borrow', 'borrowed', 'उधार', 'कर्ज', 'कर्ज़', 'लोन'];
const GIVE_VERBS = ['diye', 'diya', 'di', 'dediya', 'dediye', 'dedi', 'de', 'diyea', 'दिए', 'दिये', 'दिया', 'दी', 'दे', 'gave', 'give', 'paid', 'pay', 'sent', 'send', 'lent'];
const GET_VERBS = ['mile', 'mila', 'mili', 'aaye', 'aaya', 'aayi', 'jama', 'bhare', 'bhara', 'bhari', 'bhar', 'lautaye', 'lautaya', 'wapas', 'vapas', 'received', 'got', 'मिले', 'मिला', 'मिली', 'आए', 'आया', 'जमा', 'भरे', 'भरा', 'वापस', 'लौटाए', 'लौटाया'];
const TAKE_VERBS = ['liye', 'liya', 'li', 'le', 'borrowed', 'लिए', 'लिया', 'ली', 'लिये'];
const NE = ['ne', 'ने'];
const KO = ['ko', 'को', 'to'];
const SE = ['se', 'से', 'from'];
const PARTICLES = new Set([...NE, 'ko', 'को', 'se', 'से']);
const STOP = new Set([
  'aaj', 'kal', 'parso', 'today', 'yesterday', 'ne', 'ko', 'se', 'ka', 'ki', 'ke', 'me', 'mein', 'mai', 'main', 'par', 'pe', 'for', 'the', 'a', 'an', 'to', 'from', 'of', 'and', 'aur', 'rs', 'rupees',
  'rupaye', 'rupay', 'rupee', 'rupaiye', 'rupiya', 'rupaya', 'inr', 'papa', 'pitaji', 'पापा', 'पिताजी', 'liye', 'gaye', 'gaya', 'hua', 'hue', 'cash', 'upi', 'online', 'hai', 'tha', 'thi', 'hum', 'humne', 'maine', 'mujhe', 'humko', 'me', 'us', 'we', 'i', 'my', 'our', 'bhi', 'phir', 'then', 'also', 'ji', 'bhai', 'bhaiya', 'sahab', 'shri', 'mr', 'mrs', 'uncle', 'aunty', 'kaka', 'mama', 'dada', 'चाचा', 'आज', 'कल', 'परसों', 'ने', 'को', 'से', 'का', 'की', 'के', 'में', 'पर', 'और', 'भी', 'जी', 'भाई', 'रुपये', 'रुपए', 'है', 'था', 'थी', 'हमने', 'मैंने', 'हमको',
]);

const norm = (s) => String(s).normalize('NFC').toLowerCase().replace(/[०-९]/g, (d) => String(DEVANAGARI_DIGITS.indexOf(d)));
const WORD = /[\p{L}\p{M}\p{N}][\p{L}\p{M}\p{N}.,'’-]*/gu;
export const words = (s) => norm(s).match(WORD) || [];
const clean = (w) => w.replace(/^[.,'’-]+|[.,'’-]+$/g, '');
const hasAny = (ws, list) => ws.some((w) => list.includes(w));

// ---------- amounts ----------

function numeric(token) {
  const t = clean(token.replace(/^₹|^rs\.?/, '')).replace(/,/g, '');
  if (!/^\d+(\.\d+)?(k)?$/.test(t)) return null;
  return t.endsWith('k') ? { v: Number(t.slice(0, -1)), mult: 1e3 } : { v: Number(t), mult: 1 };
}

/** "paanch", "sadhe teen", "twenty five", "5" -> { v, n: words used } */
function numberAt(ws, i) {
  const w = clean(ws[i] ?? '');
  if (w in FRACTION) {
    const next = numberAt(ws, i + 1);
    if (next && !(clean(ws[i + 1]) in FRACTION)) return { v: next.v + FRACTION[w], n: next.n + 1 };
    return FRACTION[w] > 0 && clean(ws[i + 1] ?? '') in MULT ? { v: 1 + FRACTION[w], n: 1 } : null; // "sava lakh"
  }
  const num = numeric(ws[i] ?? '');
  if (num) return { v: num.v * num.mult, n: 1, digits: true, k: num.mult > 1 };
  if (!(w in WORDNUM)) return null;
  const unit = clean(ws[i + 1] ?? '');
  if (ENGLISH_TENS.has(w) && ENGLISH_UNITS.has(unit)) return { v: WORDNUM[w] + WORDNUM[unit], n: 2 };
  return { v: WORDNUM[w], n: 1 };
}

/**
 * The amount starting exactly at word i: { v, n } or null. Reads "5000", "2.5 lakh", "atharah sau" and
 * "ek lakh pachees hazaar paanch sau". `bare` also accepts a number word on its own ("doodh pachas").
 */
function amountAt(ws, i, bare) {
  const first = numberAt(ws, i);
  const w = clean(ws[i]);
  if (!first) return w in MULT && w !== 'k' && w !== 'so' ? { v: MULT[w], n: 1 } : null; // a bare "hazaar" means one
  const after = clean(ws[i + first.n] ?? '');
  if (first.digits && (MONTHS.test(after) || after === 'tarikh' || after === 'तारीख' || clean(ws[i - 1] ?? '') === 'tarikh')) return null; // a date
  let scale = first.k || (first.digits && after === 'so') ? null : MULT[after]; // "gave 5000 so ..."
  if (!scale) return first.digits || bare || RUPEES.has(after) ? { v: first.v, n: first.n } : null;
  let v = first.v * scale;
  let n = first.n + 1;
  for (;;) {
    const next = numberAt(ws, i + n);
    if (!next || next.k) break;
    const m = MULT[clean(ws[i + n + next.n] ?? '')];
    if (m ? m < scale : false) { v += next.v * m; n += next.n + 1; scale = m; continue; }
    // "do hazaar pachas" is 2050, but the "do" of "paanch hazaar do" means "give".
    if (!m && next.v >= 10 && next.v < scale && Number.isInteger(next.v)) { v += next.v; n += next.n; }
    break;
  }
  return { v, n };
}

/** Every amount in a list of words, in order: [{ paise, start, end }] (end is exclusive). */
export function findAmounts(ws, bare = false) {
  const out = [];
  for (let i = 0; i < ws.length;) {
    const a = amountAt(ws, i, bare);
    if (a && a.v > 0 && a.v < 1e10) { out.push({ paise: Math.round(a.v * 100), start: i, end: i + a.n }); i += a.n; } else i++;
  }
  return out;
}

/** The first amount in a clause: { paise, used: Set(word index) } or null. */
export function findAmount(ws) {
  // A lone number word counts only when nothing clearer is there, and not when it is a name ("Sattar ne ...").
  const a = findAmounts(ws)[0] ?? findAmounts(ws, true).find((x) => ws[x.start] && !PARTICLES.has(clean(ws[x.end] ?? '')));
  if (!a) return null;
  return { paise: a.paise, used: new Set(Array.from({ length: a.end - a.start }, (_, j) => a.start + j)) };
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
  if (hasAny(ws, ['aaj', 'today', 'आज'])) return today;
  return null;
}

// ---------- clauses ----------

export function splitClauses(text) {
  return String(text)
    .replace(/\s+/g, ' ')
    .split(/[,;\n]|\.(?=\s|$)|\s(?:aur|and|then|phir|और|फिर)\s/gi)
    .map((s) => s.trim())
    .filter(Boolean);
}

// Speech has no commas: "Suresh ko 5000 diye hotel mein 1800 kharcha Kishor ne 15000 udhar diye". When a clause
// holds more than one amount it is cut after the words that finish each one.
const HINDI_VERBS = new Set([...GIVE_VERBS, ...GET_VERBS, ...TAKE_VERBS, 'kiye', 'kiya', 'ki', 'dala', 'dalwaya', 'bharwaya', 'किए', 'किया', 'डाला', 'kharida', 'khareeda', 'खरीदा']
  .filter((w) => !['gave', 'give', 'paid', 'pay', 'sent', 'send', 'lent', 'received', 'got', 'borrowed'].includes(w)));
const TAIL = new Set([
  ...HINDI_VERBS, ...RUPEES, ...UDHAR.filter((w) => !['lend', 'lent', 'borrow', 'borrowed'].includes(w)),
  'kharcha', 'kharch', 'kharche', 'expense', 'खर्च', 'खर्चा', 'hai', 'hain', 'tha', 'thi', 'the', 'gaya', 'gaye', 'gayi', 'hua', 'hue', 'lage', 'laga', 'है', 'हैं', 'था', 'थी', 'थे', 'गया', 'गए', 'हुआ', 'लगे', 'लगा',
  'byaj', 'byaaj', 'vyaj', 'sood', 'interest', 'kist', 'emi', 'installment', 'cash', 'upi', 'online', 'nakad', 'ब्याज', 'किस्त', 'नकद', 'only',
].map(nfc));
const LINK = new Set(['from', 'to', 'for', 'on', 'in', 'at', 'ka', 'ki', 'ke', 'का', 'की', 'के']);
const ARTICLES = new Set(['the', 'a', 'an', 'my', 'our']);

function splitSpoken(ws, nameWords) {
  const amounts = findAmounts(ws);
  const parts = [];
  let start = 0;
  for (let k = 0; k < amounts.length - 1; k++) {
    const stop = amounts[k + 1].start;
    const is = (i, set) => i < stop && set.has(clean(ws[i]));
    let i = amounts[k].end;
    let verb = false;
    while (i < stop) {
      if (is(i, LINK) && !is(i, HINDI_VERBS) && i + 1 < stop) {
        i++;
        while (is(i, ARTICLES) && i + 1 < stop) i++;
        const known = nameWords.has(clean(ws[i]));
        i++;
        while (known && is(i, nameWords)) i++; // "from Suresh Jadhav"
      } else if (is(i, TAIL)) {
        verb ||= is(i, HINDI_VERBS);
        i++;
      } else break;
    }
    // Amount said first: "5000 Suresh ko diye hotel 1800", "500 petrol 60 doodh".
    const nothingBefore = ws.slice(start, amounts[k].start).every((w) => STOP.has(clean(w)));
    if (!verb && nothingBefore && i < stop) {
      let j = i;
      while (j < stop && !is(j, HINDI_VERBS)) j++;
      const particle = ws.slice(i, j).some((w) => PARTICLES.has(clean(w)));
      if (j < stop && particle) { i = j; while (is(i, TAIL)) i++; } else if (i === amounts[k].end && is(i, new Set(CATEGORY_LOOKUP.keys()))) i++;
    }
    parts.push(ws.slice(start, i));
    start = i;
  }
  parts.push(ws.slice(start));
  return parts;
}

/** Text -> clauses with one amount each: [{ clause, follows }]; `follows`: same breath as the one before it. */
function clausesOf(text, people) {
  const nameWords = new Set(people.flatMap((p) => nameTokens(p.name)));
  return splitClauses(text).flatMap((clause) => {
    const raw = clause.match(WORD) || [];
    const ws = words(clause);
    if (raw.length !== ws.length || findAmounts(ws).length < 2) return [{ clause, follows: false }];
    let at = 0;
    return splitSpoken(ws, nameWords).filter((p) => p.length).map((p, i) => {
      const part = raw.slice(at, at + p.length).join(' ');
      at += p.length;
      return { clause: part, follows: i > 0 };
    });
  });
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

  let lastDate = ctx.today;
  for (const { clause, follows } of clausesOf(text, ctx.people || [])) {
    const ws = words(clause);
    const amount = findAmount(ws);
    if (!amount) { ignored.push(clause); continue; }

    const rest = ws.filter((_, i) => !amount.used.has(i));
    const { best, candidates, tokens } = matchPeople(rest, ctx.people || []);
    const date = parseDate(rest, ctx.today) ?? (follows ? lastDate : ctx.today); // "kal hotel 500 petrol 300"
    lastDate = date;
    const item = { clause, amount: amount.paise, date, person_id: null, candidates: [], loan_id: null, loans: [], category: null, issues: [] };

    // "Papa ne Suresh ko diye": what follows the person's own name decides, not the first ne / ko in the sentence.
    const after = (name) => { const i = rest.findLastIndex((w) => clean(w) === name); return i < 0 ? '' : clean(rest[i + 1] ?? ''); };
    const own = after(tokens.at(-1));
    const hasNe = NE.includes(own) || (!KO.includes(own) && hasAny(rest, NE));
    const hasKo = KO.includes(own) || hasAny(rest, KO);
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
