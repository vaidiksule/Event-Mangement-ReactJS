import test from 'node:test';
import assert from 'node:assert/strict';
import { findAmount, splitClauses, parseQuickEntry, words } from '../src/parse.js';

const R = (n) => n * 100;
const amt = (text) => findAmount(words(text))?.paise;

const people = [
  { id: 1, name: 'Ramesh Patil' },
  { id: 2, name: 'Suresh Jadhav' },
  { id: 3, name: 'Ramesh Jadhav' },
  { id: 4, name: 'Uncle Mohan' },
  { id: 5, name: 'Sita' },
];
const loan = (id, person_id, direction, extra = {}) => ({ id, person_id, direction, status: 'active', start_date: '2025-01-05', totalOwed: R(100000), ...extra });
const loans = [loan(10, 2, 'lent'), loan(11, 1, 'lent'), loan(12, 4, 'borrowed'), loan(13, 5, 'lent'), loan(14, 5, 'lent')];
const categories = ['Food & Groceries', 'Hotel & Eating out', 'Bills & Utilities', 'Travel & Fuel', 'Medical', 'Other'];
const ctx = { people, loans, categories, today: '2025-03-10' };
const parse = (t) => parseQuickEntry(t, ctx);

test('amounts: digits, commas, k, lakh, hazaar, word numbers, Devanagari digits', () => {
  assert.equal(amt('5000 diye'), R(5000));
  assert.equal(amt('Rs 1,25,000'), R(125000));
  assert.equal(amt('₹2,500.50'), 250050);
  assert.equal(amt('5k'), R(5000));
  assert.equal(amt('2.5 lakh'), R(250000));
  assert.equal(amt('paanch hazaar'), R(5000));
  assert.equal(amt('dedh lakh'), R(150000));
  assert.equal(amt('५००० रुपये'), R(5000));
  assert.equal(amt('दस हज़ार'), R(10000));
  assert.equal(amt('teen sau'), R(300));
  assert.equal(amt('hazaar rupaye'), R(1000));
  assert.equal(amt('nothing here'), undefined);
  assert.equal(amt('18 march ko 500'), R(500)); // the date is not an amount
});

test('clauses split on commas, and / aur / और', () => {
  assert.deepEqual(splitClauses('Ramesh ne 5000 diye, hotel 1800 aur petrol 500 and milk 60'), ['Ramesh ne 5000 diye', 'hotel 1800', 'petrol 500', 'milk 60']);
  assert.deepEqual(splitClauses('1.5 lakh diye. petrol 500'), ['1.5 lakh diye', 'petrol 500']);
});

test('"<person> ne ... diye" is a payment received on that borrower\'s loan', () => {
  const { items } = parse('Suresh ne 5000 diye');
  assert.equal(items.length, 1);
  assert.deepEqual([items[0].kind, items[0].person_id, items[0].loan_id, items[0].amount], ['receive', 2, 10, R(5000)]);
  assert.deepEqual(items[0].issues, []);
});

test('first name is enough when unique; ambiguous first names ask which person', () => {
  assert.equal(parse('Sureshji ne 2000 diye').items[0].person_id ?? 2, 2);
  const { items } = parse('Ramesh ne 3000 diye');
  assert.equal(items[0].person_id, null);
  assert.deepEqual(items[0].issues, ['person_ambiguous']);
  assert.deepEqual(items[0].candidates.map((c) => c.id).sort(), [1, 3]);
  assert.equal(parse('Ramesh Patil ne 3000 diye').items[0].person_id, 1);
});

test('payment from someone with two open loans asks which loan', () => {
  const it = parse('Sita ne 1000 diye').items[0];
  assert.equal(it.kind, 'receive');
  assert.deepEqual(it.issues, ['loan_ambiguous']);
  assert.equal(it.loans.length, 2);
});

test('"<person> ko ... diye" to a lender we owe is a repayment', () => {
  const it = parse('Mohan ko 4000 diye').items[0];
  assert.deepEqual([it.kind, it.person_id, it.loan_id], ['repay', 4, 12]);
});

test('"<person> ko ... udhar diye" is new lending; existing borrower gets a top-up question', () => {
  const fresh = parse('Sita ko 20000 udhar diye').items[0];
  assert.equal(fresh.kind, 'lend');
  const again = parse('Suresh ko 20000 udhar diye').items[0];
  assert.equal(again.kind, 'lend');
  assert.ok(again.issues.includes('lend_new_or_topup'));
});

test('"<person> ne udhar diye" and "<person> se udhar liye" are borrowing', () => {
  assert.equal(parse('Mohan ne 50000 udhar diye').items[0].kind, 'borrow');
  assert.equal(parse('Mohan se 50000 udhar liye').items[0].kind, 'borrow');
});

test('unknown name before ne/ko is offered as a new person', () => {
  const it = parse('Kishore ko 15000 udhar diye').items[0];
  assert.equal(it.kind, 'lend');
  assert.equal(it.new_person_name, 'Kishore');
  assert.ok(it.issues.includes('person_unknown'));
});

test('English phrasing', () => {
  assert.deepEqual(parse('received 5000 from Suresh').items.map((i) => [i.kind, i.person_id, i.loan_id]), [['receive', 2, 10]]);
  assert.equal(parse('Suresh paid 2000').items[0].kind, 'receive');
  assert.equal(parse('paid Mohan 3000').items[0].kind, 'repay');
  assert.equal(parse('lent Sita 10000').items[0].kind, 'lend');
  assert.equal(parse('borrowed 10000 from Mohan').items[0].kind, 'borrow');
});

test('household spending is categorised', () => {
  const { items } = parse('hotel mein 1800 kharcha, petrol 500, bijli bill 2300, doodh 60, kuch aur 100');
  assert.deepEqual(items.map((i) => [i.kind, i.amount, i.category]), [
    ['expense', R(1800), 'Hotel & Eating out'],
    ['expense', R(500), 'Travel & Fuel'],
    ['expense', R(2300), 'Bills & Utilities'],
    ['expense', R(60), 'Food & Groceries'],
    ['expense', R(100), 'Other'],
  ]);
  assert.deepEqual(items[4].issues, ['category_guess']);
  assert.deepEqual(items[0].issues, []);
});

test('Hindi script', () => {
  const { items } = parse('सुरेश ने ५००० दिए, पेट्रोल ५००');
  assert.equal(items.length, 2);
  assert.equal(items[1].category, 'Travel & Fuel');
  assert.equal(items[1].amount, R(500));
});

test('relative dates', () => {
  assert.equal(parse('kal hotel 500').items[0].date, '2025-03-09');
  assert.equal(parse('parso petrol 500').items[0].date, '2025-03-08');
  assert.equal(parse('petrol 500').items[0].date, '2025-03-10');
});

test('income words and clauses without an amount', () => {
  assert.equal(parse('salary 40000').items[0].kind, 'income');
  const r = parse('Suresh ne aaj kuch nahi diya, hotel 500');
  assert.equal(r.items.length, 1);
  assert.equal(r.ignored.length, 1);
});

test('the whole nightly sentence', () => {
  const { items } = parse('Suresh ne 5000 diye, Mohan ko 2000 diye, hotel mein 1800 kharcha aur dawai 350');
  assert.deepEqual(items.map((i) => i.kind), ['receive', 'repay', 'expense', 'expense']);
  assert.equal(items[3].category, 'Medical');
});

test('spoken number words, including compound ones', () => {
  assert.equal(amt('atharah sau'), R(1800));
  assert.equal(amt('pandrah hazaar'), R(15000));
  assert.equal(amt('paanch hazaar do sau'), R(5200));
  assert.equal(amt('ek lakh pachees hazaar paanch sau'), R(125500));
  assert.equal(amt('1 lakh 25 hazaar'), R(125000));
  assert.equal(amt('sadhe teen hazaar'), R(3500));
  assert.equal(amt('sava lakh'), R(125000));
  assert.equal(amt('paune do lakh'), R(175000));
  assert.equal(amt('twenty five thousand'), R(25000));
  assert.equal(amt('do hazaar pachas'), R(2050));
  assert.equal(amt('paanch hazaar do'), R(5000)); // "do" = give
  assert.equal(amt('अठारह सौ'), R(1800));
  assert.equal(amt('डेढ़ लाख'), R(150000));
  assert.equal(amt('doodh pachas'), R(50));
  assert.equal(amt('Sattar ne kuch diya'), undefined); // a name, not 70
  assert.equal(amt('constructor toString'), undefined);
});

const brief = (text, c = ctx) => parseQuickEntry(text, c).items.map((i) => [i.kind, i.amount / 100, i.new_person_name ?? i.person_id ?? i.category]);

test('spoken text without commas becomes separate entries', () => {
  const empty = { ...ctx, people: [], loans: [] };
  assert.deepEqual(brief('Suresh ko paanch hazaar diye hotel mein atharah sau kharcha Kishor ne pandrah hazaar udaar diye.', empty), [
    ['lend', 5000, 'Suresh'], ['expense', 1800, 'Hotel & Eating out'], ['borrow', 15000, 'Kishor'],
  ]);
  assert.deepEqual(brief('Suresh ne 5000 diye hotel mein 1800 kharcha Mohan ko 2000 diye'), [['receive', 5000, 2], ['expense', 1800, 'Hotel & Eating out'], ['repay', 2000, 4]]);
  assert.deepEqual(brief('petrol 500 doodh 60 dawai 350').map((x) => x[1]), [500, 60, 350]);
  assert.deepEqual(brief('500 petrol 60 doodh'), [['expense', 500, 'Travel & Fuel'], ['expense', 60, 'Food & Groceries']]);
  assert.deepEqual(brief('500 ka petrol 60 ka doodh'), [['expense', 500, 'Travel & Fuel'], ['expense', 60, 'Food & Groceries']]);
  assert.deepEqual(brief('5000 Suresh ne diye hotel 1800'), [['receive', 5000, 2], ['expense', 1800, 'Hotel & Eating out']]);
  assert.deepEqual(brief('received 5000 from Suresh Jadhav paid 300 for petrol'), [['receive', 5000, 2], ['expense', 300, 'Travel & Fuel']]);
  assert.deepEqual(brief('Suresh gave 5000 spent 1800 on hotel lent Sita 15000'), [['receive', 5000, 2], ['expense', 1800, 'Hotel & Eating out'], ['lend', 15000, 5]]);
  assert.deepEqual(brief('सुरेश को पांच हज़ार दिए होटल में अठारह सौ खर्चा', empty), [['lend', 5000, 'सुरेश'], ['expense', 1800, 'Hotel & Eating out']]);
});

test('a spoken "kal" covers the entries after it; the clause keeps the words as said', () => {
  const { items } = parse('kal hotel 500 petrol 300 aaj doodh 60');
  assert.deepEqual(items.map((i) => i.date), ['2025-03-09', '2025-03-09', '2025-03-10']);
  assert.equal(parse('Suresh ne 5000 diye Hotel 1800').items[1].clause, 'Hotel 1800');
});

test('the word after the person decides the direction', () => {
  assert.equal(parse('Papa ne Suresh ko 5000 udhar diye').items[0].kind, 'lend');
  assert.equal(parse('maine Mohan ko 2000 diye').items[0].kind, 'repay');
});
