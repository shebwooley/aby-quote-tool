/**
 * The employer application page (F-625). Served at /q/<token>/apply and, read-only, at
 * /admin/application?cid=<commitment id>. The questions are data: assets/js/data/application-questions.js.
 *
 * ABY ADDS OR CHANGES ANSWERS (10-07-2026, Eric: "Niels would like to add some missing answers ... We need to be able to
 * do that."): the ABY view has "Add or change answers". It edits in place and saves to /api/admin/application/answers;
 * the employer's submission and signature are untouched, and every answer ABY writes shows "Added by ABY" here, on
 * the employer's link and on the printout.
 *
 * SAVE AND COME BACK (Eric, 09-29-2026: "If they can save and come back, that would be preferable.")
 * Every change saves to the server a moment after it is made, so the link itself is the saved state:
 * the employer can close the page, and a broker helping them can open the same link and carry on.
 *
 * ASKED ONCE: the page shows the union of the questions each purchased form needs (see visible()).
 *
 * THE SECURE UPLOAD (C18, 10-14-2026): the census and bank details arrive as FILES on the last step, stored in R2
 * (lib/uploads.js). The employer's link can add a file and see the names of what arrived, never download one;
 * the ABY view lists the same files with a Download link, which only works for a signed-in ABY admin.
 */
(function () {
  'use strict';
  var A = window.ABY_APPLICATION;
  var app = document.getElementById('app');
  var who = document.getElementById('who');

  var path = location.pathname;
  var adminMode = path.indexOf('/admin/') === 0;
  var token = adminMode ? '' : (path.split('/')[2] || '');
  var cid = adminMode ? (new URLSearchParams(location.search).get('cid') || '') : '';
  var API = adminMode ? '/api/admin/application?cid=' + encodeURIComponent(cid)
                      : '/api/q/' + encodeURIComponent(token) + '/application';

  var state = { data: null, answers: {}, prefilled: {}, cleared: [], step: 0, readonly: false, saveTimer: null, saving: false, dirty: false, adminEdit: false };
  var ADMIN_SAVE = '/api/admin/application/answers';
  function abyAdded(k) { return !!(state.data && state.data.abyAdded && state.data.abyAdded[k]); }

  function esc(s) {
    return String(s == null ? '' : s).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  }
  function el(html) { var d = document.createElement('div'); d.innerHTML = html; return d.firstElementChild; }
  function usDate(iso) {
    if (!iso) return '';
    var d = new Date(iso);
    if (isNaN(d)) return String(iso);
    return d.toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) + ' at ' +
      d.toLocaleTimeString('en-US', { hour: 'numeric', minute: '2-digit' });
  }
  function joinNames(n) {
    if (n.length < 3) return n.join(' and ');
    return n.slice(0, -1).join(', ') + ' and ' + n[n.length - 1];
  }
  function isBlank(v) {
    if (v == null) return true;
    if (Array.isArray(v)) return !v.some(function (x) { return String(x || '').trim() !== ''; });
    if (typeof v === 'boolean') return false;
    return String(v).trim() === '';
  }

  // ── load ───────────────────────────────────────────────────────────────────────────────────
  fetch(API, { headers: { 'Accept': 'application/json' } }).then(function (r) {
    return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; });
  }).then(function (res) {
    if (res.status !== 200 || !res.body.ok) return fail(res.status, res.body);
    var d = res.body;
    state.data = d;
    state.readonly = adminMode || d.status === 'submitted';
    state.answers = d.answers || {};
    state.base = JSON.parse(JSON.stringify(state.answers));
    state.cleared = Array.isArray(d.cleared) ? d.cleared.slice() : [];
    // PREFILL NEVER OVERWRITES: an answer anybody saved wins over what the authorization said.
    Object.keys(d.prefill || {}).forEach(function (k) {
      if (state.answers[k] === undefined && !isBlank(d.prefill[k])) {
        state.answers[k] = d.prefill[k];
        state.prefilled[k] = true;
      }
    });
    who.innerHTML = '<strong>' + esc(d.employerName || '') + '</strong>' +
      (d.quoteNumber ? ' &middot; quote ' + esc(d.quoteNumber) : '') +
      (d.brokerName || d.brokerAgency ? ' &middot; broker: ' + esc([d.brokerName, d.brokerAgency].filter(Boolean).join(', ')) : '');
    // ABY's view opens on the whole application (the Summary), not on the first section.
    if (adminMode || (state.readonly && /[?&]view=all\b/.test(location.search))) state.step = steps().length - 1;
    render();
    loadUploads();
  }).catch(function () { fail(0, {}); });

  // ── the secure upload's file list ──────────────────────────────────────────────────────────
  var UPLOADS = adminMode ? '/api/admin/uploads?cid=' + encodeURIComponent(cid)
                          : '/api/q/' + encodeURIComponent(token) + '/uploads';
  function loadUploads() {
    fetch(UPLOADS, { headers: { 'Accept': 'application/json' } })
      .then(function (r) { return r.json(); })
      .then(function (j) { if (j && j.ok) { state.uploads = j.files || []; state.uploadsOn = adminMode || j.enabled !== false; render(); } })
      .catch(function () { /* the list is a convenience; the page works without it */ });
  }
  function sizeText(n) {
    n = Number(n) || 0;
    return n >= 1048576 ? (n / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(n / 1024)) + ' KB';
  }
  function uploadList() {
    var files = state.uploads || [];
    if (!files.length) return adminMode ? '<p class="intro">Nothing has been uploaded yet.</p>' : '';
    // ⭐ DELETED FILES ARE FOLDED AWAY (Eric, 10-14-2026: "I don't want some huge list of deleted files on the screen").
    // What is still waiting shows; the deleted ones sit under one closed "Deleted files (N)" line.
    if (!adminMode) return '<ul class="files">' + files.map(function (f) {
      return '<li><strong>' + esc(f.kindLabel) + ':</strong> ' + esc(f.name) + ' <span class="meta">' + sizeText(f.size) +
        ', received ' + esc(usDate(f.uploadedAt)) + '</span></li>';
    }).join('') + '</ul>';
    var live = files.filter(function (f) { return !f.deletedAt; });
    var gone = files.filter(function (f) { return f.deletedAt; });
    var out = live.length ? '<ul class="files">' + live.map(fileLine).join('') + '</ul>'
      : (adminMode ? '<p class="intro">No files waiting.</p>' : '');
    if (gone.length) out += '<details class="gone"><summary>Deleted files (' + gone.length + ')</summary><ul class="files">' + gone.map(fileLine).join('') + '</ul></details>';
    return out;
  }
  function fileLine(f) {
    return [f].map(function (f) {
      var name = esc(f.name);
      if (adminMode && !f.deletedAt) name = '<a href="/api/admin/upload?id=' + encodeURIComponent(f.id) + '" download>' + name + '</a>';
      // A file ABY deleted after moving it to its own system says so (Eric, 10-14-2026); the 90-day purge says that.
      var gone = !f.deletedAt ? '' : f.deletedBy === 'aby'
        ? 'deleted by ABY ' + esc(usDate(f.deletedAt))
        : 'deleted after 90 days';
      return '<li><strong>' + esc(f.kindLabel) + ':</strong> ' + name + ' <span class="meta">' + sizeText(f.size) + ', ' +
        (gone || 'received ' + esc(usDate(f.uploadedAt))) + '</span>' +
        (adminMode && !f.deletedAt ? ' <button type="button" class="btn ghost sm" data-del="' + esc(f.id) + '" data-file="' + esc(f.name) + '">Delete</button>' : '') +
        '</li>';
    })[0];
  }
  function uploadBox(kind, label) {
    return '<div class="upl"><label class="btn ghost" for="up_' + kind + '">' + esc(label) + '</label>' +
      '<input type="file" id="up_' + kind + '" data-upload="' + kind + '" multiple ' +
      'accept=".xlsx,.xls,.csv,.pdf,.png,.jpg,.jpeg,.heic,.doc,.docx" style="position:absolute;left:-9999px"></div>';
  }
  function uploadFiles(kind, files) {
    var msg = document.getElementById('upMsg');
    var list = Array.prototype.slice.call(files || []);
    if (!list.length) return;
    var done = 0, failed = [];
    state.upMsg = '';
    if (msg) msg.innerHTML = '<div class="note info">Uploading ' + list.length + (list.length === 1 ? ' file' : ' files') + '...</div>';
    function next() {
      if (!list.length) {
        // Kept in state: the list reload redraws the page, and a message only in the DOM would vanish with it.
        state.upMsg = (failed.length ? '<div class="note bad">' + failed.map(esc).join('<br>') + '</div>' : '') +
          (done ? '<div class="note ok">Received ' + done + (done === 1 ? ' file' : ' files') + '. ABY has been told.</div>' : '');
        if (msg) msg.innerHTML = state.upMsg;
        loadUploads();
        return;
      }
      var f = list.shift();
      if (f.size > 20 * 1048576) { failed.push(f.name + ': larger than 20 MB. Please send a smaller copy, or call ABY Benefits.'); return next(); }
      fetch('/api/q/' + encodeURIComponent(token) + '/uploads?kind=' + kind, {
        method: 'POST', headers: { 'X-File-Name': encodeURIComponent(f.name), 'Content-Type': 'application/octet-stream' }, body: f
      }).then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; }); })
        .then(function (res) {
          if (res.status === 200 && res.body.ok) done++;
          else failed.push(f.name + ': ' + ((res.body && res.body.message) || 'did not upload. Please try again.'));
          next();
        })
        .catch(function () { failed.push(f.name + ': did not upload - please check your connection and try again.'); next(); });
    }
    next();
  }

  function fail(status, body) {
    var msg = 'This page could not be loaded. Please check the link, or contact ABY Benefits at 817-731-6258.';
    if (status === 404) msg = 'We could not find this link. Please check that you have the whole address, or ask your broker or ABY Benefits for it again.';
    if (body && body.error === 'not_signed') msg = 'The setup questions open once the authorization on your quote has been submitted. Please go back to your quote, complete the Employer Acceptance and Authorization page, and submit it.';
    if (status === 401) msg = 'Please sign in to the ABY admin first.';
    app.innerHTML = '<div class="card"><div class="note bad">' + esc(msg) + '</div></div>';
  }

  // ── what to show ─────────────────────────────────────────────────────────────────────────
  function sections() { return A.visible(state.data.forms || [], state.answers); }
  function steps() {
    var list = sections().map(function (s) { return { id: s.section.id, title: s.section.title, questions: s.questions, section: s.section }; });
    list.push({ id: 'review', title: state.readonly ? 'Summary - all answers' : 'Review and submit', questions: [] });
    return list;
  }
  function blanks(questions) {
    return questions.filter(function (q) { return !q.optional && isBlank(state.answers[q.key]); });
  }

  function render() {
    var st = steps();
    if (state.step >= st.length) state.step = st.length - 1;
    var cur = st[state.step];
    var d = state.data;

    var html = '';
    html += '<h1>' + (adminMode ? 'Setup questions (ABY view)' : 'Setting up your ABY services') + '</h1>';
    // The no-login link, at the top of every step of the ABY view (it opens on the Summary, not on step 0).
    if (adminMode && d.shareLink && d.status === 'submitted') {
      var full = location.origin + d.shareLink;
      html += '<div class="note info share"><strong>To send this to someone without an ABY login</strong> (an account manager), copy this link. ' +
        'It opens on all the answers and cannot change anything once submitted.<div class="share-row"><input type="text" readonly id="shareLink" value="' + esc(full) + '">' +
        '<button class="btn ghost" type="button" id="copyShare">Copy link</button></div></div>';
    }
    if (adminMode) {
      html += state.adminEdit
        ? '<div class="note warn"><strong>Editing as ABY.</strong> Your changes save as you go and show as <em>Added by ABY</em>. ' +
          'The employer\'s submission and signature stay as they were.<div class="share-row"><button class="btn" type="button" id="abyDone">Done editing</button></div></div>'
        : '<div class="note info"><strong>Missing or wrong answers?</strong> ABY can fill them in here. Each one shows as <em>Added by ABY</em>, ' +
          'and the employer\'s submission and signature stay as they were.<div class="share-row"><button class="btn" type="button" id="abyEdit">Add or change answers</button></div></div>';
    }
    if (state.step === 0) {
      html += '<p class="lead">' + (adminMode
        ? (state.adminEdit ? 'Go through the sections and fill in what is missing.' : 'What the employer has answered so far.')
        : state.data.status === 'submitted' ? 'Your answers are with ABY. When your census and any bank details are ready, upload them below. You can come back to this same link to do that any time.'
        : 'A few questions ABY needs to set up the services you authorized. Your answers save as you go, so you can stop and come back to this same link any time. Your broker can open it too and fill in anything they know.') + '</p>';
      html += intro();
    }
    html += '<ul class="steps">' + st.map(function (s, i) {
      var n = s.id === 'review' ? '' : blanks(s.questions).length;
      return '<li><button type="button" data-step="' + i + '" class="' + (i === state.step ? 'on' : '') + '">' + esc(s.title) +
        (n ? '<span class="n">' + n + ' to go</span>' : '') + '</button></li>';
    }).join('') + '</ul>';

    html += '<div class="card">';
    if (cur.id === 'review') html += review(st);
    else {
      html += '<h2>' + esc(cur.title) + '</h2>';
      if (cur.section.intro) html += '<p class="intro">' + esc(cur.section.intro) + '</p>';
      if (cur.section.secureNote && !state.readonly) {
        html += '<div class="note info">Bank details (routing and account numbers, and any signature for printing checks) are not asked here. They go through the secure upload, because an account number should never travel by email or sit on a web form.</div>';
      }
      html += '<div class="grid">' + cur.questions.map(question).join('') + '</div>';
    }
    html += '<div class="nav">' +
      (state.step > 0 ? '<button class="btn ghost" type="button" data-go="-1">Back</button>' : '<span></span>') +
      '<span class="saved" id="saved">' + savedText() + '</span>' +
      '<button class="btn ghost" type="button" id="printBtn">Print my answers</button>' +
      (state.step < st.length - 1 ? '<button class="btn" type="button" data-go="1">Next</button>' : '<span></span>') +
      '</div></div>';

    app.innerHTML = html;
    wire();
    printView();
  }

  // The paper version: every question the employer is being asked, all sections, answers as plain
  // text. Blank questions print as blank so a printed copy can be filled in by hand if wanted.
  function shown(q, v) {
    if (isBlank(v)) return '';
    if (v === true) return 'Yes';
    if (v === false) return 'No';
    if (Array.isArray(v)) return v.filter(function (x) { return String(x || '').trim(); }).join('; ');
    if (q.type === 'money' && /^[0-9.,]+$/.test(String(v))) return '$' + v;
    return String(v);
  }
  function sheetRows() {
    return sections().map(function (s) {
      return '<div class="pv-sec"><h3>' + esc(s.section.title) + '</h3>' + s.questions.map(function (q) {
        var a = shown(q, state.answers[q.key]);
        return '<div class="pv-row"><div>' + esc(q.label) + '</div><div class="a' + (a ? '' : ' blank') + '">' + (a ? esc(a) : 'blank') +
          (a && abyAdded(q.key) ? ' <em>(added by ABY)</em>' : '') + '</div></div>';
      }).join('') + '</div>';
    }).join('');
  }
  function printView() {
    var pv = document.getElementById('printview');
    if (!pv) return;
    var d = state.data;
    var out = '<h1>Setup questions for ABY Benefits</h1><p>' + esc(d.employerName || '') +
      (d.quoteNumber ? ' &middot; quote ' + esc(d.quoteNumber) : '') +
      (d.status === 'submitted' ? ' &middot; submitted' + (d.submittedAt ? ' ' + esc(usDate(d.submittedAt)) : '') : ' &middot; not yet submitted') + '</p>';
    out += sheetRows();
    out += signedBlock(true);
    pv.innerHTML = out;
  }

  // ── the signature (Eric and Niels, 10-01-2026: the application ends with one, like the authorization)
  function signedBlock(forPrint) {
    var d = state.data;
    if (d.status !== 'submitted') return '';
    var img = d.signatureImage
      ? '<img src="' + esc(d.signatureImage) + '" alt="Signature" style="max-width:320px;height:64px;display:block;border-bottom:1.5px solid #333">'
      : '<div style="font-style:italic;color:#666">' + (adminMode ? 'No drawn signature stored (submitted before signing existed, or the database was not yet updated).' : 'Submitted electronically.') + '</div>';
    return '<div class="' + (forPrint ? 'pv-sec' : 'review-sec') + '" style="margin-top:18px">' +
      (forPrint ? '<h3>Signature</h3>' : '<h2 style="margin-top:22px">Signature</h2>') + img +
      '<div style="margin-top:6px">' + esc(d.submittedBy || '') + (d.submittedAt ? ' &middot; ' + esc(usDate(d.submittedAt)) : '') + '</div>' +
      (Object.keys(d.abyAdded || {}).length ? '<div style="margin-top:6px;font-style:italic">Answers marked "added by ABY" were filled in by ABY Benefits after this was signed.</div>' : '') +
      '</div>';
  }

  // A fixed 600x160 canvas so the saved picture stays small on any screen; pointer events cover mouse,
  // finger and pen. The same pad the authorization page uses (app.js abyInitSigPad).
  function initSigPad() {
    var c = document.getElementById('sigPad');
    if (!c) return;
    c.width = 600; c.height = 160;
    var x = c.getContext('2d');
    x.lineWidth = 2.6; x.lineCap = 'round'; x.lineJoin = 'round'; x.strokeStyle = '#143c73'; x.fillStyle = '#143c73';
    state.sigInk = false;
    var down = false, lx = 0, ly = 0;
    function pt(e) { var r = c.getBoundingClientRect(); return [(e.clientX - r.left) * c.width / r.width, (e.clientY - r.top) * c.height / r.height]; }
    c.addEventListener('pointerdown', function (e) {
      down = true; try { c.setPointerCapture(e.pointerId); } catch (_) {}
      var p = pt(e); lx = p[0]; ly = p[1];
      x.beginPath(); x.arc(lx, ly, 1.3, 0, 6.3); x.fill(); state.sigInk = true; e.preventDefault();
    });
    c.addEventListener('pointermove', function (e) {
      if (!down) return;
      var p = pt(e); x.beginPath(); x.moveTo(lx, ly); x.lineTo(p[0], p[1]); x.stroke(); lx = p[0]; ly = p[1]; e.preventDefault();
    });
    function up() { down = false; }
    c.addEventListener('pointerup', up); c.addEventListener('pointercancel', up); c.addEventListener('pointerleave', up);
    var b = document.getElementById('sigClear');
    if (b) b.addEventListener('click', function () { x.clearRect(0, 0, c.width, c.height); state.sigInk = false; });
  }

  // ── the census / bank-details block (C18). On the last step always; and FIRST on page one of a SUBMITTED
  // application, because the census often comes weeks after the answers (Eric, 10-14-2026) and the employer
  // coming back opens on page one.
  function secureBlock(top) {
    var d = state.data;
    var out = '';
    var census = d.census || [];
    // ⭐ 10-16-2026: each bank or payment form shows only when it applies, beside its own download (A.payForms).
    var pay = A.payForms(d.forms || [], state.answers, d.achPull);
    var bank = pay.some(function (p) { return p.kind === 'bank'; });
    var ach = pay.some(function (p) { return p.kind === 'ach'; });
    if (!census.length && !pay.length) return out;
    out += (top ? '<h2>' : '<h2 style="margin-top:22px">') + (adminMode ? 'Census and payment forms'
      : census.length ? 'Your employee census' + (pay.length ? ' and forms' : '') : 'Forms to send ABY') + '</h2>';
    if (census.length && !adminMode) {
      out += '<p class="intro">ABY also needs a list of your employees and their covered dependents, in ABY\'s spreadsheet. Download it, fill it in, and upload it here. Please do not email it: it holds Social Security numbers and dates of birth.</p>';
      out += '<div class="download">' + census.map(function (c) {
        return '<a href="/assets/forms/' + esc(c.file) + '" download>Download the ' + esc(c.label) + '</a>';
      }).join('') + '</div>';
    }
    if (pay.length && !adminMode) {
      pay.forEach(function (p) {
        out += '<p class="intro" style="margin-top:12px">' + esc(p.why) + ' Download the one-page form, fill it in and sign it, then upload it here. Please do not email it: it holds bank account numbers.</p>' +
          '<div class="download"><a href="/assets/forms/' + esc(p.file) + '" download>Download the ' + esc(p.label) + '</a></div>';
      });
    }
    // What is still to come back: a kind counts as received once a file of that kind is on file.
    var got = {};
    (state.uploads || []).forEach(function (f) { if (!f.deletedAt) got[f.kind] = true; });
    var need = [];
    if (census.length && !got.census) need.push('your census');
    if (bank && !got.bank) need.push(pay.filter(function (p) { return p.kind === 'bank'; }).map(function (p) { return 'the ' + p.label; }).join(' and '));
    if (ach && !got.ach) need.push('the ' + A.PAY_FORMS.ach.label);
    if (need.length) out += '<div class="note warn" style="margin-top:12px"><strong>Still needed:</strong> ' + esc(need.join('; ')) + '.</div>';
    if (!adminMode && state.uploadsOn) {
      out += '<div class="upl-row">' + (census.length ? uploadBox('census', 'Upload your census') : '') +
        (bank ? uploadBox('bank', 'Upload the bank form') : '') +
        (ach ? uploadBox('ach', 'Upload the ACH authorization') : '') + '</div>' +
        '<p class="hint-s">Uploads are private: ABY can open them, and this page cannot, even for you. They are deleted automatically 90 days after ABY receives them.</p>' +
        '<div id="upMsg">' + (state.upMsg || '') + '</div>';
    }
    if (adminMode) out += '<p class="intro">Sent through the secure upload. Click a file to download it. Once it is saved in your own system, press Delete beside it; anything left is deleted automatically 90 days after it was uploaded.</p>';
    out += uploadList();
    return out;
  }

  function intro() {
    var d = state.data;
    var out = '';
    if (d.status === 'submitted') {
      out += '<div class="note ok"><strong>Submitted to ABY' + (d.submittedAt ? ' on ' + esc(usDate(d.submittedAt)) : '') + '.</strong>' +
        (d.submittedBy ? ' By ' + esc(d.submittedBy) + '.' : '') +
        (adminMode ? '' : ' To change an answer now, contact ABY Benefits or your broker.') + '</div>';
    }
    if (d.status === 'submitted' && !adminMode) {
      var up = secureBlock(true);
      if (up) out += '<div class="card secure-first">' + up + '</div>';
    }
    var names = (d.forms || []).map(function (f) { return A.FORMS[f] ? A.FORMS[f].title : f; });
    if (names.length) out += '<div class="note info">Questions for: <strong>' + esc(joinNames(names)) + '</strong>.' +
      '</div>';
    if (d.otherServices && d.otherServices.length) {
      out += '<div class="note info">ABY will follow up separately about: ' + esc(d.otherServices.join(', ')) + '.</div>';
    }
    return out;
  }

  // ── one question ─────────────────────────────────────────────────────────────────────────
  function question(q) {
    var v = state.answers[q.key];
    var ro = state.readonly ? ' readonly' : '';
    var dis = state.readonly ? ' disabled' : '';
    var cls = 'q' + (q.half ? ' half' : '') + (q.third ? ' third' : '') + (q.head ? ' head' : '');
    var tag = abyAdded(q.key) ? '<span class="tag">Added by ABY</span>'
      : state.prefilled[q.key] ? '<span class="tag">From your authorization</span>' : '';
    var id = 'f_' + q.key.replace(/[^a-z0-9]/gi, '_');
    var lbl = '<label for="' + id + '">' + esc(q.label) + tag + '</label>';
    var hint = q.hint ? '<div class="hint">' + esc(q.hint) + '</div>' : '';
    // "Why ABY asks this" (Eric, 09-29-2026: "drop-down instructions or why is this needed type info").
    if (q.why) hint += '<details class="why"><summary>Why ABY asks this</summary><div>' + esc(q.why) + '</div></details>';
    var input = '';
    var attr = ' id="' + id + '" data-key="' + esc(q.key) + '"';
    switch (q.type) {
      case 'yesno':
        lbl = '<div class="lbl">' + esc(q.label) + tag + '</div>';
        input = '<div class="opts">' + [['Yes', true], ['No', false]].map(function (o) {
          return '<label><input type="radio" name="' + id + '" data-key="' + esc(q.key) + '" data-bool="' + o[1] + '"' +
            (v === o[1] ? ' checked' : '') + dis + '> ' + o[0] + '</label>';
        }).join('') + '</div>';
        break;
      case 'choice':
        lbl = '<div class="lbl">' + esc(q.label) + tag + '</div>';
        // An option reworded after people answered it: `formerly` maps the old text to the new, so the old answer
        // still shows as picked (10-06-2026, the HSA funding option). It is saved in the new words on the next save.
        var cur = (q.formerly && q.formerly[v]) || v;
        input = '<div class="opts">' + q.options.map(function (o) {
          return '<label><input type="radio" name="' + id + '" data-key="' + esc(q.key) + '" value="' + esc(o) + '"' +
            (cur === o ? ' checked' : '') + dis + '> ' + esc(o) + '</label>';
        }).join('') + '</div>';
        break;
      case 'multi':
        lbl = '<div class="lbl">' + esc(q.label) + tag + '</div>';
        input = '<div class="opts">' + q.options.map(function (o) {
          var on = Array.isArray(v) && v.indexOf(o) >= 0;
          return '<label><input type="checkbox" data-multi="' + esc(q.key) + '" value="' + esc(o) + '"' + (on ? ' checked' : '') + dis + '> ' + esc(o) + '</label>';
        }).join('') + '</div>';
        break;
      case 'check':
        // One box to tick (10-01-2026: "same as the HR contact"). Ticked is true; unticked is false.
        lbl = '';
        input = '<div class="opts"><label><input type="checkbox" data-check="' + esc(q.key) + '"' + (v === true ? ' checked' : '') + dis + '> ' +
          esc(q.label) + tag + '</label></div>';
        break;
      case 'state':
        input = '<select' + attr + dis + '><option value="">Choose a state</option>' + A.STATES.map(function (s) {
          return '<option' + (v === s ? ' selected' : '') + '>' + s + '</option>';
        }).join('') + '</select>';
        break;
      case 'textarea':
        // The server keeps 2,000 characters of an answer; the box stops there too, so nothing is cut silently.
        input = '<textarea' + attr + ' maxlength="2000"' + ro + '>' + esc(v || '') + '</textarea>';
        break;
      case 'list':
        var arr = Array.isArray(v) ? v : [];
        var rows = [];
        for (var i = 0; i < (q.max || 4); i++) {
          rows.push('<input type="text" data-list="' + esc(q.key) + '" data-i="' + i + '" value="' + esc(arr[i] || '') + '"' + ro + '>');
        }
        input = '<div class="list">' + rows.join('') + '</div>';
        break;
      default:
        var type = { email: 'email', tel: 'tel', date: 'date', number: 'text' }[q.type] || 'text';
        var extra = '';
        if (q.type === 'number') extra = ' inputmode="numeric"';
        if (q.type === 'money') extra = ' inputmode="decimal" placeholder="$"';
        if (q.type === 'md') extra = ' placeholder="MM-DD" maxlength="5"';
        if (q.type === 'ein') extra = ' placeholder="12-3456789" maxlength="10"';
        input = '<input type="' + type + '"' + attr + ' value="' + esc(v == null ? '' : v) + '"' + extra + ro + '>';
    }
    // ⭐ READ-ONLY SHOWS THE ANSWER AS TEXT (10-06-2026). ABY's processor read Pinetop's submitted application as "most of
    // the application is blank ... especially eligibility and benefits offered" - and every one of those was answered.
    // A disabled checkbox or radio draws its tick in pale gray, so a ticked list looked empty. Read-only now says the
    // answer in words ("Full-time employees", "Yes") and says "Left blank" when it is.
    if (state.readonly) {
      var said = shown(q, v);
      return '<div class="' + cls + '"><div class="lbl">' + esc(q.label) + tag + '</div>' +
        '<div class="ro-ans' + (said ? '' : ' blank') + '">' + (said ? esc(said) : 'Left blank') + '</div></div>';
    }
    return '<div class="' + cls + '">' + lbl + hint + input + '</div>';
  }

  // ── review ───────────────────────────────────────────────────────────────────────────────
  function review(st) {
    var d = state.data;
    var out = '<h2>' + (state.readonly ? 'Summary' : 'Review and submit') + '</h2>';
    var open = [];
    st.forEach(function (s, i) {
      if (s.id === 'review') return;
      var b = blanks(s.questions);
      if (b.length) open.push({ i: i, title: s.title, n: b.length });
    });
    if (open.length) {
      out += '<div class="note warn"><strong>' + (state.readonly ? 'Still blank:' : 'Some questions are still blank.') + '</strong>' +
        (state.readonly ? '' : ' You can submit anyway and ABY will ask about them, but answering now saves a phone call.') +
        '<ul>' + open.map(function (o) {
          return '<li class="review-sec"><a data-step="' + o.i + '">' + esc(o.title) + '</a>: ' + o.n + ' blank</li>';
        }).join('') + '</ul></div>';
    } else {
      out += '<div class="note ok">Every question is answered.</div>';
    }

    out += secureBlock(false);

    // ⭐ READ-ONLY, THE SUMMARY IS EVERY ANSWER ON ONE PAGE (10-06-2026) - it used to list only what was blank, so a
    // processor opening Summary to see the application saw nothing but blanks and a signature.
    if (state.readonly || adminMode) return out + '<h2 style="margin-top:22px">All answers</h2><div class="sheet">' + sheetRows() + '</div>' + signedBlock(false);

    out += '<h2 style="margin-top:26px">Sign and submit to ABY</h2>' +
      '<p class="intro">Submitting sends your answers to ABY. It is not a contract: ABY will send the Administrative Services Agreement for signature separately.</p>' +
      '<div class="grid">' +
      '<div class="q half"><label for="subName">Your name</label><input type="text" id="subName" value="' + esc(state.answers['contact.signer.name'] || '') + '"></div>' +
      '<div class="q half"><label for="subEmail">Your email</label><input type="email" id="subEmail" value="' + esc(state.answers['contact.signer.email'] || '') + '"></div>' +
      '<div class="q"><div class="opts"><label><input type="checkbox" id="subOk"> To the best of my knowledge, these answers are accurate.</label></div></div>' +
      '<div class="q"><div class="lbl">Sign here with your mouse or finger</div>' +
      '<canvas id="sigPad" style="width:100%;max-width:600px;height:130px;border:1.5px dashed #9fb3c4;border-radius:8px;background:#fff;touch-action:none;cursor:crosshair;display:block"></canvas>' +
      '<div><button type="button" id="sigClear" style="margin-top:6px;font:inherit;font-size:14px;background:none;border:none;color:var(--blue);cursor:pointer;padding:0">Clear signature</button></div></div>' +
      '</div>' +
      '<div class="nav"><span></span><button class="btn" type="button" id="submitBtn">Sign and submit to ABY</button></div>' +
      '<div id="subMsg"></div>';
    return out;
  }

  // ── events ───────────────────────────────────────────────────────────────────────────────
  function wire() {
    app.querySelectorAll('[data-step]').forEach(function (b) {
      b.addEventListener('click', function () { go(Number(b.getAttribute('data-step'))); });
    });
    var cs = document.getElementById('copyShare');
    if (cs) cs.addEventListener('click', function () {
      var f = document.getElementById('shareLink');
      var done = function () { cs.textContent = 'Copied'; setTimeout(function () { cs.textContent = 'Copy link'; }, 1800); };
      if (navigator.clipboard) navigator.clipboard.writeText(f.value).then(done, function () { f.select(); });
      else { f.select(); }
    });
    var pb = document.getElementById('printBtn');
    if (pb) pb.addEventListener('click', function () { if (state.dirty) saveNow(); printView(); window.print(); });
    app.querySelectorAll('[data-go]').forEach(function (b) {
      b.addEventListener('click', function () { go(state.step + Number(b.getAttribute('data-go'))); });
    });
    var ae = document.getElementById('abyEdit');
    if (ae) ae.addEventListener('click', function () { state.adminEdit = true; state.readonly = false; state.step = 0; render(); window.scrollTo(0, 0); });
    var ad = document.getElementById('abyDone');
    if (ad) ad.addEventListener('click', function () {
      if (state.dirty) saveNow();
      state.adminEdit = false; state.readonly = true; state.step = steps().length - 1; render(); window.scrollTo(0, 0);
    });
    // ABY deletes a file once it is saved in ABY's own system (Eric, 10-14-2026). Asked once: it cannot be undone.
    app.querySelectorAll('button[data-del]').forEach(function (b) {
      b.addEventListener('click', function () {
        if (!confirm('Delete ' + b.getAttribute('data-file') + ' from ABY\'s storage? Do this once you have saved it in your own system. It cannot be undone.')) return;
        b.disabled = true;
        fetch('/api/admin/upload/delete', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id: b.getAttribute('data-del') }) })
          .then(function (r) { return r.json(); })
          .then(function (j) { if (!j.ok) { alert('That file could not be deleted.'); b.disabled = false; return; } loadUploads(); })
          .catch(function () { alert('That file could not be deleted.'); b.disabled = false; });
      });
    });
    app.querySelectorAll('input[data-upload]').forEach(function (inp) {
      inp.addEventListener('change', function () { uploadFiles(inp.getAttribute('data-upload'), inp.files); inp.value = ''; });
    });
    if (state.readonly) return;

    app.querySelectorAll('input[data-key], select[data-key], textarea[data-key]').forEach(function (inp) {
      var evt = (inp.type === 'radio' || inp.tagName === 'SELECT') ? 'change' : 'input';
      inp.addEventListener(evt, function () {
        var k = inp.getAttribute('data-key');
        var val;
        if (inp.type === 'radio') val = inp.hasAttribute('data-bool') ? inp.getAttribute('data-bool') === 'true' : inp.value;
        else val = inp.value;
        set(k, val, inp.type === 'radio' || inp.tagName === 'SELECT');
      });
    });
    app.querySelectorAll('input[data-check]').forEach(function (inp) {
      inp.addEventListener('change', function () { set(inp.getAttribute('data-check'), inp.checked, true); });
    });
    app.querySelectorAll('input[data-multi]').forEach(function (inp) {
      inp.addEventListener('change', function () {
        var k = inp.getAttribute('data-multi');
        var vals = [];
        app.querySelectorAll('input[data-multi="' + k + '"]').forEach(function (c) { if (c.checked) vals.push(c.value); });
        set(k, vals, true);
      });
    });
    app.querySelectorAll('input[data-list]').forEach(function (inp) {
      inp.addEventListener('input', function () {
        var k = inp.getAttribute('data-list');
        var vals = [];
        app.querySelectorAll('input[data-list="' + k + '"]').forEach(function (c) { vals.push(c.value); });
        set(k, vals, false);
      });
    });
    var sb = document.getElementById('submitBtn');
    if (sb) sb.addEventListener('click', submit);
    initSigPad();
  }

  // A choice can open or close follow-up questions, so it redraws the step; typing does not,
  // or the cursor would jump out of the box being typed in.
  function set(k, v, redraw) {
    state.answers[k] = v;
    delete state.prefilled[k];
    // Erasing an answer the authorization filled in is remembered, or the next load fills it back in (12-02-2026).
    var offered = state.data && state.data.prefill && !isBlank(state.data.prefill[k]);
    state.cleared = state.cleared.filter(function (x) { return x !== k; });
    if ((offered || state.data && Array.isArray(state.data.cleared) && state.data.cleared.indexOf(k) >= 0) && isBlank(v)) state.cleared.push(k);
    state.dirty = true;
    scheduleSave();
    if (redraw) render();
  }

  function go(i) {
    var n = steps().length;
    state.step = Math.max(0, Math.min(n - 1, i));
    if (state.dirty) saveNow();
    render();
    window.scrollTo(0, 0);
  }

  function savedText() {
    if (state.readonly) return '';
    if (adminMode && !state.saveError && !state.saving && state.data.abyUpdatedAt) return 'Saved ' + esc(usDate(state.data.abyUpdatedAt));
    if (state.saveError) return '<span class="saved err">' + esc(state.saveError) + '</span>';
    if (state.saving) return 'Saving...';
    var others = state.othersNote ? ' Someone else is also answering on this link; reload the page to see their answers.' : '';
    if (state.data && state.data.updatedAt) return 'Saved ' + esc(usDate(state.data.updatedAt)) + others;
    return 'Your answers save as you go.';
  }
  function showSaved() { var s = document.getElementById('saved'); if (s) s.innerHTML = savedText(); }

  // The questions this page changed since it last heard from the server (lib/application.js TOUCHED_KEY). The server
  // changes only those, so two people on one link no longer erase each other's answers (Eric 12-02-2026: "Merge").
  function touchedKeys() {
    var base = state.base || {}, seen = {}, out = [];
    Object.keys(state.answers).concat(Object.keys(base)).forEach(function (k) {
      if (seen[k]) return; seen[k] = true;
      if (JSON.stringify(state.answers[k]) !== JSON.stringify(base[k])) out.push(k);
    });
    return out;
  }
  // The answers plus the prefilled ones the employer erased on purpose (lib/application.js CLEARED_KEY).
  function withCleared() {
    var out = Object.assign({}, state.answers, { _touched: touchedKeys() });
    if (state.cleared.length) out._cleared = state.cleared.slice();
    return out;
  }

  function scheduleSave() {
    clearTimeout(state.saveTimer);
    state.saveTimer = setTimeout(saveNow, 900);
  }
  function saveNow() {
    clearTimeout(state.saveTimer);
    if (!state.dirty || state.saving) return;
    state.saving = true; state.dirty = false; showSaved();
    var body = { answers: withCleared() };
    var sent = JSON.parse(JSON.stringify(state.answers));
    if (adminMode) {
      var mine = {};
      Object.keys(state.answers).forEach(function (k) { if (!state.prefilled[k]) mine[k] = state.answers[k]; });
      body = { cid: cid, answers: mine };
    }
    fetch(adminMode ? ADMIN_SAVE : API, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; }); })
      .then(function (res) {
        state.saving = false;
        if (res.status === 200 && res.body.ok) {
          state.saveError = ''; state.data.updatedAt = res.body.updatedAt;
          if (!adminMode) state.base = sent;
          if (res.body.othersChanged) state.othersNote = true;
          if (adminMode) { state.data.abyUpdatedAt = res.body.updatedAt; state.data.abyAdded = res.body.abyAdded || {}; }   // tags refresh on the next step change; redrawing now would move the cursor out of the box being typed in
        }
        else { state.dirty = true; state.saveError = (res.body && res.body.message) || 'Not saved - please check your connection and try again.'; }
        showSaved();
        if (state.dirty && !state.saveError) scheduleSave();
      })
      .catch(function () { state.saving = false; state.dirty = true; state.saveError = 'Not saved - please check your connection.'; showSaved(); });
  }

  function submit() {
    var msg = document.getElementById('subMsg');
    var name = (document.getElementById('subName').value || '').trim();
    var email = (document.getElementById('subEmail').value || '').trim();
    if (!name || !email) { msg.innerHTML = '<div class="note bad">Please enter your name and email.</div>'; return; }
    if (!document.getElementById('subOk').checked) { msg.innerHTML = '<div class="note bad">Please check the box to confirm the answers.</div>'; return; }
    var pad = document.getElementById('sigPad');
    if (!pad || !state.sigInk) { msg.innerHTML = '<div class="note bad">Please sign in the signature box.</div>'; return; }
    var sig = pad.toDataURL('image/png');
    var btn = document.getElementById('submitBtn');
    btn.disabled = true; btn.textContent = 'Submitting...';
    fetch(API + '/submit', { method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ answers: withCleared(), submittedBy: name, submittedEmail: email, confirmed: true, signatureImage: sig }) })
      .then(function (r) { return r.json().catch(function () { return {}; }).then(function (j) { return { status: r.status, body: j }; }); })
      .then(function (res) {
        if (res.status === 200 && res.body.ok) {
          state.data.status = 'submitted';
          state.data.submittedAt = res.body.submittedAt;
          state.data.submittedBy = name;
          state.data.signatureImage = sig;
          state.readonly = true; state.dirty = false;
          state.step = 0;
          render();
          window.scrollTo(0, 0);
        } else {
          btn.disabled = false; btn.textContent = 'Sign and submit to ABY';
          msg.innerHTML = '<div class="note bad">' + esc((res.body && res.body.message) || 'That did not go through. Please try again, or call ABY Benefits at 817-731-6258.') + '</div>';
        }
      })
      .catch(function () {
        btn.disabled = false; btn.textContent = 'Sign and submit to ABY';
        msg.innerHTML = '<div class="note bad">Network error. Your answers are saved; please try submitting again.</div>';
      });
  }

  window.addEventListener('beforeunload', function () { if (state.dirty) saveNow(); });
  // Ctrl+P prints the plain list too, with whatever was typed a moment ago.
  window.addEventListener('beforeprint', function () { if (state.data) printView(); });
})();
