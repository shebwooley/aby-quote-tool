// check_outside_notes.mjs - every price note says the price it sits beside, in Texas AND Outside Texas
// (F-695, 11-23 review: "Outside Texas notes print Texas figures"). The notes are written once, with the Texas
// figures in them; the Outside Texas book is derived from Texas, so its notes said "$125 plan setup" beside a $250
// setup and "minimum monthly fee is $75" beside a $100 minimum.
//
// Reads the real public/assets/js/data/pricing.js. For each note that names a figure, the figure must be one the
// product (or one of its packages) actually charges in that book.
//
//   node scripts/check_outside_notes.mjs
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);

let fails = 0, seen = 0;
const check = (name, cond, detail) => {
  console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : '  <- ' + detail));
  if (!cond) fails++;
};

globalThis.window = globalThis; globalThis.ABYQuote = {};
require('../public/assets/js/data/pricing.js');
const P = globalThis.ABYQuote.pricing;

function nodes(p) { return [p].concat(p.packages ? Object.values(p.packages) : []); }
function setups(p) { return new Set(nodes(p).flatMap((n) => [n.setupFee, n.renewalFee]).filter((x) => x != null)); }
function minimums(p) {
  return new Set(nodes(p).flatMap((n) => (n.monthlyTiers || []).flatMap((t) => [t.minMonthly, t.type === 'flat' ? t.amount : null]))
    .filter((x) => x != null));
}

console.log('PRICE NOTES SAY THE PRICE BESIDE THEM (F-695)\n');
for (const state of ['TX', 'OUTSIDE']) {
  for (const set of ['commissioned', 'noCommission']) {
    const book = P[state][set];
    for (const id of Object.keys(book)) {
      const p = book[id];
      if (!p || !Array.isArray(p.notes)) continue;
      p.notes.forEach((n) => {
        const s = /\$(\d+(?:\.\d+)?) plan setup and annual renewal fee/.exec(n);
        if (s) {
          seen++;
          check(`${state} ${set} ${id}: the note's $${s[1]} setup is a setup this product charges`,
            setups(p).has(Number(s[1])), 'charges ' + [...setups(p)].join(', '));
        }
        const m = /minimum monthly (?:administration )?fee is \$(\d+(?:\.\d+)?)/.exec(n);
        if (m) {
          seen++;
          check(`${state} ${set} ${id}: the note's $${m[1]} minimum is this product's minimum`,
            minimums(p).has(Number(m[1])), 'minimums ' + [...minimums(p)].join(', '));
        }
      });
    }
  }
}
check('the notes with figures were found (not a check that read nothing)', seen >= 20, String(seen));
check('Texas keeps its own figures (the Outside Texas book is a copy, not the same object)',
  /\$125 plan setup/.test(P.TX.commissioned.section127.notes[0]) && /\$75\./.test(P.TX.commissioned.directBilling.notes[0]),
  P.TX.commissioned.section127.notes[0].slice(0, 30));

console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
