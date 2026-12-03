// check_rep_carried.mjs - a rep typed or edited by hand survives the shared link and a re-run (F-695, 11-23 review:
// "a hand-edited rep disappears"). The review saw a rep saved as "Dana Custom, (214) 555-0100" print on the employer's
// link as "ABY Contact: ABY Benefits LLC" with no name, phone or email: only the name travelled, and only a name that
// matched a rep card was used.
//
// Runs the real quote page in a browser with /api stubbed (as check_elected_services does). Writes nothing anywhere.
//
//   node scripts/check_rep_carried.mjs
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(new URL('../../stella-quoting-app/package.json', import.meta.url))('playwright');
const PUB = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
let shared = null;
const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path.startsWith('/api/')) { req.resume(); req.on('end', () => { res.setHeader('content-type', 'application/json'); res.end('{}'); }); return; }
  const file = join(PUB, path === '/' ? 'index.html' : path);
  if (!existsSync(file)) { res.statusCode = 404; return res.end(); }
  res.setHeader('content-type', TYPES[extname(file)] || 'application/octet-stream');
  let body = readFileSync(file);
  if (path === '/' && shared) body = body.toString().replace('<head>', '<head><script>window.__ABY_SHARED=' + JSON.stringify(shared) + '</script>');
  res.end(body);
}).listen(0);
const ORIGIN = 'http://localhost:' + server.address().port;

let fails = 0;
const check = (name, cond, detail) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : '  <- ' + detail)); if (!cond) fails++; };
const month = (() => { const d = new Date(); const n = new Date(d.getFullYear(), d.getMonth() + 1, 1); return n.getFullYear() + '-' + String(n.getMonth() + 1).padStart(2, '0') + '-01'; })();
const base = { quoteNumber: 'TX261202-7777-C', clientName: 'Test Employer', effectiveDate: month, brokerName: 'Test Broker', brokerAgency: 'Test Agency',
  brokerPhone: '', brokerEmail: 'broker@example.com', commissionIncluded: true,
  products: [{ id: 'cobra', name: 'COBRA Administration', inputs: { count: '25' } }] };
const DANA = { repName: 'Dana Custom', repPhone: '(214) 555-0100', repEmail: 'dana@example.invalid' };

console.log('A HAND-TYPED REP IS KEPT (F-695)\n');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route('**/*', (route) => { const u = route.request().url(); return u.startsWith(ORIGIN) || u.startsWith('data:') ? route.continue() : route.abort(); });
  const settle = () => new Promise((r) => setTimeout(r, 1500));
  const contact = () => page.evaluate(() => [...document.querySelectorAll('.contact-card')].map((e) => e.textContent).find((t) => /ABY Contact/.test(t)) || '');
  // 1. a re-run of a quote saved with a hand-typed rep
  shared = null;
  await page.goto(ORIGIN + '/?rerun=' + encodeURIComponent(JSON.stringify({ ...base, ...DANA })), { waitUntil: 'load' }); await settle();
  const boxes = await page.evaluate(() => ['repName', 'repPhone', 'repEmail'].map((id) => document.getElementById(id).value));
  check('a re-run fills in the hand-typed rep', boxes.join('|') === [DANA.repName, DANA.repPhone, DANA.repEmail].join('|'), boxes.join('|'));
  await page.evaluate(() => document.getElementById('quoteForm').requestSubmit()); await settle();
  let c = await contact();
  check('...and the re-run quote prints them', c.includes('Dana Custom') && c.includes('(214) 555-0100') && c.includes('dana@example.invalid'), c);
  // 2. a re-run of a quote with a card rep whose phone was edited
  await page.goto(ORIGIN + '/?rerun=' + encodeURIComponent(JSON.stringify({ ...base, repName: 'Niels Christiansen', repPhone: '(817) 555-0123' })), { waitUntil: 'load' }); await settle();
  const niels = await page.evaluate(() => ['repName', 'repPhone'].map((id) => document.getElementById(id).value));
  check("a card rep's edited phone is kept on a re-run", niels.join('|') === 'Niels Christiansen|(817) 555-0123', niels.join('|'));
  // 3. the employer's shared link
  shared = { ...base, ...DANA, readonly: true };
  await page.goto(ORIGIN + '/', { waitUntil: 'load' }); await settle();
  c = await contact();
  check("the employer's link prints the hand-typed rep", c.includes('Dana Custom') && c.includes('(214) 555-0100') && c.includes('dana@example.invalid'), c);
  // 4. a shared quote from before (name only, a card rep) still prints that rep
  shared = { ...base, repName: 'Niels Christiansen', readonly: true };
  await page.goto(ORIGIN + '/', { waitUntil: 'load' }); await settle();
  c = await contact();
  check('a card rep carried by name alone still prints with the card details', c.includes('Niels Christiansen') && /\(\d{3}\)/.test(c), c);
} finally {
  await browser.close(); server.close();
}
// The server sends the typed details: on the shared link and on the admin Re-run link.
const w = readFileSync(join(PUB, '..', 'worker.js'), 'utf8');
check('the shared link payload carries the rep phone and email', /repPhone: q\.rep_phone \|\| '',\s*repEmail: q\.rep_email \|\| '',\s*products: q\.products \|\| '\[\]',\s*readonly: true/.test(w), 'not in the shared payload');
check('...read from the row', /rep_name, rep_phone, rep_email, products, resolved_pricing, agency_id, ' \+\s*'\s*retired_at/.test(w), 'not selected');
console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
