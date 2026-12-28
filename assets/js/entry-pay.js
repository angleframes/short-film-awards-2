/* /pay/#<token> — an applicant finishes the entry fee for a film they already submitted.
   The link is created in Admin → Entries → Not Paid. Amount and entry come from the `entry-pay`
   function; "Paid" is only shown after the `payment` function re-verifies the order with Cashfree. */
(function () {
  'use strict';
  var BASE = 'https://flwlbraeyyrofkhxnvwt.supabase.co/functions/v1/';
  var ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZsd2xicmFleXlyb2ZraHhudnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg4MDQzNDEsImV4cCI6MjEwNDM4MDM0MX0.0apM1gnHcYzTSLs0wTfi1fgaNCf0RKbeginWPXg5EbY';
  var ORDER_RE = /^SKSFA_\d{4}_\d{10,16}_\d{5}$/;
  var app = document.getElementById('pdApp'), token = window.SK_PAY_TOKEN || '', entry = null, busy = false;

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

  function formView(note) {
    var film = entry.film || 'Your film';
    app.innerHTML = '<div class="pd-stage"><div class="pd-hero"><article class="pd-card pd-doc"><div class="pd-mini">Your submitted film</div>' +
      '<h1 style="margin-top:10px;overflow-wrap:anywhere">' + esc(film) + '</h1>' +
      '<dl class="pd-receipt"><div><dt>Applicant</dt><dd>' + esc(entry.applicant || '—') + '</dd></div><div><dt>Category</dt><dd>' + esc(entry.category || '—') + '</dd></div>' +
      '<div><dt>Email</dt><dd>' + esc(entry.email || '—') + '</dd></div></dl>' +
      '<p class="pd-2" style="margin:18px 0 0;font-size:.9rem">We already have your film details, so there is nothing to fill in again. Your entry is confirmed as soon as the payment goes through.</p></article>' +
      '<aside class="pd-card pd-buy"><div class="pd-mini">Entry fee</div><div class="pd-price"><b>' + esc(inr(entry.amount)) + '</b><span class="pd-muted">INR</span></div>' +
      '<p class="pd-err" id="epErr" role="alert" style="margin-bottom:14px"' + (note ? '' : ' hidden') + '>' + esc(note || '') + '</p>' +
      '<button class="pd-btn primary big full" id="epPay" type="button">Pay ' + esc(inr(entry.amount)) + '</button>' +
      '<p class="pd-fine" style="margin-top:12px">Secured by Cashfree Payments</p></aside></div></div>';
    document.getElementById('epPay').onclick = function () { pay(false); };
  }

  function success(orderId) {
    try { sessionStorage.removeItem('sk-pay'); } catch (e) {}
    if (orderId && window.SKTrack) SKTrack.once('pur:' + orderId, 'Purchase', { value: 1000, currency: 'INR', content_name: 'Film entry' }, { id: 'pur-' + orderId });
    document.title = 'Entry confirmed | Sharankrishna Short Film Awards';
    state('ok', OK, 'Your entry is confirmed', '<p>The entry fee has been received' + (entry && entry.film ? ' for <b style="color:#fff;overflow-wrap:anywhere">' + esc(entry.film) + '</b>' : '') + '. A confirmation is sent to your email address.</p>' +
      (orderId ? '<p class="pd-mono pd-muted" style="overflow-wrap:anywhere">' + esc(orderId) + '</p>' : '') + '<div class="pd-actions"><a class="pd-btn" href="/">Go to the website</a></div>');
  }

  function pendingView(orderId) {
    state('', WAIT, 'Payment not confirmed yet', '<p>If you completed the payment, it can take a few minutes to confirm. If you closed the payment window, you can continue it.</p>' +
      '<div class="pd-actions"><button class="pd-btn primary big full" id="epCheck" type="button">Check again</button>' + (entry ? '<button class="pd-btn full" id="epBack" type="button">Back to payment</button>' : '') + '</div>');
    document.getElementById('epCheck').onclick = function () { confirm(orderId, 4); };
    var b = document.getElementById('epBack'); if (b) b.onclick = function () { formView(); };
  }

  async function confirm(orderId, tries) {
    working('Verifying your payment…', 'Please keep this page open.');
    for (var i = 0; i < tries; i++) {
      try {
        var r = await post('payment', { action: 'reconcileOrder', orderId: orderId });
        if (r.payment_status === 'Paid') return success(orderId);
        if (r.payment_status === 'unmatched') return state('', WAIT, 'Payment received', '<p>We received your payment but could not match it automatically. The festival team will contact you. Please do not pay again.</p><p class="pd-mono">' + esc(orderId) + '</p>' + HELP);
      } catch (e) { /* keep trying, then offer a manual check */ }
      if (i < tries - 1) await sleep(3500);
    }
    pendingView(orderId);
  }

  async function pay(fresh) {
    if (busy) return;
    if (typeof Cashfree !== 'function') return formView('The secure payment window did not load. Check your connection, refresh and try again.');
    busy = true;
    var b = document.getElementById('epPay');
    if (b) { b.disabled = true; b.innerHTML = '<span class="pd-spin"></span> Preparing…'; }
    try {
      var o = await post('entry-pay', { action: 'checkout', token: token, fresh: !!fresh });
      if (o.paid) { busy = false; return success(o.order_id); }
      if (window.SKTrack) SKTrack.once('ic:' + o.order_id, 'InitiateCheckout', { value: 1000, currency: 'INR', content_category: entry.category || '' }, { id: 'ic-' + o.order_id });
      var res;
      try { res = await Cashfree({ mode: o.mode }).checkout({ paymentSessionId: o.payment_session_id, redirectTarget: '_modal' }); }
      catch (x) { res = { error: { message: x && x.message } }; }
      busy = false;
      var err = res && res.error;
      if (err && !fresh && /session/i.test(String(err.code || '') + ' ' + String(err.message || ''))) return pay(true);
      return confirm(o.order_id, err ? 1 : 5);
    } catch (e) {
      busy = false;
      if (e.kind === 'expired' || e.kind === 'invalid') return dead(e);
      formView(e.message);
    }
  }

  function dead(e) {
    state('bad', BAD, e.kind === 'expired' ? 'Link expired' : 'Link not available', '<p>' + esc(e.message) + '</p>' + HELP);
  }

  (async function init() {
    var back = new URLSearchParams(location.search).get('order_id') || '';
    if (back) history.replaceState(null, '', location.pathname);
    if (!token && !ORDER_RE.test(back)) return dead({ message: 'Please open the full payment link you received from the festival team.' });
    if (token) {
      try { entry = await post('entry-pay', { action: 'view', token: token }); }
      catch (e) {
        if (!ORDER_RE.test(back)) {
          if (e.kind) return dead(e);
          state('bad', BAD, 'Could not open the page', '<p>' + esc(e.message) + '</p><div class="pd-actions"><button class="pd-btn primary" id="epRe" type="button">Try again</button></div>');
          document.getElementById('epRe').onclick = init; return;
        }
      }
      if (entry && entry.paid) return success(ORDER_RE.test(back) ? back : '');
    }
    if (ORDER_RE.test(back)) return confirm(back, 5);
    formView();
  })();
})();
