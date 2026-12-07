/* Paid Downloads — public page /download/?d=<slug>  (pretty link /download/<slug> via 404.html)
   Everything that matters happens in the `paid-downloads` edge function:
     price comes from the database, Cashfree is re-verified server-side, and the PDF is only
     reachable through a 2-minute signed URL issued for a PAID order + this buyer's purchase token.
   This page only keeps the buyer's own purchase token (localStorage + a private purchase link). */
(function () {
  'use strict';
  var FN = 'https://flwlbraeyyrofkhxnvwt.supabase.co/functions/v1/paid-downloads';
  var ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZsd2xicmFleXlyb2ZraHhudnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg4MDQzNDEsImV4cCI6MjEwNDM4MDM0MX0.0apM1gnHcYzTSLs0wTfi1fgaNCf0RKbeginWPXg5EbY';
  var SLUG_RE = /^[A-Za-z0-9_-]{3,64}$/, ORDER_RE = /^SKPD_\d{13}_[0-9a-f]{12}$/, TOKEN_RE = /^[A-Za-z0-9_-]{43}$/;
  var app = document.getElementById('pdApp');
  var S = { slug: '', doc: null, orderId: '', token: '', paid: null };

  /* ── utils ── */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function inr(n) { var v = Number(n) || 0; return '₹' + v.toLocaleString('en-IN', { minimumFractionDigits: v % 1 ? 2 : 0, maximumFractionDigits: 2 }); }
  function size(b) { b = Number(b) || 0; return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : b ? Math.max(1, Math.round(b / 1024)) + ' KB' : ''; }
  function toast(msg, type) { if (window.UI && UI.toast) UI.toast(esc(msg), type || 'info'); }
  function store(k, v) { try { v == null ? localStorage.removeItem(k) : localStorage.setItem(k, JSON.stringify(v)); } catch (e) {} }
  function load(k) { try { return JSON.parse(localStorage.getItem(k) || 'null'); } catch (e) { return null; } }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function api(action, body) {
    return fetch(FN, {
      method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + ANON },
      body: JSON.stringify(Object.assign({ action: action }, body || {}))
    }).then(function (r) {
      return r.json().catch(function () { return {}; }).then(function (j) {
        if (!r.ok) { var e = new Error(j.error || 'Something went wrong. Please try again.'); e.code = r.status; throw e; }
        return j;
      });
    }, function () { throw new Error('No internet connection. Please check and try again.'); });
  }
  function remember(orderId, token, slug) {
    store('skpd:' + orderId, { token: token, slug: slug });
    store('skpd-last:' + slug, orderId);
  }
  function purchaseLink() {
    return location.origin + '/download/?d=' + encodeURIComponent(S.slug) + '#o=' + encodeURIComponent(S.orderId) + '&t=' + encodeURIComponent(S.token);
  }
  function copy(text, btn) {
    var done = function () { if (btn) { var t = btn.textContent; btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = t; }, 1600); } };
    if (navigator.clipboard && window.isSecureContext) navigator.clipboard.writeText(text).then(done, function () { fallback(); });
    else fallback();
    function fallback() { var i = document.createElement('textarea'); i.value = text; i.style.position = 'fixed'; i.style.opacity = '0'; document.body.appendChild(i); i.select(); try { document.execCommand('copy'); done(); } catch (e) {} i.remove(); }
  }
  var IC = {
    lock: '<svg class="pd-ic" viewBox="0 0 24 24" fill="none"><rect x="5" y="10.5" width="14" height="9.5" rx="2" stroke="currentColor" stroke-width="1.5"/><path d="M8 10.5V8a4 4 0 0 1 8 0v2.5" stroke="currentColor" stroke-width="1.5"/></svg>',
    bolt: '<svg class="pd-ic" viewBox="0 0 24 24" fill="none"><path d="M12 4v10m0 0-4-4m4 4 4-4M5 19h14" stroke="currentColor" stroke-width="1.5" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    key: '<svg class="pd-ic" viewBox="0 0 24 24" fill="none"><circle cx="8.5" cy="12" r="3.5" stroke="currentColor" stroke-width="1.5"/><path d="M12 12h8m-3 0v3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/></svg>',
    ok: '<svg viewBox="0 0 24 24" fill="none"><path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>',
    bad: '<svg viewBox="0 0 24 24" fill="none"><path d="M7 7l10 10M17 7 7 17" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>',
    wait: '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.6"/><path d="M12 8v4l2.5 2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>'
  };

  /* ── views ── */
  function state(badge, title, html) {
    app.innerHTML = '<section class="pd-card pd-state">' + (badge ? '<div class="pd-badge ' + badge[0] + '">' + badge[1] + '</div>' : '') +
      '<h1>' + esc(title) + '</h1>' + html + '</section>';
    window.scrollTo(0, 0);
  }
  function unavailable(msg) {
    document.title = 'Not available | Angle Frames';
    state(['bad', IC.bad], 'Document not available', '<p>' + esc(msg || 'This link is not active right now.') + '</p>' +
      '<div class="pd-actions"><a class="pd-btn" href="/">Go to the homepage</a><button class="pd-link" id="pdRec">Already paid? Get your download</button></div>');
    document.getElementById('pdRec').onclick = function () { recoverView(''); };
  }

  function docView(owned) {
    var d = S.doc;
    document.title = d.title + ' | Angle Frames';
    app.innerHTML =
      '<div class="pd-stage"><div class="pd-hero">' +
      '<article class="pd-card pd-doc">' +
      '  <div class="pd-file"><div class="pd-file-ic"><b>PDF</b></div><div><div class="pd-mini">PDF document' + (d.file_size ? ' · ' + esc(size(d.file_size)) : '') + '</div>' +
      '  <div class="pd-2" style="font-size:.86rem;margin-top:4px">Angle Frames</div></div></div>' +
      '  <h1>' + esc(d.title) + '</h1>' + (d.description ? '<p class="pd-desc">' + esc(d.description) + '</p>' : '') +
      '  <div class="pd-trust">' +
      '    <div>' + IC.lock + '<span>Secure payment through Cashfree Payments. Your card or UPI details never reach this website.</span></div>' +
      '    <div>' + IC.bolt + '<span>Download unlocks instantly after the payment is confirmed.</span></div>' +
      '    <div>' + IC.key + '<span>Your purchase is personal — keep your purchase link to download again later.</span></div>' +
      '  </div>' +
      '</article>' +
      '<aside class="pd-card pd-buy" id="pdBuy"></aside>' +
      '</div></div>';
    owned ? ownedPanel() : buyPanel();
  }

  function buyPanel(prefill) {
    var d = S.doc, p = prefill || load('skpd-buyer') || {};
    var box = document.getElementById('pdBuy');
    box.innerHTML =
      '<div class="pd-mini">Price</div><div class="pd-price"><b>' + esc(inr(d.price)) + '</b><span class="pd-muted">INR · one-time</span></div>' +
      '<form class="pd-form" id="pdForm" novalidate>' +
      '  <label class="pd-field"><span>Full name</span><input class="pd-in" id="pdName" autocomplete="name" maxlength="100" value="' + esc(p.name || '') + '" required></label>' +
      '  <label class="pd-field"><span>Email</span><input class="pd-in" id="pdEmail" type="email" inputmode="email" autocomplete="email" maxlength="160" value="' + esc(p.email || '') + '" required></label>' +
      '  <label class="pd-field"><span>Mobile number</span><input class="pd-in" id="pdPhone" type="tel" inputmode="numeric" autocomplete="tel-national" maxlength="14" placeholder="10-digit mobile" value="' + esc(p.phone || '') + '" required></label>' +
      '  <p class="pd-err" id="pdErr" hidden></p>' +
      '  <button class="pd-btn primary big full" id="pdPay" type="submit">Pay ' + esc(inr(d.price)) + ' &amp; Download</button>' +
      '  <p class="pd-fine">' + IC.lock.replace('pd-ic', 'pd-ic" style="width:13px;height:13px;vertical-align:-2px;margin-right:4px') + 'Secured by Cashfree Payments</p>' +
      '</form>' +
      '<hr class="pd-sep"><div class="pd-center"><button class="pd-link" id="pdRec">Already paid? Get your download</button></div>';
    document.getElementById('pdRec').onclick = function () { recoverView(''); };
    document.getElementById('pdForm').onsubmit = function (e) { e.preventDefault(); pay(); };
  }

  function ownedPanel() {
    var box = document.getElementById('pdBuy');
    box.innerHTML = '<div class="pd-badge ok" style="margin:0 0 14px">' + IC.ok + '</div><h2 style="margin:0 0 6px;font-size:1.25rem">You own this document</h2>' +
      '<p class="pd-2" style="margin:0 0 18px">Paid ' + esc(inr(S.paid.amount)) + ' · Order <span class="pd-mono">' + esc(S.orderId) + '</span></p>' +
      '<div class="pd-actions"><button class="pd-btn primary big full" id="pdDl">Download PDF</button><button class="pd-btn full" id="pdAgain">Buy another copy</button></div>';
    document.getElementById('pdDl').onclick = function () { download(this); };
    document.getElementById('pdAgain').onclick = function () { buyPanel(); };
  }

  function successView() {
    var p = S.paid;
    if (window.SKTrack && S.orderId) SKTrack.once('pur:' + S.orderId, 'Purchase', { value: Number(p.amount) || 0, currency: 'INR', content_name: 'Download: ' + (p.title || S.slug || '') }, { id: 'pur-' + S.orderId });
    document.title = 'Payment successful | Angle Frames';
    state(['ok', IC.ok], 'Payment Successful!',
      '<p>Your document is now ready to download.</p>' +
      '<dl class="pd-receipt"><div><dt>Document</dt><dd>' + esc(p.title) + '</dd></div><div><dt>Amount paid</dt><dd>' + esc(inr(p.amount)) + '</dd></div>' +
      '<div><dt>Order ID</dt><dd class="pd-mono">' + esc(S.orderId) + '</dd></div>' + (p.cf_payment_id ? '<div><dt>Transaction ID</dt><dd class="pd-mono">' + esc(p.cf_payment_id) + '</dd></div>' : '') + '</dl>' +
      (p.available ? '<button class="pd-btn primary big full" id="pdDl">Download PDF</button>' : '<p class="pd-err">This document has been withdrawn. Please contact the festival team.</p>') +
      '<div class="pd-keep"><b style="color:#fff">Keep your purchase link</b><br>Open it any time on any device to download again. It is private — don’t share it.' +
      '<div class="pd-row"><input class="pd-in pd-mono" readonly value="' + esc(purchaseLink()) + '" aria-label="Your purchase link"><button class="pd-btn sm" id="pdCopy">Copy</button></div></div>');
    var dl = document.getElementById('pdDl'); if (dl) dl.onclick = function () { download(this); };
    document.getElementById('pdCopy').onclick = function () { copy(purchaseLink(), this); };
  }

  function failedView(kind) {
    var expired = kind === 'expired';
    state(['bad', IC.bad], expired ? 'Payment session expired' : 'Payment not completed',
      '<p>' + (expired ? 'This payment session has ended. No money was taken for it.' : 'The payment was cancelled or did not go through. If money was debited, it is refunded by your bank automatically — or use “Check again” in a few minutes.') + '</p>' +
      '<div class="pd-actions"><button class="pd-btn primary big full" id="pdRetry">Try again</button>' + (expired ? '' : '<button class="pd-btn full" id="pdCheck">Check again</button>') + '</div>');
    document.getElementById('pdRetry').onclick = function () { back(); };
    var c = document.getElementById('pdCheck'); if (c) c.onclick = function () { poll(4); };
  }

  function pendingView() {
    state(['', IC.wait], 'Confirming your payment…',
      '<p>Your bank hasn’t confirmed the payment yet. This usually takes a few seconds, sometimes a few minutes.</p>' +
      '<p class="pd-muted" style="font-size:.84rem">Order <span class="pd-mono">' + esc(S.orderId) + '</span></p>' +
      '<div class="pd-actions"><button class="pd-btn primary full" id="pdCheck">Check again</button><button class="pd-btn full" id="pdBack">Back to the document</button></div>');
    document.getElementById('pdCheck').onclick = function () { poll(6); };
    document.getElementById('pdBack').onclick = function () { back(); };
  }

  function recoverView(orderId, note) {
    document.title = 'Get your download | Angle Frames';
    state(['', IC.key], 'Get your download',
      '<p>' + esc(note || 'Enter the order ID from your payment confirmation and the email you used.') + '</p>' +
      '<form class="pd-form" id="pdRecForm" style="text-align:left;margin-top:18px" novalidate>' +
      '<label class="pd-field"><span>Order ID</span><input class="pd-in pd-mono" id="pdRo" value="' + esc(orderId) + '" placeholder="SKPD_…" autocapitalize="characters" spellcheck="false"></label>' +
      '<label class="pd-field"><span>Email</span><input class="pd-in" id="pdRe" type="email" inputmode="email" autocomplete="email"></label>' +
      '<p class="pd-err" id="pdRerr" hidden></p><button class="pd-btn primary full" type="submit">Find my purchase</button></form>' +
      (S.doc ? '<div class="pd-actions"><button class="pd-link" id="pdBack">Back to the document</button></div>' : ''));
    var b = document.getElementById('pdBack'); if (b) b.onclick = function () { back(); };
    document.getElementById('pdRecForm').onsubmit = async function (e) {
      e.preventDefault();
      var btn = this.querySelector('button[type=submit]'), err = document.getElementById('pdRerr');
      err.hidden = true; btn.disabled = true; btn.innerHTML = '<span class="pd-spin"></span>Checking…';
      try {
        var r = await api('recover', { orderId: document.getElementById('pdRo').value.trim(), email: document.getElementById('pdRe').value.trim() });
        S.orderId = r.order_id; S.token = r.token; S.paid = r; if (r.slug) S.slug = r.slug;
        remember(S.orderId, S.token, S.slug);
        successView();
      } catch (x) { err.textContent = x.message; err.hidden = false; btn.disabled = false; btn.textContent = 'Find my purchase'; }
    };
  }

  function back() {
    if (S.doc) { docView(false); return; }
    if (S.slug) { boot(); return; }
    location.href = '/';
  }

  /* ── actions ── */
  async function pay() {
    var name = document.getElementById('pdName').value.trim(), email = document.getElementById('pdEmail').value.trim(),
      phone = document.getElementById('pdPhone').value.replace(/\D/g, '').replace(/^(91|0)(?=\d{10}$)/, '');
    var err = document.getElementById('pdErr'), btn = document.getElementById('pdPay');
    var bad = name.length < 2 ? 'Please enter your name.' : !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email) ? 'Please enter a valid email address.' :
      !/^[6-9]\d{9}$/.test(phone) ? 'Please enter a valid 10-digit mobile number.' : '';
    if (bad) { err.textContent = bad; err.hidden = false; return; }
    err.hidden = true; btn.disabled = true; btn.innerHTML = '<span class="pd-spin"></span>Opening secure checkout…';
    store('skpd-buyer', { name: name, email: email, phone: phone });
    try {
      if (typeof Cashfree !== 'function') throw new Error('The payment window could not load. Please check your connection and try again.');
      var o = await api('create', { slug: S.slug, name: name, email: email, phone: phone });
      S.orderId = o.order_id; S.token = o.token; remember(o.order_id, o.token, S.slug);
      var res = await Cashfree({ mode: o.mode }).checkout({ paymentSessionId: o.payment_session_id, redirectTarget: '_modal' });
      if (res && res.error && !res.paymentDetails) {
        // closed / failed inside the modal — still ask the server (a UPI payment may complete late)
        await poll(2, true);
        return;
      }
      await poll(10);
    } catch (x) {
      err.textContent = x.message; err.hidden = false; btn.disabled = false; btn.innerHTML = 'Pay ' + esc(inr(S.doc.price)) + ' &amp; Download';
    }
  }

  // Asks the server (which asks Cashfree) — the only thing that can unlock the download.
  async function poll(tries, quietFail) {
    state(['', '<span class="pd-spin" style="width:26px;height:26px"></span>'], 'Confirming your payment…', '<p>Please keep this page open.</p>');
    var last = null;
    for (var i = 0; i < tries; i++) {
      try {
        last = await api('status', { orderId: S.orderId, token: S.token });
        if (last.status === 'paid') { S.paid = last; if (last.slug) S.slug = last.slug; return successView(); }
        if (last.status === 'expired') return failedView('expired');
        if (last.status === 'failed' && (quietFail || i >= 1)) return failedView('failed');
        if (last.status === 'created' && quietFail && i >= 1) return failedView('failed');
      } catch (x) {
        if (x.code === 404) return recoverView(S.orderId, 'We couldn’t open this purchase on this device. Enter your email to continue.');
      }
      await sleep(i < 3 ? 2500 : 4000);
    }
    pendingView();
  }

  async function download(btn) {
    var label = btn.textContent; btn.disabled = true; btn.innerHTML = '<span class="pd-spin"></span>Preparing…';
    try {
      var r = await api('download', { orderId: S.orderId, token: S.token });
      var a = document.createElement('a'); a.href = r.url; a.rel = 'noopener'; a.download = r.file_name || 'document.pdf';
      document.body.appendChild(a); a.click(); a.remove();
      toast('Your download has started.', 'success');
    } catch (x) { toast(x.message, 'error'); }
    btn.disabled = false; btn.textContent = label;
  }

  /* ── boot ── */
  async function boot() {
    var q = new URLSearchParams(location.search), h = new URLSearchParams((location.hash || '').replace(/^#/, ''));
    S.slug = q.get('d') || '';
    var returned = q.get('order_id') || '', ho = h.get('o') || '', ht = h.get('t') || '';

    // private purchase link: /download/?d=slug#o=ORDER&t=TOKEN
    if (ORDER_RE.test(ho) && TOKEN_RE.test(ht)) {
      S.orderId = ho; S.token = ht; remember(ho, ht, S.slug);
      history.replaceState(null, '', location.pathname + location.search);
      return poll(1, true);
    }
    // return from Cashfree redirect (UPI app switch / fresh tab)
    if (ORDER_RE.test(returned)) {
      history.replaceState(null, '', location.pathname + (S.slug ? '?d=' + encodeURIComponent(S.slug) : ''));
      var saved = load('skpd:' + returned);
      if (saved && TOKEN_RE.test(saved.token)) { S.orderId = returned; S.token = saved.token; if (!S.slug) S.slug = saved.slug || ''; return poll(10); }
      return recoverView(returned, 'Payment returned in a different browser. Enter the email you used to open your download.');
    }
    if (!SLUG_RE.test(S.slug)) return unavailable('This download link is not valid. Please check the link you received.');

    try { S.doc = await api('doc', { slug: S.slug }); }
    catch (x) { return x.code === 404 ? unavailable(x.message) : state(['bad', IC.bad], 'Couldn’t load', '<p>' + esc(x.message) + '</p><div class="pd-actions"><button class="pd-btn primary full" onclick="location.reload()">Retry</button></div>'); }

    // already bought on this device?
    var lastOrder = load('skpd-last:' + S.slug), mine = lastOrder && load('skpd:' + lastOrder);
    if (mine && TOKEN_RE.test(mine.token)) {
      S.orderId = lastOrder; S.token = mine.token;
      try { var st = await api('status', { orderId: S.orderId, token: S.token }); if (st.status === 'paid') { S.paid = st; return docView(true); } } catch (e) {}
    }
    docView(false);
  }
  boot();
})();
