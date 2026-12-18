/* Screening round (Admin → Entries).
   • Watched ✓ and ★ Shortlist per film (table entry_screening, shared by all admins).
   • "Shortlisted" tab lists only shortlisted paid films + the "Send to main jury" panel:
     private links (jury_link_create / list / revoke) that open /jury-review/#<token>, where the jury
     sees only the shortlisted films — never applicant contact or payment details. */
window.Screening = (function () {
  'use strict';
  var map = {}, me = null, linkTokens = {};
  var esc = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var note = function (m, t) { if (window.UI && UI.toast) UI.toast(esc(m), t || 'success'); };

  var CSS = '.scr{display:flex;flex-direction:column;gap:6px;align-items:flex-start}' +
    'body label.scr-w{display:inline-flex !important;flex-direction:row !important;align-items:center;gap:8px;margin:0 !important;font-size:.78rem !important;color:#d6d6da !important;cursor:pointer;white-space:nowrap;letter-spacing:0 !important;text-transform:none !important;font-weight:500;user-select:none}' +
    'body label.scr-w.on{color:#fff !important;font-weight:600}' +
    'body .scr-w input[type=checkbox]{-webkit-appearance:none !important;appearance:none !important;flex:none;width:18px !important;height:18px !important;min-height:0 !important;padding:0 !important;margin:0 !important;border:1.5px solid #fff !important;border-radius:5px !important;background:transparent !important;box-shadow:none !important;display:grid;place-content:center;cursor:pointer;transition:background .15s}' +
    'body .scr-w input[type=checkbox]::after{content:"";width:5px;height:9px;border:solid #000;border-width:0 2.2px 2.2px 0;transform:rotate(45deg) translate(-1px,-1px);opacity:0}' +
    'body .scr-w input[type=checkbox]:checked{background:#fff !important}body .scr-w input[type=checkbox]:checked::after{opacity:1}' +
    'body .scr-w input[type=checkbox]:focus-visible{outline:2px solid #fff;outline-offset:2px}body .scr-w input[type=checkbox]:disabled{opacity:.5}' +
    '#scrProgress{margin:10px 0 4px;padding:14px 16px;border:1px solid rgba(255,255,255,.12);border-radius:14px;display:grid;gap:10px}' +
    '#scrProgress .sp-top{display:flex;flex-wrap:wrap;align-items:baseline;gap:6px 18px}' +
    '#scrProgress .sp-t{font-size:.7rem;letter-spacing:2px;text-transform:uppercase;color:var(--mut,#aaa);margin-right:auto}' +
    '#scrProgress .sp-n{font-size:.82rem;color:#d6d6da}#scrProgress .sp-n b{font-size:1.15rem;color:#fff;margin-right:4px}' +
    '#scrProgress .sp-bar{height:6px;border-radius:99px;background:rgba(255,255,255,.12);overflow:hidden}' +
    '#scrProgress .sp-bar i{display:block;height:100%;background:#fff;border-radius:99px;transition:width .3s}' +
    '.scr-sl{white-space:nowrap}.scr-sl.on{background:#fff !important;color:#000 !important;border-color:#fff !important}' +
    '#juryPanel{margin:0 0 16px;border:1px solid rgba(255,255,255,.14);border-radius:16px;padding:16px 18px}' +
    '#juryPanel h3{margin:0 0 4px;font-size:.78rem;letter-spacing:2px;text-transform:uppercase}' +
    '#juryPanel p.sub{margin:0 0 12px;color:var(--mut,#aaa);font-size:.8rem}' +
    '.jp-form{display:flex;flex-wrap:wrap;gap:8px;align-items:center}.jp-form input{flex:1 1 220px;min-width:0}' +
    '.jp-new{margin-top:12px;padding:12px;border:1px dashed rgba(255,255,255,.3);border-radius:12px;display:grid;gap:8px}' +
    '.jp-url{display:flex;gap:8px;flex-wrap:wrap}.jp-url input{flex:1 1 300px;font-family:ui-monospace,monospace;font-size:.76rem}' +
    '.jp-row{display:flex;flex-wrap:wrap;gap:6px 14px;align-items:center;padding:10px 0;border-top:1px solid rgba(255,255,255,.08);font-size:.82rem}' +
    '.jp-row.off{opacity:.5}.jp-row b{font-weight:600}.jp-row .m{color:var(--mut,#aaa);font-size:.74rem}.jp-row .a{margin-left:auto;display:flex;gap:6px}';

  function css() { if (!document.getElementById('scrCss')) { var s = document.createElement('style'); s.id = 'scrCss'; s.textContent = CSS; document.head.appendChild(s); } }

  async function load() {
    css();
    if (!me) { try { var u = await sb.auth.getUser(); me = u.data && u.data.user ? u.data.user.email : null; } catch (e) {} }
    var r = await sb.from('entry_screening').select('*');
    if (r.error) { console.warn('entry_screening', r.error.message); return; }
    map = {}; (r.data || []).forEach(function (x) { map[x.entry_id] = x; });
    counts();
  }
  function isShortlisted(id) { return !!(map[id] && map[id].shortlisted); }
  function isWatched(id) { return !!(map[id] && map[id].watched); }
  function counts() {
    if (typeof _allEntries === 'undefined') return;
    var paid = _allEntries.filter(isPaidEntry);
    var watched = paid.filter(function (r) { return isWatched(r.id); }).length;
    var left = paid.length - watched;
    var sl = paid.filter(function (r) { return isShortlisted(r.id); }).length;
    var set = function (id, v) { var e = document.getElementById(id); if (e) e.textContent = v; };
    set('tabShortN', sl); set('tabWatchedN', watched); set('tabUnwatchedN', left);
    var box = document.getElementById('scrProgress');
    if (!box) return;
    var pct = paid.length ? Math.round(watched * 100 / paid.length) : 0;
    box.innerHTML = '<div class="sp-top"><span class="sp-t">Screening progress</span>' +
      '<span class="sp-n"><b>' + watched + '</b>watched</span>' +
      '<span class="sp-n"><b>' + left + '</b>left to watch</span>' +
      '<span class="sp-n"><b>' + sl + '</b>shortlisted</span>' +
      '<span class="sp-n">' + pct + '% of ' + paid.length + ' paid films</span></div>' +
      '<div class="sp-bar" role="progressbar" aria-valuemin="0" aria-valuemax="' + paid.length + '" aria-valuenow="' + watched + '"><i style="width:' + pct + '%"></i></div>';
  }

  function cellHtml(r) {
    var s = map[r.id] || {};
    var by = function (who, at) { return who ? esc(who.split('@')[0]) + (at ? ' · ' + new Date(at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : '') : ''; };
    return '<div class="scr">' +
      '<label class="scr-w' + (s.watched ? ' on' : '') + '" title="' + (s.watched ? 'Watched by ' + by(s.watched_by, s.watched_at) : 'Mark as watched') + '">' +
        '<input type="checkbox"' + (s.watched ? ' checked' : '') + ' onchange="Screening.toggle(' + Number(r.id) + ',\'watched\',this.checked,this)"> Watched</label>' +
      '<button type="button" class="btn-ghost btn-xs scr-sl' + (s.shortlisted ? ' on' : '') + '" title="' + (s.shortlisted ? 'Shortlisted by ' + by(s.shortlisted_by, s.shortlisted_at) : 'Add to the jury shortlist') + '"' +
        ' onclick="Screening.toggle(' + Number(r.id) + ',\'shortlisted\',' + (!s.shortlisted) + ',this)">' + (s.shortlisted ? '★ Shortlisted' : '☆ Shortlist') + '</button>' +
      '</div>';
  }

  async function toggle(id, field, val, el) {
    if (el) el.disabled = true;
    var row = { entry_id: id, updated_at: new Date().toISOString() };
    row[field] = !!val; row[field + '_at'] = val ? new Date().toISOString() : null; row[field + '_by'] = val ? me : null;
    var r = await sb.from('entry_screening').upsert(row, { onConflict: 'entry_id' }).select().single();
    if (el) el.disabled = false;
    if (r.error) {
      note('Could not save: ' + r.error.message, 'error');
      if (el && el.type === 'checkbox') el.checked = !val;
      return;
    }
    map[id] = r.data; counts();
    if (field === 'shortlisted') { note(val ? 'Added to shortlist' : 'Removed from shortlist'); applyFilters(); }
    else if (typeof _payView !== 'undefined' && (_payView === 'watched' || _payView === 'unwatched')) { var p = _page; applyFilters(); _page = p; renderEntriesPage(); }
    else if (el) { var l = el.closest('.scr-w'); if (l) l.classList.toggle('on', !!val); }
  }

  /* ───────── jury panel (only in the Shortlisted view) ───────── */
  function afterRender(view) {
    var p = document.getElementById('juryPanel');
    if (!p) return;
    if (view !== 'shortlisted') { p.hidden = true; return; }
    p.hidden = false;
    if (p.dataset.ready) { drawLinks(); return; }
    p.dataset.ready = '1';
    p.innerHTML = '<h3>Send to main jury</h3>' +
      '<p class="sub">Each jury member gets a private link that shows only the films marked ★ Shortlisted — with players, credits and duration. No applicant phone, email or payment details. The page always shows the current shortlist.</p>' +
      '<div class="jp-form"><input id="jpName" type="text" maxlength="120" placeholder="Jury member name (e.g. Shyamaprasad)">' +
      '<select id="jpDays"><option value="">No expiry</option><option value="7">7 days</option><option value="30" selected>30 days</option><option value="90">90 days</option></select>' +
      '<button type="button" class="btn btn-sm" id="jpCreate">Create jury link</button></div>' +
      '<div id="jpNew"></div><div id="jpLinks"><p class="muted-note">Loading links…</p></div>';
    document.getElementById('jpCreate').onclick = create;
    drawLinks();
  }

  function shareUrl(tok) { return location.origin + '/jury-review/#' + tok; }
  async function create() {
    var name = document.getElementById('jpName').value.trim(), days = document.getElementById('jpDays').value;
    if (!name) { note('Enter the jury member\'s name', 'error'); return; }
    var btn = document.getElementById('jpCreate'); btn.disabled = true;
    try {
      var r = await sb.rpc('jury_link_create', { p_label: name, p_days: days ? Number(days) : null });
      if (r.error) throw r.error;
      if (!r.data.ok) throw new Error(r.data.message || r.data.error);
      linkTokens[r.data.id] = r.data.token;
      var url = shareUrl(r.data.token);
      var msg = 'Dear ' + name + ',\n\nThe shortlisted films for the Sharankrishna Short Film Awards 2026 are ready for your review:\n' + url + '\n\nThank you.';
      document.getElementById('jpNew').innerHTML = '<div class="jp-new"><b>Link for ' + esc(name) + ' is ready</b>' +
        '<div class="jp-url"><input readonly value="' + esc(url) + '"><button type="button" class="btn btn-sm" data-c>Copy</button>' +
        '<a class="btn-ghost btn-sm" target="_blank" rel="noopener" href="https://wa.me/?text=' + encodeURIComponent(msg) + '">WhatsApp</a>' +
        '<a class="btn-ghost btn-sm" href="mailto:?subject=' + encodeURIComponent('SSFA 2026 — Jury shortlist') + '&body=' + encodeURIComponent(msg) + '">Email</a></div>' +
        '<span class="muted-note">For security the full link is shown only now. Lost it? Create a new one and turn this one off.</span></div>';
      document.querySelector('#jpNew [data-c]').onclick = function () { navigator.clipboard.writeText(url).then(function () { note('Link copied'); }); };
      document.getElementById('jpName').value = '';
      drawLinks();
    } catch (e) { note('Could not create link: ' + (e.message || e), 'error'); }
    finally { btn.disabled = false; }
  }
  async function drawLinks() {
    var box = document.getElementById('jpLinks'); if (!box) return;
    try {
      var r = await sb.rpc('jury_link_list');
      if (r.error) throw r.error;
      var links = (r.data && r.data.links) || [];
      if (!links.length) { box.innerHTML = '<p class="muted-note" style="margin-top:10px">No jury links yet.</p>'; return; }
      var now = Date.now();
      box.innerHTML = links.map(function (l) {
        var off = l.revoked_at || (l.expires_at && new Date(l.expires_at) <= now);
        var st = l.revoked_at ? 'Turned off' : off ? 'Expired' : 'Active';
        return '<div class="jp-row' + (off ? ' off' : '') + '"><b>' + esc(l.label) + '</b><span class="m">…' + esc(l.hint || '') + ' · ' + st +
          ' · ' + (l.expires_at ? 'until ' + new Date(l.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'short' }) : 'no expiry') +
          ' · ' + (l.open_count ? 'opened ' + l.open_count + '× (last ' + new Date(l.last_opened_at).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit' }) + ')' : 'not opened yet') + '</span>' +
          (off ? '' : '<span class="a">' + (linkTokens[l.id] ? '<button type="button" class="btn-ghost btn-xs" data-copy="' + esc(l.id) + '">Copy</button>' : '') +
            '<button type="button" class="btn-ghost btn-xs btn-del" data-off="' + esc(l.id) + '" data-name="' + esc(l.label) + '">Turn off</button></span>') + '</div>';
      }).join('');
      box.querySelectorAll('[data-copy]').forEach(function (b) { b.onclick = function () { navigator.clipboard.writeText(shareUrl(linkTokens[b.dataset.copy])).then(function () { note('Link copied'); }); }; });
      box.querySelectorAll('[data-off]').forEach(function (b) {
        b.onclick = async function () {
          var ok = window.UI && UI.confirm ? await UI.confirm('Turn off the jury link for <b>' + esc(b.dataset.name) + '</b>? It stops working immediately.', { title: 'Turn off link', okText: 'Turn off', danger: true }) : false;
          if (!ok) return;
          var r2 = await sb.rpc('jury_link_revoke', { p_id: b.dataset.off });
          if (r2.error || !r2.data.ok) return note('Could not turn off the link', 'error');
          note('Link turned off'); drawLinks();
        };
      });
    } catch (e) { box.innerHTML = '<p class="muted-note">Could not load jury links. ' + esc(e.message || '') + '</p>'; }
  }

  return { load: load, isShortlisted: isShortlisted, isWatched: isWatched, cellHtml: cellHtml, toggle: toggle, afterRender: afterRender, counts: counts };
})();
