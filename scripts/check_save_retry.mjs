// node scripts/check_save_retry.mjs - 12-03-2026. Runs the REAL save-hook.js with a stand-in page: (1) a save that failed is
// retried when the broker presses Generate again with the same inputs; (2) a save that landed is not repeated; (3) View Quote
// still skips its own automatic render. Another tree: SAVE_HOOK=<path>
import { readFileSync } from 'node:fs';
const src = readFileSync(process.env.SAVE_HOOK || new URL('../public/save-hook.js', import.meta.url), 'utf8');
let fire, posts = 0, answer = 'fail';
const output = { textContent: '', parentNode: null };
globalThis.window = globalThis;
globalThis.document = {
  readyState: 'complete', getElementById: (id) => (id === 'quoteOutput' ? output : null),
  querySelectorAll: () => [], addEventListener() {}, dispatchEvent() {}, createElement: () => ({ style: {}, setAttribute() {} }),
};
globalThis.CustomEvent = class { constructor(t, o) { this.type = t; Object.assign(this, o); } };
globalThis.MutationObserver = class { constructor(cb) { fire = cb; } observe() {} };
globalThis.fetch = async () => { posts++; return answer === 'fail' ? new Response('boom', { status: 500 }) : new Response(JSON.stringify({ id: 'q' + posts }), { status: 200 }); };
new Function(src)();
const render = async () => { output.textContent = 'Quote AB261203-0001-NC'; window.__abyQuoteNumber = 'AB261203-0001-NC'; fire(); await new Promise((r) => setTimeout(r, 20)); };
let bad = 0; const ok = (label, c) => { console.log((c ? 'ok   ' : 'FAIL ') + label); if (!c) bad++; };
window.__abyReadOnly = true; await render(); ok('View Quote: its own automatic render does not save', posts === 0);
window.__abyReadOnly = false; output.textContent = ''; window.__abyQuoteNumber = null;
answer = 'fail';
output.textContent = 'x'; window.__abyQuoteNumber = 'AB261203-0002-NC'; fire(); await new Promise((r) => setTimeout(r, 20));
ok('first save tried (and failed)', posts === 1);
answer = 'ok'; fire(); await new Promise((r) => setTimeout(r, 20));
ok('the SAME quote run again after a failed save is retried', posts === 2);
fire(); await new Promise((r) => setTimeout(r, 20));
ok('a save that landed is not repeated', posts === 2);
console.log(bad ? `\n${bad} FAILED` : '\nall passed'); process.exit(bad ? 1 : 0);
