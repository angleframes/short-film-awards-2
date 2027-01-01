/* Admin → Entries: edit a submission's details, and send a payment link for an unpaid one.
   Edit writes only the applicant's own text fields (never payment fields); certificates, receipts, PDFs and the
   jury page all read film_entries, so they show the corrected values. Uses sb / _allEntries / _evaluations from admin.js. */
window.EntryTools = (function () {
  'use strict';
  var FN = 'https://flwlbraeyyrofkhxnvwt.supabase.co/functions/v1/entry-pay';
  // [column, label, group, wide]
  var FIELDS = [
    ['film_name', 'Film name', 'Film', 1], ['director', 'Director', 'Film'], ['duration', 'Duration', 'Film'], ['film_link', 'Film link', 'Film', 1],
    ['producer', 'Producer', 'Cast & crew'], ['writer', 'Writer / Screenplay', 'Cast & crew'], ['cinematographer', 'Cinematographer / DP', 'Cast & crew'],
    ['editor', 'Editor', 'Cast & crew'], ['music_director', 'Music director', 'Cast & crew'], ['actor', 'Lead actor', 'Cast & crew'],
    ['actress', 'Lead actress', 'Cast & crew'], ['child_artist', 'Child artist', 'Cast & crew'],
    ['applicant_name', 'Applicant name', 'Applicant'], ['city', 'City', 'Applicant'], ['email', 'Email', 'Applicant'], ['phone', 'Phone', 'Applicant']
  ];
  var CERT = { film_name: 1, director: 1 };
  var h = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var looksLikeLink = function (s) { return /https?:\/\/|www\.|youtu\.?be|drive\.google|vimeo\.com/i.test(String(s || '')); };
  var byId = function (id) { return _allEntries.find(function (r) { return r.id === id; }); };

  var CSS = '.et-ov{position:fixed;inset:0;z-index:8600;background:rgba(0,0,0,.72);display:grid;grid-template-columns:minmax(0,1fr);place-items:center;padding:20px}' +
    '.et-box{width:min(760px,100%);max-height:92vh;max-height:92dvh;display:flex;flex-direction:column;border-radius:20px;border:1px solid rgba(255,255,255,.14);background:#0e0e11;box-shadow:0 40px 120px rgba(0,0,0,.7)}.et-box.sm{width:min(520px,100%)}' +
    '.et-h{display:flex;gap:12px;align-items:flex-start;justify-content:space-between;padding:20px 22px 12px}.et-h>div{min-width:0}.et-h h2{margin:0;font-size:1.1rem;color:#fff;overflow-wrap:anywhere}.et-h p{margin:4px 0 0;font-size:.8rem;color:rgba(255,255,255,.55);overflow-wrap:anywhere}' +
    '.et-x{flex:none;width:40px;height:40px;border-radius:50%;border:1px solid rgba(255,255,255,.16);background:transparent;color:#fff;font-size:15px;cursor:pointer}.et-x:focus-visible{outline:2px solid #fff;outline-offset:2px}' +
    '.et-b{overflow:auto;overscroll-behavior:contain;padding:4px 22px 18px;scrollbar-width:thin;scrollbar-color:rgba(255,255,255,.16) transparent}' +
    '.et-g{font-size:.64rem;letter-spacing:2px;text-transform:uppercase;font-weight:700;color:rgba(255,255,255,.5);margin:16px 0 10px}' +
    '.et-grid{display:grid;grid-template-columns:repeat(2,minmax(0,1fr));gap:12px 14px}.et-f{min-width:0}.et-f.w{grid-column:1/-1}' +
    'body.sksfa-admin .et-f label{display:block;margin:0 0 6px;font-size:.74rem;letter-spacing:.2px;text-transform:none;color:rgba(255,255,255,.7);font-weight:500}body.sksfa-admin .et-f input{width:100%;height:44px;margin:0;box-sizing:border-box}' +
    '.et-tip{margin:6px 0 0;font-size:.76rem;line-height:1.5;color:rgba(255,255,255,.7)}.et-err{color:#ff8f86;font-size:.82rem;margin:0;flex:1 1 180px}' +
    '.et-foot{display:flex;flex-wrap:wrap;gap:10px;align-items:center;justify-content:flex-end;padding:14px 22px calc(16px + env(safe-area-inset-bottom));border-top:1px solid rgba(255,255,255,.08)}' +
    '.et-note{border:1px solid rgba(255,255,255,.22);border-radius:12px;padding:11px 13px;font-size:.82rem;line-height:1.55;color:#e6e6ea;margin:0 0 14px;overflow-wrap:anywhere}' +
    '.et-days{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:6px;margin:0 0 16px}.et-two{grid-template-columns:repeat(2,minmax(0,1fr));margin:0}.et-days button{height:42px;border-radius:999px;border:1px solid rgba(255,255,255,.16);background:transparent;color:rgba(255,255,255,.75);font:inherit;font-size:.8rem;font-weight:600;cursor:pointer}.et-days button[aria-pressed=true]{background:#fff;color:#000;border-color:#fff}.et-days button:focus-visible{outline:2px solid #fff;outline-offset:2px}' +
    '.et-link{font:12px/1.5 ui-monospace,Menlo,monospace;color:#ddd;border:1px dashed rgba(255,255,255,.25);border-radius:12px;padding:11px 13px;margin:0 0 12px;overflow-wrap:anywhere;user-select:all}' +
    '.et-acts{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:8px}.et-acts>*{display:flex !important;align-items:center;justify-content:center;text-decoration:none;min-width:0}' +
    '.et-box .btn,.et-box .btn-ghost{justify-content:center;text-align:center}' +
    'body.sksfa-admin .tag.et-warn{color:#fff;border:1px dashed rgba(255,255,255,.5);background:transparent;white-space:nowrap}' +
    '@media(max-width:640px){body.sksfa-admin .entry-modal-header-right{display:grid !important;grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}body.sksfa-admin .entry-modal-header-right>.btn-ghost{width:100%;min-width:0;padding-left:8px;padding-right:8px;letter-spacing:.6px}body.sksfa-admin .entry-modal-header-right>[hidden]{display:none !important}.et-ov{padding:0;place-items:end stretch}.et-box,.et-box.sm{width:100%;max-height:94vh;max-height:94dvh;border-radius:20px 20px 0 0;border-width:1px 0 0}.et-h{padding:16px 16px 10px}.et-b{padding:2px 16px 16px}.et-grid{grid-template-columns:minmax(0,1fr)}.et-foot{padding:12px 16px calc(14px + env(safe-area-inset-bottom))}.et-foot .btn,.et-foot .btn-ghost{flex:1 1 0}.et-foot .et-err{flex:1 1 100%}.et-foot .et-err:empty{display:none}}';

  var st = document.createElement('style'); st.id = 'etCss'; st.textContent = CSS; document.head.appendChild(st);

  function dialog(title, sub, body, foot, small, canClose) {
    var ov = document.createElement('div'), last = document.activeElement; ov.className = 'et-ov';
    ov.innerHTML = '<div class="et-box' + (small ? ' sm' : '') + '" role="dialog" aria-modal="true" aria-label="' + h(title) + '"><div class="et-h"><div><h2>' + h(title) + '</h2><p>' + h(sub) + '</p></div><button type="button" class="et-x" aria-label="Close">✕</button></div>' +
      '<div class="et-b">' + body + '</div>' + (foot ? '<div class="et-foot">' + foot + '</div>' : '') + '</div>';
    document.body.appendChild(ov);
    function onKey(e) { if (e.key === 'Escape' && !document.querySelector('.confirm-overlay')) { e.stopImmediatePropagation(); tryClose(); } }
    function close() { ov.remove(); document.removeEventListener('keydown', onKey, true); if (last && last.focus && document.contains(last)) last.focus(); }
    async function tryClose() { if (!canClose || await canClose(ov)) close(); }
    document.addEventListener('keydown', onKey, true);
    ov.addEventListener('mousedown', function (e) { if (e.target === ov) tryClose(); });
    ov.querySelector('.et-x').onclick = tryClose;
    ov.close = close; ov.tryClose = tryClose;
    return ov;
  }

  /* ───────── edit details ───────── */
  function edit(id) {
    var r = byId(id); if (!r) return;
    var groups = [], saving = false, wasCampus = /campus/i.test(r.category || '');
    var TRACK = '<div class="et-f" style="margin-bottom:12px"><label id="etTrackL">Track</label><div class="et-days et-two" role="group" aria-labelledby="etTrackL">' +
      ['General', 'Campus'].map(function (t) { return '<button type="button" data-t="' + t + '" aria-pressed="' + ((t === 'Campus') === wasCampus) + '">' + t + '</button>'; }).join('') +
      '</div><input type="hidden" data-k="category" value="' + h(r.category) + '"><p class="et-tip" data-ttip hidden></p></div>';
    FIELDS.forEach(function (f) { if (groups.indexOf(f[2]) < 0) groups.push(f[2]); });
    var body = groups.map(function (g) {
      return '<div class="et-g">' + h(g) + '</div>' + (g === 'Film' ? TRACK : '') + '<div class="et-grid">' + FIELDS.filter(function (f) { return f[2] === g; }).map(function (f) {
        return '<div class="et-f' + (f[3] ? ' w' : '') + '"><label for="et_' + f[0] + '">' + h(f[1]) + (CERT[f[0]] ? ' <span style="opacity:.6">· printed on certificate</span>' : '') + '</label>' +
          '<input id="et_' + f[0] + '" data-k="' + f[0] + '" type="text"' + (f[0] === 'email' ? ' inputmode="email"' : f[0] === 'phone' ? ' inputmode="tel"' : f[0] === 'film_link' ? ' inputmode="url"' : '') +
          ' maxlength="500" autocomplete="off" value="' + h(r[f[0]]) + '">' + (f[0] === 'film_name' ? '<p class="et-tip" data-tip hidden></p>' : '') + '</div>';
      }).join('') + '</div>';
    }).join('');
    function changes(ov) {
      var out = {};
      ov.querySelectorAll('[data-k]').forEach(function (i) { var v = i.value.trim(); if (v !== String(r[i.dataset.k] == null ? '' : r[i.dataset.k]).trim()) out[i.dataset.k] = v; });
      return out;
    }
    var ov = dialog('Edit details', '#' + r.id + ' · ' + (r.applicant_name || ''), body,
      '<p class="et-err" role="alert"></p><button type="button" class="btn-ghost btn-sm" data-c>Cancel</button><button type="button" class="btn btn-sm" data-s>Save changes</button>', false,
      async function (o) {
        if (saving) return false;
        if (!Object.keys(changes(o)).length) return true;
        return UI.confirm('Your changes to this entry are not saved.', { title: 'Discard changes?', okText: 'Discard', cancelText: 'Keep editing', danger: true });
      });
    var err = ov.querySelector('.et-err'), save = ov.querySelector('[data-s]'), name = ov.querySelector('#et_film_name'), tip = ov.querySelector('[data-tip]');
    function check() { tip.hidden = !looksLikeLink(name.value); tip.textContent = 'This is a link, not a film name. Type the real name — it is printed on the certificate.'; }
    name.addEventListener('input', check); check();
    var track = ov.querySelector('[data-k=category]'), ttip = ov.querySelector('[data-ttip]');
    ov.querySelectorAll('[data-t]').forEach(function (b) {
      b.onclick = function () {
        var campus = b.dataset.t === 'Campus';
        track.value = campus === wasCampus && r.category ? r.category : b.dataset.t; // picking the saved track again is not a change
        ov.querySelectorAll('[data-t]').forEach(function (x) { x.setAttribute('aria-pressed', x === b); });
        ttip.hidden = campus === wasCampus || (campus && !!r.campus_proof_id);
        ttip.textContent = campus ? 'No student proof document is attached to this entry. Check that the applicant is a student before you save.' : 'This entry will no longer compete for Best Campus Film.';
      };
    });
    ov.querySelector('[data-c]').onclick = ov.tryClose;
    ov.addEventListener('keydown', function (e) { if (e.key === 'Enter' && e.target.matches('[data-k]')) save.click(); });
    save.onclick = async function () {
      if (saving) return;
      var ch = changes(ov); err.textContent = '';
      if (!Object.keys(ch).length) return ov.close();
      if (!name.value.trim()) { err.textContent = 'Enter the film name.'; return name.focus(); }
      if ('email' in ch && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(ch.email)) { err.textContent = 'Enter a valid email address.'; return ov.querySelector('#et_email').focus(); }
      if ('film_link' in ch && ch.film_link && !/^https?:\/\/\S+$/i.test(ch.film_link)) { err.textContent = 'The film link must start with https://'; return ov.querySelector('#et_film_link').focus(); }
      saving = true; save.disabled = true; save.textContent = 'Saving…';
      try {
        var old = Object.assign({}, r);
        if (wasCampus && ch.category === 'General') {
          var aw = await sb.from('award_evaluations').select('id, status').eq('entry_id', r.id).eq('award_category', 'best_campus_film').neq('status', 'not_reviewed');
          if (aw.error) throw aw.error;
          if (aw.data && aw.data.length) throw new Error('this film is in the Best Campus Film award list. Remove it from that award first.');
        }
        var res = await sb.from('film_entries').update(ch).eq('id', r.id).select('id');
        if (res.error) throw res.error;
        if (!res.data || !res.data.length) throw new Error('Nothing was saved. Please sign in again.');
        Object.assign(r, ch);
        var awardsOk = await syncAwards(r, old, ch);
        saving = false; ov.close(); updatePaidCounters(); refresh(r.id);
        toast(awardsOk ? 'Details saved. Certificates now use them.' : 'Details saved, but an award record still has the old name. Open the entry and set that award again.', awardsOk ? 'ok' : 'err');
      } catch (e) {
        saving = false; save.disabled = false; save.textContent = 'Save changes'; err.textContent = 'Could not save: ' + (e.message || 'error');
      }
    };
    if (window.matchMedia('(hover:hover)').matches) name.focus();
  }

  // Award records keep a copy of the nominee's name; follow the correction only where the copy is the old value.
  async function syncAwards(r, old, ch) {
    var q = await sb.from('award_evaluations').select('id, award_category, candidate_name').eq('entry_id', r.id);
    if (q.error) return false;
    var ok = true;
    for (var i = 0; i < (q.data || []).length; i++) {
      var ev = q.data[i], cat = AWARD_CATS.find(function (c) { return c.key === ev.award_category; });
      var key = cat && cat.field ? cat.field : 'film_name', was = String(old[key] || '').trim();
      if (!(key in ch) || !was || String(ev.candidate_name || '').trim() !== was) continue;
      var u = await sb.from('award_evaluations').update({ candidate_name: ch[key] }).eq('id', ev.id).select('id');
      if (u.error || !u.data || !u.data.length) ok = false;
    }
    delete _evaluations[r.id]; _evalsLoaded = false;
    if (window.Certs) { try { await Certs.refreshWinners(); } catch (e) {} }
    return ok;
  }

  function refresh(id) {
    var open = _activeDrawerEntryId === id, page = _page;
    applyFilters(); _page = page; renderEntriesPage();
    if (open) openDrawerByEntryId(id);
  }

  /* ───────── payment link ───────── */
  function payLink(id) {
    var r = byId(id); if (!r || isPaidEntry(r)) return;
    var film = String(r.film_name || '').trim().toLowerCase(), em = String(r.email || '').trim().toLowerCase();
    var paid = _allEntries.filter(function (x) { return x.id !== r.id && isPaidEntry(x) && em && String(x.email || '').trim().toLowerCase() === em; });
    var same = paid.filter(function (x) { return String(x.film_name || '').trim().toLowerCase() === film; });
    var notes = '';
    if (same.length) notes += '<p class="et-note"><b>Already paid?</b> This applicant has a paid entry for the same film (#' + same[0].id + '). Sending this link could charge them twice.</p>';
    else if (paid.length) notes += '<p class="et-note">This applicant also has a paid entry: ' + h(paid[0].film_name) + ' (#' + paid[0].id + '). Check that this is a different film.</p>';
    if (/campus/i.test(r.category || '') && !r.campus_proof_id) notes += '<p class="et-note">Campus entry without a student proof document. Collect the proof before you send the link.</p>';
    var days = 7;
    var ov = dialog('Payment link', (r.film_name || 'Film') + ' · ' + (r.applicant_name || ''), notes +
      '<div data-make><p class="et-tip" style="margin:0 0 14px">The applicant pays ₹1,000 with this link. Their saved details are used, and the entry moves to Paid after Cashfree confirms it.</p>' +
      '<div class="et-g" style="margin-top:0">Link works for</div><div class="et-days">' + [3, 7, 14, 30].map(function (d) { return '<button type="button" data-d="' + d + '" aria-pressed="' + (d === days) + '">' + d + ' days</button>'; }).join('') + '</div>' +
      '<p class="et-err" role="alert" style="margin:0 0 10px"></p><button type="button" class="btn" style="width:100%" data-go>Create payment link</button></div><div data-out hidden></div>', '', true);
    ov.querySelectorAll('[data-d]').forEach(function (b) { b.onclick = function () { days = +b.dataset.d; ov.querySelectorAll('[data-d]').forEach(function (x) { x.setAttribute('aria-pressed', x === b); }); }; });
    var go = ov.querySelector('[data-go]'), err = ov.querySelector('.et-err');
    go.onclick = async function () {
      go.disabled = true; go.textContent = 'Creating…'; err.textContent = '';
      try {
        var s = await sb.auth.getSession(), jwt = s.data && s.data.session && s.data.session.access_token;
        if (!jwt) throw new Error('Please sign in again.');
        var res = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON, Authorization: 'Bearer ' + jwt }, body: JSON.stringify({ action: 'createLink', entryId: r.id, days: days }) });
        var j = await res.json().catch(function () { return {}; });
        if (!res.ok || !j.ok) throw new Error(j.message || 'Could not create the link.');
        show(j);
      } catch (e) { go.disabled = false; go.textContent = 'Create payment link'; err.textContent = e.message; }
    };
    function show(j) {
      var name = looksLikeLink(r.film_name) || !r.film_name ? 'your film' : '“' + r.film_name + '”';
      var until = new Date(j.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' });
      var msg = 'Hello ' + (r.applicant_name || '') + ',\n\nWe have received the details of ' + name + ' for the Sharankrishna Short Film Awards, but the entry fee of ₹1,000 is not completed yet.\n\nPlease complete the payment here to confirm your entry (no need to fill the form again):\n' + j.url + '\n\nThis link works until ' + until + '.\n\nSharankrishna Short Film Awards';
      var d = String(r.phone || '').replace(/\D/g, ''), wa = d.length === 10 ? '91' + d : d.length === 11 && d[0] === '0' ? '91' + d.slice(1) : d;
      ov.querySelector('[data-make]').hidden = true;
      var out = ov.querySelector('[data-out]'); out.hidden = false;
      out.innerHTML = '<p class="et-tip" style="margin:0 0 12px">Link ready. It works until ' + h(until) + '. Send it only to this applicant.</p><div class="et-link">' + h(j.url) + '</div><div class="et-acts">' +
        '<button type="button" class="btn btn-sm" data-copy>Copy</button>' +
        (wa.length >= 11 ? '<a class="btn-ghost btn-sm" target="_blank" rel="noopener" href="https://wa.me/' + h(wa) + '?text=' + encodeURIComponent(msg) + '">WhatsApp</a>' : '') +
        (r.email ? '<a class="btn-ghost btn-sm" href="mailto:' + h(encodeURIComponent(r.email).replace(/%40/g, '@')) + '?subject=' + encodeURIComponent('Complete your film entry — Sharankrishna Short Film Awards') + '&body=' + encodeURIComponent(msg) + '">Email</a>' : '') + '</div>';
      out.querySelector('[data-copy]').onclick = function () { copyText(j.url, this); };
    }
  }

  function rowButtons(r) {
    return '<button class="btn-ghost btn-xs" onclick="EntryTools.edit(' + Number(r.id) + ')">Edit</button>' +
      (isPaidEntry(r) ? '' : '<button class="btn-ghost btn-xs" onclick="EntryTools.payLink(' + Number(r.id) + ')">Payment link</button>');
  }
  function nameFlag(r) { return looksLikeLink(r.film_name) ? ' <span class="tag et-warn">Link in name</span>' : ''; }
  return { dialog: dialog, edit: edit, payLink: payLink, rowButtons: rowButtons, nameFlag: nameFlag };
})();
