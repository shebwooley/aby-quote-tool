// check_sign_page_state.mjs - the signing page's additional quantities move their amounts on any quote, and the PDF
// keeps what the employer picked and typed (F-695, 11-23 review #7 and #8: on a POP + ACA quote with no headcount box,
// 5 EINs left the amount at $1,500; the PDF showed one option on the signing page beside another's total, and a typed
// address came out blank). Runs the real employer page in a browser with /api stubbed. Writes nothing anywhere.
//
//   node scripts/check_sign_page_state.mjs
import http from 'node:http';
import { readFileSync, existsSync } from 'node:fs';
import { join, dirname, extname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(new URL('../../stella-quoting-app/package.json', import.meta.url))('playwright');
const PUB = join(dirname(fileURLToPath(import.meta.url)), '..', 'public');
const TYPES = { '.html': 'text/html', '.js': 'text/javascript', '.css': 'text/css', '.png': 'image/png' };
let shared = null, pdfHtml = null;
const server = http.createServer((req, res) => {
  const path = req.url.split('?')[0];
  if (path.startsWith('/api/')) {
    let b = ''; req.on('data', (c) => { b += c; });
    req.on('end', () => { if (path === '/api/pdf') { pdfHtml = JSON.parse(b).html; res.statusCode = 500; return res.end('no printer here'); } res.setHeader('content-type', 'application/json'); res.end('{}'); });
    return;
  }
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
  products: [{ id: 'pop', name: 'POP', inputs: { packageIds: 'docsOnly,popHsa,full' } }, { id: 'aca', name: 'ACA', inputs: { packageIds: 'fullLt100', count: '60', extras: { einLarge: 2 } } }] };

console.log('THE SIGNING PAGE AND THE PDF KEEP WHAT WAS PICKED AND TYPED (F-695)\n');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route('**/*', (route) => { const u = route.request().url(); return u.startsWith(ORIGIN) || u.startsWith('data:') ? route.continue() : route.abort(); });
  const settle = () => new Promise((r) => setTimeout(r, 1500));
  shared = { ...base, readonly: true };
  await page.goto(ORIGIN + '/', { waitUntil: 'load' }); await settle();
  // 1. the quantity moves its amount, on a quote with no headcount box
  const has = await page.evaluate(() => ({ qty: !!document.querySelector('.elected-qty'), box: document.querySelectorAll('.emp-count').length }));
  check('the quote has an additional-EIN quantity and no headcount box', has.qty && has.box === 0, JSON.stringify(has));
  await page.evaluate(() => { const q = document.querySelector('.elected-qty'); q.value = '5'; q.dispatchEvent(new Event('input')); });
  const amt = await page.evaluate(() => document.querySelector('.elected-amount').textContent);
  check('changing 2 additional EINs to 5 moves the amount to $3,750', amt === '$3,750', amt);
  // 2. the PDF carries the picked option and the typed address
  const picked = await page.evaluate(() => {
    // Pick whichever POP option is NOT the one the page starts on, so the check can tell a pick from the default.
    const sel0 = document.querySelector('.opt-tier-select');
    const startPkg = sel0 && sel0.options[sel0.selectedIndex].getAttribute('data-opt-package');
    const r = [...document.querySelectorAll('input.opt-pick')].find((x) => x.getAttribute('data-opt-package') && x.getAttribute('data-opt-package') !== startPkg);
    if (!r) return null; r.checked = true; r.dispatchEvent(new Event('change'));
    const a = document.querySelector('.ack-page input[name=address]'); a.value = '100 Main St';
    const sel = document.querySelector('.opt-tier-select'); return sel ? sel.value : '(no select)';
  });
  check('another POP option can be picked on the employer page', picked !== null, String(picked));
  pdfHtml = null;
  await page.evaluate(() => { window.alert = () => {}; const b = document.getElementById('pdfBtn'); if (b) b.click(); });
  for (let i = 0; i < 20 && !pdfHtml; i++) await new Promise((r) => setTimeout(r, 250));
  check('Download PDF sends the page to the printer', !!pdfHtml, 'nothing sent');
  if (pdfHtml) {
    const addr = /name="address"[^>]*value="([^"]*)"|value="([^"]*)"[^>]*name="address"/.exec(pdfHtml);
    check('the PDF carries the typed address', !!addr && (addr[1] || addr[2]) === '100 Main St', addr ? addr[0] : 'no address box');
    const selBlock = /<select class="opt-tier-select"[\s\S]*?<\/select>/.exec(pdfHtml);
    const chosen = selBlock && /<option[^>]*selected[^>]*>([^<]*)/.exec(selBlock[0]);
    check('the PDF signing page shows the option that was picked', !!chosen && chosen[0].includes(picked), chosen ? chosen[0] : 'no select');
  }
} finally {
  await browser.close(); server.close();
}
console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
