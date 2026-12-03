// check_rerun_state.mjs - a re-run keeps the state the quote was saved in (F-695, 11-23 review: "a re-run drops
// Outside Texas"). The admin quote log's Re-run link carried the discount but not the state, so an Outside Texas
// quote re-opened at Texas prices and the save then wrote TX over it.
//
// Runs the real ABY overlay script (ABY_INTERNAL_JS in worker.js) in a sandbox with a ?rerun= address, and reads
// the real link builder (detailHTML) for the state it carries.
//
//   node scripts/check_rerun_state.mjs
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

function runOverlay(search) {
  const calls = [];
  const win = {
    location: { search, pathname: '/aby', href: 'https://abyquotes.com/aby' + search },
    ABYQuote: {
      salesReps: [], products: [],
      engine: { calculateAll(sel, comm, st) { calls.push(st); return []; }, applyAdjustment: (r) => r },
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
  win.ABYQuote.engine.calculateAll([], true, 'TX');
  return { state: win.ABY_STATE, engineState: calls[calls.length - 1] };
}

console.log('A RE-RUN KEEPS ITS STATE (F-695)\n');
const enc = (o) => '?rerun=' + encodeURIComponent(JSON.stringify(o));

let r = runOverlay(enc({ quoteNumber: 'TX1', state: 'OUTSIDE' }));
check('a re-run of an Outside Texas quote opens Outside Texas', r.state === 'OUTSIDE', r.state);
check('...and prices on the Outside Texas book', r.engineState === 'OUTSIDE', r.engineState);
r = runOverlay(enc({ quoteNumber: 'TX1', state: 'TX' }));
check('a Texas re-run stays Texas', r.state === 'TX', r.state);
r = runOverlay(enc({ quoteNumber: 'TX1' }));
check('a re-run link from before this change opens Texas, as before', r.state === 'TX', r.state);
r = runOverlay(enc({ quoteNumber: 'TX1', state: 'CA' }));
check('a state not on the list is ignored', r.state === 'TX', r.state);
r = runOverlay('');
check('a fresh quote opens Texas', r.state === 'TX', r.state);

// The link builder on the admin quote log puts the stored state on the link.
const k = w.indexOf('function detailHTML(q, products)');
const body = w.slice(k, w.indexOf('const rerunUrl', k));
check('the Re-run link carries the stored state', /state:\s*q\.state\s*\|\|\s*'TX'/.test(body), 'not found in detailHTML');

console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
