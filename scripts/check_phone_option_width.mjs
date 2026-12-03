// check_phone_option_width.mjs - on a phone, the signing page's Option list stays inside its card (F-695, 11-23
// review: at 511px a six-option ERISA list measured 635px inside a 468px card, and the card clipped it).
// Runs the real employer page in a browser with /api stubbed. Writes nothing anywhere.
//
//   node scripts/check_phone_option_width.mjs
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
  products: [{ id: 'erisa', name: 'ERISA', inputs: { packageIds: 'basic,buyUp,enhanced,fullSpd,fullSpdTesting,whiteGlove' } }] };

console.log('THE OPTION LIST FITS A PHONE (F-695)\n');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.route('**/*', (route) => { const u = route.request().url(); return u.startsWith(ORIGIN) || u.startsWith('data:') ? route.continue() : route.abort(); });
  const settle = () => new Promise((r) => setTimeout(r, 1500));
  shared = { ...base, readonly: true };
  for (const width of [390, 511]) {
    await page.setViewportSize({ width, height: 900 });
    await page.goto(ORIGIN + '/', { waitUntil: 'load' }); await settle();
    const m = await page.evaluate(() => {
      const s = document.querySelector('.opt-tier-select'); if (!s) return null;
      const row = s.closest('.opt-row').getBoundingClientRect(), sel = s.getBoundingClientRect();
      return { sel: Math.round(sel.right), row: Math.round(row.right), page: document.documentElement.scrollWidth, view: window.innerWidth, opts: s.options.length };
    });
    check(width + 'px wide: the six-option ERISA list is on the signing page', !!m && m.opts === 6, JSON.stringify(m));
    check(width + 'px wide: the list ends inside its card', !!m && m.sel <= m.row, JSON.stringify(m));
    check(width + 'px wide: the page does not scroll sideways', !!m && m.page <= m.view, JSON.stringify(m));
  }
} finally {
  await browser.close(); server.close();
}
console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
