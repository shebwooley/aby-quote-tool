// check_pdf_logos.mjs - broker logos print in the PDF and survive a downloaded file (F-695, 11-23 review: "the broker's
// logo is missing or broken in some PDFs and downloads"). Reads the real fence in lib/pdf.js and the download in app.js.
//
//   node scripts/check_pdf_logos.mjs
import fs from 'node:fs';
let allowedForPdf, withBase;
try { ({ allowedForPdf, withBase } = await import('../lib/pdf.js')); }
catch (e) {   // @cloudflare/puppeteer only loads inside Workers: read the two functions out of the file instead
  const src = fs.readFileSync(new URL('../lib/pdf.js', import.meta.url), 'utf8');
  const grab = (name) => { const i = src.indexOf('export function ' + name); let d = 0, j = src.indexOf('{', i); for (let k = j; k < src.length; k++) { if (src[k] === '{') d++; else if (src[k] === '}' && --d === 0) return src.slice(i + 7, k + 1); } };
  ({ allowedForPdf, withBase } = new Function(grab('allowedForPdf') + '\n' + grab('withBase') + '\nreturn { allowedForPdf, withBase };')());
}
let fails = 0;
const check = (name, cond, detail) => { console.log((cond ? '  ok   ' : '  FAIL ') + name + (cond ? '' : '  <- ' + detail)); if (!cond) fails++; };
const O = 'https://abyquotes.com', ID = '0f8fad5b-d9cb-469f-a165-70867728950e';

console.log('LOGOS IN THE PDF AND THE DOWNLOAD (F-695)\n');
check('the firm logo on a shared page (relative) prints: it resolves against this site', /<head><base href="https:\/\/abyquotes.com\/">/.test(withBase('<html><head><title>x</title>', O)), withBase('<html><head>', O));
check('...and its address is let through', allowedForPdf(O + '/api/agency-logo/' + ID, O));
check('...also on the workers.dev name', allowedForPdf('https://aby-quote-tool.eric-185.workers.dev/api/agency-logo/' + ID, 'https://aby-quote-tool.eric-185.workers.dev'));
check("a BenefitLab broker's logo prints", allowedForPdf('https://app.benefitlab.ai/api/agency-logo/' + ID, O));
check("ABY's own logo still prints", allowedForPdf(O + '/assets/images/aby-logo.png', O) && allowedForPdf('data:image/png;base64,AA', O));
check('any other site is still refused', !allowedForPdf('https://example.com/x.png', O) && !allowedForPdf('http://169.254.169.254/latest', O));
check('...and any other BenefitLab address', !allowedForPdf('https://app.benefitlab.ai/api/me', O) && !allowedForPdf('https://app.benefitlab.ai/api/agency-logo/../me', O));
check("...and this site's other routes (the printer is not a way to call the site's own API)", !allowedForPdf('https://aby-quote-tool.eric-185.workers.dev/api/quotes', 'https://aby-quote-tool.eric-185.workers.dev'));
check('a page that already names a base keeps it', withBase('<head><base href="https://x/">', O) === '<head><base href="https://x/">');
const app = fs.readFileSync(new URL('../public/assets/js/app.js', import.meta.url), 'utf8');
const body = 'a <img class="broker-logo" src="/api/agency-logo/' + ID + '" alt="Broker logo"> b';
const m = /body = body\.split\('src="\/api\/agency-logo\/'\)\.join\('src="https:\/\/abyquotes\.com\/api\/agency-logo\/'\);/.exec(app);
check('a downloaded file carries the firm logo at its full address', !!m && body.split('src="/api/agency-logo/').join('src="https://abyquotes.com/api/agency-logo/').includes('src="https://abyquotes.com/api/agency-logo/' + ID), 'rewrite not in app.js');
console.log(fails ? '\n' + fails + ' FAILED' : '\nall passed');
process.exit(fails ? 1 : 0);
