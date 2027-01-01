/* /sponsor/#<token> — a sponsor pays the amount agreed with the festival. The link is made in Admin → Sponsor Payments.
   Company and amount come from the `sponsor-pay` function; "received" is shown only after it re-checks with Cashfree. */
(function () {
  'use strict';
  var BASE = 'https://flwlbraeyyrofkhxnvwt.supabase.co/functions/v1/';
  var ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZsd2xicmFleXlyb2ZraHhudnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg4MDQzNDEsImV4cCI6MjEwNDM4MDM0MX0.0apM1gnHcYzTSLs0wTfi1fgaNCf0RKbeginWPXg5EbY';
  var app = document.getElementById('pdApp'), token = window.SK_SPONSOR_TOKEN || '', info = null, busy = false;

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function inr(n) { return '₹' + (Number(n) || 0).toLocaleString('en-IN'); }
  function sleep(ms) { return new Promise(function (r) { setTimeout(r, ms); }); }
  function post(fn, body) {
    return fetch(BASE + fn, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + ANON }, body: JSON.stringify(body) })
      .then(function (r) {
        return r.json().catch(function () { return {}; }).then(function (j) {
          if (!r.ok || j.ok === false) { var e = new Error(j.message || 'Something went wrong. Please try again.'); e.kind = j.kind; throw e; }
          return j;
        });
      }, function () { throw new Error('No internet connection. Please check and try again.'); });
  }
  var OK = '<svg viewBox="0 0 24 24" fill="none"><path d="m5 12.5 4.5 4.5L19 7.5" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  var BAD = '<svg viewBox="0 0 24 24" fill="none"><path d="M7 7l10 10M17 7 7 17" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg>';
  var WAIT = '<svg viewBox="0 0 24 24" fill="none"><circle cx="12" cy="12" r="8" stroke="currentColor" stroke-width="1.6"/><path d="M12 8v4l2.5 2" stroke="currentColor" stroke-width="1.6" stroke-linecap="round"/></svg>';
  var HELP = '<div class="pd-actions"><a class="pd-btn" href="mailto:sharankrishnashortfilmawards@gmail.com">Contact the festival team</a></div>';

  function state(cls, icon, title, html) {
    app.innerHTML = '<section class="pd-card pd-state" role="status"><div class="pd-badge ' + cls + '">' + icon + '</div><h1>' + esc(title) + '</h1>' + html + '</section>';
  }
  function working(title, text) { state('', '<span class="pd-spin"></span>', title, '<p>' + esc(text) + '</p>'); }

  function call(action, extra) { return post('sponsor-pay', Object.assign({ action: action, token: token }, extra)); }
  function line(k, v) { return v ? '<div><dt>' + k + '</dt><dd style="overflow-wrap:anywhere">' + esc(v) + '</dd></div>' : ''; }

  function payView(note) {
    app.innerHTML = '<div class="pd-stage"><div class="pd-hero"><article class="pd-card pd-doc"><div class="pd-mini">Sponsor</div>' +
      '<h1 style="margin-top:10px;overflow-wrap:anywhere">' + esc(info.company) + '</h1>' +
      '<p class="pd-desc">Thank you for supporting the Sharankrishna Short Film Awards.</p>' +
      '<dl class="pd-receipt">' + line('Contact', info.contact) + line('For', info.purpose || 'Sponsorship') + '</dl></article>' +
      '<aside class="pd-card pd-buy"><div class="pd-mini">Sponsorship amount</div><div class="pd-price"><b>' + esc(inr(info.amount)) + '</b><span class="pd-muted">INR</span></div>' +
      '<p class="pd-err" role="alert" style="margin-bottom:14px"' + (note ? '' : ' hidden') + '>' + esc(note || '') + '</p>' +
      '<button class="pd-btn primary big full" id="spPay" type="button">Pay ' + esc(inr(info.amount)) + '</button>' +
      '<p class="pd-fine" style="margin-top:12px">Secured by Cashfree Payments</p></aside></div></div>';
    document.getElementById('spPay').onclick = function () { pay(false); };
  }

  function thanks() {
    document.title = 'Payment received | Sharankrishna Short Film Awards';
    var d = new Date(info.paid_at);
    state('ok', OK, 'Thank you, ' + info.company, '<p>Your sponsorship payment has been received.</p><dl class="pd-receipt" style="text-align:left">' +
      line('Amount', inr(info.amount)) + line('For', info.purpose || 'Sponsorship') +
      line('Date', isNaN(d) ? '' : d.toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'long', year: 'numeric', hour: 'numeric', minute: '2-digit' })) +
      line('Payment ID', info.payment_id) + line('Order ID', info.order_id) + '</dl><p class="pd-err" id="spErr" role="alert" hidden></p><div class="pd-actions"><button class="pd-btn primary big full" id="spRec" type="button">Download receipt</button></div><p class="pd-muted" style="margin-top:16px">Open the same link again at any time to download your receipt.</p>');
    document.getElementById('spRec').onclick = async function () {
      var b = this, err = document.getElementById('spErr'); err.hidden = true; b.disabled = true; b.innerHTML = '<span class="pd-spin"></span> Preparing…';
      try { await SKReceipt.download(SKReceipt.fromSponsor(info)); }
      catch (e) { err.textContent = window.SKReceipt ? e.message : 'The receipt tool did not load. Please refresh the page and try again.'; err.hidden = false; }
      b.disabled = false; b.textContent = 'Download receipt';
    };
  }

  function pendingView() {
    state('', WAIT, 'Payment not confirmed yet', '<p>If you completed the payment, it can take a few minutes to confirm. If you closed the payment window, you can continue it.</p>' +
      '<div class="pd-actions"><button class="pd-btn primary big full" id="spCheck" type="button">Check again</button><button class="pd-btn full" id="spBack" type="button">Back to payment</button></div>');
    document.getElementById('spCheck').onclick = function () { confirm(4); };
    document.getElementById('spBack').onclick = function () { payView(); };
  }

  async function confirm(tries) {
    working('Checking your payment…', 'Please keep this page open.');
    for (var i = 0; i < tries; i++) {
      try { info = await call('status'); if (info.paid) return thanks(); }
      catch (e) { if (e.kind === 'stopped' || e.kind === 'invalid') return dead(e); }
      if (i < tries - 1) await sleep(3500);
    }
    pendingView();
  }

  async function pay(fresh) {
    if (busy) return;
    if (typeof Cashfree !== 'function') return payView('The secure payment window did not load. Check your connection, refresh and try again.');
    busy = true;
    var b = document.getElementById('spPay');
    if (b) { b.disabled = true; b.innerHTML = '<span class="pd-spin"></span> Preparing…'; }
    try {
      var o = await call('checkout', { fresh: !!fresh }), res;
      if (o.paid) { busy = false; info = o; return thanks(); }
      try { res = await Cashfree({ mode: o.mode }).checkout({ paymentSessionId: o.payment_session_id, redirectTarget: '_modal' }); }
      catch (x) { res = { error: { message: x && x.message } }; }
      busy = false;
      var err = res && res.error;
      if (err && !fresh && /session/i.test(String(err.code || '') + ' ' + String(err.message || ''))) return pay(true);
      return confirm(err ? 1 : 5);
    } catch (e) {
      busy = false;
      if (e.kind === 'stopped' || e.kind === 'invalid') return dead(e);
      payView(e.message);
    }
  }

  function dead(e) { state('bad', BAD, 'Link not available', '<p>' + esc(e.message) + '</p>' + HELP); }

  (async function init() {
    var back = new URLSearchParams(location.search).has('order_id');
    if (back) history.replaceState(null, '', location.pathname);
    if (!token) return dead({ message: back ? 'To see your payment, open the payment link you received from the festival team again.' : 'Please open the full payment link you received from the festival team.' });
    try { info = await call('view'); }
    catch (e) {
      if (e.kind) return dead(e);
      state('bad', BAD, 'Could not open the page', '<p>' + esc(e.message) + '</p><div class="pd-actions"><button class="pd-btn primary" id="spRe" type="button">Try again</button></div>');
      document.getElementById('spRe').onclick = init; return;
    }
    if (info.paid) return thanks();
    if (back) return confirm(5);
    payView();
  })();
})();
