/* SKTrack — Meta Pixel + first-party activity log (Admin → Site Activity).
   Every event goes to Meta (fbq) AND to Supabase track_event() with the same event id.
   Logged: event name, page path, referrer host, UTM tags, fbclid yes/no, device class, random visitor/session ids,
   and for Purchase / InitiateCheckout the rupee amount. Never names, emails, phones or IPs.
   API: SKTrack.event(name, data?, opts?)  ·  SKTrack.once(key, name, data?, opts?)  (once per key per browser) */
window.SKTrack = (function () {
  'use strict';
  var PIXEL_ID = '1143565798427974';
  var RPC = 'https://flwlbraeyyrofkhxnvwt.supabase.co/rest/v1/rpc/track_event';
  var ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZsd2xicmFleXlyb2ZraHhudnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg4MDQzNDEsImV4cCI6MjEwNDM4MDM0MX0.0apM1gnHcYzTSLs0wTfi1fgaNCf0RKbeginWPXg5EbY';
  var ua = navigator.userAgent || '';
  var bot = /bot|crawl|spider|slurp|preview|lighthouse|headless/i.test(ua) || navigator.webdriver;
  var local = /^(localhost|127\.|\[::1\])/.test(location.hostname);

  /* ── Meta Pixel: pages carry Meta's official snippet inline (init + PageView). Only if a page lacks it
        does this file load the base code itself. ── */
  var inline = typeof window.fbq === 'function';
  !function (f, b, e, v, n, t, s) {
    if (f.fbq) return; n = f.fbq = function () { n.callMethod ? n.callMethod.apply(n, arguments) : n.queue.push(arguments); };
    if (!f._fbq) f._fbq = n; n.push = n; n.loaded = !0; n.version = '2.0'; n.queue = []; t = b.createElement(e); t.async = !0;
    t.src = v; s = b.getElementsByTagName(e)[0]; s.parentNode.insertBefore(t, s);
  }(window, document, 'script', 'https://connect.facebook.net/en_US/fbevents.js');
  if (!inline) fbq('init', PIXEL_ID);

  function uuid() {
    if (window.crypto && crypto.randomUUID) return crypto.randomUUID();
    var b = crypto.getRandomValues(new Uint8Array(16)); b[6] = (b[6] & 15) | 64; b[8] = (b[8] & 63) | 128;
    var h = Array.prototype.map.call(b, function (x) { return (x + 256).toString(16).slice(1); }).join('');
    return h.slice(0, 8) + '-' + h.slice(8, 12) + '-' + h.slice(12, 16) + '-' + h.slice(16, 20) + '-' + h.slice(20);
  }
  function get(store, k) { try { return store.getItem(k); } catch (e) { return null; } }
  function set(store, k, v) { try { store.setItem(k, v); } catch (e) {} }

  var visitor = get(localStorage, 'sk_vid'); if (!visitor) { visitor = uuid(); set(localStorage, 'sk_vid', visitor); }
  // session = 30 minutes of inactivity
  var now = Date.now(), last = +get(localStorage, 'sk_last') || 0, session = get(localStorage, 'sk_sid');
  if (!session || now - last > 30 * 60 * 1000) { session = uuid(); set(localStorage, 'sk_sid', session); }
  set(localStorage, 'sk_last', String(now));

  // campaign info: keep the first-touch values for the whole session
  var q = new URLSearchParams(location.search);
  var camp = {};
  try { camp = JSON.parse(get(sessionStorage, 'sk_camp') || '{}'); } catch (e) {}
  if (q.get('utm_source') || q.get('fbclid')) {
    camp = { utm_source: (q.get('utm_source') || '').slice(0, 80), utm_medium: (q.get('utm_medium') || '').slice(0, 80),
             utm_campaign: (q.get('utm_campaign') || '').slice(0, 120), fbclid: !!q.get('fbclid') };
    set(sessionStorage, 'sk_camp', JSON.stringify(camp));
  }
  var refHost = '';
  try { var r = document.referrer && new URL(document.referrer); if (r && r.hostname !== location.hostname) refHost = r.hostname.replace(/^www\./, ''); } catch (e) {}
  var device = /iPad|Tablet/i.test(ua) || (/Android/i.test(ua) && !/Mobile/i.test(ua)) ? 'tablet' : /Mobi|iPhone|Android/i.test(ua) ? 'mobile' : 'desktop';

  function log(name, data, id) {
    if (bot || local) return;
    var body = JSON.stringify({ p: Object.assign({
      event: name, event_id: id, path: location.pathname.slice(0, 300), referrer_host: refHost,
      visitor_id: visitor, session_id: session, device: device,
      content: data && (data.content_name || data.content_category) ? String(data.content_name || data.content_category).slice(0, 120) : null,
      value: data && data.value != null ? Number(data.value) : null
    }, camp) });
    try {
      fetch(RPC, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + ANON }, body: body })
        .catch(function () {});
    } catch (e) {}
  }

  function event(name, data, opts) {
    var id = (opts && opts.id) || uuid();
    try { fbq('track', name, data || {}, { eventID: id }); } catch (e) {}
    log(name, data, id);
    return id;
  }

  function once(key, name, data, opts) {
    var k = 'sk_once:' + key;
    if (get(localStorage, k)) return null;
    set(localStorage, k, '1');
    return event(name, data, opts);
  }

  if (inline) log('PageView', null, uuid());   // Meta already got PageView from the inline snippet
  else event('PageView');
  var LEAD_RPC = RPC.replace('track_event', 'save_registration_lead');
  // Registration contact details → admin follow-up list (Admin → Site Activity → Started registration).
  // Sent only when the visitor taps Continue on the form; never sent to Meta.
  function lead(step) {
    if (bot || local) return;
    var v = function (id) { var el = document.getElementById(id); return el ? String(el.value || '').trim() : ''; };
    var email = v('email');
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return;
    var body = JSON.stringify({ p: Object.assign({
      visitor_id: visitor, session_id: session, device: device, page: location.pathname.slice(0, 120), step: step,
      name: v('applicantName'), email: email, phone: v('phone'), city: v('city'),
      film_name: v('filmName'), category: v('category')
    }, camp) });
    try {
      fetch(LEAD_RPC, { method: 'POST', keepalive: true, headers: { 'Content-Type': 'application/json', apikey: ANON, Authorization: 'Bearer ' + ANON }, body: body })
        .catch(function () {});
    } catch (e) {}
  }

  return { event: event, once: once, lead: lead };
})();
