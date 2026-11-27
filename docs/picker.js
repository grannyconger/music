'use strict';
/* The main link (coachw.club/music/): choose a person, enter their passcode, remember them.
   Also the return address for Spotify login, which it forwards to the person's page.
   ?switch always shows the list; ?missing=<path> explains a broken link (from 404.html). */
(async () => {
  const $ = s => document.querySelector(s);
  const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  const q = new URLSearchParams(location.search);
  const pageOf = id => Lock.BASE + encodeURIComponent(id) + '/';
  const say = html => { const m = $('#pickerMsg'); m.innerHTML = html; m.hidden = false; };

  // 1. Back from Spotify's login page: hand the result to the page that started it.
  if (q.has('code') || q.has('error')) {
    let ret = null; try { ret = (JSON.parse(sessionStorage.getItem('lh-spotify-auth')) || {}).ret; } catch (e) { /* storage unavailable */ }
    if (ret && ret.startsWith(Lock.BASE) && ret !== Lock.BASE) { location.replace(ret + location.search); return; }
    history.replaceState(null, '', Lock.BASE);
    say('The Spotify login came back, but we couldn\'t tell which page it was for. Open your page and press Save again.');
  }
  if (q.has('missing')) { say(`We couldn't find that page (${esc(q.get('missing'))}). Choose your name below.`); history.replaceState(null, '', Lock.BASE); }

  const bad = Lock.supported();
  if (bad) { $('#roster').innerHTML = ''; say(esc(bad)); return; }

  let list;
  try { list = ((await Lock.people()).people || []).filter(p => p && p.id && p.name); }
  catch (e) {
    $('#roster').innerHTML = `<li><p class="lock-err" style="padding:24px 0">${esc(e.message)}</p><button class="btn" type="button" onclick="location.reload()">Try again</button></li>`;
    return;
  }
  const live = list.filter(p => p.status === 'live');

  // 2. Someone was here before: go straight to their page, if their saved passcode still works.
  const last = Lock.last();
  if (!q.has('switch') && last) {
    const p = live.find(x => x.id === last);
    if (!p) Lock.clearLast();
    else {
      try { if (await Lock.validKey(p.id)) { location.replace(pageOf(p.id)); return; } }
      catch (e) { /* offline or missing: fall through to the list */ }
    }
  }
  if (q.has('switch')) history.replaceState(null, '', Lock.BASE);

  // 3. The list.
  if (!list.length) { $('#roster').innerHTML = '<li><p style="padding:24px 0">Nobody here yet.</p></li>'; return; }
  $('#roster').innerHTML = list.map(p => p.status === 'live'
    ? `<li data-id="${esc(p.id)}"><button class="roster-name" type="button" aria-expanded="false" aria-controls="lock-${esc(p.id)}"><span class="roster-n">${esc(p.name)}</span><span class="roster-go">Open</span></button><div class="roster-lock" id="lock-${esc(p.id)}" hidden></div></li>`
    : `<li class="soon"><span class="roster-name" aria-disabled="true"><span class="roster-n">${esc(p.name)}</span><span class="roster-go">Coming soon</span></span></li>`).join('');

  const go = p => { Lock.setLast(p.id); location.href = pageOf(p.id); };
  document.querySelectorAll('.roster li[data-id]').forEach(li => {
    const p = live.find(x => x.id === li.dataset.id), btn = li.querySelector('button'), box = li.querySelector('.roster-lock');
    btn.onclick = async () => {
      const open = btn.getAttribute('aria-expanded') === 'true';
      document.querySelectorAll('.roster-name[aria-expanded="true"]').forEach(b => { b.setAttribute('aria-expanded', 'false'); b.nextElementSibling.hidden = true; });
      if (open) return;
      btn.setAttribute('aria-expanded', 'true'); box.hidden = false;
      try { if (await Lock.validKey(p.id)) return go(p); }
      catch (e) { box.innerHTML = `<p class="lock-err">${esc(e.message)}</p>`; return; }
      Lock.prompt(box, p, () => go(p));
    };
  });
  if (list.length === 1 && live.length === 1) document.querySelector('.roster-name').click();
})();
