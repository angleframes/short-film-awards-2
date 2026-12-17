/* Jury shortlist page — /jury-review/#<token>
   Token → RPC jury_shortlist (server checks hash, expiry, revoked) → shortlisted films only.
   Videos load only when the juror presses Watch (YouTube no-cookie embed / Google Drive preview).
   "I've watched this" ticks are stored on the juror's own device only. */
(function () {
  'use strict';
  var SUPABASE_URL = 'https://flwlbraeyyrofkhxnvwt.supabase.co';
  var SUPABASE_ANON = 'eyJhbGciOiJIUzI1NiIsInR5cCI6IkpXVCJ9.eyJpc3MiOiJzdXBhYmFzZSIsInJlZiI6ImZsd2xicmFleXlyb2ZraHhudnd0Iiwicm9sZSI6ImFub24iLCJpYXQiOjE3ODg4MDQzNDEsImV4cCI6MjEwNDM4MDM0MX0.0apM1gnHcYzTSLs0wTfi1fgaNCf0RKbeginWPXg5EbY';
  var sb = window.supabase.createClient(SUPABASE_URL, SUPABASE_ANON, { auth: { persistSession: false, autoRefreshToken: false } });
  var app = document.getElementById('jrApp');
  var token = (location.hash || '').replace(/^#/, '').trim();
  var films = [], filter = 'all', seenKey = 'sk_jury_seen_' + token.slice(-8);
  var seen = {}; try { seen = JSON.parse(localStorage.getItem(seenKey) || '{}') || {}; } catch (e) {}

  function esc(s) { return String(s == null ? '' : s).replace(/[&<>"']/g, function (c) { return { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]; }); }
  function fail(title, msg) { app.innerHTML = '<div class="jr-err"><h1>' + esc(title) + '</h1><p class="jr-muted">' + esc(msg) + '</p></div>'; }

  function driveId(url) {
    var m = String(url || '').match(/drive\.google\.com\/(?:file\/d\/|open\?id=|uc\?(?:[^#]*&)?id=)([A-Za-z0-9_-]{20,})/);
    return m ? m[1] : null;
  }
  function source(link) {
    var yt = window.SKYouTube ? SKYouTube.id(link) : null;
    if (yt) return { kind: 'YouTube', embed: 'https://www.youtube-nocookie.com/embed/' + yt + '?autoplay=1&rel=0&modestbranding=1', thumb: SKYouTube.thumb(yt), open: 'https://youtu.be/' + yt };
    var d = driveId(link);
    if (d) return { kind: 'Google Drive', embed: 'https://drive.google.com/file/d/' + d + '/preview', thumb: null, open: 'https://drive.google.com/file/d/' + d + '/view' };
    var ok = /^https?:\/\//i.test(String(link || '').trim());
    return { kind: 'Link', embed: null, thumb: null, open: ok ? String(link).trim() : null };
  }
  function track(c) { return /campus/i.test(c || '') ? 'Campus' : 'General'; }

  var CREDITS = [['Director', 'director'], ['Producer', 'producer'], ['Writer', 'writer'], ['Cinematography', 'cinematographer'], ['Editor', 'editor'], ['Music', 'music'], ['Actor', 'actor'], ['Actress', 'actress'], ['Child artist', 'child_artist']];

  function card(f, i) {
    var s = source(f.link), isSeen = !!seen[f.ref];
    var thumb = s.thumb ? '<img loading="lazy" alt="" src="' + esc(s.thumb) + '">' : '<div class="dr"></div>';
    var cr = CREDITS.filter(function (c) { return f[c[1]] && String(f[c[1]]).trim(); })
      .map(function (c) { return '<dt>' + c[0] + '</dt><dd>' + esc(f[c[1]]) + '</dd>'; }).join('');
    return '<article class="jr-card' + (isSeen ? ' seen' : '') + '">' +
      '<button type="button" class="jr-thumb" data-play="' + i + '" aria-label="Watch ' + esc(f.film) + '">' + thumb +
        '<span class="pl"><i>▶</i></span><span class="src">' + esc(s.kind) + '</span></button>' +
      '<div class="jr-body"><div class="jr-meta"><span>' + esc(f.ref) + '</span><span>' + track(f.category) + '</span>' + (f.duration ? '<span>' + esc(f.duration) + '</span>' : '') + '</div>' +
      '<h2 class="jr-title">' + esc(f.film || 'Untitled') + '</h2>' + (cr ? '<dl class="jr-credits">' + cr + '</dl>' : '') +
      '<div class="jr-foot"><label class="jr-seen"><input type="checkbox" data-seen="' + esc(f.ref) + '"' + (isSeen ? ' checked' : '') + '> I\'ve watched this</label>' +
      '<button type="button" class="jr-watch" data-play="' + i + '">Watch</button></div></div></article>';
  }

  function draw() {
    var list = films.map(function (f, i) { return [f, i]; }).filter(function (p) {
      return filter === 'all' || (filter === 'todo' ? !seen[p[0].ref] : track(p[0].category) === filter);
    });
    var n = films.filter(function (f) { return seen[f.ref]; }).length;
    var hasCampus = films.some(function (f) { return track(f.category) === 'Campus'; });
    var chips = [['all', 'All films (' + films.length + ')'], ['todo', 'Not watched yet']];
    if (hasCampus) chips.push(['General', 'General'], ['Campus', 'Campus']);
    document.getElementById('jrBar').innerHTML = chips.map(function (c) {
      return '<button type="button" class="jr-chip' + (filter === c[0] ? ' on' : '') + '" data-f="' + c[0] + '">' + esc(c[1]) + '</button>';
    }).join('') + '<span class="jr-prog">' + n + ' of ' + films.length + ' watched</span>';
    document.getElementById('jrGrid').innerHTML = list.length ? list.map(function (p) { return card(p[0], p[1]); }).join('')
      : '<p class="jr-empty">' + (filter === 'todo' ? 'You have watched every film. Thank you!' : 'No films here.') + '</p>';
  }

  function play(i) {
    var f = films[i], s = source(f.link);
    document.getElementById('jrPTitle').textContent = f.film || 'Untitled';
    document.getElementById('jrPMeta').textContent = [f.ref, track(f.category), f.duration, f.director ? 'Dir. ' + f.director : ''].filter(Boolean).join(' · ');
    var open = document.getElementById('jrPOpen');
    if (s.open) { open.href = s.open; open.hidden = false; } else open.hidden = true;
    document.getElementById('jrFrame').innerHTML = s.embed
      ? '<iframe src="' + esc(s.embed) + '" allow="autoplay; encrypted-media; picture-in-picture; fullscreen" allowfullscreen referrerpolicy="strict-origin-when-cross-origin"></iframe>'
      : '<p class="jr-nolink">This film can\'t be played here.' + (s.open ? ' Use “Open original”.' : ' The entrant\'s link is not valid — please tell the festival team.') + '</p>';
    document.getElementById('jrPlayer').hidden = false; document.body.classList.add('jr-lock');
    if (!seen[f.ref]) { seen[f.ref] = Date.now(); save(); draw(); }
  }
  function closePlayer() { document.getElementById('jrFrame').innerHTML = ''; document.getElementById('jrPlayer').hidden = true; document.body.classList.remove('jr-lock'); }
  function save() { try { localStorage.setItem(seenKey, JSON.stringify(seen)); } catch (e) {} }

  document.addEventListener('click', function (e) {
    var p = e.target.closest('[data-play]'); if (p) return play(Number(p.dataset.play));
    var c = e.target.closest('[data-f]'); if (c) { filter = c.dataset.f; draw(); }
  });
  document.addEventListener('change', function (e) {
    var s = e.target.closest('[data-seen]'); if (!s) return;
    if (s.checked) seen[s.dataset.seen] = Date.now(); else delete seen[s.dataset.seen];
    save(); draw();
  });
  document.getElementById('jrPClose').onclick = closePlayer;
  document.addEventListener('keydown', function (e) { if (e.key === 'Escape') closePlayer(); });

  async function init() {
    if (!token) return fail('Link incomplete', 'Please open the full link the festival team sent you.');
    var r = await sb.rpc('jury_shortlist', { p_token: token });
    if (r.error) return fail('Could not load', 'Please try again in a moment.');
    var d = r.data || {};
    if (!d.ok) {
      var m = { link_revoked: ['Link turned off', 'This link is no longer active. Please contact the festival team.'],
                link_expired: ['Link expired', 'This link has expired. Please ask the festival team for a new one.'] }[d.error]
              || ['Link not valid', 'Please check that you opened the full link the festival team sent you.'];
      return fail(m[0], m[1]);
    }
    films = d.films || [];
    app.innerHTML = '<p class="jr-hello">Welcome, ' + esc(d.label) + '</p><h1 class="jr-h1">Shortlisted films</h1>' +
      '<p class="jr-intro">These are the films shortlisted by our screening committee for your final review. Press Watch to play a film here, or open it at its original source.' +
      (d.expires_at ? ' This link is valid until ' + esc(new Date(d.expires_at).toLocaleDateString('en-IN', { day: 'numeric', month: 'long', year: 'numeric' })) + '.' : '') + '</p>' +
      '<div class="jr-bar" id="jrBar"></div><div class="jr-grid" id="jrGrid"></div>' +
      '<p class="jr-note">Confidential — please do not share this link or the films.</p>';
    if (!films.length) { document.getElementById('jrGrid').outerHTML = '<p class="jr-empty">The shortlist is being prepared. Please check back soon.</p>'; document.getElementById('jrBar').remove(); return; }
    draw();
  }
  window.addEventListener('hashchange', function () { location.reload(); });
  init();
})();
