/* Admin → Entries → Excel / PDF: tick the columns, then download the entries that are in the list now.
   The ticked columns are remembered in this browser, separately for each format. */
window.EntryExport = (function () {
  'use strict';
  var h = function (s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); };
  var yes = function (f) { return function (r) { return window.Screening && Screening[f](r.id) ? 'Yes' : 'No'; }; };
  // key, label, group, width in the PDF (mm), value for the PDF, value for Excel (default: the stored value)
  var FIELDS = [
    ['id', 'Entry no.', 'Applicant', 14],
    ['created_at', 'Date', 'Applicant', 18, function (r) { return fmtDate(r.created_at); }],
    ['applicant_name', 'Applicant', 'Applicant', 28],
    ['email', 'Email', 'Applicant', 36],
    ['phone', 'Phone', 'Applicant', 23],
    ['city', 'City', 'Applicant', 20],
    ['film_name', 'Film', 'Film', 30],
    ['category', 'Track', 'Film', 15],
    ['film_link', 'Film link', 'Film', 34, function (r) { return isUrl(r.film_link) ? r.film_link : ''; }],
    ['duration', 'Duration', 'Film', 16],
    ['watched', 'Watched', 'Film', 15, yes('isWatched'), yes('isWatched')],
    ['shortlisted', 'Shortlisted', 'Film', 18, yes('isShortlisted'), yes('isShortlisted')],
    ['director', 'Director', 'Cast and crew', 22],
    ['producer', 'Producer', 'Cast and crew', 22],
    ['writer', 'Writer', 'Cast and crew', 22],
    ['cinematographer', 'Cinematographer', 'Cast and crew', 24],
    ['editor', 'Editor', 'Cast and crew', 20],
    ['music_director', 'Music director', 'Cast and crew', 22],
    ['actor', 'Actor', 'Cast and crew', 22],
    ['actress', 'Actress', 'Cast and crew', 22],
    ['child_artist', 'Child artist', 'Cast and crew', 20],
    ['payment_status', 'Payment', 'Payment', 16, function (r) { return safe(r.payment_status).toUpperCase(); }],
    ['amount', 'Amount', 'Payment', 16, function (r) { return r.amount == null ? '' : 'Rs ' + r.amount; }], // the PDF font has no rupee sign
    ['currency', 'Currency', 'Payment', 16],
    ['paid_at', 'Paid at', 'Payment', 24, function (r) { return r.paid_at ? fmtDateTime(r.paid_at) : ''; }],
    ['payment_method', 'Payment method', 'Payment', 24],
    ['cashfree_order_id', 'Order ID', 'Payment', 34],
    ['cashfree_payment_id', 'Payment ID', 'Payment', 24],
    ['payment_verified_at', 'Verified at', 'Payment', 24, function (r) { return r.payment_verified_at ? fmtDateTime(r.payment_verified_at) : ''; }],
    ['source', 'Source', 'Payment', 18],
    ['link_id', 'Submission link', 'Payment', 24]
  ].map(function (f) { return { key: f[0], label: f[1], group: f[2], w: f[3], show: f[4] || function (r) { return safe(r[f[0]]); }, raw: f[5] || function (r) { return safe(r[f[0]]); } }; });
  var START = {
    pdf: ['created_at', 'applicant_name', 'email', 'phone', 'film_name', 'category', 'film_link', 'director', 'payment_status', 'amount'],
    csv: FIELDS.map(function (f) { return f.key; })
  };
  var PAPER = [['a4', 297], ['a3', 420], ['a2', 594], ['a1', 841]], MARGIN = 14;

  /* ───────── Excel (CSV) ───────── */
  function csv(entries, cols) {
    var cell = function (v) {
      if (/^[=+\-@\t\r]/.test(v)) v = "'" + v;   // stop Excel/Sheets treating submitted text as a formula
      return /[",\r\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
    };
    return '\ufeff' + [cols.map(function (c) { return cell(c.label); }).join(',')].concat(entries.map(function (r) { // the mark makes Excel read Malayalam correctly
      return cols.map(function (c) { return cell(c.raw(r)); }).join(',');
    })).join('\r\n');
  }

  /* ───────── PDF ───────── */
  // The smallest page that holds the columns; they are then widened to fill it.
  function layout(cols) {
    var need = cols.reduce(function (n, c) { return n + c.w; }, 0);
    var paper = PAPER.find(function (p) { return p[1] - 2 * MARGIN >= need; }) || PAPER[PAPER.length - 1];
    var k = (paper[1] - 2 * MARGIN) / need;
    return { paper: paper[0], widths: cols.map(function (c) { return c.w * k; }) };
  }

  // Draws text, wrapped to w mm, with the browser's own fonts. Returns a PNG and its size in mm.
  function textPicture(text, w, rgb) {
    var K = 12, size = 2.3 * K, line = 3.1 * K;   // K = pixels per mm
    var c = document.createElement('canvas'), x = c.getContext('2d'), lines = [];
    var font = size + 'px "Helvetica Neue", Arial, "Noto Sans Malayalam", "Malayalam Sangam MN", "Nirmala UI", sans-serif';
    x.font = font;
    var fits = function (t) { return x.measureText(t).width <= w * K; };
    text.split('\n').forEach(function (part) {
      var cur = '';
      part.split(/\s+/).filter(Boolean).forEach(function (word) {
        if (cur && fits(cur + ' ' + word)) { cur += ' ' + word; return; }
        if (cur) lines.push(cur);
        while (!fits(word)) {   // one word wider than the column
          var ch = Array.from(new Intl.Segmenter().segment(word), function (g) { return g.segment; }), n = ch.length;
          while (n > 1 && !fits(ch.slice(0, n).join(''))) n--;
          if (n === ch.length) break;
          lines.push(ch.slice(0, n).join('')); word = ch.slice(n).join('');
        }
        cur = word;
      });
      if (cur) lines.push(cur);
    });
    c.width = Math.ceil(w * K); c.height = Math.ceil(lines.length * line) || 1;
    x.font = font; x.fillStyle = 'rgb(' + rgb + ')'; x.textBaseline = 'middle';
    lines.forEach(function (t, i) { x.fillText(t, 0, (i + 0.5) * line); });
    return { src: c.toDataURL('image/png'), w: w, h: c.height / K };
  }

  function pdf(entries, cols, title) {
    var L = layout(cols), doc = new window.jspdf.jsPDF({ orientation: 'landscape', unit: 'mm', format: L.paper });
    var pageW = doc.internal.pageSize.getWidth(), pageH = doc.internal.pageSize.getHeight();
    doc.setFillColor(8, 8, 8); doc.rect(0, 0, pageW, 24, 'F');
    doc.setTextColor(240, 240, 240); doc.setFontSize(11); doc.setFont('helvetica', 'bold');
    doc.text('SHARANKRISHNA SHORT FILM AWARDS', MARGIN, 10);
    doc.setTextColor(160, 160, 160); doc.setFontSize(8); doc.setFont('helvetica', 'normal');
    doc.text(title + '  ·  Generated ' + new Date().toLocaleDateString('en-IN', { day: '2-digit', month: 'long', year: 'numeric' }) + '  ·  Total: ' + entries.length, MARGIN, 17);

    doc.autoTable({
      startY: 28, margin: { left: MARGIN, right: MARGIN }, rowPageBreak: 'avoid',
      head: [cols.map(function (c) { return c.label; })],
      body: entries.map(function (r) { return cols.map(function (c) { return c.show(r) || '—'; }); }),
      styles: { fontSize: 6.5, cellPadding: 2.5, overflow: 'linebreak', valign: 'middle', textColor: [220, 220, 230], lineColor: [35, 35, 45], lineWidth: 0.15 },
      headStyles: { fillColor: [20, 20, 26], textColor: [200, 200, 210], fontStyle: 'bold', fontSize: 6.5 },
      alternateRowStyles: { fillColor: [15, 15, 22] },
      bodyStyles: { fillColor: [10, 10, 16] },
      columnStyles: Object.fromEntries(L.widths.map(function (w, i) { return [i, { cellWidth: w }]; })),
      didParseCell: function (d) {
        // The PDF font has Latin letters only: other scripts (Malayalam etc.) are drawn as a picture by the browser.
        var text = d.section === 'body' ? String(d.cell.raw) : '';
        if (!/[^\u0000-\u00ff\u2013-\u2022\u2026]/.test(text)) return;
        d.cell.pic = textPicture(text, L.widths[d.column.index] - 5, '220,220,230');
        d.cell.text = []; d.cell.styles.minCellHeight = d.cell.pic.h + 5;
      },
      didDrawCell: function (d) {
        var r = entries[d.row.index];   // none for the rest of a row split over two pages (index -1)
        if (d.section !== 'body' || !r) return;
        var c = d.cell, pic = c.pic, key = cols[d.column.index].key;
        if (pic) doc.addImage(pic.src, 'PNG', c.x + 2.5, c.y + (c.height - pic.h) / 2, pic.w, pic.h, undefined, 'FAST');
        var url = key === 'film_link' && isUrl(r.film_link) ? r.film_link : key === 'email' && /@/.test(r.email || '') ? 'mailto:' + r.email : '';
        if (url) doc.link(c.x, c.y, c.width, c.height, { url: url });
      },
      didDrawPage: function () {
        doc.setFontSize(6.5); doc.setTextColor(100, 100, 120);
        doc.text('Page ' + doc.internal.getCurrentPageInfo().pageNumber, pageW - MARGIN, pageH - 5, { align: 'right' });
      }
    });
    return doc;
  }

  /* ───────── dialog ───────── */
  function saved(format) {
    try { var a = JSON.parse(localStorage.getItem('ssfa.export.' + format)); if (Array.isArray(a) && a.length) return a; } catch (e) {}
    return START[format];
  }
  var CSS = '.ex-list{display:grid;grid-template-columns:repeat(3,minmax(0,1fr));gap:2px 14px}@media(max-width:560px){.ex-list{grid-template-columns:repeat(2,minmax(0,1fr))}}' +
    'body.sksfa-admin .ex-list label{display:flex;flex-direction:row;align-items:center;gap:10px;min-height:38px;margin:0;font-size:.84rem;letter-spacing:0;text-transform:none;font-weight:500;color:#e6e6ea;cursor:pointer;min-width:0}.ex-list input{flex:none;margin:0}' +
    '.ex-set{display:flex;flex-wrap:wrap;gap:8px;margin:14px 0 0}';

  function open(format) {
    var entries = _filtered.slice();
    if (!entries.length) return toast('No entries to export.', 'err');
    if (!document.getElementById('exCss')) { var s = document.createElement('style'); s.id = 'exCss'; s.textContent = CSS; document.head.appendChild(s); }
    var groups = FIELDS.map(function (f) { return f.group; }).filter(function (g, i, a) { return a.indexOf(g) === i; });
    var ov = EntryTools.dialog('Download entries', entries.length + (entries.length === 1 ? ' entry' : ' entries') + ' in the list now',
      '<div class="et-days et-two" role="group" aria-label="File type"><button type="button" data-f="csv">Excel</button><button type="button" data-f="pdf">PDF</button></div>' +
      '<div class="ex-set"><button type="button" class="btn-ghost btn-sm" data-set="all">Tick all</button><button type="button" class="btn-ghost btn-sm" data-set="none">Clear all</button></div>' +
      groups.map(function (g) {
        return '<div class="et-g">' + h(g) + '</div><div class="ex-list" role="group" aria-label="' + h(g) + '">' + FIELDS.filter(function (f) { return f.group === g; }).map(function (f) {
          return '<label><input type="checkbox" value="' + f.key + '"><span>' + h(f.label) + '</span></label>';
        }).join('') + '</div>';
      }).join(''),
      '<p class="et-tip" style="margin:0;flex:1 1 180px" data-n aria-live="polite"></p><button type="button" class="btn btn-sm" data-go>Download</button>');
    var boxes = Array.from(ov.querySelectorAll('.ex-list input')), go = ov.querySelector('[data-go]');
    var picked = function () { return FIELDS.filter(function (f, i) { return boxes[i].checked; }); };
    function count() {
      var c = picked(), p = c.length && format === 'pdf' ? layout(c).paper : 'a4';
      ov.querySelector('[data-n]').textContent = !c.length ? 'Tick at least one column.' : c.length + (c.length === 1 ? ' column' : ' columns') + (p === 'a4' ? '' : '. Page size ' + p.toUpperCase() + ' to fit them.');
      go.disabled = !c.length;
    }
    function pick(f) {
      format = f; var on = saved(f);
      FIELDS.forEach(function (x, i) { boxes[i].checked = on.indexOf(x.key) >= 0; });
      ov.querySelectorAll('[data-f]').forEach(function (b) { b.setAttribute('aria-pressed', String(b.dataset.f === f)); });
      count();
    }
    ov.querySelectorAll('[data-f]').forEach(function (b) { b.onclick = function () { pick(b.dataset.f); }; });
    ov.querySelectorAll('[data-set]').forEach(function (b) { b.onclick = function () { boxes.forEach(function (x) { x.checked = b.dataset.set === 'all'; }); count(); }; });
    boxes.forEach(function (x) { x.onchange = count; });
    go.onclick = function () {
      var cols = picked(), name = 'film_entries_' + new Date().toISOString().slice(0, 10);
      if (format === 'pdf' && !window.jspdf) return toast('PDF library not loaded yet. Try again in a moment.', 'err');
      try { localStorage.setItem('ssfa.export.' + format, JSON.stringify(cols.map(function (c) { return c.key; }))); } catch (e) {}
      go.disabled = true; go.textContent = 'Preparing…';
      setTimeout(function () {
        try {
          if (format === 'pdf') pdf(entries, cols, 'Film Entries').save(name + '.pdf');
          else {
            var a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([csv(entries, cols)], { type: 'text/csv;charset=utf-8' }));
            a.download = name + '.csv'; a.click(); setTimeout(function () { URL.revokeObjectURL(a.href); }, 4000);
          }
          ov.close();
        } catch (e) { toast('Could not make the file: ' + e.message, 'err'); go.disabled = false; go.textContent = 'Download'; }
      }, 60);
    };
    pick(format);
  }
  return { open: open, csv: csv, pdf: pdf, fields: FIELDS };
})();
