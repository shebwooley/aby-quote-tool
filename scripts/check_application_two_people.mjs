// check_application_two_people.mjs - two people answering one setup-questions link (F-695, 11-23 review:
// "two people on one link erase each other's answers"). Eric 12-02-2026: merge; a submit over answers the signer never saw stops.
//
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
const post = (url, body) => new Request('https://x.test' + url, { method: 'POST', body: JSON.stringify(body) });
const save = async (env, answers, touched, cleared) => {
  const a = Object.assign({}, answers);
  if (touched) a._touched = touched;
  if (cleared) a._cleared = cleared;
  const r = await handleSaveApplication(T, post('', { answers: a }), env);
  return { status: r.status, body: await r.json() };
};
const submit = async (env, answers, touched) => {
  const a = Object.assign({}, answers); if (touched) a._touched = touched;
  const r = await handleSubmitApplication(T, post('', { submittedBy: 'Pat', submittedEmail: 'pat@example.invalid', confirmed: true,
    signatureImage: 'data:image/png;base64,' + 'A'.repeat(2000), answers: a }), env, null, null);
  return { status: r.status, body: await r.json() };
};
const get = async (env) => (await handleGetApplication(T, env)).json();

const T = 'abcdefghjkmnpqrs';
console.log('TWO PEOPLE ON ONE LINK (F-695)\n');
{
  const { db, env } = fresh(T);
  // Both opened the empty page. Pat types the legal name, Sam types the city.
  await save(env, { 'co.legalName': 'Acme' }, ['co.legalName']);
  const b = await save(env, { 'co.city': 'Austin' }, ['co.city']);
  let g = await get(env);
  check('the second person\'s save keeps the first person\'s answer', g.answers['co.legalName'] === 'Acme', JSON.stringify(g.answers));
  check('...and adds its own', g.answers['co.city'] === 'Austin', JSON.stringify(g.answers));
  check('...and tells the second page someone else is answering too', b.body.othersChanged === true, JSON.stringify(b.body));
  // Pat's page still has no city and changes only the name.
  const a2 = await save(env, { 'co.legalName': 'Acme LLC' }, ['co.legalName']);
  g = await get(env);
  check('a page that never showed the city does not erase it', g.answers['co.city'] === 'Austin' && g.answers['co.legalName'] === 'Acme LLC', JSON.stringify(g.answers));
  check('...and is told so', a2.body.othersChanged === true, JSON.stringify(a2.body));
  // Both change the same answer: the later save wins.
  await save(env, { 'co.legalName': 'Acme LLC', 'co.city': 'Dallas' }, ['co.city']);
  await save(env, { 'co.legalName': 'Acme LLC', 'co.city': 'Waco' }, ['co.city']);
  g = await get(env);
  check('the same answer changed by both: the later save wins', g.answers['co.city'] === 'Waco', JSON.stringify(g.answers));
  // Erasing is a change too.
  await save(env, { 'co.city': 'Waco' }, ['co.legalName']);
  g = await get(env);
  check('erasing an answer still erases it', g.answers['co.legalName'] === undefined && g.answers['co.city'] === 'Waco', JSON.stringify(g.answers));
  // An erased prefill stays erased through the other person's save.
  await save(env, { 'co.city': 'Waco' }, ['co.street'], ['co.street']);
  await save(env, { 'co.city': 'Waco', 'co.zip': '76701' }, ['co.zip']);
  g = await get(env);
  check('an erased prefilled answer stays erased after someone else saves', (g.cleared || []).indexOf('co.street') >= 0, JSON.stringify(g.cleared));
  const all = { 'co.city': 'Waco', 'co.zip': '76701' };
  const same = await save(env, all, []);
  check('a page that holds everything is not told someone else is answering', same.body.othersChanged === false, JSON.stringify(same.body));
  // A page from before this change (no list) still saves the whole set.
  const old = await save(env, { 'co.city': 'Waco', 'co.zip': '76701', 'co.ein': '12-3456789' });
  g = await get(env);
  check('a page from before this change still saves (whole set)', old.status === 200 && g.answers['co.ein'] === '12-3456789', old.status + ' ' + JSON.stringify(g.answers));
  db.close();
}
{
  const { db, env } = fresh(T);
  await save(env, { 'co.legalName': 'Acme' }, ['co.legalName']);
  await save(env, { 'co.city': 'Austin' }, ['co.city']);
  // Pat signs on a page that never showed Sam's city.
  const s1 = await submit(env, { 'co.legalName': 'Acme' }, []);
  let g = await get(env);
  check('a submit over answers the signer never saw stops (409)', s1.status === 409 && s1.body.error === 'changed', s1.status + ' ' + JSON.stringify(s1.body));
  check('...says to reload, check and sign again', /reload the page/.test(s1.body.message || ''), s1.body.message);
  check('...and the application is still a draft with both answers', g.status === 'draft' && g.answers['co.city'] === 'Austin', g.status + ' ' + JSON.stringify(g.answers));
  // After reloading, the page holds both.
  const s2 = await submit(env, { 'co.legalName': 'Acme', 'co.city': 'Austin' }, []);
  g = await get(env);
  check('after a reload the submit goes through', s2.status === 200 && g.status === 'submitted', s2.status + ' ' + g.status);
  db.close();
}
{
  const { db, env } = fresh(T);
  await save(env, { 'co.legalName': 'Acme' }, ['co.legalName']);
  const s = await submit(env, { 'co.legalName': 'Acme Inc' }, ['co.legalName']);
  check('a submit that only changed its own answers goes through', s.status === 200, s.status + ' ' + JSON.stringify(s.body));
  db.close();
}
console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
