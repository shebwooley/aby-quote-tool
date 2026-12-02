// check_admin_assistant_loop - runs the assistant's real server code (lifted out of worker.js) against a
// stub database and a stub model, so the loop is proven before a real key exists (F-603, 10-06-2026).
//
//   · the office login is refused (403); no key answers 503 and calls nothing
//   · a tidy case: the facts are fetched for the paired firms, the model's lookup runs, the model's WRITE
//     attempt is refused and never reaches the database, the answer comes back with what it looked up
//   · the removed follow-up job is refused
//
//   node scripts/check_admin_assistant_loop.mjs
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../worker.js', import.meta.url), 'utf8').split(String.fromCharCode(13)).join('');
const a = src.indexOf('const ASSIST_MODEL');
const b = src.indexOf('async function withAuth(', a);
// 🔌 The AI switch (12-02-2026) reads the login list (aiPeople), which sits after withAuth, so it is lifted in too.
const ids0 = src.indexOf('const ADMIN_IDENTITIES = [');
const block = src.slice(ids0, src.indexOf('];', ids0) + 2) + '\n' + src.slice(a, b);

const out = [];
const ok = (n, c) => out.push([n, !!c]);

const ran = [];
let spentSoFar = 0;
function stubDB() {
  return {
    prepare(sql) {
      const st = { sql, args: [] };
      st.bind = (...x) => { st.args = x; return st; };
      st.all = async () => { ran.push({ sql: st.sql, args: st.args }); return { results: [{ client_name: 'Acme Dental', created_at: '2026-08-02' }] }; };
      st.first = async () => { ran.push({ sql: st.sql, args: st.args }); return /assist_usage/.test(st.sql) ? { dollars: spentSoFar } : { id: 1, name: 'x' }; };
      st.run = async () => { ran.push({ sql: st.sql, args: st.args }); return {}; };
      return st;
    },
  };
}
const jsonResp = (data, status = 200) => ({ status, data });

let calls = 0;
const fakeFetch = async (url, init) => {
  calls++;
  const body = JSON.parse(init.body);
  if (fakeFetch.script) { fakeFetch.seen = (fakeFetch.seen || []).concat([body]); return fakeFetch.script(calls, body); }
  if (calls === 1) fakeFetch.firstMessages = body.messages;
  if (calls === 1) return { ok: true, json: async () => ({ stop_reason: 'tool_use', usage: { input_tokens: 1000000, output_tokens: 0 }, content: [
    { type: 'tool_use', id: 't1', name: 'look_up', input: { sql: 'SELECT client_name FROM quotes LIMIT 3', why: 'their open quotes' } },
    { type: 'tool_use', id: 't2', name: 'look_up', input: { sql: 'DELETE FROM quotes', why: 'tidying' } },
  ] }) };
  fakeFetch.lastMessages = body.messages;
  return { ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Subject: Your open quotes' }] }) };
};

const make = new Function('jsonResp', 'fetch', block + '; return handleAdminAssistant;');
const handle = make(jsonResp, fakeFetch);
const req = (body) => ({ json: async () => body });

let r = await handle(req({ job: 'tidy-firms', ids: '7,8' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'office');
ok('the office login is refused', r.status === 403);
r = await handle(req({ job: 'tidy-firms', ids: '7,8' }), { DB: stubDB() }, 'eric');
ok('no key: 503 and the model is never called', r.status === 503 && calls === 0);
// 🔌 THE AI SWITCH (Eric, 12-02-2026: "switch off the AI that's built in (but allow them to plug it back in)").
r = await handle(req({ job: 'ask', question: 'hi' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k', AI_ASSISTANT: 'off' }, 'eric');
ok('switched off with a key still there: 503, says off, the model is never called', r.status === 503 && r.data.off === true && calls === 0);
r = await handle(req({ job: 'ask', question: 'hi' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k', AI_PEOPLE: 'niels' }, 'eric');
ok('AI_PEOPLE=niels: Eric is refused and the model is never called', r.status === 403 && calls === 0);
r = await handle(req({ job: 'nope' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k', AI_PEOPLE: 'niels,office' }, 'office');
ok('AI_PEOPLE can let the office login in (it gets past the person check)', r.status === 400);
r = await handle(req({ job: 'nope' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'niels');
ok('an unknown job is refused', r.status === 400);
r = await handle(req({ job: 'followup', key: 'b@x.com' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'eric');
ok('the removed follow-up job is refused', r.status === 400 && calls === 0);

ran.length = 0;
r = await handle(req({ job: 'tidy-firms', ids: '7,8', label: 'Lone Star' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'eric');
ok('a tidy answer comes back', r.status === 200 && r.data.ok && /Your open quotes/.test(r.data.text));
ok("the answer reports this month's spend and the cap", !!r.data.usage && typeof r.data.usage.spent === 'number' && r.data.usage.cap === 20);
ok('the facts were fetched for both paired firms', ['7', '8'].every((id) => ran.some((q) => /FROM agencies WHERE id = \?/.test(q.sql) && q.args[0] === id)));
ok("the model's lookup ran", ran.some((q) => q.sql === 'SELECT client_name FROM quotes LIMIT 3'));
ok("the model's DELETE never reached the database", !ran.some((q) => /delete/i.test(q.sql)));
ok('and it is reported as refused', (r.data.looked || []).some((l) => l.refused && l.why === 'tidying'));
const lastTool = (fakeFetch.lastMessages || []).slice(-1)[0];
ok('the model was told the write was refused', JSON.stringify(lastTool || {}).includes('Refused: only one plain SELECT'));
ok('the model was called twice (lookup, then answer)', calls === 2);
const charges = ran.filter((q) => /INSERT INTO assist_usage/.test(q.sql));
ok('each answer is charged to this month', charges.length === 2 && charges[0].args[0] === new Date().toISOString().slice(0, 7));
ok('a million input tokens is charged as $3', charges[0].args[1] === 3);

// The $20 cap (Eric, 10-06-2026).
spentSoFar = 20; calls = 0;
r = await handle(req({ job: 'ask', question: 'how many quotes?' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'eric');
ok('at $20 spent this month the assistant refuses', r.status === 429 && /\$20 limit/.test(r.data.error));
ok('and the model is never called', calls === 0);
spentSoFar = 19.5; calls = 0;
r = await handle(req({ job: 'ask', question: 'how many quotes?' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'eric');
ok('under the cap it answers', r.status === 200);

// A CONVERSATION (Eric, 10-06-2026: "would it know what I was talking about if I said yes they are the same").
const assistHistory = new Function('jsonResp', 'fetch', block + '; return assistHistory;')(jsonResp, fakeFetch);
const turn = (role, text) => ({ role, text });
const two = [turn('user', 'Tell me about Lone Star Insurance'), turn('assistant', 'Possibly related: Lone Star Benefits, 4 quotes.')];
ok('a well-formed history passes through, oldest first', JSON.stringify(assistHistory(two)) === JSON.stringify([{ role: 'user', content: two[0].text }, { role: 'assistant', content: two[1].text }]));
ok('a history that does not alternate is dropped, not guessed at', assistHistory([turn('user', 'a'), turn('user', 'b'), turn('assistant', 'c')]).length === 0);
ok('a dangling unanswered question at the end is dropped', assistHistory([...two, turn('user', 'and?')]).length === 2);
ok('it never starts with Claude', assistHistory([turn('assistant', 'x'), ...two])[0].role === 'user');
ok('a long conversation is trimmed from the oldest end', (() => { const big = []; for (let i = 0; i < 10; i++) big.push(turn('user', 'q' + i + 'x'.repeat(5000)), turn('assistant', 'a' + i)); const h = assistHistory(big); return h.length <= 12 && h[h.length - 1].content === 'a9' && h.reduce((n, m) => n + m.content.length, 0) <= 24000; })());
ok('not an array: no history', assistHistory('nope').length === 0 && assistHistory(null).length === 0);

calls = 0; spentSoFar = 0; fakeFetch.firstMessages = null;
r = await handle(req({ job: 'ask', question: 'Yes, Lone Star Benefits is the same firm', history: two }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'eric');
const fm = fakeFetch.firstMessages || [];
ok('a follow-up reaches the model WITH the earlier turns before it', r.status === 200 && fm.length === 3 && fm[0].content === two[0].text && fm[1].role === 'assistant' && /same firm/.test(fm[2].content));
calls = 0; fakeFetch.firstMessages = null;
r = await handle(req({ job: 'tidy-firms', ids: '7,8', history: two }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'eric');
ok('history is only for Ask, never a tidy case', (fakeFetch.firstMessages || []).length === 1);

// MAKE THIS CHANGE (Eric, 10-06-2026: "Yes, build the button"). The model may only PROPOSE; nothing is written.
const propose = (input) => (n) => n === 1
  ? { ok: true, json: async () => ({ stop_reason: 'tool_use', content: [{ type: 'tool_use', id: 'p1', name: 'propose_change', input }] }) }
  : { ok: true, json: async () => ({ stop_reason: 'end_turn', content: [{ type: 'text', text: 'Press Make this change if that is right.' }] }) };
calls = 0; ran.length = 0; fakeFetch.seen = []; fakeFetch.script = propose({ kind: 'same_firm', ids: ['7', '8'] });
r = await handle(req({ job: 'ask', question: 'Yes, they are the same firm', history: two }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'eric');
const prop = (r.data.proposals || [])[0];
ok('a confirmed same-firm comes back as ONE proposal', r.status === 200 && (r.data.proposals || []).length === 1 && prop.kind === 'same_firm');
ok('its steps are exactly the tidy screen Keep this requests', !!prop && prop.steps.map((s) => s.method + ' ' + s.url).join(',') === 'POST /api/admin/crm/relationship,POST /api/admin/crm/rename' && prop.steps[0].body.relationship === 'alias' && prop.steps[0].body.id === 1 && prop.steps[1].body.confirm === true);
ok('the note says who confirmed it', !!prop && /confirmed by Eric in Ask Claude/.test(prop.steps[0].body.note));
ok('NOTHING was written while proposing (only reads and the spend line)', ran.every((q) => /^\s*(SELECT|CREATE TABLE IF NOT EXISTS assist_usage|INSERT INTO assist_usage)/i.test(q.sql)));
ok('the model is told it has NOT been made', JSON.stringify((fakeFetch.seen[1] || {}).messages || []).includes('It has NOT been made'));
ok('the propose tool is offered in Ask', (fakeFetch.seen[0].tools || []).some((x) => x.name === 'propose_change'));
calls = 0; fakeFetch.seen = []; fakeFetch.script = propose({ kind: 'same_firm', ids: ['7', '8'] });
r = await handle(req({ job: 'tidy-firms', ids: '7,8' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'eric');
ok('a tidy case is never offered the propose tool', !(fakeFetch.seen[0].tools || []).some((x) => x.name === 'propose_change'));
ok('and a propose attempt there yields no proposal', (r.data.proposals || []).length === 0);
calls = 0; fakeFetch.seen = []; fakeFetch.script = propose({ kind: 'quote_status', ids: ['q-1'], status: 'D' });
r = await handle(req({ job: 'ask', question: 'That quote is dead' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'eric');
const qp = (r.data.proposals || [])[0];
ok('a quote status proposal is the quote log PATCH', !!qp && qp.steps.length === 1 && qp.steps[0].method === 'PATCH' && /^\/api\/quotes\/[^/]+$/.test(qp.steps[0].url) && qp.steps[0].body.status === 'D');
calls = 0; fakeFetch.seen = []; fakeFetch.script = propose({ kind: 'same_firm', ids: ['7'] });
r = await handle(req({ job: 'ask', question: 'same' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'eric');
ok('a proposal naming one firm is refused, not guessed', (r.data.proposals || []).length === 0 && JSON.stringify(fakeFetch.seen[1].messages).includes('Name at least two firms'));
calls = 0; fakeFetch.seen = []; fakeFetch.script = propose({ kind: 'bought_by', ids: ['7', '8'] });
r = await handle(req({ job: 'ask', question: 'MHBT was bought by MMA' }), { DB: stubDB(), ANTHROPIC_API_KEY: 'k' }, 'niels');
const bp = (r.data.proposals || [])[0];
ok('"X was bought by Y" is the firm page succeeded request, credited to who said it', !!bp && bp.steps.length === 1 && bp.steps[0].url === '/api/admin/crm/relationship' && bp.steps[0].body.relationship === 'succeeded' && /Niels/.test(bp.steps[0].body.note));
fakeFetch.script = null;

let fail = 0;
for (const [n, c] of out) { console.log((c ? 'ok    ' : 'FAIL  ') + n); if (!c) fail++; }
if (out.length < 36) { console.log('FAIL  only ' + out.length + ' rules ran'); fail++; }
console.log('\ncheck_admin_assistant_loop - ' + (out.length - fail) + ' of ' + out.length + ' passed');
process.exit(fail ? 1 : 0);
