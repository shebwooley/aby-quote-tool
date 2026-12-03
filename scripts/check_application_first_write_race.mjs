// check_application_first_write_race.mjs - two first-ever posts on one setup-questions link at the same moment
// (two tabs, or a save still in flight when Submit is pressed). F-695, 11-23-2026 review, "duplicate posts".
//
// Before the fix both posts found no row, both tried to INSERT, the unique index on share_token refused the second,
// and the page said "Not saved" (or "That did not go through") although the employer had done nothing wrong.
// Runs the real handlers in lib/application.js against node:sqlite wrapped to look like D1.
//
//   node scripts/check_application_first_write_race.mjs
import { DatabaseSync } from 'node:sqlite';
import {
  APPLICATION_MIGRATIONS, handleSubmitApplication, handleGetApplication, handleSaveApplication,
} from '../lib/application.js';

let fails = 0;
const check = (name, cond, detail) => {
  console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : '  <- ' + detail));
  if (!cond) fails++;
};

// D1's driver is async, so two handlers started together read before either writes: the real race.
function d1(db) {
  return {
    prepare(sql) {
      let args = [];
      const tick = () => new Promise((r) => setImmediate(r));
      const st = {
        bind(...a) { args = a; return st; },
        async first() { await tick(); return db.prepare(sql).get(...args) || null; },
        async run() {
          await tick();
          try { const r = db.prepare(sql).run(...args); return { meta: { changes: Number(r.changes) } }; }
          catch (e) { throw new Error('D1_ERROR: ' + e.message); }
        },
        async all() { await tick(); return { results: db.prepare(sql).all(...args) }; },
      };
      return st;
    },
  };
}

function fresh(token) {
  const db = new DatabaseSync(':memory:');
  db.exec("CREATE TABLE quotes (id TEXT, quote_number TEXT, client_name TEXT, effective_date TEXT, broker_name TEXT, " +
          "broker_agency TEXT, broker_phone TEXT, broker_email TEXT, products TEXT, share_token TEXT)");
  db.exec("CREATE TABLE commitments (id TEXT, share_token TEXT, submitted_at TEXT, employer_name TEXT, products TEXT, " +
          "address TEXT, city_state_zip TEXT, auth_signer TEXT, auth_title TEXT, auth_email TEXT, auth_phone TEXT, " +
          "hr_contact TEXT, hr_title TEXT, hr_email TEXT, hr_phone TEXT, start_date TEXT, broker_email TEXT)");
  APPLICATION_MIGRATIONS.forEach((m) => db.exec(m.sql));
  db.prepare('INSERT INTO quotes VALUES (?,?,?,?,?,?,?,?,?,?)').run('q1', 'TX000001-TEST-C', 'Test Employer', '2027-01-01',
    'Broker', 'Agency', '', 'b@example.invalid', JSON.stringify([{ id: 'hra', name: 'Health Reimbursement Arrangement' }]), token);
  db.prepare('INSERT INTO commitments (id, share_token, submitted_at, employer_name, products) VALUES (?,?,?,?,?)')
    .run('c1', token, '2026-10-01T00:00:00Z', 'Test Employer', JSON.stringify(['HRA']));
  return { db, env: { DB: d1(db) } };
}
const save = (token, env, answers) => handleSaveApplication(token,
  new Request('https://x.test', { method: 'POST', body: JSON.stringify({ answers }) }), env);
const submit = (token, env, answers) => handleSubmitApplication(token, new Request('https://x.test', { method: 'POST',
  body: JSON.stringify({ submittedBy: 'Pat', submittedEmail: 'pat@example.invalid', confirmed: true,
    signatureImage: 'data:image/png;base64,' + 'A'.repeat(2000), answers }) }), env, null, null);

console.log('TWO FIRST-EVER POSTS ON ONE LINK (F-695)\n');
const T = 'abcdefghjkmnpqrs';
{
  const { db, env } = fresh(T);
  const [a, b] = await Promise.all([save(T, env, { 'co.legalName': 'Tab One' }), save(T, env, { 'co.legalName': 'Tab Two' })]);
  check('two first saves at once: both answer 200', a.status === 200 && b.status === 200, a.status + ' / ' + b.status);
  const n = db.prepare('SELECT COUNT(*) AS n FROM applications').get().n;
  check('...and there is still exactly one application row', Number(n) === 1, String(n));
  const g = await (await handleGetApplication(T, env)).json();
  check('...holding one of the two answers', ['Tab One', 'Tab Two'].includes(g.answers['co.legalName']), JSON.stringify(g.answers));
  db.close();
}
{
  const { db, env } = fresh(T);
  const [s, sub] = await Promise.all([save(T, env, { 'co.legalName': 'Draft' }), submit(T, env, { 'co.legalName': 'Signed' })]);
  check('a first save still in flight when Submit is pressed: the submit answers 200', sub.status === 200, String(sub.status));
  const g = await (await handleGetApplication(T, env)).json();
  check('...the application ends SUBMITTED', g.status === 'submitted', g.status);
  check('...the late save never overwrites the signed answers', g.answers['co.legalName'] === 'Signed' || s.status === 200 && g.answers['co.legalName'] === 'Signed',
    JSON.stringify(g.answers) + ' save ' + s.status);
  db.close();
}

console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
