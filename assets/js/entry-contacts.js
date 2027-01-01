/* Admin → Entries → WhatsApp contacts: every applicant's number as one contact file (.vcf) for the phone.
   WhatsApp has no way for a website to create a group, so the names start with "SSFA" to be found together there. */
window.EntryContacts = (function () {
  'use strict';
  var h = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };

  // First usable number in what the applicant typed, as +<country><number>; '' when it has to be checked by hand.
  function number(raw) {
    var parts = String(raw || '').split(/[,\/;|&]|\bor\b/i);
    for (var i = 0; i < parts.length; i++) {
      var plus = /^\s*\+/.test(parts[i]), d = parts[i].replace(/\D/g, '');
      if (/^00/.test(d)) { d = d.slice(2); plus = true; }
      if (/^0[6-9]\d{9}$/.test(d)) d = d.slice(1);
      if (/^[6-9]\d{9}$/.test(d) && !plus) return '+91' + d;
      if (/^91/.test(d)) { if (/^91[6-9]\d{9}$/.test(d)) return '+' + d; continue; }
      if (plus && /^[1-9]\d{9,14}$/.test(d)) return '+' + d;
    }
    return '';
  }

  function collect(all) {
    var seen = {}, ok = [], bad = [], same = 0;
    _allEntries.filter(function (r) { return !r.archived && (all || isPaidEntry(r)); })
      .slice().sort(function (a, b) { return a.id - b.id; }).forEach(function (r) {
        var n = number(r.phone);
        if (!n) return bad.push(r);
        if (seen[n]) { same++; return; }
        seen[n] = 1; ok.push({ name: 'SSFA ' + (String(r.applicant_name || '').replace(/\s+/g, ' ').trim() || 'Applicant'), film: String(r.film_name || '').trim(), phone: n });
      });
    return { ok: ok, bad: bad, same: same };
  }

  var v = function (s) { return String(s).replace(/\\/g, '\\\\').replace(/\r?\n/g, ' ').replace(/([,;])/g, '\\$1'); };
  function vcf(list) {
    return list.map(function (c) {
      return ['BEGIN:VCARD', 'VERSION:3.0', 'N:;' + v(c.name) + ';;;', 'FN:' + v(c.name), 'TEL;TYPE=CELL:' + c.phone, 'NOTE:' + v('Film: ' + c.film), 'END:VCARD'].join('\r\n');
    }).join('\r\n') + '\r\n';
  }

  function open() {
    if (!_allEntries.length) return toast('Entries are still loading. Try again in a moment.', 'err');
    var all = false, set;
    var ov = EntryTools.dialog('WhatsApp contacts', 'Applicants’ numbers as one contact file', '<div class="et-days et-two" role="group" aria-label="Which applicants" style="margin-bottom:16px"><button type="button" data-all="0" aria-pressed="true">Paid entries</button><button type="button" data-all="1" aria-pressed="false">All entries</button></div><div data-out></div>', '', true);
    function draw() {
      set = collect(all);
      ov.querySelectorAll('[data-all]').forEach(function (b) { b.setAttribute('aria-pressed', String((b.dataset.all === '1') === all)); });
      ov.querySelector('[data-out]').innerHTML = '<p class="et-note">' + set.ok.length + ' contacts ready.' + (set.same ? ' ' + set.same + ' repeated numbers were left out.' : '') + '</p>' +
        (set.bad.length ? '<p class="et-g">Check these numbers (' + set.bad.length + ')</p><p class="et-tip" style="margin:0 0 14px;overflow-wrap:anywhere">' + set.bad.map(function (r) { return h(r.applicant_name || 'Applicant') + ': ' + h(r.phone || 'no number'); }).join('<br>') + '</p>' : '') +
        '<div class="et-acts" style="grid-template-columns:repeat(2,minmax(0,1fr))"><button type="button" class="btn btn-sm" data-dl>Download file</button><button type="button" class="btn-ghost btn-sm" data-cp>Copy numbers</button></div>' +
        '<p class="et-g">Make the group</p><ol class="et-tip" style="margin:0;padding-left:18px"><li>Open the file on the phone that has WhatsApp and save all the contacts.</li><li>In WhatsApp choose New group and search SSFA.</li><li>Tick the names and create the group.</li></ol>';
      ov.querySelectorAll('[data-dl],[data-cp]').forEach(function (b) { b.disabled = !set.ok.length; });
      ov.querySelector('[data-dl]').onclick = function () {
        var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([vcf(set.ok)], { type: 'text/vcard;charset=utf-8' }));
        a.download = 'ssfa-contacts-' + new Date().toISOString().slice(0, 10) + '.vcf'; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
      };
      ov.querySelector('[data-cp]').onclick = function () {
        navigator.clipboard.writeText(set.ok.map(function (c) { return c.phone; }).join('\n')).then(function () { toast('Numbers copied', 'ok'); }, function () { toast('Could not copy.', 'err'); });
      };
    }
    ov.querySelectorAll('[data-all]').forEach(function (b) { b.onclick = function () { all = b.dataset.all === '1'; draw(); }; });
    draw();
  }
  return { open: open, number: number, collect: collect, vcf: vcf };
})();
