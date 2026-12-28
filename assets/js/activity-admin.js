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
    '#activityAdmin .aa-grid{display:grid;grid-template-columns:repeat(auto-fit,minmax(min(300px,100%),1fr));gap:14px;margin-top:14px}' +
    '#activityAdmin .aa-box{border:1px solid rgba(255,255,255,.1);border-radius:16px;padding:16px}' +
    '#activityAdmin .aa-box h3{margin:0 0 12px;font-size:.7rem;letter-spacing:2px;text-transform:uppercase;color:rgba(255,255,255,.7)}' +
    '#activityAdmin .aa-row{display:grid;grid-template-columns:minmax(0,1fr) auto;gap:10px;padding:7px 0;border-bottom:1px solid rgba(255,255,255,.06);font-size:.84rem}' +
    '#activityAdmin .aa-row span{overflow:hidden;text-overflow:ellipsis;white-space:nowrap}#activityAdmin .aa-row b{font-variant-numeric:tabular-nums}' +
    '#activityAdmin .aa-bar{height:6px;border-radius:9px;background:rgba(255,255,255,.08);margin-top:6px;overflow:hidden}#activityAdmin .aa-bar i{display:block;height:100%;background:#fff;border-radius:inherit}' +
    '#activityAdmin .aa-funnel .aa-row{grid-template-columns:minmax(0,1fr) auto auto}#activityAdmin .aa-funnel em{font-style:normal;color:rgba(255,255,255,.5);min-width:44px;text-align:right}' +
    '#activityAdmin .aa-chart svg{width:100%;height:190px;display:block}#activityAdmin .aa-legend{display:flex;gap:14px;font-size:.72rem;color:rgba(255,255,255,.6);margin-top:8px}' +
    '#activityAdmin .aa-legend i{display:inline-block;width:10px;height:10px;border-radius:2px;margin-right:6px;vertical-align:-1px}' +
    '#activityAdmin .aa-recent .aa-row{grid-template-columns:minmax(0,1fr) auto;gap:2px 10px}#activityAdmin .aa-recent .aa-row span:nth-child(2){grid-column:1/-1;grid-row:1;white-space:normal;overflow-wrap:anywhere}#activityAdmin .aa-muted{color:rgba(255,255,255,.5);font-size:.8rem}' +
    '#activityAdmin .aa-note{font-size:.76rem;color:rgba(255,255,255,.5);margin:14px 0 0}';

  function card(label, value, sub, hero, kind) {
    return '<button type="button" class="aa-card' + (hero ? ' hero' : '') + '" data-kind="' + kind + '" title="Show the list"><span>' + esc(label) + '</span><b>' + value + '</b>' +
      (sub ? '<small>' + sub + '</small>' : '') + '<em class="aa-more">View list →</em></button>';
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
    return '<svg viewBox="0 0 ' + W + ' ' + H + '" preserveAspectRatio="none" role="img" aria-label="Daily page views and visitors">' + bars +
      '<polyline points="' + pts.join(' ') + '" fill="none" stroke="#fff" stroke-width="2" vector-effect="non-scaling-stroke"/>' +
      '</svg><div class="aa-axis"><span>' + first + '</span><span>' + lastD + '</span></div>' +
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
        card('Visitors', num(t.visitors), num(t.sessions) + ' visits', true, 'visitors') +
        card('Page views', num(t.pageviews), t.sessions ? (t.pageviews / t.sessions).toFixed(1) + ' per visit' : '', false, 'pageviews') +
        card('Started registration', num(t.leads), pct(t.leads, t.sessions) + ' of visits', false, 'leads') +
        card('Started payment', num(t.checkouts), pct(t.checkouts, t.leads) + ' of registrations', false, 'checkouts') +
        card('Paid entries (verified)', num(v.paid_entries), inr(v.paid_amount) + ' · from payments table', false, 'paid') +
        card('Visits from Meta ads', num(t.from_meta_ads), pct(t.from_meta_ads, t.sessions) + ' of visits', false, 'meta') +
      '</div>' +
      '<div class="aa-box aa-chart"><h3>Daily traffic</h3>' + chart(d.daily || []) + '</div>' +
      '<div class="aa-grid">' +
        list('Funnel', funnel.map(function (f, i) {
          return '<div class="aa-row" data-kind="' + ['visitors', 'leads', 'checkouts', 'paid'][i] + '" style="cursor:pointer"><span>' + esc(f[0]) + '</span><b>' + num(f[1]) + '</b><em>' + (i ? pct(f[1], funnel[i - 1][1]) : '') + '</em></div>';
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
    root.querySelectorAll('[data-kind]').forEach(function (b) { b.onclick = function () { openList(b.getAttribute('data-kind')); }; });
  }

  /* ───────── drill-down lists ───────── */
  var KINDS = {
    visitors: { title: 'Visitors', sub: 'One row per browser. Name / phone appear when that visitor filled the registration form.',
      cols: [['last_seen', 'Last seen', 'dt'], ['name', 'Name'], ['phone', 'Phone', 'ph'], ['email', 'Email'], ['visits', 'Visits'], ['pageviews', 'Pages'],
             ['pages', 'Viewed'], ['source', 'Source'], ['campaign', 'Campaign'], ['device', 'Device'], ['did', 'Did']] },
    pageviews: { title: 'Page views', sub: 'Every page opened, newest first (latest 500).',
      cols: [['at', 'Time', 'dt'], ['page', 'Page'], ['name', 'Visitor name'], ['visitor', 'Visitor id'], ['source', 'Source'], ['campaign', 'Campaign'], ['device', 'Device']] },
    leads: { title: 'Started registration', sub: 'People who filled step 1 of the form (name, email, phone) — with whether they went on to pay. Saved from 8 Dec 2026.',
      cols: [['at', 'Started', 'dt'], ['name', 'Name'], ['phone', 'Phone', 'ph'], ['email', 'Email', 'em'], ['city', 'City'], ['film', 'Film'], ['category', 'Category'],
             ['status', 'Status', 'st'], ['source', 'Source'], ['campaign', 'Campaign'], ['device', 'Device']] },
    checkouts: { title: 'Started payment', sub: 'Payment window opened. Contact details come from the same visitor\'s registration form.',
      cols: [['at', 'Time', 'dt'], ['name', 'Name'], ['phone', 'Phone', 'ph'], ['email', 'Email', 'em'], ['category', 'Category'], ['value', 'Amount', 'inr'],
             ['status', 'Status', 'st'], ['source', 'Source'], ['campaign', 'Campaign'], ['device', 'Device']] },
    paid: { title: 'Paid entries (verified)', sub: 'Server-confirmed payments in this period (archived entries excluded).',
      cols: [['at', 'Paid', 'dt'], ['name', 'Name'], ['phone', 'Phone', 'ph'], ['email', 'Email', 'em'], ['film', 'Film'], ['category', 'Category'],
             ['amount', 'Amount', 'inr'], ['method', 'Method'], ['source', 'Came from'], ['campaign', 'Campaign']] },
    meta: { title: 'Visits from Meta ads', sub: 'Visits that arrived from a Facebook / Instagram ad.',
      cols: [['at', 'Time', 'dt'], ['name', 'Name'], ['phone', 'Phone', 'ph'], ['source', 'Source'], ['campaign', 'Campaign'], ['pageviews', 'Pages'], ['pages', 'Viewed'],
             ['did', 'Did'], ['device', 'Device']] }
  };
  var LCSS = '.aa-ov{position:fixed;inset:0;z-index:2000;background:rgba(0,0,0,.66);display:grid;place-items:center;padding:20px}' +
    '.aa-modal{width:min(1200px,100%);max-height:90vh;display:flex;flex-direction:column;border-radius:20px;border:1px solid rgba(255,255,255,.14);background:#0e0e11;box-shadow:0 40px 120px rgba(0,0,0,.7)}' +
    '.aa-mh{display:flex;gap:12px;align-items:flex-start;padding:20px 22px 10px}.aa-mh h2{margin:0;font-size:1.05rem;letter-spacing:.5px;text-transform:uppercase}' +
    '.aa-mh p{margin:4px 0 0;color:rgba(255,255,255,.55);font-size:.8rem}.aa-mh .sp{flex:1}' +
    '.aa-tools{display:flex;gap:8px;flex-wrap:wrap;padding:4px 22px 12px;align-items:center}.aa-tools input{flex:1 1 220px;height:38px;border-radius:999px;padding:0 16px;border:1px solid rgba(255,255,255,.16);background:rgba(255,255,255,.04);color:#fff;font:inherit;font-size:.84rem;outline:none}' +
    '.aa-tools .cnt{color:rgba(255,255,255,.55);font-size:.78rem}' +
    '.aa-tw{overflow:auto;padding:0 22px 20px}.aa-t{width:100%;border-collapse:collapse;font-size:.8rem}' +
    '.aa-t th{position:sticky;top:0;background:#0e0e11;text-align:left;font-size:.62rem;letter-spacing:1.4px;text-transform:uppercase;color:rgba(255,255,255,.5);padding:10px 8px;border-bottom:1px solid rgba(255,255,255,.1);white-space:nowrap}' +
    '.aa-t td{padding:9px 8px;border-bottom:1px solid rgba(255,255,255,.06);vertical-align:top;max-width:260px;overflow-wrap:anywhere}' +
    '.aa-t td.nw{white-space:nowrap}.aa-ph a{color:#fff;text-decoration:none;margin-right:6px}.aa-ph .wa{font-size:.68rem;border:1px solid rgba(255,255,255,.25);border-radius:999px;padding:2px 8px;color:rgba(255,255,255,.8)}' +
    '.aa-st{font-size:.68rem;font-weight:700;letter-spacing:.6px;text-transform:uppercase;padding:3px 8px;border-radius:999px;border:1px solid rgba(255,255,255,.25);white-space:nowrap}' +
    '.aa-st.paid{background:#fff;color:#000;border-color:#fff}.aa-st.np{border-style:dashed}' +
    '#activityAdmin button.aa-card{font:inherit;color:inherit;text-align:left;cursor:pointer;transition:border-color .2s,transform .2s}' +
    '#activityAdmin button.aa-card:hover{border-color:rgba(255,255,255,.35);transform:translateY(-2px)}#activityAdmin .aa-more{display:block;font-style:normal;font-size:.68rem;margin-top:8px;opacity:.55}' +
    '#activityAdmin .aa-axis{display:flex;justify-content:space-between;font-size:.68rem;color:rgba(255,255,255,.5);margin-top:4px}' +
    '.aa-ov{grid-template-columns:minmax(0,1fr)}' +
    /* phones: two-up cards, full-screen list, each table row becomes a labelled card */
    '@media (max-width:640px){' +
      '#activityAdmin .aa-pills{width:100%;display:grid;grid-template-columns:auto 1fr 1fr 1fr}#activityAdmin .aa-pills button{height:40px;padding:0 6px;font-size:.72rem;white-space:nowrap}' +
      '#activityAdmin .aa-cards{grid-template-columns:1fr 1fr;gap:8px}#activityAdmin .aa-card{padding:12px;min-width:0}#activityAdmin .aa-card span{letter-spacing:.8px;font-size:.6rem}#activityAdmin .aa-card b{font-size:1.3rem}' +
      '#activityAdmin .aa-box{padding:14px;min-width:0}#activityAdmin .aa-chart svg{height:150px}' +
      '.aa-ov{padding:0;place-items:stretch}.aa-modal{max-height:none;height:100vh;height:100dvh;border-radius:0;border:0}' +
      '.aa-mh{padding:14px 14px 8px}.aa-mh>div{min-width:0}.aa-mh h2{font-size:.95rem}.aa-mh .btn-ghost{flex:none}.aa-tools{padding:4px 14px 10px}.aa-tools input{flex:1 1 100%;height:44px}.aa-tools .cnt{flex:1}' +
      '.aa-tw{padding:0 14px calc(20px + env(safe-area-inset-bottom));overscroll-behavior:contain}.aa-t.aa-t.aa-t{display:block;min-width:0}.aa-t tbody{display:block}.aa-t thead{display:none}' +
      '.aa-t tr{display:block;border:1px solid rgba(255,255,255,.1);border-radius:14px;padding:8px 12px;margin-bottom:10px;background:rgba(255,255,255,.03)}' +
      '.aa-t td,.aa-t td.nw{display:grid;grid-template-columns:84px minmax(0,1fr);gap:10px;align-items:baseline;max-width:none;padding:5px 0;border:0;white-space:normal}.aa-t td.aa-muted{display:none}' +
      '.aa-t td>*{min-width:0;overflow-wrap:anywhere}.aa-t td::before{content:attr(data-l);font-size:.6rem;letter-spacing:.8px;text-transform:uppercase;color:rgba(255,255,255,.45);font-weight:700}' +
      '.aa-t td.aa-ph{grid-template-columns:84px auto 1fr;align-items:center}.aa-ph .wa{justify-self:start;padding:8px 12px}.aa-t .aa-st{justify-self:start}' +
    '}@media (max-width:360px){.aa-t td.aa-ph{grid-template-columns:84px minmax(0,1fr)}.aa-ph .wa{grid-column:2;overflow-wrap:normal}#activityAdmin .aa-pills{grid-template-columns:1fr 1fr}#activityAdmin .aa-recent .aa-row span{white-space:normal}}';

  function cell(v, type) {
    if (v == null || v === '') return '<td class="aa-muted">—</td>';
    if (type === 'dt') return '<td class="nw">' + esc(new Date(v).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' })) + '</td>';
    if (type === 'inr') return '<td class="nw">' + esc(inr(v)) + '</td>';
    if (type === 'ph') {
      var d = String(v).replace(/\D/g, ''), wa = d.length === 10 ? '91' + d : d;
      return '<td class="nw aa-ph"><a href="tel:' + esc(v) + '">' + esc(v) + '</a><a class="wa" href="https://wa.me/' + esc(wa) + '" target="_blank" rel="noopener">WhatsApp</a></td>';
    }
    if (type === 'em') return '<td><a href="mailto:' + esc(v) + '" style="color:inherit">' + esc(v) + '</a></td>';
    if (type === 'st') return '<td><span class="aa-st ' + (v === 'Paid' ? 'paid' : v === 'Payment not completed' ? 'np' : '') + '">' + esc(v) + '</span></td>';
    return '<td>' + esc(v) + '</td>';
  }
  function csv(cols, rows, name) {
    var q = function (x) { var s = String(x == null ? '' : x); if (/^[=+\-@]/.test(s)) s = "'" + s; return /[",\n]/.test(s) ? '"' + s.replace(/"/g, '""') + '"' : s; };
    var out = '\ufeff' + [cols.map(function (c) { return c[1]; })].concat(rows.map(function (r) { return cols.map(function (c) { return r[c[0]]; }); }))
      .map(function (r) { return r.map(q).join(','); }).join('\r\n');
    var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([out], { type: 'text/csv' })); a.download = name + '.csv';
    document.body.appendChild(a); a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); a.remove(); }, 800);
  }
  async function openList(kind) {
    var K = KINDS[kind]; if (!K) return;
    var ov = document.createElement('div'); ov.className = 'aa-ov';
    var range = days === 1 ? 'Today' : 'Last ' + days + ' days';
    ov.innerHTML = '<div class="aa-modal" role="dialog" aria-modal="true" aria-label="' + esc(K.title) + '"><div class="aa-mh"><div><h2>' + esc(K.title) + ' · ' + esc(range) + '</h2><p>' + esc(K.sub) + '</p></div>' +
      '<span class="sp"></span><button type="button" class="btn-ghost btn-sm" data-x>Close</button></div>' +
      '<div class="aa-tools"><input type="search" placeholder="Search name, phone, email, page, campaign…" data-q><span class="cnt" data-c></span><button type="button" class="btn-ghost btn-sm" data-csv>Download CSV</button></div>' +
      '<div class="aa-tw"><p class="muted-note">Loading…</p></div></div>';
    document.body.appendChild(ov);
    var close = function () { ov.remove(); document.removeEventListener('keydown', onKey); };
    var onKey = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', onKey);
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) close(); });
    ov.querySelector('[data-x]').onclick = close;
    var rows = [];
    try {
      var r = await sb.rpc('site_activity_detail', { p_kind: kind, p_days: days });
      if (r.error) throw r.error;
      if (!r.data || !r.data.ok) throw new Error((r.data && r.data.error) || 'failed');
      rows = r.data.rows || [];
    } catch (e) {
      ov.querySelector('.aa-tw').innerHTML = '<p class="muted-note">Could not load the list. ' + esc(e.message || '') + '</p>'; return;
    }
    var box = ov.querySelector('.aa-tw'), q = ov.querySelector('[data-q]'), cnt = ov.querySelector('[data-c]');
    function draw() {
      var s = q.value.trim().toLowerCase();
      var list = !s ? rows : rows.filter(function (row) { return K.cols.some(function (c) { return String(row[c[0]] == null ? '' : row[c[0]]).toLowerCase().indexOf(s) !== -1; }); });
      cnt.textContent = list.length + (list.length === rows.length ? ' rows' : ' of ' + rows.length);
      box.innerHTML = !list.length ? '<p class="muted-note">Nothing here yet.</p>' :
        '<table class="aa-t"><thead><tr>' + K.cols.map(function (c) { return '<th>' + esc(c[1]) + '</th>'; }).join('') + '</tr></thead><tbody>' +
        list.map(function (row) { return '<tr>' + K.cols.map(function (c) { return cell(row[c[0]], c[2]).replace('<td', '<td data-l="' + esc(c[1]) + '"'); }).join('') + '</tr>'; }).join('') + '</tbody></table>';
    }
    q.addEventListener('input', draw);
    ov.querySelector('[data-csv]').onclick = function () { csv(K.cols, rows, 'ssfa-' + kind + '-' + new Date().toISOString().slice(0, 10)); };
    draw();
  }

  async function load() {
    var root = document.getElementById('activityAdmin');
    if (!root || busy) return;
    if (!document.getElementById('aaCss')) { var st = document.createElement('style'); st.id = 'aaCss'; st.textContent = CSS + LCSS; document.head.appendChild(st); }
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
