// check_admin_assistant - the ABY admin assistant reads and drafts, and can never write (F-603, 10-06-2026).
//
//   · the lookup gate passes a plain SELECT (and WITH ... SELECT) and refuses every write, a second
//     statement, and a write hidden after a WITH
//   · only Eric and Niels may use it (Eric: "Me and Niels only at first"); the office login is refused
//   · its only tool is the read-only lookup
//   · a missing model key answers "not switched on yet" before anything else happens
//   · every door exists: Look into this on all three tidy screens and the question box on the quote log, and
//     both pages load the screen half
//   · the drafted broker email is GONE (Eric, 10-06-2026: "this feature doesn't really help me"): no job, no door
//
//   node scripts/check_admin_assistant.mjs
import { readFileSync } from 'node:fs';

const src = readFileSync(new URL('../worker.js', import.meta.url), 'utf8').split(String.fromCharCode(13)).join('');
const out = [];
const ok = (n, c) => out.push([n, !!c]);

// Pull the gate out of worker.js and run it: a copy here would test the copy.
const start = src.indexOf('function assistLookupSafe(');
const end = src.indexOf('\n}\n', start) + 3;
ok('the lookup gate is found', start > 0 && end > start);
const assistLookupSafe = new Function(src.slice(start, end) + '; return assistLookupSafe;')();

const pass = ['SELECT * FROM quotes LIMIT 5', 'select count(*) from agencies;', 'WITH x AS (SELECT 1 AS n) SELECT n FROM x',
  "SELECT name FROM agencies WHERE notes LIKE '%updated_at%' LIMIT 3"];
for (const q of pass) ok('passes: ' + q, assistLookupSafe(q) !== null);
const refuse = ['DELETE FROM quotes', 'UPDATE quotes SET status = 1', 'INSERT INTO quotes (id) VALUES (1)', 'DROP TABLE quotes',
  'SELECT 1; DELETE FROM quotes', 'WITH x AS (SELECT 1) DELETE FROM quotes', 'PRAGMA table_info(quotes)',
  'ATTACH DATABASE x AS y', 'select * from quotes; select 1', 'REPLACE INTO quotes (id) VALUES (1)', '', '   '];
for (const q of refuse) ok('refuses: ' + (q.trim() || '(empty)'), assistLookupSafe(q) === null);

ok('only Eric and Niels may use it', /const ASSIST_PEOPLE = \['eric', 'niels'\];/.test(src));
ok('and the handler checks the person (from AI_PEOPLE, else Eric and Niels)', /if \(!aiPeople\(env\)\.includes\(who\)\) return jsonResp/.test(src) && /return list\.length \? list : ASSIST_PEOPLE;/.test(src));
ok('the route hands the handler WHO', src.includes("withAuth(request, env, (who) => handleAdminAssistant(request, env, who))"));
ok('unplugged (no key, or AI_ASSISTANT off) it refuses before anything else', /handleAdminAssistant\(request, env, who\) \{\n\s+if \(!aiState\(env\)\.on\) return jsonResp\(\{ error: AI_OFF_MESSAGE/.test(src));
const tools = src.slice(src.indexOf('const tools = [{', src.indexOf('async function handleAdminAssistant')), src.indexOf('const messages = ', src.indexOf('async function handleAdminAssistant')));
ok('its only tool is the lookup', (tools.match(/name: '/g) || []).length === 1 && tools.includes("name: 'look_up'"));
ok('every lookup goes through the gate', /const safe = assistLookupSafe\(sql\);/.test(src));

ok('no Draft a note door on Today (Eric removed it)', !src.includes('data-assist="followup"') && !src.includes('>Draft a note<'));
ok('and no followup job on the server', /const ASSIST_JOBS = \['tidy-people', 'tidy-firms', 'tidy-named', 'ask'\];/.test(src));
ok('door: Look into this, same person twice', src.includes('data-assist="tidy-people"'));
ok('door: Look into this, two records for one firm', src.includes('data-assist="tidy-firms"'));
ok('door: Look into this, a firm named for a person', src.includes('data-assist="tidy-named"'));
ok('door: the question box on the quote log', src.includes('id="aaQuestion"') && src.includes('data-assist="ask"'));
ok('the screen half is loaded by the three pages that ask (tidy, quote log, Ask Claude)', (src.match(/<script src="\/assets\/js\/admin-assist\.js"><\/script>/g) || []).length === 3);
// Eric, 10-06-2026: "add an Ask Claude button to the menu ... one place we could click."
ok('the menu has Ask Claude, in orange', src.includes("{ href: '/admin/ask',        label: 'Ask Claude',            cls: 'claude',"));
ok('and it routes to its page behind the login (the off page when unplugged)', /path === '\/admin\/ask'\) \{\n\s+return withAuth\(request, env, \(\) => new Response\(AI_ON \? adminAskHTML\(aiCap\(env\)\) : adminAskOffHTML\(aiState\(env\)\.why\)/.test(src));
ok('the page asks with the ask job', /function adminAskHTML[\s\S]*?data-assist="ask">Ask Claude<\/button>/.test(src));
ok('the orange menu item is styled on the admin pages and on /aby', src.includes('header a.claude{background:#A84E2C') && src.includes('.aby-adminbar nav a.claude{background:#A84E2C'));
const client = readFileSync(new URL('../public/assets/js/admin-assist.js', import.meta.url), 'utf8');
ok('the screen half posts to the route', client.includes("fetch('/api/admin/assistant'"));
ok('and says nothing was saved or changed', client.includes('Nothing has been saved or changed.'));
// Eric, 10-06-2026: "I need it to be much more obvious that we're asking AI for help."
ok('the quote log button says Ask Claude', src.includes('<button class="aa-claude" data-assist="ask">Ask Claude</button>'));
ok('all three tidy buttons say Ask Claude about these', (src.match(/class="aa-claude aa-sm" data-assist="tidy-[a-z]+"/g) || []).length === 3 && (src.match(/>Ask Claude about these</g) || []).length === 3);
ok('the question box is outlined in Claude orange', /border:2px solid #D97757[^"]*" data-assist-line>/.test(src));
ok('every answer is labeled as Claude, AI', client.includes('Claude') && client.includes('(AI'));
ok('the buttons are the readable deeper orange', client.includes('.aa-claude{background:#A84E2C;color:#fff'));

// Eric, 10-06-2026: "it won't keep track and tell us how much we've used will it?"
ok('the usage route exists behind the login', src.includes("path === '/api/admin/assistant/usage' && method === 'GET') return withAuth("));
ok('each answer reports the month so far', /usage: \{ month, spent: await assistSpent\(env, month\), cap: aiCap\(env\) \}/.test(src));
ok('the Ask Claude page has the usage line, and the cap is not typed twice', src.includes('<b id="aaUsage"></b>') && src.includes("It stops at $' + cap + ' a month") && src.includes('adminAskHTML(aiCap(env))'));
ok('the page fills it in', client.includes("'Used this month: ' + money(u.spent)") && client.includes("fetch('/api/admin/assistant/usage')"));

// A CONVERSATION (Eric, 10-06-2026: "I sort of wish that it looked a little more like chatting with Claude or ChatGPT").
ok('the Ask Claude page is a conversation: turns above, the box below', /function adminAskHTML[\s\S]*?id="aaChat"[\s\S]*?id="aaQuestion"[\s\S]*?data-chat="1"/.test(src));
ok('it has New conversation', /function adminAskHTML[\s\S]*?data-aa-new>New conversation</.test(src));
ok('each follow-up sends the earlier turns', client.includes("body: JSON.stringify({ job: 'ask', question: q, history: history.map("));
ok('the conversation is kept for the TAB only, never in localStorage', client.includes('sessionStorage.setItem(CHAT_KEY') && !/localStorage\./.test(client));
ok('an unanswered question leaves the conversation and goes back in the box', client.includes('chat.pop();') && client.includes('box.value = q;'));
ok('the server reads history for Ask only', src.includes("const history = job === 'ask' ? assistHistory(body.history) : [];"));
ok('and puts it before the new question', src.includes("const messages = history.concat([{ role: 'user', content: first }]);"));
ok('told a fact, it may PROPOSE, and says nothing has changed until pressed', src.includes('Say plainly that nothing has changed until they press it. Never propose a change they have not confirmed.'));
// MAKE THIS CHANGE (Eric, 10-06-2026: "Yes, build the button").
const ap = src.slice(src.indexOf('async function assistProposal('), src.indexOf('\n}\n', src.indexOf('async function assistProposal(')));
ok('the proposal builder only READS the database', ap.length > 500 && (ap.match(/DB\.prepare\('([^']*)'/g) || []).length >= 4 && (ap.match(/DB\.prepare\('([^']*)'/g) || []).every((m) => /prepare\('SELECT /.test(m)));
ok('the propose tool is offered in Ask only', src.includes("if (job === 'ask') tools.push(ASSIST_PROPOSE_TOOL);"));
ok('the page runs only the tidy screens own requests', ['/api/admin/crm/relationship', '/api/admin/crm/rename', '/api/admin/tidy-dismiss', '/api/admin/crm/merge-person'].every((u) => client.includes("return u === '" + u + "';")) && client.includes('steps.every(allowed)'));
ok('a change happens only on the Make this change button', client.includes('data-aa-do=') && client.includes('>Make this change</button>') && client.includes('makeChange(doBtn)'));
ok('a failed or partial change is named, not swallowed', client.includes('Only partly made (') && client.includes("'Not made: '"));

ok('Copy conversation is on the page and copies the turns, no AI', src.includes('data-aa-copyall>Copy conversation</button>') && client.includes("if (turn.role === 'user') return 'You:") && client.includes('navigator.clipboard.writeText(all)'));

// FIRM FAMILIES (Eric, 10-06-2026: "MHBT was purchased by MMA. Why is it still showing up on this list?").
ok('Claude is told what succeeded / alias / division mean', src.includes("'succeeded' = this firm was bought by, or became, the parent"));
ok('and to judge a firm by its whole family, never calling a bought firm quiet', src.includes('count the FAMILY: the top firm plus every firm whose parent_id is it') && src.includes('A firm that was succeeded'));

// 🔌 THE AI SWITCH (Eric, 12-02-2026: "switch off the AI that's built in (but allow them to plug it back in)").
const fnSrc = (name) => { const s = src.indexOf('function ' + name + '('); return s < 0 ? '' : src.slice(s, src.indexOf('\n}\n', s) + 3); };
const ids = src.slice(src.indexOf('const ADMIN_IDENTITIES = ['), src.indexOf('];', src.indexOf('const ADMIN_IDENTITIES = [')) + 2);
const sw = new Function("const ASSIST_MODEL = 'm-default'; const ASSIST_PEOPLE = ['eric', 'niels']; const ASSIST_MONTHLY_CAP_USD = 20;\n" +
  ids + '\n' + ['aiState', 'aiPeople', 'aiModel', 'aiCap'].map(fnSrc).join('\n') + '\nreturn { aiState, aiPeople, aiModel, aiCap };')();
ok('switch: no key = off, said why', sw.aiState({}).on === false && sw.aiState({}).why === 'no-key');
ok('switch: a key = on', sw.aiState({ ANTHROPIC_API_KEY: 'k' }).on === true);
ok('switch: AI_ASSISTANT off beats a key', sw.aiState({ ANTHROPIC_API_KEY: 'k', AI_ASSISTANT: ' OFF ' }).on === false && sw.aiState({ ANTHROPIC_API_KEY: 'k', AI_ASSISTANT: 'off' }).why === 'switched-off');
ok('switch: AI_ASSISTANT on (or anything else) with a key = on', sw.aiState({ ANTHROPIC_API_KEY: 'k', AI_ASSISTANT: 'on' }).on === true);
ok('people: default Eric and Niels', sw.aiPeople({}).join() === 'eric,niels');
ok('people: AI_PEOPLE names logins, unknown names dropped', sw.aiPeople({ AI_PEOPLE: 'Niels, office, bob' }).join() === 'niels,office');
ok('people: all unknown falls back to the default, never to nobody or everybody', sw.aiPeople({ AI_PEOPLE: 'bob' }).join() === 'eric,niels');
ok('model and cap: settings win, blanks and nonsense fall back', sw.aiModel({ AI_MODEL: ' x ' }) === 'x' && sw.aiModel({}) === 'm-default' &&
  sw.aiCap({ AI_MONTHLY_CAP_USD: '50' }) === 50 && sw.aiCap({ AI_MONTHLY_CAP_USD: 'abc' }) === 20 && sw.aiCap({ AI_MONTHLY_CAP_USD: '0' }) === 20);
ok('switch: read at the top of every request', /const method = request\.method;\n\s+AI_ON = aiState\(env\)\.on;/.test(src));
ok('switch: the menu drops Ask Claude when off', src.includes("ABY_ADMIN_LINKS.filter((l) => AI_ON || l.href !== '/admin/ask')"));
ok('switch: the quote log box hides when off', src.includes('<div id="aaLogBox" style="margin:.6rem 0 .8rem;display:${AI_ON ? \'flex\' : \'none\'};'));
ok('switch: both template pages that load the screen half carry the hide rule', (src.match(/\$\{aiOffStyle\(\)\}\s*<script src="\/assets\/js\/admin-assist\.js">/g) || []).length === 2);
ok('switch: the hide rule covers every door', fnSrc('aiOffStyle').includes('[data-assist],.aa-claude,#aaLogBox{display:none !important}'));
ok('switch: the off page says how to plug it back in', fnSrc('adminAskOffHTML').includes('ANTHROPIC_API_KEY') && fnSrc('adminAskOffHTML').includes('AI_ASSISTANT'));
ok('switch: the usage line says whether it is on', src.includes('cap: aiCap(env), on: aiState(env).on }'));
ok('switch: nothing else calls the AI company', (src.match(/api\.anthropic\.com/g) || []).length === 1);

let fail = 0;
for (const [n, c] of out) { console.log((c ? 'ok    ' : 'FAIL  ') + n); if (!c) fail++; }
if (out.length < 55) { console.log('FAIL  only ' + out.length + ' rules ran'); fail++; }
console.log('\ncheck_admin_assistant - ' + (out.length - fail) + ' of ' + out.length + ' passed');
process.exit(fail ? 1 : 0);
