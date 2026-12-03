// check_elected_qty_signed.mjs - the extra quantities an employer types on the signing page reach the signed record
// (F-695, 11-23 review: "the extra-EIN quantity on the sign page does nothing"). Eric 08-26: the employer "can change
// that number if needed" - but abyElectedProducts() sent only the ticked services, so the number they typed was lost.
//
// Renders a real ACA quote (engine + renderer, as check_aca_multi_ein does), opens it in a browser, types a new
// quantity, runs the real abyElectedProducts() from app.js, then renders the SIGNED page and reads it back.
//
//   node scripts/check_elected_qty_signed.mjs
import fs from 'node:fs';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const { chromium } = createRequire(new URL('../../stella-quoting-app/package.json', import.meta.url))('playwright');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let fails = 0;
const check = (name, cond, detail) => {
  console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : '  <- ' + detail));
  if (!cond) fails++;
};

const ctx = { console }; ctx.window = ctx; ctx.globalThis = ctx; vm.createContext(ctx);
for (const rel of ['data/products.js', 'data/pricing.js', 'data/language.js', 'lib/utils.js', 'lib/engine.js', 'lib/renderer.js']) {
  vm.runInContext(fs.readFileSync(path.join(ROOT, 'public/assets/js', rel), 'utf8'), ctx, { filename: rel });
}
const A = ctx.ABYQuote;
const FORM = { companyName: 'Test Employer', effectiveDate: '2027-01-01', rep: { name: 'Rep', email: 'rep@example.invalid', phone: '' }, recommendedPackages: {} };
const results = A.engine.calculateAll([{ productId: 'aca', packageId: 'fullMid', inputs: {}, count: 120, extras: { einLarge: 2 } }], true, 'TX');
const html = (signed) => A.renderer.renderForClient(FORM, results, 'TX270101-T001-C', { includeAuthorization: true, employerEditableCounts: true, signed });

// The real function, out of the string app.js inlines into the page (ABY_COMMIT_JS).
const app = fs.readFileSync(path.join(ROOT, 'public/assets/js/app.js'), 'utf8');
const line = app.split('\n').find((l) => l.includes("'function abyElectedProducts("));
const fnSrc = new Function('return ' + line.trim().replace(/,$/, ''))();

console.log('EXTRA QUANTITIES REACH THE SIGNATURE (F-695)\n');
const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  await page.setContent('<!doctype html><body>' + html(null) + '</body>');
  await page.addScriptTag({ content: fnSrc });
  const LABEL = '$750.00 per additional EIN with 10 or more W-2s';
  const start = await page.evaluate(() => document.querySelector('.elected-qty') && document.querySelector('.elected-qty').value);
  check('the signing page offers the additional-EIN quantity (the broker said 2)', start === '2', start);
  await page.evaluate(() => { const q = document.querySelector('.elected-qty'); q.value = '3'; });
  let list = await page.evaluate(() => window.abyElectedProducts());
  const line3 = list.find((x) => x.includes(' x ' + '$750.00 per additional EIN'));
  check('the number the employer typed goes on the signed record', !!line3 && line3.includes(': 3 x ' + LABEL), JSON.stringify(list));
  check('...and is said as that service\'s line', !!line3 && /^ACA/.test(line3), line3);
  await page.evaluate(() => { document.querySelector('.elected-qty').value = '0'; });
  list = await page.evaluate(() => window.abyElectedProducts());
  check('a quantity of 0 records no line', !list.some((x) => x.includes(' x ' + '$750.00')), JSON.stringify(list));
  await page.evaluate(() => { document.querySelector('.opt-check').checked = false; });
  list = await page.evaluate(() => window.abyElectedProducts());
  check('a service left off records none of its quantities', !list.length, JSON.stringify(list));

  // The signed page shows what was signed, read-only, and its total agrees.
  await page.setContent('<!doctype html><body>' + html({ acceptedSign: 'X', products: [line3.split(': 3 x ')[0], line3] }) + '</body>');
  const back = await page.evaluate(() => {
    const q = document.querySelector('.elected-qty');
    return { v: q.value, ro: q.readOnly, amt: document.querySelector('.elected-amount').textContent, total: document.querySelector('.elected-total-amount').textContent };
  });
  check('the signed page shows the signed quantity (3), read-only', back.v === '3' && back.ro, JSON.stringify(back));
  check('...with its amount (3 x $750 = $2,250)', back.amt === '$2,250', back.amt);
  check('...and a total that agrees with the lines', back.total === '$2,250', back.total);
  await page.setContent('<!doctype html><body>' + html({ acceptedSign: 'X', products: [line3.split(': 3 x ')[0]] }) + '</body>');
  const old = await page.evaluate(() => document.querySelector('.elected-qty').value);
  check('a signature from before this change shows the quoted quantity, as before', old === '2', old);
} finally {
  await browser.close();
}
console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
