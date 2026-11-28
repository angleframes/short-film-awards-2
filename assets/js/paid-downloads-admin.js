/* Paid Downloads — admin (/admin/paid-downloads/)
   Admin session + public.is_admin() (same Supabase session as /admin.html).
   Documents & settings: RLS (is_admin). Orders / verification log / downloads: read-only here —
   only the `paid-downloads` edge function writes them after checking Cashfree.
   PDFs live in the PRIVATE bucket `paid-documents`; the page never builds a public file URL. */
(function () {
  'use strict';
  var SUPABASE_URL = 'https://flwlbraeyyrofkhxnvwt.supabase.co';
  var SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZsd2xicmFleXlyb2ZraHhudnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg4MDQzNDEsImV4cCI6MjEwNDM4MDM0MX0.0apM1gnHcYzTSLs0wTfi1fgaNCf0RKbeginWPXg5EbY';
  var FN = SUPABASE_URL + '/functions/v1/paid-downloads';
  var SITE = 'https://sharankrishnashortfilmawards.com';
  var BUCKET = 'paid-documents', MAX = 50 * 1024 * 1024;
  var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON);
  var app = document.getElementById('pdApp');
  var S = { docs: [], orders: [], settings: { default_price_inr: 50 }, filter: 'all', q: '', file: null, publish: true, lastLink: '' };

  /* ── utils ── */
  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function inr(n) { var v = Number(n) || 0; return '₹' + v.toLocaleString('en-IN', { maximumFractionDigits: 2 }); }
  function size(b) { b = Number(b) || 0; return b >= 1048576 ? (b / 1048576).toFixed(1) + ' MB' : Math.max(1, Math.round(b / 1024)) + ' KB'; }
  function when(t) { if (!t) return '—'; var d = new Date(t); return d.toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) + ', ' + d.toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' }); }
  function toast(m, t) { UI.toast(esc(m), t || 'info'); }
  function link(slug) { return SITE + '/download/' + slug; }
  function slugNew() { var b = crypto.getRandomValues(new Uint8Array(15)); return btoa(String.fromCharCode.apply(null, b)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, ''); }
  // readable link from the PDF title: "Aanjelikka Glokka Story" → aanjelikka-glokka-story
  function slugify(t) {
    var s = String(t || '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
      .replace(/&/g, ' and ').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '');
    return s.length >= 3 ? s : '';
  }
  function slugValid(s) { return /^[a-z0-9][a-z0-9-]{1,62}[a-z0-9]$/.test(s); }
  async function freeSlug(base, exceptId) {
    base = base || ('pdf-' + slugNew().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 8));
    for (var i = 1; i < 50; i++) {
      var cand = i === 1 ? base : (base.slice(0, 58) + '-' + i);
      var q = sb.from('pd_documents').select('id').eq('share_slug', cand);
      var r = await q;
      if (r.error) throw r.error;
      if (!(r.data || []).some(function (x) { return x.id !== exceptId; })) return cand;
    }
    return base.slice(0, 50) + '-' + slugNew().toLowerCase().replace(/[^a-z0-9]/g, '').slice(0, 6);
  }
  function priceOk(v) { v = Number(v); return Number.isInteger(v) && v >= 1 && v <= 100000; }
  function copy(text, btn) {
    var done = function () { if (!btn) return; var t = btn.textContent; btn.textContent = 'Copied'; setTimeout(function () { btn.textContent = t; }, 1500); };
    if (navigator.clipboard) navigator.clipboard.writeText(text).then(done, fb); else fb();
    function fb() { var i = document.createElement('textarea'); i.value = text; i.style.position = 'fixed'; i.style.opacity = '0'; document.body.appendChild(i); i.select(); try { document.execCommand('copy'); done(); } catch (e) {} i.remove(); }
  }
  function wa(title, url) { return 'https://wa.me/?text=' + encodeURIComponent(title + ' — ' + url); }
  function gate(html) { app.innerHTML = '<div class="pd-card pda-gate">' + html + '</div>'; }

  /* ── auth ── */
  function loginView(msg) {
    gate('<h1>Paid Downloads</h1><p class="pd-muted">' + esc(msg || 'Admin sign-in') + '</p>' +
      '<form id="pdLogin"><input class="pd-in" type="email" id="pdEm" autocomplete="username" placeholder="admin@email.com" aria-label="Email" required>' +
      '<input class="pd-in" type="password" id="pdPw" autocomplete="current-password" placeholder="Password" aria-label="Password" required>' +
      '<p class="pd-err" id="pdLe" hidden></p><button class="pd-btn primary full" type="submit">Sign in</button></form><a class="pd-link" href="/admin.html">Open the Admin Panel</a>');
    document.getElementById('pdLogin').onsubmit = async function (e) {
      e.preventDefault();
      var b = this.querySelector('button'), le = document.getElementById('pdLe'); b.disabled = true; le.hidden = true;
      var r = await sb.auth.signInWithPassword({ email: document.getElementById('pdEm').value.trim(), password: document.getElementById('pdPw').value });
      b.disabled = false;
      if (r.error) { le.textContent = 'Email or password is incorrect.'; le.hidden = false; return; }
      start();
    };
  }
  async function start() {
    gate('<p class="pd-muted">Loading…</p>');
    try {
      var s = await sb.auth.getSession();
      if (!s.data.session) return loginView();
      var a = await sb.rpc('is_admin');
      if (a.error) throw a.error;
      if (a.data !== true) { await sb.auth.signOut(); return loginView('This account doesn’t have admin access.'); }
      await refresh();
    } catch (e) { gate('<h1>Couldn’t load</h1><p class="pd-muted">' + esc(e.message || 'Network error') + '</p><button class="pd-btn primary" onclick="location.reload()">Retry</button>'); }
  }

  /* ── data ── */
  async function refresh() {
    var r = await Promise.all([
      sb.from('pd_documents').select('*').is('deleted_at', null).order('created_at', { ascending: false }),
      sb.from('pd_orders').select('order_id, document_id, amount_inr, customer_name, customer_email, customer_phone, status, cf_payment_id, payment_method, paid_at, created_at, download_count').order('created_at', { ascending: false }).limit(2000),
      sb.from('pd_settings').select('*').eq('id', 1).maybeSingle(),
      sb.from('pd_documents').select('id, title').not('deleted_at', 'is', null)
    ]);
    for (var i = 0; i < r.length; i++) if (r[i].error) throw r[i].error;
    S.docs = r[0].data || []; S.orders = r[1].data || []; if (r[2].data) S.settings = r[2].data;
    S.titles = {};
    S.docs.forEach(function (d) { S.titles[d.id] = d.title; });
    (r[3].data || []).forEach(function (d) { S.titles[d.id] = d.title + ' (deleted)'; });
    render();
  }

  function stats() {
    var paid = S.orders.filter(function (o) { return o.status === 'paid'; });
    return {
      docs: S.docs.length, paid: paid.length, revenue: paid.reduce(function (s, o) { return s + Number(o.amount_inr); }, 0),
      pending: S.orders.filter(function (o) { return o.status === 'pending' || o.status === 'created'; }).length,
      failed: S.orders.filter(function (o) { return o.status === 'failed' || o.status === 'expired'; }).length
    };
  }
  function docStats(id) {
    var p = S.orders.filter(function (o) { return o.document_id === id && o.status === 'paid'; });
    return { n: p.length, rev: p.reduce(function (s, o) { return s + Number(o.amount_inr); }, 0), dl: S.orders.filter(function (o) { return o.document_id === id; }).reduce(function (s, o) { return s + (o.download_count || 0); }, 0) };
  }

  /* ── render ── */
  function render() {
    var st = stats();
    app.innerHTML =
      '<div class="pda">' +
      '<div class="pda-head"><div><div class="pd-mini">Admin Panel</div><h1>Paid Downloads</h1></div>' +
      '<button class="pd-btn sm" id="pdaRefresh">Refresh</button></div>' +
      '<div class="pda-stats">' +
      stat('Total revenue', inr(st.revenue)) + stat('Successful purchases', st.paid) + stat('Documents', st.docs) + stat('Pending payments', st.pending) + stat('Failed / expired', st.failed) +
      '</div>' +
      '<div class="pda-grid">' +
      '<section class="pd-card pda-panel"><h2>Upload a PDF</h2><div class="pda-form" id="pdaUpload"></div>' +
      '<hr class="pd-sep"><h2 style="margin-bottom:10px">Default price</h2><p class="pd-muted" style="margin:0 0 12px;font-size:.82rem">Used for new uploads. Each document keeps its own price.</p>' +
      '<div class="pda-default"><label class="pd-field"><span>Default price (₹)</span><div class="pd-money"><input class="pd-in" id="pdaDef" type="number" inputmode="numeric" min="1" max="100000" step="1" value="' + esc(S.settings.default_price_inr) + '"></div></label>' +
      '<button class="pd-btn" id="pdaDefSave">Save</button></div></section>' +
      '<section><div class="pda-section-head" style="margin-top:0"><h2>Documents</h2><span class="pd-muted" style="font-size:.8rem">' + S.docs.length + ' total</span></div><div class="pda-docs" id="pdaDocs"></div></section>' +
      '</div>' +
      '<section class="pda-section"><div class="pda-section-head"><h2>Payment history</h2><div class="pd-row" style="flex-wrap:wrap">' +
      '<div class="pd-chips" id="pdaChips">' + ['all', 'paid', 'pending', 'failed'].map(function (k) { return '<button class="pd-chip" data-f="' + k + '" aria-pressed="' + (S.filter === k) + '">' + { all: 'All', paid: 'Paid', pending: 'Pending', failed: 'Failed' }[k] + '</button>'; }).join('') + '</div>' +
      '<input class="pd-in" id="pdaQ" placeholder="Search name, email, phone, order" value="' + esc(S.q) + '" style="min-height:34px;width:240px;font-size:13px">' +
      '<button class="pd-btn sm" id="pdaCsv">Export CSV</button></div></div>' +
      '<div class="pd-card pda-table-wrap" id="pdaPays"></div></section>' +
      '</div>';
    uploadForm(); docsList(); paysTable();
    document.getElementById('pdaRefresh').onclick = function () { refresh().catch(function (e) { toast(e.message, 'error'); }); };
    document.getElementById('pdaDefSave').onclick = saveDefault;
    document.querySelectorAll('#pdaChips .pd-chip').forEach(function (b) { b.onclick = function () { S.filter = b.dataset.f; document.querySelectorAll('#pdaChips .pd-chip').forEach(function (x) { x.setAttribute('aria-pressed', x === b); }); paysTable(); }; });
    document.getElementById('pdaQ').oninput = function () { S.q = this.value; paysTable(); };
    document.getElementById('pdaCsv').onclick = exportCsv;
  }
  function stat(label, v) { return '<div class="pd-card pda-stat"><div class="pd-mini">' + esc(label) + '</div><b>' + esc(v) + '</b></div>'; }

  function uploadForm() {
    var box = document.getElementById('pdaUpload');
    box.innerHTML =
      (S.lastLink ? '<div class="pda-new-link"><div class="pd-mini" style="color:#4ade80">Link ready</div><div class="pd-row"><input class="pd-in pd-mono" readonly value="' + esc(S.lastLink) + '"><button class="pd-btn sm primary" id="pdaCopyNew">Copy link</button></div>' +
        '<div class="pda-btns"><a class="pd-btn sm" target="_blank" rel="noopener" href="' + esc(wa(S.lastTitle, S.lastLink)) + '">Share on WhatsApp</a><a class="pd-btn sm" href="mailto:?subject=' + encodeURIComponent(S.lastTitle) + '&body=' + encodeURIComponent(S.lastLink) + '">Email</a><a class="pd-btn sm" target="_blank" rel="noopener" href="' + esc(S.lastLink) + '">Open</a></div></div>' : '') +
      '<label class="pd-drop" id="pdaDrop"><input type="file" id="pdaFile" accept="application/pdf,.pdf"><b id="pdaFileName">' + (S.file ? esc(S.file.name) : 'Choose a PDF') + '</b><small id="pdaFileInfo">' + (S.file ? esc(size(S.file.size)) : 'or drop it here · up to 50 MB') + '</small></label>' +
      '<label class="pd-field"><span>Title</span><input class="pd-in" id="pdaTitle" maxlength="160" placeholder="e.g. Official Event Guidelines"></label>' +
      '<label class="pd-field"><span>Link name</span><input class="pd-in pd-mono" id="pdaSlug" maxlength="64" placeholder="made from the title" spellcheck="false" autocapitalize="off"></label>' +
      '<p class="pd-muted" id="pdaSlugHint" style="margin:-6px 0 0;font-size:.76rem;word-break:break-all">' + esc(SITE + '/download/') + '<b style="color:#fff">…</b></p>' +
      '<label class="pd-field"><span>Short description</span><textarea class="pd-in" id="pdaDesc" maxlength="2000" placeholder="What’s inside this PDF?"></textarea></label>' +
      '<label class="pd-field"><span>Price (₹)</span><div class="pd-money"><input class="pd-in" id="pdaPrice" type="number" inputmode="numeric" min="1" max="100000" step="1" value="' + esc(S.settings.default_price_inr) + '"></div></label>' +
      '<div class="pd-switch-row"><div><b style="font-size:.88rem">Publish now</b><div class="pd-muted" style="font-size:.78rem">Off = saved as draft, link stays closed</div></div><button type="button" class="pd-switch" id="pdaPub" role="switch" aria-checked="' + S.publish + '" aria-label="Publish now"></button></div>' +
      '<div class="pda-progress" id="pdaProg" hidden><i></i></div><p class="pd-err" id="pdaErr" hidden></p>' +
      '<button class="pd-btn primary full" id="pdaGo">' + (S.publish ? 'Publish &amp; Generate Link' : 'Save Draft') + '</button>';
    var c = document.getElementById('pdaCopyNew'); if (c) c.onclick = function () { copy(S.lastLink, this); };
    var drop = document.getElementById('pdaDrop'), inp = document.getElementById('pdaFile');
    inp.onchange = function () { pick(inp.files[0]); };
    ['dragenter', 'dragover'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.add('over'); }); });
    ['dragleave', 'drop'].forEach(function (ev) { drop.addEventListener(ev, function (e) { e.preventDefault(); drop.classList.remove('over'); }); });
    drop.addEventListener('drop', function (e) { if (e.dataTransfer.files[0]) pick(e.dataTransfer.files[0]); });
    var pub = document.getElementById('pdaPub');
    pub.onclick = function () { S.publish = !S.publish; pub.setAttribute('aria-checked', S.publish); document.getElementById('pdaGo').innerHTML = S.publish ? 'Publish &amp; Generate Link' : 'Save Draft'; };
    var tIn = document.getElementById('pdaTitle'), sIn = document.getElementById('pdaSlug'), hint = document.getElementById('pdaSlugHint');
    var showHint = function () { hint.lastChild.textContent = sIn.value || slugify(tIn.value) || '…'; };
    tIn.oninput = function () { if (!sIn.dataset.touched) sIn.value = slugify(tIn.value); showHint(); };
    sIn.oninput = function () { sIn.dataset.touched = '1'; sIn.value = sIn.value.toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/-{2,}/g, '-'); showHint(); };
    document.getElementById('pdaGo').onclick = upload;
  }
  async function pick(f) {
    var err = document.getElementById('pdaErr'); err.hidden = true;
    if (!f) return;
    var head = new Uint8Array(await f.slice(0, 5).arrayBuffer());
    if (String.fromCharCode.apply(null, head) !== '%PDF-') { err.textContent = 'That file is not a PDF.'; err.hidden = false; return; }
    if (f.size > MAX) { err.textContent = 'PDF is larger than 50 MB.'; err.hidden = false; return; }
    S.file = f;
    document.getElementById('pdaFileName').textContent = f.name;
    document.getElementById('pdaFileInfo').textContent = size(f.size) + ' · ready';
    var t = document.getElementById('pdaTitle'); if (!t.value) { t.value = f.name.replace(/\.pdf$/i, '').replace(/[_-]+/g, ' ').trim().slice(0, 160); t.oninput(); }
  }
  async function upload() {
    var err = document.getElementById('pdaErr'), go = document.getElementById('pdaGo'), prog = document.getElementById('pdaProg');
    var title = document.getElementById('pdaTitle').value.trim(), desc = document.getElementById('pdaDesc').value.trim(), price = document.getElementById('pdaPrice').value;
    var want = document.getElementById('pdaSlug').value.replace(/^-+|-+$/g, '');
    var bad = !S.file ? 'Choose a PDF first.' : !title ? 'Enter a title.' : !priceOk(price) ? 'Price must be a whole number from ₹1 to ₹1,00,000.' :
      (want && !slugValid(want)) ? 'Link name: 3–64 letters, numbers or hyphens.' : '';
    if (bad) { err.textContent = bad; err.hidden = false; return; }
    err.hidden = true; go.disabled = true; go.innerHTML = '<span class="pd-spin"></span>Uploading…'; prog.hidden = false; prog.firstChild.style.width = '35%';
    var path = 'docs/' + crypto.randomUUID() + '.pdf';
    try {
      var slug = await freeSlug(want || slugify(title));
      var up = await sb.storage.from(BUCKET).upload(path, S.file, { contentType: 'application/pdf', upsert: false, cacheControl: '3600' });
      if (up.error) throw up.error;
      prog.firstChild.style.width = '80%';
      var ins = await sb.from('pd_documents').insert({ title: title, description: desc, price_inr: Number(price), storage_path: path, file_name: S.file.name.slice(0, 200), file_size: S.file.size, is_published: S.publish, share_slug: slug }).select('share_slug, title').single();
      if (ins.error) { await sb.storage.from(BUCKET).remove([path]); throw ins.error; }
      prog.firstChild.style.width = '100%';
      S.lastLink = link(ins.data.share_slug); S.lastTitle = ins.data.title; S.file = null;
      toast(S.publish ? 'Published. Link is ready to share.' : 'Saved as draft.', 'success');
      await refresh();
    } catch (e) {
      err.textContent = 'Upload failed: ' + (e.message || e); err.hidden = false; go.disabled = false; go.innerHTML = S.publish ? 'Publish &amp; Generate Link' : 'Save Draft'; prog.hidden = true;
    }
  }

  function docsList() {
    var box = document.getElementById('pdaDocs');
    if (!S.docs.length) { box.innerHTML = '<div class="pd-card pda-empty">No documents yet. Upload a PDF to create the first share link.</div>'; return; }
    box.innerHTML = S.docs.map(function (d) {
      var ds = docStats(d.id);
      return '<article class="pd-card pda-doc" data-id="' + esc(d.id) + '">' +
        '<div class="pda-doc-top"><div><h3>' + esc(d.title) + '</h3><p>' + esc(inr(d.price_inr)) + ' · PDF ' + esc(size(d.file_size)) + ' · added ' + esc(when(d.created_at)) + '</p></div>' +
        '<span class="pd-pill ' + (d.is_published ? 'on' : '') + '">' + (d.is_published ? 'Published' : 'Unpublished') + '</span></div>' +
        '<div class="pda-nums"><div><span class="pd-mini">Purchases</span><b>' + ds.n + '</b></div><div><span class="pd-mini">Revenue</span><b>' + esc(inr(ds.rev)) + '</b></div><div><span class="pd-mini">Downloads</span><b>' + ds.dl + '</b></div></div>' +
        '<div class="pd-row"><input class="pd-in pd-mono" readonly value="' + esc(link(d.share_slug)) + '" aria-label="Share link"><button class="pd-btn sm" data-a="copy">Copy link</button></div>' +
        '<div class="pda-btns">' +
        '<button class="pd-btn sm" data-a="edit">Edit</button>' +
        '<button class="pd-btn sm" data-a="pub">' + (d.is_published ? 'Unpublish' : 'Publish') + '</button>' +
        '<a class="pd-btn sm" target="_blank" rel="noopener" href="' + esc(wa(d.title, link(d.share_slug))) + '">WhatsApp</a>' +
        '<a class="pd-btn sm" target="_blank" rel="noopener" href="' + esc(link(d.share_slug)) + '">Open</a>' +
        '<button class="pd-btn sm danger" data-a="del">Delete</button></div></article>';
    }).join('');
    box.querySelectorAll('.pda-doc').forEach(function (el) {
      var d = S.docs.find(function (x) { return x.id === el.dataset.id; });
      el.querySelectorAll('button[data-a]').forEach(function (b) {
        b.onclick = function () {
          ({ copy: function () { copy(link(d.share_slug), b); }, edit: function () { editDoc(d); }, pub: function () { togglePub(d, b); },
            rotate: function () { rotate(d); }, del: function () { del(d); } })[b.dataset.a]();
        };
      });
    });
  }

  function editDoc(d) {
    var ov = document.createElement('div'); ov.className = 'pd-ov';
    var pub = d.is_published;
    ov.innerHTML = '<div class="pd-card pd-modal" role="dialog" aria-modal="true" aria-label="Edit document"><h2>Edit document</h2><div class="pda-form">' +
      '<label class="pd-field"><span>Title</span><input class="pd-in" id="peT" maxlength="160" value="' + esc(d.title) + '"></label>' +
      '<label class="pd-field"><span>Short description</span><textarea class="pd-in" id="peD" maxlength="2000">' + esc(d.description) + '</textarea></label>' +
      '<label class="pd-field"><span>Link name</span><input class="pd-in pd-mono" id="peL" maxlength="64" value="' + esc(d.share_slug) + '" spellcheck="false" autocapitalize="off"></label>' +
      '<p class="pd-muted" style="margin:-6px 0 0;font-size:.76rem">Changing the link name stops the old link. Buyers who already paid keep their purchase links.</p>' +
      '<label class="pd-field"><span>Price (₹)</span><div class="pd-money"><input class="pd-in" id="peP" type="number" inputmode="numeric" min="1" max="100000" step="1" value="' + esc(d.price_inr) + '"></div></label>' +
      '<p class="pd-muted" style="margin:-4px 0 0;font-size:.78rem">A new price applies to new checkouts only. Completed purchases keep the amount paid.</p>' +
      '<div class="pd-switch-row"><b style="font-size:.88rem">Published</b><button type="button" class="pd-switch" id="peS" role="switch" aria-checked="' + pub + '" aria-label="Published"></button></div>' +
      '<p class="pd-err" id="peE" hidden></p></div>' +
      '<div class="pda-btns"><button class="pd-btn" id="peC">Cancel</button><button class="pd-btn primary" id="peOk">Save changes</button></div></div>';
    document.body.appendChild(ov);
    var close = function () { ov.remove(); document.removeEventListener('keydown', key); };
    var key = function (e) { if (e.key === 'Escape') close(); };
    document.addEventListener('keydown', key);
    ov.onclick = function (e) { if (e.target === ov) close(); };
    ov.querySelector('#peC').onclick = close;
    var sw = ov.querySelector('#peS'); sw.onclick = function () { pub = !pub; sw.setAttribute('aria-checked', pub); };
    ov.querySelector('#peOk').onclick = async function () {
      var t = ov.querySelector('#peT').value.trim(), p = ov.querySelector('#peP').value, e = ov.querySelector('#peE');
      if (!t) { e.textContent = 'Enter a title.'; e.hidden = false; return; }
      if (!priceOk(p)) { e.textContent = 'Price must be a whole number from ₹1 to ₹1,00,000.'; e.hidden = false; return; }
      var L = ov.querySelector('#peL').value.trim().toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '');
      var keep = L === d.share_slug.toLowerCase() ? d.share_slug : L;
      if (keep !== d.share_slug && !slugValid(keep)) { e.textContent = 'Link name: 3–64 letters, numbers or hyphens.'; e.hidden = false; return; }
      this.disabled = true;
      if (keep !== d.share_slug) {
        var taken = await sb.from('pd_documents').select('id').eq('share_slug', keep);
        if ((taken.data || []).some(function (x) { return x.id !== d.id; })) { this.disabled = false; e.textContent = 'Another document already uses this link name.'; e.hidden = false; return; }
      }
      var r = await sb.from('pd_documents').update({ title: t, description: ov.querySelector('#peD').value.trim(), price_inr: Number(p), is_published: pub, share_slug: keep }).eq('id', d.id);
      if (r.error) { this.disabled = false; e.textContent = r.error.message; e.hidden = false; return; }
      close(); toast('Saved.', 'success'); refresh();
    };
    ov.querySelector('#peT').focus();
  }
  async function togglePub(d, b) {
    b.disabled = true;
    var r = await sb.from('pd_documents').update({ is_published: !d.is_published }).eq('id', d.id);
    if (r.error) { b.disabled = false; return toast(r.error.message, 'error'); }
    toast(d.is_published ? 'Unpublished — the link now shows “not available”.' : 'Published — the link is live.', 'success'); refresh();
  }
  async function rotate(d) {
    var ok = await UI.confirm('The current link will stop working immediately and a new link will be created. People who already paid keep their own purchase links.', { title: 'Create a new link?', okText: 'Create new link' });
    if (!ok) return;
    var r = await sb.from('pd_documents').update({ share_slug: slugNew() }).eq('id', d.id);
    if (r.error) return toast(r.error.message, 'error');
    toast('New link created. Copy it from the document card.', 'success'); refresh();
  }
  async function del(d) {
    var ds = docStats(d.id);
    var msg = 'This removes “' + esc(d.title) + '” and its PDF file permanently. The share link stops working.' +
      (ds.n ? '<br><br><b>' + ds.n + ' buyer(s) will no longer be able to download it.</b> Payment records are kept.' : '');
    if (!(await UI.confirm(msg, { title: 'Delete document?', okText: 'Delete', danger: true }))) return;
    var rm = await sb.storage.from(BUCKET).remove([d.storage_path]);
    if (rm.error) return toast('Could not delete the file: ' + rm.error.message, 'error');
    var hasOrders = S.orders.some(function (o) { return o.document_id === d.id; });
    var r = hasOrders
      ? await sb.from('pd_documents').update({ deleted_at: new Date().toISOString(), is_published: false }).eq('id', d.id)
      : await sb.from('pd_documents').delete().eq('id', d.id);
    if (r.error) return toast(r.error.message, 'error');
    toast('Document deleted.', 'success'); refresh();
  }
  async function saveDefault() {
    var v = document.getElementById('pdaDef').value;
    if (!priceOk(v)) return toast('Default price must be a whole number from ₹1 to ₹1,00,000.', 'error');
    var r = await sb.from('pd_settings').update({ default_price_inr: Number(v) }).eq('id', 1);
    if (r.error) return toast(r.error.message, 'error');
    S.settings.default_price_inr = Number(v); toast('Default price saved: ' + inr(v), 'success');
    var p = document.getElementById('pdaPrice'); if (p) p.value = v;
  }

  function filtered() {
    var q = S.q.trim().toLowerCase();
    return S.orders.filter(function (o) {
      var f = S.filter === 'all' || (S.filter === 'paid' && o.status === 'paid') || (S.filter === 'pending' && (o.status === 'pending' || o.status === 'created')) || (S.filter === 'failed' && (o.status === 'failed' || o.status === 'expired'));
      return f && (!q || [o.customer_name, o.customer_email, o.customer_phone, o.order_id, o.cf_payment_id, S.titles[o.document_id]].join(' ').toLowerCase().indexOf(q) >= 0);
    });
  }
  function paysTable() {
    var rows = filtered(), box = document.getElementById('pdaPays');
    if (!rows.length) { box.innerHTML = '<div class="pda-empty">No payments ' + (S.filter === 'all' && !S.q ? 'yet' : 'match this filter') + '.</div>'; return; }
    var label = { paid: 'Paid', pending: 'Pending', created: 'Not paid', failed: 'Failed', expired: 'Expired' };
    box.innerHTML = '<table class="pda-table"><thead><tr><th>Customer</th><th>Phone</th><th>Document</th><th>Amount</th><th>Transaction</th><th>Status</th><th>Date</th><th></th></tr></thead><tbody>' +
      rows.map(function (o) {
        return '<tr><td><b>' + esc(o.customer_name) + '</b><small>' + esc(o.customer_email) + '</small></td><td>' + esc(o.customer_phone) + '</td>' +
          '<td>' + esc(S.titles[o.document_id] || '—') + '</td><td>' + esc(inr(o.amount_inr)) + '</td>' +
          '<td><span class="pd-mono">' + esc(o.cf_payment_id || '—') + '</span><small class="pd-mono">' + esc(o.order_id) + '</small></td>' +
          '<td><span class="pd-pill ' + esc(o.status) + '">' + esc(label[o.status] || o.status) + '</span>' + (o.status === 'paid' ? '<small>' + (o.download_count || 0) + ' download(s)</small>' : '') + '</td>' +
          '<td>' + esc(when(o.paid_at || o.created_at)) + '</td>' +
          '<td>' + (o.status !== 'paid' ? '<button class="pd-btn sm" data-re="' + esc(o.order_id) + '">Re-check</button>' : '') + '</td></tr>';
      }).join('') + '</tbody></table>';
    box.querySelectorAll('[data-re]').forEach(function (b) { b.onclick = function () { recheck(b.dataset.re, b); }; });
  }
  async function recheck(orderId, b) {
    b.disabled = true; b.innerHTML = '<span class="pd-spin"></span>';
    try {
      var s = await sb.auth.getSession();
      var r = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON, Authorization: 'Bearer ' + s.data.session.access_token }, body: JSON.stringify({ action: 'recheck', orderId: orderId }) });
      var j = await r.json();
      if (!r.ok) throw new Error(j.error || 'Re-check failed');
      toast('Cashfree says: ' + j.status, j.status === 'paid' ? 'success' : 'info'); await refresh();
    } catch (e) { toast(e.message, 'error'); b.disabled = false; b.textContent = 'Re-check'; }
  }
  function exportCsv() {
    var cell = function (v) { v = String(v == null ? '' : v); if (/^[=+\-@]/.test(v)) v = "'" + v; return '"' + v.replace(/"/g, '""') + '"'; };
    var lines = [['Customer', 'Email', 'Phone', 'Document', 'Amount (INR)', 'Transaction ID', 'Order ID', 'Status', 'Paid / created', 'Downloads']]
      .concat(filtered().map(function (o) { return [o.customer_name, o.customer_email, o.customer_phone, S.titles[o.document_id] || '', o.amount_inr, o.cf_payment_id || '', o.order_id, o.status, o.paid_at || o.created_at, o.download_count || 0]; }));
    var blob = new Blob(['﻿' + lines.map(function (r) { return r.map(cell).join(','); }).join('\r\n')], { type: 'text/csv;charset=utf-8' });
    var a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = 'paid-downloads-' + new Date().toISOString().slice(0, 10) + '.csv'; a.click();
    setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
  }

  sb.auth.onAuthStateChange(function (ev) { if (ev === 'SIGNED_OUT') loginView(); });
  start();
})();
