// check_application_hidden_export.mjs - 12-02-2026 (F-695, 11-23 review: "hidden answers still exported").
// A follow-up answered and then hidden by a later choice must not reach the JSON export; the stored answers stay.
//   node scripts/check_application_hidden_export.mjs
import { DatabaseSync } from 'node:sqlite';
import { APPLICATION_MIGRATIONS, applicationForExport, shownAnswers } from '../lib/application.js';

let fails = 0;
const check = (name, cond, detail) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : '  <- ' + detail)); if (!cond) fails++; };
console.log('HIDDEN ANSWERS ARE NOT EXPORTED (12-02-2026)\n');

// A different mailing address, then "same as the street address" ticked: the mailing lines are hidden.
let a = shownAnswers({ 'co.legalName': 'X', 'co.mailingSame': false, 'co.mailStreet': '1 Main', 'co.mailCity': 'Austin' });
check('shown while the question is shown', a['co.mailStreet'] === '1 Main', JSON.stringify(a));
a = shownAnswers({ 'co.legalName': 'X', 'co.mailingSame': true, 'co.mailStreet': '1 Main', 'co.mailCity': 'Austin' });
check('dropped once a later choice hides it', a['co.mailStreet'] === undefined && a['co.mailCity'] === undefined && a['co.legalName'] === 'X', JSON.stringify(a));
// Two levels: ABY issues FSA payments -> by check -> where checks go. Turning off the first hides both below it.
a = shownAnswers({ 'fsa.abyIssues': false, 'fsa.issueHow': ['By check'], 'fsa.checksTo': 'Employee home' });
check('a hidden question hides its own follow-ups too', a['fsa.issueHow'] === undefined && a['fsa.checksTo'] === undefined, JSON.stringify(a));
a = shownAnswers({ 'fsa.abyIssues': true, 'fsa.issueHow': ['By check'], 'fsa.checksTo': 'Employee home' });
check('the chain is kept when every step is shown', a['fsa.checksTo'] === 'Employee home', JSON.stringify(a));

// Through the real export, from a stored row.
const db = new DatabaseSync(':memory:');
APPLICATION_MIGRATIONS.forEach((m) => db.exec(m.sql));
const stored = { 'co.legalName': 'X', 'co.mailingSame': true, 'co.mailStreet': '1 Main' };
db.prepare("INSERT INTO applications (id, share_token, answers, status, created_at, updated_at) VALUES ('a1','tok',?, 'submitted','2026-12-02','2026-12-02')").run(JSON.stringify(stored));
const env = { DB: { prepare(sql) { let x = []; const st = { bind(...y) { x = y; return st; }, async first() { return db.prepare(sql).get(...x) || null; } }; return st; } } };
const ex = await applicationForExport(env, 'tok');
check('the export leaves out the hidden answer, in both lists', ex && ex.answers['co.mailStreet'] === undefined && !ex.answers_labeled.some((r) => r.key === 'co.mailStreet') && ex.answers['co.legalName'] === 'X', JSON.stringify(ex && ex.answers));
check('the stored answers are untouched', JSON.parse(db.prepare("SELECT answers FROM applications WHERE id='a1'").get().answers)['co.mailStreet'] === '1 Main', '');
console.log(fails ? `\n${fails} failed` : '\ncheck_application_hidden_export: all passed');
process.exit(fails ? 1 : 0);
