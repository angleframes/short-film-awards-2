/* Festival Resources — shared markup for the data-driven sections (Guidelines, Updates, Jury).
   Used twice with identical output:
   • tools/build-pages.mjs pre-renders it into the static pages, so search engines see real content;
   • assets/js/resources.js re-renders it in the browser from live data (config.js / Supabase).
   Plain functions, no DOM access — safe to load in Node. */
(function (root) {
  'use strict';

  const esc = s => String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const tidy = t => String(t || '').replace(/\s+/g, ' ').trim();
  const pad = n => String(n).padStart(2, '0');

  // numbered guideline cards (titles/texts come from config.js GUIDELINES_ITEMS or the homepage rules — trusted site copy)
  function guidelinesHtml(items) {
    return (items || []).map((g, i) => `<li class="rs-card rs-guide">
        <span class="rs-guide-num" aria-hidden="true">${pad(i + 1)}</span>
        <h3 class="rs-card-title"><span class="rs-sr">${i + 1}. </span>${g.title}</h3>
        <p class="rs-card-text">${g.text}</p></li>`).join('');
  }

  // Admin → Updates stores an Instagram post as an update whose text is: post link, poster image URL, then an optional
  // description, one per line. Posts without a poster are not shown yet.
  const POSTERS = 'https://flwlbraeyyrofkhxnvwt.supabase.co/storage/v1/object/public/gallery/';
  function instagramPost(u) {
    const [link, image = '', ...rest] = String(u.text || '').trim().split('\n').map(x => x.trim());
    const m = /^https:\/\/www\.instagram\.com\/(?:p|reel|tv)\/[\w-]{5,40}\/$/.test(link);
    return m ? { link, image: image.startsWith(POSTERS) ? image : '', title: u.title || 'Instagram post', text: rest.join('\n').trim() } : null;
  }
  function instagramHtml(list) {
    const posts = (list || []).map(instagramPost).filter(p => p && p.image).slice(0, 9);
    if (!posts.length) return '';
    const [a, ...more] = posts, open = p => `href="${esc(p.link)}" target="_blank" rel="noopener noreferrer"`;
    return `<a class="rs-ig-lead" ${open(a)}><img src="${esc(a.image)}" alt="" loading="lazy" decoding="async">
        <span class="rs-ig-copy"><strong>${esc(a.title)}</strong>${a.text ? `<span class="rs-ig-text">${esc(a.text)}</span>` : ''}<span class="rs-ig-btn">View on Instagram</span></span></a>` +
      (more.length ? `<div class="rs-ig-row">${more.map(p => `<a class="rs-ig-card" ${open(p)}><img src="${esc(p.image)}" alt="" loading="lazy" decoding="async"><span>${esc(p.title)}</span></a>`).join('')}</div>` : '');
  }

  // updates: [{ date, title, text }] — same badge rules as the former homepage feed
  function updatesHtml(list) {
    list = (list || []).filter(u => !instagramPost(u)); // Instagram posts get their own block below the updates
    if (!list || !list.length) return '<div class="rs-note"><p>No festival updates yet. New announcements will appear here soon.</p></div>';
    const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    return list.map(u => {
      const d = tidy(u.date), parsed = new Date(d);
      const date = d && !isNaN(parsed) && /\d{4}/.test(d)
        ? `<span class="rs-upd-day">${parsed.getDate()}</span><span class="rs-upd-month">${MONTHS[parsed.getMonth()]} ${parsed.getFullYear()}</span>`
        : `<span class="rs-upd-label">${esc(d || '—')}</span>`;
      const all = ((u.title || '') + ' ' + (u.text || '')).toLowerCase();
      const badge = /important|urgent|deadline|last.?day/.test(all) ? 'Important' : /open|new|launch|announcing|coming|release|reveal|first/.test(all) ? 'New' : 'Info';
      return `<article class="rs-card rs-update">
          <div class="rs-upd-date">${date}</div>
          <div class="rs-upd-body"><span class="rs-upd-badge is-${badge.toLowerCase()}">${badge}</span>
            <h3 class="rs-card-title">${esc(u.title)}</h3><p class="rs-card-text">${esc(u.text)}</p></div>
        </article>`;
    }).join('');
  }

  // jury members as published in Admin → Jury (RLS returns visible members only)
  function jurorHtml(m) {
    const photo = m.photo_url || m.src || '', name = tidy(m.name), role = tidy(m.designation || m.role), bio = tidy(m.bio);
    const open = m.id != null ? ` data-jury-id="${esc(m.id)}" tabindex="0" role="button" aria-haspopup="dialog" aria-label="View profile: ${esc(name)}"` : '';
    return `<article class="rs-card rs-juror${open ? ' is-clickable' : ''}"${open}>
        <div class="rs-juror-photo">${photo ? `<img src="${esc(photo)}" alt="${esc(name)}, jury member — Sharankrishna Short Film Awards${m.edition_year ? ' ' + esc(m.edition_year) : ''}" width="96" height="96" loading="lazy" decoding="async">` : '<span aria-hidden="true"></span>'}</div>
        <h3 class="rs-card-title">${esc(name)}</h3>${role ? `<p class="rs-juror-role">${esc(role)}</p>` : ''}${bio ? `<p class="rs-card-text rs-juror-bio">${esc(bio)}</p>` : ''}${open ? '<span class="rs-view-profile" aria-hidden="true">View Profile &rarr;</span>' : ''}
      </article>`;
  }
  // current jury (incl. earlier members re-appointed via current_edition) + an archive grouped by each member's own edition
  function juryHtml(members, note, edition) {
    const real = (members || []).filter(m => m && tidy(m.name) && !/to be announced/i.test(m.name));
    const byOrder = (a, b) => (a.display_order || 0) - (b.display_order || 0);
    const isCur = m => (m.jury_type || 'current') === 'current' || (edition && Number(m.current_edition) === Number(edition));
    const current = real.filter(isCur).sort(byOrder);
    const previous = real.filter(m => m.jury_type === 'previous');
    let html = `<section class="rs-group" aria-labelledby="rsJuryCurrent"><h2 class="rs-group-title" id="rsJuryCurrent">${edition ? esc(edition) + ' Edition Jury' : 'Current Edition'}</h2>`;
    html += current.length ? `<div class="rs-grid rs-jury">${current.map(jurorHtml).join('')}</div>`
      : `<div class="rs-note"><p>${note}</p><a class="rs-link" href="/#section-jury">View the Jury section <span aria-hidden="true">&rarr;</span></a></div>`;
    html += '</section>';
    const years = [...new Set(previous.map(m => m.edition_year || ''))].sort((a, b) => (b || 0) - (a || 0));
    years.forEach(y => {
      const list = previous.filter(m => (m.edition_year || '') === y).sort(byOrder);
      html += `<section class="rs-group" aria-labelledby="rsJury${y || 'Earlier'}"><h2 class="rs-group-title" id="rsJury${y || 'Earlier'}">${y ? esc(y) + ' Edition Jury' : 'Previous Jury'}</h2>
        <div class="rs-grid rs-jury">${list.map(jurorHtml).join('')}</div></section>`;
    });
    return html;
  }

  root.SKResources = { esc, guidelinesHtml, updatesHtml, instagramHtml, juryHtml };
})(typeof window !== 'undefined' ? window : globalThis);
