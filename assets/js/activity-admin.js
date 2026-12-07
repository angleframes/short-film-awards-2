/* Admin → Site Activity. Reads site_activity_summary(p_days) (admin-only RPC): the first-party copy of every
   Meta Pixel event (PageView / Lead / InitiateCheckout / Purchase). "Verified" figures come from film_entries. */
window.ActivityAdmin = (function () {
  'use strict';
  var days = 30, busy = false;
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var num = function (n) { return (Number(n) || 0).toLocaleString('en-IN'); };
  var inr = function (n) { return '₹' + (Number(n) || 0).toLocaleString('en-IN', { maximumFractionDigits: 0 }); };
  var pct = function (a, b) { return b ? Math.round(a / b * 100) + '%' : '—'; };
  var EV = { PageView: 'Visited', ViewContent: 'Viewed', Lead: 'Started registration', InitiateCheckout: 'Started payment', Purchase: 'Paid' };

  var CSS = '#activityAdmin .aa-top{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:space-between;margin-bottom:18px}' +
    '#activityAdmin .aa-pills{display:flex;gap:6px;flex-wrap:wrap}#activityAdmin .aa-pills button{height:34px;padding:0 14px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:transparent;color:rgba(255,255,255,.7);font:inherit;font-size:.78rem;font-weight:600;cursor:pointer}' +
    '#activityAdmin .aa-pills button.on{background:#fff;color:#000;border-color:#fff}' +
    '#activityAdmin .aa-cards{display:grid;grid-template-columns:repeat(auto-fit,minmax(170px,1fr));gap:12px;margin-bottom:18px}' +
    '#activityAdmin .aa-card{border:1px solid rgba(255,255,255,.1);border-radius:16px;padding:16px;background:rgba(255,255,255,.03)}' +
    '#activityAdmin .aa-card b{display:block;font-size:1.55rem;font-weight:800;margin-top:6px;font-variant-numeric:tabular-nums}' +
    '#activityAdmin .aa-card span{font-size:.64rem;letter-spacing:1.6px;text-transform:uppercase;color:rgba(255,255,255,.5);font-weight:700}' +
    '#activityAdmin .aa-card small{display:block;color:rgba(255,255,255,.5);font-size:.74rem;margin-top:4px}' +
    '#activityAdmin .aa-card.hero{background:#fff;color:#000;border-color:#fff}#activityAdmin .aa-card.hero span,#activityAdmin .aa-card.hero small{color:rgba(0,0,0,.55)}' +
    '#activityAdmin .aa-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(300px,1fr));gap:14px;margin-top:14px}' +
    '#activityAdmin .aa-box{border:1px solid rgba(255,255,255,.1);border-radius:16px;padding:16px}' +
    '#activityAdmin .aa-box h3{margin:0 0 12px;font-size:.7rem;letter-spacing:2px;text-transform:uppercase;color:rgba(255,255,255,.7)}' +
    '#activityAdmin .aa-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.06);font-size:.84rem}' +
    '#activityAdmin .aa-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#activityAdmin .aa-row b{font-variant-numeric:tabular-nums}' +
    '#activityAdmin .aa-bar{height:6px;border-radius:9px;background:rgba(255,255,255,.08);margin-top:6px;overflow:hidden}#activityAdmin .aa-bar i{display:block;height:100%;background:#fff;border-radius:inherit}' +
    '#activityAdmin .aa-funnel .aa-row{grid-template-columns:minmax(0,1fr) auto auto}#activityAdmin .aa-funnel em{font-style:normal;color:rgba(255,255,255,.5);min-width:44px;text-align:right}' +
    '#activityAdmin .aa-chart svg{width:100%;height:190px;display:block}#activityAdmin .aa-legend{display:flex;gap:14px;font-size:.72rem;color:rgba(255,255,255,.6);margin-top:8px}' +
    '#activityAdmin .aa-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}' +
    '#activityAdmin .aa-recent .aa-row{grid-template-columns:110px minmax(0,1fr) auto}#activityAdmin .aa-muted{color:rgba(255,255,255,.5);font-size:.8rem}' +
    '#activityAdmin .aa-note{font-size:.76rem;color:rgba(255,255,255,.5);margin:14px 0 0}';

  function card(label, value, sub, hero) {
    return '<div class="aa-card' + (hero ? ' hero' : '') + '"><span>' + esc(label) + '</span><b>' + value + '</b>' + (sub ? '<small>' + sub + '</small>' : '') + '</div>';
  }
  function list(title, rows, cls) {
    return '<div class="aa-box ' + (cls || '') + '"><h3>' + esc(title) + '</h3>' + (rows || '<p class="aa-muted">No data yet.</p>') + '</div>';
  }
  function chart(daily) {
    if (!daily.length) return '<p class="aa-muted">No data yet.</p>';
    var W = 600, H = 170, max = Math.max(1, Math.max.apply(null, daily.map(function (d) { return d.pageviews; })));
    var bw = W / daily.length, bars = '', pts = [];
    daily.forEach(function (d, i) {
      var h = d.pageviews / max * (H - 20), x = i * bw;
      bars += '<rect x="' + (x + bw * 0.15).toFixed(1) + '" y="' + (H - h).toFixed(1) + '" width="' + (bw * 0.7).toFixed(1) + '" height="' + h.toFixed(1) +
        '" rx="2" fill="rgba(255,255,255,.28)"><title>' + esc(d.day) + ': ' + d.pageviews + ' page views, ' + d.visitors + ' visitors</title></rect>';
      pts.push((x + bw / 2).toFixed(1) + ',' + (H - d.visitors / max * (H - 20)).toFixed(1));
      if (d.purchases) bars += '<circle cx="' + (x + bw / 2).toFixed(1) + '" cy="8" r="4" fill="#fff"><title>' + d.purchases + ' paid</title></circle>';
    });
    var first = daily[0].day.slice(5), lastD = daily[daily.length - 1].day.slice(5);
    return '<svg viewBox="0 0 ' + W + ' ' + (H + 18) + '" preserveAspectRatio="none" role="img" aria-label="Daily page views and visitors">' + bars +
      '<polyline points="' + pts.join(' ') + '" fill="none" stroke="#fff" stroke-width="2" vector-effect="non-scaling-stroke"/>' +
      '<text x="0" y="' + (H + 15) + '" fill="rgba(255,255,255,.5)" font-size="11">' + first + '</text>' +
      '<text x="' + W + '" y="' + (H + 15) + '" fill="rgba(255,255,255,.5)" font-size="11" text-anchor="end">' + lastD + '</text></svg>' +
      '<div class="aa-legend"><span><i style="background:rgba(255,255,255,.28)"></i>Page views</span><span><i style="background:#fff;height:2px;vertical-align:3px"></i>Visitors</span><span><i style="background:#fff;border-radius:50%"></i>Paid that day</span></div>';
  }

  function render(d) {
    var t = d.totals || {}, v = d.verified || {}, root = document.getElementById('activityAdmin');
    var maxPage = Math.max(1, (d.pages[0] || {}).views || 1), maxSrc = Math.max(1, (d.sources[0] || {}).sessions || 1);
    var funnel = [['Visits (sessions)', t.sessions], ['Started registration', t.leads], ['Started payment', t.checkouts], ['Paid (Pixel)', t.purchases]];
    root.innerHTML =
      '<div class="aa-top"><div class="aa-pills" role="group" aria-label="Date range">' +
        [1, 7, 30, 90].map(function (n) { return '<button type="button" data-d="' + n + '" class="' + (n === days ? 'on' : '') + '">' + (n === 1 ? 'Today' : 'Last ' + n + ' days') + '</button>'; }).join('') +
      '</div><button type="button" class="btn-ghost btn-sm" data-refresh>Refresh</button></div>' +
      '<div class="aa-cards">' +
        card('Visitors', num(t.visitors), num(t.sessions) + ' visits', true) +
        card('Page views', num(t.pageviews), t.sessions ? (t.pageviews / t.sessions).toFixed(1) + ' per visit' : '') +
        card('Started registration', num(t.leads), pct(t.leads, t.sessions) + ' of visits') +
        card('Started payment', num(t.checkouts), pct(t.checkouts, t.leads) + ' of registrations') +
        card('Paid entries (verified)', num(v.paid_entries), inr(v.paid_amount) + ' · from payments table') +
        card('Visits from Meta ads', num(t.from_meta_ads), pct(t.from_meta_ads, t.sessions) + ' of visits') +
      '</div>' +
      '<div class="aa-box aa-chart"><h3>Daily traffic</h3>' + chart(d.daily || []) + '</div>' +
      '<div class="aa-grid">' +
        list('Funnel', funnel.map(function (f, i) {
          return '<div class="aa-row"><span>' + esc(f[0]) + '</span><b>' + num(f[1]) + '</b><em>' + (i ? pct(f[1], funnel[i - 1][1]) : '') + '</em></div>';
        }).join(''), 'aa-funnel') +
        list('Top pages', d.pages.map(function (p) {
          return '<div class="aa-row"><span title="' + esc(p.path) + '">' + esc(p.path) + '</span><b>' + num(p.views) + '</b></div><div class="aa-bar"><i style="width:' + (p.views / maxPage * 100).toFixed(1) + '%"></i></div>';
        }).join('')) +
        list('Where visitors came from', d.sources.map(function (s) {
          return '<div class="aa-row"><span>' + esc(s.source) + '</span><b>' + num(s.sessions) + '</b></div><div class="aa-bar"><i style="width:' + (s.sessions / maxSrc * 100).toFixed(1) + '%"></i></div>';
        }).join('')) +
        list('Ad campaigns (utm_campaign)', d.campaigns.map(function (c) {
          return '<div class="aa-row"><span>' + esc(c.campaign) + '</span><b>' + num(c.sessions) + '</b></div>';
        }).join('')) +
        list('Devices', Object.keys(d.devices || {}).sort(function (a, b) { return d.devices[b] - d.devices[a]; }).map(function (k) {
          return '<div class="aa-row"><span>' + esc(k) + '</span><b>' + num(d.devices[k]) + '</b></div>';
        }).join('')) +
        list('Latest activity', (d.recent || []).map(function (r) {
          var when = new Date(r.at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' });
          return '<div class="aa-row"><span class="aa-muted">' + esc(when) + '</span><span>' + esc(EV[r.event] || r.event) + ' · ' + esc(r.path || '/') +
            (r.value ? ' · ' + esc(inr(r.value)) : '') + '</span><span class="aa-muted">' + esc(r.device || '') + ' · ' + esc(r.source) + '</span></div>';
        }).join(''), 'aa-recent') +
      '</div>' +
      '<p class="aa-note">Every event here is also sent to Meta Pixel 1143565798427974 with the same event id. Visitor = one browser (random id, no personal data). ' +
      '“Paid (Pixel)” counts browser confirmations; “Paid entries (verified)” comes from server-confirmed payments and is the number to trust.</p>';
    root.querySelectorAll('[data-d]').forEach(function (b) { b.onclick = function () { days = +b.getAttribute('data-d'); load(); }; });
    root.querySelector('[data-refresh]').onclick = load;
  }

  async function load() {
    var root = document.getElementById('activityAdmin');
    if (!root || busy) return;
    if (!document.getElementById('aaCss')) { var st = document.createElement('style'); st.id = 'aaCss'; st.textContent = CSS; document.head.appendChild(st); }
    busy = true;
    if (!root.innerHTML.trim() || root.querySelector('.muted-note')) root.innerHTML = '<p class="muted-note">Loading…</p>';
    try {
      var r = await sb.rpc('site_activity_summary', { p_days: days });
      if (r.error) throw r.error;
      if (!r.data || !r.data.ok) throw new Error((r.data && r.data.error) || 'failed');
      render(r.data);
    } catch (e) {
      root.innerHTML = '<p class="muted-note">Could not load site activity. ' + esc(e.message || '') + '</p>';
    } finally { busy = false; }
  }

  return { load: load };
})();
