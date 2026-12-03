// check_headcount_box_agreed.mjs - the employer's headcount box on a shared quote follows an AGREED price
// (F-695, 11-23 review: "the employer's headcount box prices wrong after an agreed rate, minimum or monthly total").
// Runs the real ABY overlay (ABY_INTERNAL_JS in worker.js), whose applySetPrice writes the numbers the box reads.
//
//   node scripts/check_headcount_box_agreed.mjs
import fs from 'node:fs';
import vm from 'node:vm';

let fails = 0;
const check = (name, cond, detail) => {
  console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : '  <- ' + detail));
  if (!cond) fails++;
};

const w = fs.readFileSync(new URL('../worker.js', import.meta.url), 'utf8');
function templateAt(marker) {
  const i = w.indexOf(marker) + marker.length;
  let j = i;
  for (;;) { j = w.indexOf('`', j); if (w[j - 1] !== '\\') break; j++; }
  return new Function('return `' + w.slice(i, j) + '`')();
}
const overlay = templateAt('const ABY_INTERNAL_JS = `');

// Anything the overlay touches that this check does not care about answers quietly.
function inert() {
  const f = function () { return inert(); };
  return new Proxy(f, {
    get(t, k) {
      if (k === Symbol.toPrimitive) return () => '';
      if (k === 'length') return 0;
      if (k === 'forEach' || k === 'map' || k === 'some' || k === 'filter') return Array.prototype[k].bind([]);
      return inert();
    },
    apply() { return inert(); },
    set() { return true; },
  });
}

let RESULTS = [], ADJ = null;
function runOverlay(search) {
  const calls = [];
  const win = {
    location: { search, pathname: '/aby', href: 'https://abyquotes.com/aby' + search },
    ABYQuote: {
      salesReps: [], products: [],
      utils: { money: (x) => '$' + x, moneyExact: (x) => '$' + Number(x).toFixed(2) },
      engine: { calculateAll(sel, comm, st) { calls.push(st); return JSON.parse(JSON.stringify(RESULTS)); }, applyAdjustment: (r) => r },
    },
    fetch: () => Promise.resolve({ json: () => ({}) }),
    addEventListener() {}, setTimeout() {}, setInterval() {},
  };
  const ctx = vm.createContext(Object.assign(win, {
    // The page is still loading, so the panel (which reads the state back off its select) is not drawn yet:
    // what is checked is the state the overlay starts the page on.
    window: win, document: new Proxy({ readyState: 'loading', addEventListener() {} }, { get: (t, k) => (k in t ? t[k] : inert()) }), URLSearchParams, JSON, Math, Date, String, Number, Array, Object, console,
    MutationObserver: function () { return { observe() {} }; }, localStorage: inert(), sessionStorage: inert(),
    navigator: inert(), getComputedStyle: inert(), requestAnimationFrame() {},
  }));
  vm.runInContext(overlay, ctx);
  win.ABY_ADJUSTMENT = ADJ;
  return win.ABYQuote.engine.calculateAll([], true, 'TX');
}


// What the employer's box on the shared quote does with _m (public/assets/js/app.js, the F-367 box), in brief:
// outside [lo, hi] -> "ABY will confirm"; flat -> unchanged; otherwise max(rate x count, min).
function box(m, n) {
  const same = m.lo != null && n >= m.lo && (m.hi == null || n <= m.hi);
  if (!same) return 'ABY confirms';
  if (m.kind === 'flat') return m.rate;
  return Math.round(Math.max(m.rate * n, m.min || 0) * 100) / 100;
}
const fsa = (meta, amount) => [{ productId: 'fsa', monthlyFee: { amount, breakdown: '', _m: meta } }];

console.log('THE EMPLOYER HEADCOUNT BOX FOLLOWS AN AGREED PRICE (F-695)\n');
// Standard: 30 people at $4.25 with a $65 minimum, band 20-100. Agreed: $3.50 with a $75 minimum.
RESULTS = fsa({ kind: 'pppm', rate: 4.25, min: 65, count: 30, lo: 20, hi: 100 }, 127.5);
ADJ = { mode: 'set', scope: 'all', prices: { monthlyRate: 3.5, monthlyMin: 75 } };
let m = runOverlay('')[0].monthlyFee._m;
check('agreed rate and minimum: 20 people price at the AGREED minimum ($75, not the standard $65)', box(m, 20) === 75, box(m, 20));
check('...40 people price at the agreed rate (40 x $3.50 = $140)', box(m, 40) === 140, box(m, 40));
check('...and 10 people (below the standard band) still price at the agreed rate and minimum, not "ABY confirms"', box(m, 10) === 75, box(m, 10));

// Agreed rate only, where the standard first band is FLAT ($85 under 20): the floor charged is $85.
RESULTS = fsa({ kind: 'flat', rate: 85, min: 0, count: 12, lo: 0, hi: 19 }, 85);
ADJ = { mode: 'set', scope: 'all', prices: { monthlyRate: 3.5 } };
m = runOverlay('')[0].monthlyFee._m;
check('agreed rate over a flat first band: 15 people keep the $85 floor the quote charged', box(m, 15) === 85, box(m, 15));
check('...30 people price at the agreed rate (30 x $3.50 = $105)', box(m, 30) === 105, box(m, 30));

// An agreed monthly TOTAL: a figure for the quoted count only.
RESULTS = fsa({ kind: 'pppm', rate: 4.25, min: 65, count: 30, lo: 20, hi: 100 }, 127.5);
ADJ = { mode: 'set', scope: 'all', prices: { monthlyFee: 99 } };
m = runOverlay('')[0].monthlyFee._m;
check('agreed monthly total: the quoted count shows the agreed $99', box(m, 30) === 99, box(m, 30));
check('...any other count goes to ABY (never re-priced at the standard $4.25)', box(m, 40) === 'ABY confirms', box(m, 40));

// No adjustment: the standard box is untouched.
ADJ = null;
m = runOverlay('')[0].monthlyFee._m;
check('no agreed price: the standard box is unchanged', box(m, 40) === 170 && box(m, 10) === 'ABY confirms', box(m, 40) + ' / ' + box(m, 10));

console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
