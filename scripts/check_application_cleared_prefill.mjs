// check_application_cleared_prefill.mjs - 12-02-2026 (F-695, 11-23 review: "a prefilled answer cannot be cleared").
// An answer the signed authorization filled in (the HR contact, say) and the employer then ERASED must stay erased:
// a blank answer is stored as ABSENT, so before this fix the next load filled it back in. Runs the real handlers in
// lib/application.js against an in-memory SQLite database (no wrangler, no network), like check_application_signature.
//
//   node scripts/check_application_cleared_prefill.mjs
import { DatabaseSync } from 'node:sqlite';
import { readFileSync } from 'node:fs';
import {
  APPLICATION_MIGRATIONS, handleGetApplication, handleSaveApplication, handleSubmitApplication, handleAdminSaveApplication,
} from '../lib/application.js';

let fails = 0;
const check = (name, cond, detail) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : '  <- ' + detail)); if (!cond) fails++; };
function d1(db) {
  return { prepare(sql) { let a = []; const st = { bind(...x) { a = x; return st; }, async first() { return db.prepare(sql).get(...a) || null; },
    async run() { const r = db.prepare(sql).run(...a); return { meta: { changes: Number(r.changes) } }; }, async all() { return { results: db.prepare(sql).all(...a) }; } }; return st; } };
}
const TOKEN = 'abcdefghjkmnpqrs';
const db = new DatabaseSync(':memory:');
db.exec("CREATE TABLE quotes (id TEXT, quote_number TEXT, client_name TEXT, effective_date TEXT, broker_name TEXT, broker_agency TEXT, broker_phone TEXT, broker_email TEXT, products TEXT, share_token TEXT)");
db.exec("CREATE TABLE commitments (id TEXT, share_token TEXT, submitted_at TEXT, employer_name TEXT, products TEXT, address TEXT, city_state_zip TEXT, auth_signer TEXT, auth_title TEXT, auth_email TEXT, auth_phone TEXT, hr_contact TEXT, hr_title TEXT, hr_email TEXT, hr_phone TEXT, start_date TEXT, broker_email TEXT)");
APPLICATION_MIGRATIONS.forEach((m) => db.exec(m.sql));
db.prepare('INSERT INTO quotes VALUES (?,?,?,?,?,?,?,?,?,?)').run('q1', 'TX000001-TEST-C', 'Test Employer', '2027-01-01', 'Broker', 'Agency', '', 'b@example.invalid', JSON.stringify([{ id: 'hra', name: 'Health Reimbursement Arrangement' }]), TOKEN);
db.prepare('INSERT INTO commitments (id, share_token, submitted_at, employer_name, products, hr_contact, hr_email) VALUES (?,?,?,?,?,?,?)')
  .run('c1', TOKEN, '2026-10-01T00:00:00Z', 'Test Employer', JSON.stringify(['HRA']), 'Old HR Person', 'oldhr@example.invalid');
const env = { DB: d1(db) };
const get = async () => (await handleGetApplication(TOKEN, env)).json();
const save = async (answers) => (await handleSaveApplication(TOKEN, new Request('https://x.test/a', { method: 'POST', body: JSON.stringify({ answers }) }), env)).json();

console.log('AN ERASED PREFILLED ANSWER STAYS ERASED (12-02-2026)\n');
let j = await get();
check('the authorization fills in the HR contact', j.prefill['contact.hr.name'] === 'Old HR Person', JSON.stringify(j.prefill));
// The page saves what it holds: the prefills, then the employer erases the HR name.
await save({ ...j.prefill });
await save({ ...j.prefill, 'contact.hr.name': '', _cleared: ['contact.hr.name'] });
j = await get();
check('after erasing it, a reload does NOT fill it back in', j.prefill['contact.hr.name'] === undefined && j.answers['contact.hr.name'] === undefined, JSON.stringify({ p: j.prefill['contact.hr.name'], a: j.answers['contact.hr.name'] }));
check('the page is told which answer was erased', Array.isArray(j.cleared) && j.cleared.includes('contact.hr.name'), JSON.stringify(j.cleared));
check('the other prefills still come back', j.prefill['contact.hr.email'] === 'oldhr@example.invalid' || j.answers['contact.hr.email'] === 'oldhr@example.invalid', JSON.stringify(j));
check('the erased list is not an answer (never exported as a question)', j.answers._cleared === undefined, JSON.stringify(j.answers));
check('a made-up key in the erased list is dropped', (await save({ 'contact.hr.name': '', _cleared: ['contact.hr.name', 'not.a.question'] })).ok && !(await get()).cleared.includes('not.a.question'), '');
// Typing a new answer in that box later wins.
await save({ 'contact.hr.name': 'New HR Person' });
j = await get();
check('typing a new answer later keeps it and ends the erasure', j.answers['contact.hr.name'] === 'New HR Person' && !j.cleared.includes('contact.hr.name'), JSON.stringify(j));
// Erase again, then ABY edits another answer from its screen: the erasure survives.
await save({ 'contact.hr.name': '', _cleared: ['contact.hr.name'] });
await handleAdminSaveApplication(new Request('https://x.test/b', { method: 'POST', body: JSON.stringify({ cid: 'c1', answers: { 'co.legalName': 'Test Employer LLC' } }) }), env);
j = await get();
check('an ABY edit to another answer keeps the erasure', j.prefill['contact.hr.name'] === undefined && j.cleared.includes('contact.hr.name'), JSON.stringify(j.cleared));
// The page code sends the list on save AND on submit.
const page = readFileSync(new URL('../public/assets/js/apply.js', import.meta.url), 'utf8');
check('the page sends the erased list when it saves and when it submits', (page.match(/answers: withCleared\(\)/g) || []).length === 2, '');
check('erasing a prefilled answer adds it to the list', /isBlank\(v\)\) state\.cleared\.push\(k\)/.test(page), '');
console.log(fails ? `\n${fails} failed` : '\ncheck_application_cleared_prefill: all passed');
process.exit(fails ? 1 : 0);
