/* Admin → Sponsor Payments: one row per payment request (public.sponsor_payments, admin-only).
   The link opens /sponsor/#<token>. Only the `sponsor-pay` function can record a payment. */
window.SponsorPay = (function () {
  'use strict';
  const FN = 'https://flwlbraeyyrofkhxnvwt.supabase.co/functions/v1/sponsor-pay';
  const SITE = 'https://sharankrishnashortfilmawards.com';
  let sb = null, rows = [], editing = null, saving = false;
  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const inr = n => '₹' + Number(n || 0).toLocaleString('en-IN');
  const date = v => new Date(v).toLocaleString('en-IN', { timeZone: 'Asia/Kolkata', day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });
  const root = () => document.getElementById('sponsorPayAdmin');
  const link = r => SITE + '/sponsor/#' + r.token;
  const status = r => r.paid_at ? 'Paid' : r.is_active ? 'Waiting' : 'Stopped';
  const message = r => `Hello ${r.contact_name || r.company_name},\n\nThank you for supporting the Sharankrishna Short Film Awards.\n\nYou can pay the sponsorship amount of ${inr(r.amount_inr)} for ${r.company_name} securely here:\n${link(r)}\n\nSharankrishna Short Film Awards`;
  // [column, label, attributes, wide]
  const FIELDS = [
    ['company_name', 'Company name', 'maxlength="160"'], ['amount_inr', 'Amount (₹)', 'inputmode="numeric" maxlength="12" placeholder="e.g. 50,000"'],
    ['contact_name', 'Contact person', 'maxlength="120"'], ['phone', 'Mobile number', 'type="tel" inputmode="tel" maxlength="20"'],
    ['email', 'Email (optional)', 'type="email" maxlength="160"'], ['gstin', 'GSTIN (optional)', 'maxlength="15" style="text-transform:uppercase"'],
    ['purpose', 'Sponsorship for (optional)', 'maxlength="200" placeholder="e.g. Co-powered by sponsor"'], ['address', 'Company address (optional)', 'maxlength="400"']
  ];

  async function load() {
    if (!sb || !root()) return;
    const { data, error } = await sb.from('sponsor_payments').select('*').order('created_at', { ascending: false });
    if (error) { root().innerHTML = `<div class="card"><p class="muted-note">Sponsor payments are not set up yet (${esc(error.message)}).</p></div>`; return; }
    rows = data || [];
    if (!document.getElementById('spyForm')) draw();
    list();
  }

  function draw() {
    const locked = editing && editing.cf_order_id;
    root().innerHTML = `<div class="card" id="spyForm">
        <div class="card-head"><div class="sksfa-card-head-left"><div><h2>${editing ? 'Edit ' + esc(editing.company_name) : 'New payment link'}</h2><p class="sksfa-card-sub">${locked ? 'The sponsor has already opened this payment, so the amount cannot change.' : 'The sponsor sees the company name and pays exactly this amount.'}</p></div></div></div>
        <div class="grid2">${FIELDS.map(([k, l, a]) => `<div><label for="spy_${k}">${l}</label><input id="spy_${k}" autocomplete="off" ${a}${k === 'amount_inr' && locked ? ' disabled' : ''}></div>`).join('')}</div>
        <button class="btn" type="button" id="spySave">${editing ? 'Save changes' : 'Create payment link'}</button>
        ${editing ? '<button class="btn-ghost" type="button" id="spyCancel">Cancel</button>' : ''}
      </div>
      <div class="card"><div class="card-head"><div class="sksfa-card-head-left"><div><h2>Payments</h2><p class="sksfa-card-sub" id="spyTotals"></p></div></div>
        <button class="btn-ghost btn-sm" type="button" id="spyRefresh">↻ Refresh</button></div><div class="mg-list" id="spyList"></div></div>`;
    if (editing) FIELDS.forEach(([k]) => { document.getElementById('spy_' + k).value = k === 'amount_inr' ? Number(editing[k]).toLocaleString('en-IN') : editing[k] || ''; });
    document.getElementById('spySave').onclick = save;
    document.getElementById('spyRefresh').onclick = load;
    if (editing) document.getElementById('spyCancel').onclick = () => { editing = null; draw(); list(); };
    document.getElementById('spyList').onclick = e => { const b = e.target.closest('[data-act]'); if (b) act(b, rows.find(r => r.id === b.closest('[data-id]').dataset.id)); };
  }

  function list() {
    const sum = f => rows.filter(f).reduce((t, r) => t + r.amount_inr, 0);
    document.getElementById('spyTotals').textContent = `${inr(sum(r => r.paid_at))} received · ${inr(sum(r => !r.paid_at && r.is_active))} waiting`;
    document.getElementById('spyList').innerHTML = rows.length ? rows.map(r => {
      const st = status(r), b = (a, t) => `<button type="button" class="btn-ghost btn-xs" data-act="${a}">${t}</button>`;
      return `<div class="mg-row rc-row" data-id="${esc(r.id)}"><span class="mg-info"><b>${esc(r.company_name)} · ${inr(r.amount_inr)}</b>
        <small>${[r.contact_name, r.phone, r.purpose].filter(Boolean).map(esc).join(' · ')}</small>
        <small>${r.paid_at ? `Paid ${esc(date(r.paid_at))} · Order <span class="rc-mono">${esc(r.cf_order_id)}</span>` : `Created ${esc(date(r.created_at))}${r.cf_order_id ? ' · Opened the payment' : ''}`}</small></span>
        <span class="mg-actions"><span class="tag ${st === 'Paid' ? 'paid' : 'pending'}">${st}</span>
        ${st === 'Waiting' ? b('copy', 'Copy link') + `<a class="btn-ghost btn-xs" style="text-decoration:none" target="_blank" rel="noopener" href="https://wa.me/91${esc(r.phone)}?text=${encodeURIComponent(message(r))}">WhatsApp</a>` : ''}
        ${!r.paid_at && r.cf_order_id ? b('check', 'Check payment') : ''}${st === 'Paid' ? b('receipt', 'Download receipt') + b('copy', 'Copy receipt link') : b('edit', 'Edit')}
        ${st === 'Waiting' ? b('stop', 'Stop link') : st === 'Stopped' ? b('start', 'Turn on') : ''}${r.cf_order_id ? '' : b('del', 'Delete')}</span></div>`;
    }).join('') : '<p class="muted-note">No sponsor payments yet.</p>';
  }

  async function save() {
    if (saving) return;
    const v = {}; FIELDS.forEach(([k]) => { v[k] = document.getElementById('spy_' + k).value.trim(); });
    const amount = /^[\d,\s₹]+(\.0+)?$/.test(v.amount_inr) ? Number(v.amount_inr.replace(/\.0+$/, '').replace(/\D/g, '')) : 0;
    v.phone = v.phone.replace(/\D/g, '').replace(/^(?:0091|91|0)(?=\d{10}$)/, ''); v.gstin = v.gstin.toUpperCase().replace(/\s/g, '');
    const bad = v.company_name.length < 2 ? ['company_name', 'Enter the company name.'] : !(amount >= 1 && amount <= 10000000) ? ['amount_inr', 'Enter the amount in whole rupees, up to ₹1,00,00,000.'] :
      !/^[6-9]\d{9}$/.test(v.phone) ? ['phone', 'Enter a 10-digit Indian mobile number. Cashfree needs it for the payment.'] :
      v.email && !/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(v.email) ? ['email', 'Check the email address.'] : v.gstin && !/^[0-9A-Z]{15}$/.test(v.gstin) ? ['gstin', 'A GSTIN has 15 letters and numbers.'] : null;
    if (bad) { document.getElementById('spy_' + bad[0]).focus(); return toast(bad[1], 'err'); }
    v.amount_inr = amount;
    saving = true; const btn = document.getElementById('spySave'), was = editing; btn.disabled = true;
    try {
      const q = was ? sb.from('sponsor_payments').update(v).eq('id', was.id) : sb.from('sponsor_payments').insert(v);
      const { data, error } = await q.select('*');
      if (error) throw error;
      if (!data || !data.length) throw new Error('Nothing was saved. Please sign in again.');
      editing = null; draw(); await load();
      toast(was ? 'Changes saved' : 'Payment link created. Copy it from the list below.', 'ok');
    } catch (e) { btn.disabled = false; toast('Could not save: ' + e.message, 'err'); }
    finally { saving = false; }
  }

  async function act(b, r) {
    if (!r) return;
    const a = b.dataset.act;
    if (a === 'copy') return navigator.clipboard.writeText(link(r)).then(() => toast('Link copied', 'ok'), () => toast('Could not copy. Link: ' + link(r), 'err'));
    if (a === 'edit') { editing = r; draw(); list(); return document.getElementById('spyForm').scrollIntoView({ block: 'center', behavior: 'smooth' }); }
    if (a === 'stop' && !await UI.confirm(`${r.company_name} will not be able to pay with this link.`, { title: 'Stop this link?', danger: true })) return;
    if (a === 'del' && !await UI.confirm(`The payment request for ${r.company_name} will be deleted.`, { title: 'Delete payment request?', danger: true })) return;
    b.disabled = true;
    if (a === 'receipt') return SKReceipt.download(SKReceipt.fromSponsor(r)).catch(e => toast(e.message, 'err')).finally(() => { b.disabled = false; });
    try {
      if (a === 'check') {
        const { data: { session } } = await sb.auth.getSession();
        const res = await fetch(FN, { method: 'POST', headers: { 'Content-Type': 'application/json', apikey: SUPABASE_ANON, Authorization: 'Bearer ' + (session ? session.access_token : '') }, body: JSON.stringify({ action: 'recheck', id: r.id }) });
        const j = await res.json().catch(() => ({}));
        if (!res.ok || !j.ok) throw new Error(j.message || 'Could not check the payment.');
        toast(j.paid ? 'Payment received' : 'Not paid yet', j.paid ? 'ok' : 'err');
      } else {
        const t = sb.from('sponsor_payments');
        const { data, error } = await (a === 'del' ? t.delete() : t.update({ is_active: a === 'start' })).eq('id', r.id).select('id');
        if (error) throw error;
        if (!data || !data.length) throw new Error('Nothing was changed. Please sign in again.');
        if (editing && editing.id === r.id) { editing = null; draw(); }
        toast(a === 'del' ? 'Deleted' : a === 'stop' ? 'Link stopped' : 'Link is on again', 'ok');
      }
      await load();
    } catch (e) { b.disabled = false; toast(e.message, 'err'); }
  }
  return { init(c) { sb = c; }, load };
})();
