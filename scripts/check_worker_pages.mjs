// Every page the WORKER generates must emit valid HTML and valid inline JavaScript.
//
// THE BUG CLASS THIS EXISTS FOR, AND IT SHIPPED THREE TIMES IN ONE AFTERNOON. These pages are
// built inside TEMPLATE LITERALS, so a backslash escape (backslash-r, backslash-n, backslash-t)
// written in the page's OWN JavaScript is consumed by the OUTER template and never reaches the
// browser. What arrives is a literal tab or newline sitting inside a regex -- a SYNTAX ERROR.
// The page still loads, still renders, and simply does nothing, which is the hardest kind of
// broken to notice.
//
// AND IT IS INVISIBLE TO API TESTS. check_broker_flow.mjs passed 35 assertions against the live
// worker while the broker page's bulk-invite parser could not parse. Those tests call the
// endpoints; nobody was running the browser code. A green API suite says nothing about the page.
//
// AND THE HEADER OF THIS VERY FILE HIT THE SAME BUG ON ITS FIRST WRITE: the escape sequences it
// described were interpreted rather than printed, which broke the comment and crashed the
// checker. Hence the escapes are NAMED IN WORDS above. The trap is not theoretical.
//
// What it does NOT check: whether the page WORKS. Valid syntax is not a working screen.
//
//   node check_worker_pages.mjs
//   node check_worker_pages.mjs --self-test    (prove both text rules can go red)
import { createRequire } from "node:module";
import { readFileSync, writeFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { tmpdir } from "node:os";
import { mkdtempSync, rmSync } from "node:fs";
import { execSync } from "node:child_process";

// Resolved from THIS file, not from a hardcoded path and not from the working directory:
// a pre-commit hook runs with the repo root as cwd, and a developer may run it from scripts/.
const WORKER = join(dirname(fileURLToPath(import.meta.url)), "..", "worker.js");
const src = readFileSync(WORKER, "utf8");
// ⚠️ Extracted scripts go to a TEMP directory, never the working tree. Writing them beside
// the code litters the repo and -- as happened the first time this hook ran -- gets them
// committed. A checker must not change the thing it is checking.
const SCRATCH = mkdtempSync(join(tmpdir(), "abypages-"));
process.on("exit", () => { try { rmSync(SCRATCH, { recursive: true, force: true }); } catch {} });

function body(name, text) {
  const s = text || src;
  const i = s.indexOf("function " + name + "(");
  if (i === -1) return "";
  let j = s.indexOf("{", i), d = 0, end = -1;
  for (; j < s.length; j++) {
    if (s[j] === "{") d++;
    else if (s[j] === "}") { d--; if (d === 0) { end = j + 1; break; } }
  }
  return s.slice(i, end);
}

// The two writing mistakes that PARSE FINE and still break the page. Returns true if it reported a
// problem, so the caller can skip the eval -- and the ORDER is the point, see the call site.
//
//   (a) a BACKTICK anywhere in the page source, including inside a // comment, ends the template
//       literal early. worker.js still parses; the emitted page is cut in half.
//   (b) a LONE BACKSLASH is eaten by the template, so a regex shorthand reaches the browser
//       matching a bare letter. It parses perfectly and silently matches nothing, which is the
//       worse of the two because nothing ever goes red.
//
// Checked against the FUNCTION SOURCE, not the emitted HTML: by the time it is emitted the damage
// is already done and invisible.
//
// ⚠️ THE FIRST VERSION FLAGGED *EVERY* BACKSLASH AND I CLAIMED ZERO FALSE POSITIVES, having
// measured a single function. Across all six pages it fired three times on correct code. These
// sequences are legitimate and must not be flagged, because the template literal is exactly what
// makes them work: a doubled backslash (survives as one -- brokerPageHTML splits pasted lines that
// way), backslash-u or -x (a real escape resolving to the intended character), and an escaped
// backtick or dollar (the only way to include those at all).
function scanTemplateText(name, fnSrc) {
  // ⚠️ CODE POINTS, NOT ESCAPES -- newline 10, carriage return 13, backslash 92.
  // Writing this function INTO the file went through a heredoc and a Python string, and each layer
  // ate one backslash until every newline escape had become a REAL line break inside a string
  // literal -- four of them, in the checker written for the sibling trap. TRAPS #200: a repair
  // involving backslashes must not travel through a shell. A code point cannot be eaten.
  const NL = String.fromCharCode(10), CR = String.fromCharCode(13), BS = String.fromCharCode(92);
  const TICK = String.fromCharCode(96);
  const flatten = (s) => s.split(NL).join(" ").split(CR).join(" ");

  const first = fnSrc.indexOf(TICK), last = fnSrc.lastIndexOf(TICK);
  if (first === -1 || last <= first) return false;
  const inner = fnSrc.slice(first + 1, last);
  const lineAt = (off) => fnSrc.slice(0, first + 1 + off).split(NL).length;

  const tick = inner.indexOf(TICK);
  if (tick !== -1) {
    console.log("  FAIL " + name + ": BACKTICK inside the template literal at line ~" +
      lineAt(tick) + " of the function -- it ends the literal early, and the eval that follows " +
      "will blame an innocent word further down. Name the character in words instead.");
    console.log("         ..." + flatten(inner.slice(Math.max(0, tick - 40), tick + 40)) + "...");
    return true;
  }

  const LEGIT = new Set([BS, "u", "x", TICK, "$", NL, CR]);
  for (let k = 0; k < inner.length; k++) {
    if (inner[k] !== BS) continue;
    if (LEGIT.has(inner[k + 1])) { if (inner[k + 1] === BS) k++; continue; }
    console.log("  FAIL " + name + ": lone backslash in the template literal at line ~" +
      lineAt(k) + " -- the template eats it.");
    console.log("         ..." + flatten(inner.slice(Math.max(0, k - 40), k + 40)) + "...");
    console.log("         Use a character class ([0-9], [(]) or String.fromCharCode(92).");
    return true;
  }
  return false;
}

// 🔴 `adminHTML` WAS MISSING FROM THIS LIST UNTIL 2026-08-18, AND IT IS THE BIGGEST PAGE THE
// WORKER EMITS -- the quote log, the screen ABY works in all day, and the one with by far the most
// inline JavaScript. The list was written when the brokers / rates / pipeline pages were built and
// was simply never revisited.
// ⭐⭐ A CHECKER'S SCOPE IS A CLAIM, AND A LIST OF NAMES IS THE EASIEST CLAIM TO LET ROT: nothing
// fails when a page is absent from it. It printed "all pages emit valid HTML and valid inline JS",
// which reads as EVERY page, and the page nobody checked was the biggest one.
// 🔴🔴 AND IT ROTTED AGAIN, 2026-08-19: `ABY_INTERNAL_JS` -- the override overlay served at /aby --
// was never in this list, so a backtick in one of its comments passed every check and then FAILED
// THE DEPLOY. `node --check` accepted it too; only esbuild, inside wrangler, refused it.
// ⭐⭐ SO THE LIST NO LONGER GETS TO BE THE SCOPE. discoverTargets() reads worker.js for everything
// that is shipped to a browser, and runAll FAILS if it finds one this file is not checking. A
// checker that cannot notice its own blind spot will keep having them.
// 🆕 `loginHTML` was ALSO never checked -- found by the scope check the moment it existed. It is
// served on two routes and is the first thing anyone signing in sees.
// 🆕 `adminClientsHTML` (F-377) was likewise caught by the scope check on the run that first
// emitted it -- the page was written, the checker said "this checker does not cover", and it
// refused to pass. Second time that mechanism has paid for itself.
// ⛔ `adminPipelineHTML` WAS REMOVED FROM THIS LIST ON 2026-08-26, IN THE SAME EDIT THAT DELETED
// THE FUNCTION (F-408). Leaving it here would have failed the scope check, which is the mechanism
// working: this list is a claim about what the worker emits, and a page that no longer exists
// cannot be covered.
const PAGES = ["adminHTML", "adminBrokersHTML", "adminRatesHTML",
               "adminTodayHTML",
               "adminReferralsHTML", "adminClientsHTML", "brokerPageHTML", "setPasswordPageHTML",
               "adminRfpHTML",
               "loginHTML",
               // 🆕 The page a RETIRED quote link serves (2026-08-31). Public, unauthenticated, read
               // by employers rather than by ABY, and it carries an inline script -- exactly the
               // shape this checker exists for. Caught by the scope check on the run that first
               // emitted it, which is the fourth time that check has paid for itself.
               "retiredQuoteHTML",
               // The admin guide. Its BODY is generated from docs/admin-guide.md, so what is checked
               // here is the page SHELL -- that the wrapper still emits valid HTML around it.
               "adminGuideHTML",
               // F-603 (10-06-2026): Ask Claude, the menu's one place to ask the assistant.
               "adminAskHTML",
               // 12-02-2026: what /admin/ask shows when the AI is unplugged (aiState in worker.js).
               "adminAskOffHTML",
               // 10-16-2026: the Forms page (More menu). Reads the applications' FORMS_LIBRARY, imported as `Questions`.
               "adminFormsHTML"];

// Template-literal constants served verbatim to a browser (not page functions).
const RAW_LITERALS = ["ABY_INTERNAL_JS"];

// Everything worker.js ships to a browser, found by reading it rather than by remembering.
function discoverTargets(text) {
  // ⚠️ ONLY TOP-LEVEL FUNCTIONS. A page's own client-side helpers sit INSIDE its template literal
  // and also start a line with "function xHTML(" -- detailHTML is one. Those are already covered
  // when the page's inline scripts are parsed, and listing them here would demand a second,
  // meaningless check. An ODD number of backticks before the match means we are inside a literal.
  const fns = [...text.matchAll(/^function\s+(\w*(?:HTML|Page))\s*\(/gm)]
    .filter(m => (text.slice(0, m.index).split("`").length - 1) % 2 === 0)
    .map(m => m[1]);
  const raws = [...text.matchAll(/^const\s+(\w+_JS)\s*=\s*`/gm)].map(m => m[1]);
  return { fns, raws };
}

// The same two source-text rules, applied to a raw template-literal constant.
function checkRawLiteral(name, text) {
  const start = text.indexOf("const " + name + " = `");
  if (start === -1) { console.log("  FAIL " + name + ": not found in worker.js"); return 1; }
  const from = text.indexOf("`", start) + 1;
  const end  = text.indexOf("`;", from);
  if (end === -1) { console.log("  FAIL " + name + ": its template literal is never closed"); return 1; }
  const src = text.slice(from, end);
  let bad = 0;
  if (src.includes("`")) {
    const line = src.slice(0, src.indexOf("`")).split(String.fromCharCode(10)).length;
    console.log("  FAIL " + name + ": BACKTICK inside the template literal at line ~" + line +
                " -- it ends the literal early. wrangler/esbuild refuses this even when node --check does not.");
    bad++;
  }
  try { new Function(src); }
  catch (e) { console.log("  FAIL " + name + " does not parse: " + e.message); bad++; }
  if (!bad) console.log("  ok   " + name + "  (" + src.length + " bytes, parses)");
  return bad;
}

function runAll(text) {
  let bad = 0;

  // ⛔ SCOPE CHECK FIRST: anything shipped to a browser that this file does not check is a FAILURE,
  // not a gap to be noticed later by a deploy.
  const found = discoverTargets(text);
  const checked = new Set([...PAGES, ...RAW_LITERALS]);
  const unchecked = [...found.fns, ...found.raws].filter(n => !checked.has(n));
  if (unchecked.length) {
    console.log("  FAIL this checker does not cover: " + unchecked.join(", "));
    console.log("       Add them to PAGES or RAW_LITERALS. A checker scope is a claim.");
    bad++;
  }

  for (const name of RAW_LITERALS) bad += checkRawLiteral(name, text);

  // 🔴 MODULE-SCOPE DEPENDENCIES MUST BE IN SCOPE BEFORE A PAGE IS EVALUATED.
  // Pages are evaluated on their own, which was fine while every page function was self-contained.
  // On 2026-08-21 the product-label map moved OUT of adminHTML to module scope, so the SERVER could
  // use it for product search -- and adminHTML began interpolating it. This checker then reported
  // "adminHTML threw: PRODUCT_SHORT is not defined", which was true OF THE CHECKER and not of the
  // worker: at runtime that const is initialised long before any request arrives.
  // ⚠️ A checker that fails for its own reasons trains people to ignore it, which is worse than not
  // having one. Anything a page reads from module scope belongs in this list.
  // ⚠️ LINE ENDINGS NORMALISED FIRST. worker.js is checked out CRLF, so a search for "\n};\n" finds
  // nothing and the slice silently comes back EMPTY -- which then failed as "PRODUCT_SHORT is not
  // defined" and looked like a missing declaration rather than a bad extraction. Same class of bug
  // as the RAG stream checker earlier the same day: an anchor written with \n cannot match a CRLF
  // file, and the symptom points at the wrong thing.

  // A value that comes from an IMPORT rather than a declaration in worker.js.
  // 🔴 THE SLICER BELOW CANNOT FIND IT, AND ITS FAILURE READS AS A MISSING DECLARATION --
  // the fourth time this file has recorded that same misleading symptom. The admin guide's body
  // is generated into docs/admin-guide.generated.js and imported by worker.js.
  // ⚠️ READ, NOT STUBBED. A stub would let the shell render around empty content and still
  // pass, which is the opposite of what this checker is for.
  // ⭐ Parsed out of the file rather than imported, so this stays synchronous -- the generator
  // emits exactly one JSON string, and JSON.parse fails loudly if that ever stops being true.
  try {
    const genPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'docs', 'admin-guide.generated.js');
    const genSrc = readFileSync(genPath, 'utf8');
    const m = /export const ADMIN_GUIDE_HTML = ("[\s\S]*");\s*$/.exec(genSrc);
    if (!m) throw new Error('the generated file is not the one JSON string this expects');
    globalThis.ADMIN_GUIDE_HTML = JSON.parse(m[1]);
    if (!globalThis.ADMIN_GUIDE_HTML) throw new Error('the generated guide is empty');
  } catch (e) {
    console.log('  FAIL prelude: could not read the generated admin guide -- ' + e.message);
    console.log('       Run: node scripts/build_guide.mjs');
    bad++;
  }
  // A SECOND IMPORTED VALUE (10-16-2026): the Forms page lists `Questions.FORMS_LIBRARY`, which worker.js imports from the
  // applications' question file. ⚠️ READ, NOT STUBBED, for the reason the guide block above gives.
  try {
    const qPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'public', 'assets', 'js', 'data', 'application-questions.js');
    globalThis.Questions = createRequire(import.meta.url)(qPath);
    if (!Array.isArray(globalThis.Questions.FORMS_LIBRARY) || !globalThis.Questions.FORMS_LIBRARY.length) throw new Error('FORMS_LIBRARY is empty');
  } catch (e) {
    console.log('  FAIL prelude: could not read the application questions -- ' + e.message);
    bad++;
  }
  // A THIRD IMPORTED VALUE (11-10-2026): Log a quote's rep list is built from ABY_TEAM, imported from lib/team.js
  // (the one staff list). READ, NOT STUBBED, like the two above.
  try {
    const tPath = join(dirname(fileURLToPath(import.meta.url)), '..', 'lib', 'team.js');
    // Evaluated from its source (it has no imports) because this runs inside a non-async function.
    const tSrc = readFileSync(tPath, 'utf8').replace(/^export /gm, '');
    globalThis.ABY_TEAM = (0, eval)('(function(){' + tSrc + '\n; return ABY_TEAM;})()');
    if (!Array.isArray(globalThis.ABY_TEAM) || !globalThis.ABY_TEAM.length) throw new Error('ABY_TEAM is empty');
  } catch (e) {
    console.log('  FAIL prelude: could not read the team list -- ' + e.message);
    bad++;
  }
  const flat = text.replace(/\r\n/g, "\n");
  // 🔌 THE AI SWITCH (12-02-2026). AI_ON is a module `let` set at the top of every request, and the off page names two
  // one-line consts; the slicer below only knows multi-line shapes, so these are read straight off their lines.
  // Pages render with the AI ON (every door present, the fuller page); the off page is its own entry in PAGES.
  globalThis.AI_ON = true;
  for (const [nm, re] of [["ASSIST_MODEL", /\nconst ASSIST_MODEL = '([^']+)';/], ["ASSIST_MONTHLY_CAP_USD", /\nconst ASSIST_MONTHLY_CAP_USD = (\d+);/]]) {
    const m = re.exec(flat);
    if (!m) { console.log("  FAIL prelude: " + nm + " not found at module scope in worker.js"); bad++; continue; }
    globalThis[nm] = nm === "ASSIST_MODEL" ? m[1] : Number(m[1]);
  }
  // ⚠️ ORDER MATTERS: a declaration that reads another must come after it.
  for (const decl of ["const PRODUCT_SHORT = ", "const PRODUCT_NAME_TO_ID = ", "function shortProductName(",
                      "const ADMIN_HEADER_CSS = ", "const ABY_ADMIN_LINKS = ", "function abyAdminNav(",
                      // 🆕 2026-08-26: the quote log's "Log a quote" panel builds its product pills
                      // and its rep dropdown from these, so they are module-scope dependencies of
                      // adminHTML exactly like PRODUCT_SHORT. The checker caught the omission on the
                      // first run after the panel was written -- which is the fifth time this
                      // prelude has recorded "not defined" meaning "not in this list".
                      "const QUOTE_REP_NAMES = ", "const QUOTE_PRODUCT_IDS = ",
                      // 🆕 09-25-2026: adminBrokersHTML's invite card prefills the editable invitation
                      // with the default wording and escapes it on the way in, so the page now depends
                      // on both. SIXTH time this prelude has recorded "not defined" meaning "not in
                      // this list" - and it caught it on the first run again.
                      "function esc(", "const ABY_INVITE_EMAIL_DEFAULT = ",
                      // 🆕 12-02-2026: the two pages that load the assistant's screen half add its hide rule.
                      "function aiOffStyle("]) {
    const at = flat.indexOf("\n" + decl);
    const isFn = decl.startsWith("function");
    // ⚠️ A const may be an OBJECT or an ARRAY, so both closers are tried and the NEARER one wins.
    // Assuming "};" silently found nothing for the array and sliced an empty string, which then
    // failed as "not defined" -- the same misleading symptom as the CRLF bug above.
    let close = isFn ? "\n}\n" : "\n};\n";
    let endAt = at === -1 ? -1 : flat.indexOf(close, at);
    if (!isFn) {
      const altAt = flat.indexOf("\n];\n", at);
      if (altAt !== -1 && (endAt === -1 || altAt < endAt)) { close = "\n];\n"; endAt = altAt; }
      // A THIRD SHAPE: a TEMPLATE LITERAL, closing with a backtick and a semicolon.
      // ADMIN_HEADER_CSS is a block of CSS, so it is neither an object nor an array, and without
      // this the slice ran past the declaration and failed as "not defined" -- the same misleading
      // symptom the two comments above already describe, arriving for a third time by a third
      // route. ⭐ The lesson those comments keep recording is that this slicer assumes a SHAPE, so
      // every new shape has to be taught to it.
      const litClose = "\n" + String.fromCharCode(96) + ";\n";
      const litAt = flat.indexOf(litClose, at);
      if (litAt !== -1 && (endAt === -1 || litAt < endAt)) { close = litClose; endAt = litAt; }
    }
    if (at === -1 || endAt === -1) {
      console.log("  FAIL prelude: " + decl.trim() + " not found at module scope in worker.js");
      bad++;
      continue;
    }
    const nm = isFn ? "shortProductName" : decl.replace("const ", "").replace(" = ", "").trim();
    try { (0, eval)(flat.slice(at, endAt + close.length) + "; globalThis." + nm + " = " + nm + ";"); }
    catch (e) { console.log("  FAIL prelude " + nm + ": " + e.message); bad++; }
  }

  for (const name of PAGES) {
    const fnSrc = body(name, text);
    if (!fnSrc) { console.log("  FAIL " + name + ": not found in worker.js"); bad++; continue; }

    // ⭐⭐ THE SOURCE-TEXT CHECKS RUN FIRST, BEFORE THE EVAL. A stray backtick ends the template
    // literal, so the eval throws something like "Unexpected identifier 'hidden'" -- an error
    // naming an innocent word from the middle of the page, with no hint that a backtick three
    // lines earlier caused it. Running the cheap, precise check first reports "backtick at line N".
    // 🔴 This cost a diagnosis on 2026-08-18: the guard for that exact bug was already in the file
    // and could not fire, because the eval failed and skipped past it.
    if (scanTemplateText(name, fnSrc)) { bad++; continue; }

    let html;
    try { html = eval("(" + fnSrc + ")")(); }
    catch (e) { console.log("  FAIL " + name + " threw: " + e.message); bad++; continue; }

    const scripts = [...html.matchAll(/<script(?![^>]*\bsrc=)[^>]*>([\s\S]*?)<\/script>/g)]
      .map(m => m[1]);
    let ok = true;
    scripts.forEach((code, n) => {
      const f = join(SCRATCH, `_s_${name}_${n}.js`);
      writeFileSync(f, code, "utf8");
      try { execSync(`node --check "${f}"`, { stdio: "pipe" }); }
      catch (e) {
        ok = false; bad++;
        console.log("  FAIL " + name + " script#" + n + ": " +
          String(e.stderr).split("\n").slice(0, 3).join(" "));
      }
    });
    // A page that emits no closing </html> is a truncated template literal.
    if (!html.includes("</html>")) { ok = false; bad++; console.log("  FAIL " + name + ": no </html>"); }

    if (ok) console.log("  ok   " + name + "  (" + html.length + " bytes, " +
      scripts.length + " inline script(s) parse)");
  }
  return bad;
}

// A guard that has never gone red proves nothing. Both text rules are sabotaged against a COPY of
// the worker source held in memory -- nothing on disk is touched, so an interrupted run cannot
// leave a deliberately broken worker behind.
function selfTest() {
  const TICK = String.fromCharCode(96), BS = String.fromCharCode(92);
  // 🔴 THE ANCHOR MUST BE *INSIDE* THE TEMPLATE LITERAL, and the first version was not.
  // It injected just after `function adminHTML() {`, which is before the literal opens -- so the
  // rule correctly ignored it and the self-test reported MISSED against working code. ⭐ A
  // sabotage placed where the rule does not apply tests nothing; the self-test caught its own
  // bad case, which is the argument for having one.
  const anchor = "let quotes = [];";
  if (!src.includes(anchor)) { console.log("SELF-TEST: anchor not found in the page script"); return 1; }
  const cases = [
    ["a backtick in a comment", "// see " + TICK + "thing" + TICK + "\n" + anchor],
    ["a backslash shorthand",   "var junk = /" + BS + "d+/;\n" + anchor]
  ];
  let bad = 0;
  for (const [label, replacement] of cases) {
    const broken = src.replace(anchor, replacement);
    const n = runAllQuiet(broken);
    const caught = n > 0;
    console.log("  " + (caught ? "reddens " : "MISSED  ") + label);
    if (!caught) bad++;
  }
  const clean = runAllQuiet(src);
  console.log("  " + (clean === 0 ? "green   " : "MISSED  ") + "unmodified source stays green" +
    (clean ? " (" + clean + " problems)" : ""));
  if (clean !== 0) bad++;
  console.log(bad ? "\n" + bad + " self-test case(s) MISSED" : "\nall self-test cases behaved");
  return bad ? 1 : 0;
}

function runAllQuiet(text) {
  const log = console.log; console.log = () => {};
  let n; try { n = runAll(text); } finally { console.log = log; }
  return n;
}

if (process.argv.includes("--self-test")) {
  process.exit(selfTest());
} else {
  const bad = runAll(src);
  console.log(bad ? "\n" + bad + " problem(s)" : "\nall pages emit valid HTML and valid inline JS");
  process.exit(bad ? 1 : 0);
}
