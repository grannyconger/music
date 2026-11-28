'use strict';
/* Lock: passcode unlock, remembered person and encrypted data for the music site.
   Shared by the picker (index.html) and each person's page (<id>/index.html).

   Files written by scripts/pack.py:
     data/<id>/key.json    { v, iter, salt, check: { iv, ct } }  (small: checks a passcode without the big download)
     data/<id>/bundle.bin  "LHB1" | iv(12) | AES-256-GCM( gzip( JSON ) )
   Key = PBKDF2-SHA256(passcode trimmed + lowercased, salt, iter). The derived key (never the passcode)
   is remembered in localStorage as music:key:<id>; music:last is the last person opened on this device. */
// Always use https on the real site: GitHub Pages also answers on plain http, but passcodes and Spotify's
// login (which only accepts the https return address) need https. Local testing (127.0.0.1, localhost) is left alone.
if (location.protocol === 'http:' && !/^(127\.0\.0\.1|localhost|\[::1\])$/.test(location.hostname)) location.replace('https:' + location.href.slice(5));
const Lock = (() => {
  const script = document.currentScript;
  const BASE = new URL('./', script ? script.src : location.href).pathname; // site root, e.g. /music/ (or / locally)
  const MAGIC = 'LHB1';
  const b64 = { to: u8 => btoa(String.fromCharCode(...u8)), from: s => Uint8Array.from(atob(s), c => c.charCodeAt(0)) };
  const ls = {
    get(k) { try { return localStorage.getItem(k); } catch (e) { return null; } },
    set(k, v) { try { localStorage.setItem(k, v); return true; } catch (e) { return false; } },
    del(k) { try { localStorage.removeItem(k); } catch (e) { /* storage unavailable */ } },
  };
  const storageOK = (() => { try { localStorage.setItem('music:t', '1'); localStorage.removeItem('music:t'); return true; } catch (e) { return false; } })();
  const memKeys = {}; // keys for this visit only, when storage is blocked

  function supported() {
    if (!window.isSecureContext || !window.crypto || !crypto.subtle) return 'This page needs a secure (https) connection to unlock. Open it at https://coachw.club/music/.';
    if (typeof DecompressionStream === 'undefined') return 'This browser is too old to open the page. Update to a current Safari (iOS 16.4 or newer), Chrome, Edge or Firefox.';
    return '';
  }

  class LockError extends Error { constructor(code, msg) { super(msg); this.code = code; } }

  async function fetchOK(url, what) {
    let r;
    try { r = await fetch(url, { cache: 'no-cache' }); }
    catch (e) { throw new LockError('network', `Couldn't reach the site to load ${what}. Check your connection and try again.`); }
    if (r.status === 404) throw new LockError('missing', `We couldn't find ${what}.`);
    if (!r.ok) throw new LockError('network', `The site didn't answer (error ${r.status}). Try again in a minute.`);
    return r;
  }

  let peopleCache = null;
  async function people() {
    if (!peopleCache) peopleCache = fetchOK(BASE + 'people.json?t=' + Date.now(), 'the list of people').then(r => r.json()).catch(e => { peopleCache = null; throw e; });
    return peopleCache;
  }
  const keyInfo = {};
  async function info(id) {
    if (!keyInfo[id]) keyInfo[id] = fetchOK(`${BASE}data/${encodeURIComponent(id)}/key.json?t=${Date.now()}`, 'this person\'s page').then(r => r.json()).catch(e => { delete keyInfo[id]; throw e; });
    return keyInfo[id];
  }

  async function derive(id, pass) {
    const k = await info(id);
    const base = await crypto.subtle.importKey('raw', new TextEncoder().encode(String(pass).trim().toLowerCase()), 'PBKDF2', false, ['deriveKey']);
    return crypto.subtle.deriveKey({ name: 'PBKDF2', hash: 'SHA-256', salt: b64.from(k.salt), iterations: k.iter }, base, { name: 'AES-GCM', length: 256 }, true, ['decrypt']);
  }
  async function checks(id, key) {
    const k = await info(id);
    try { await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.from(k.check.iv) }, key, b64.from(k.check.ct)); return true; }
    catch (e) { return false; }
  }

  async function remember(id, key) {
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key));
    memKeys[id] = key;
    ls.set('music:key:' + id, b64.to(raw));
    ls.set('music:last', id);
  }
  async function savedKey(id) {
    if (memKeys[id]) return memKeys[id];
    const s = ls.get('music:key:' + id); if (!s) return null;
    try { return await crypto.subtle.importKey('raw', b64.from(s), { name: 'AES-GCM' }, true, ['decrypt']); }
    catch (e) { ls.del('music:key:' + id); return null; }
  }
  /** A remembered key that still opens this person's data (null if none, or if it went stale after a passcode change). */
  async function validKey(id) {
    const key = await savedKey(id); if (!key) return null;
    if (await checks(id, key)) return key;
    forget(id, true); return null;
  }
  function forget(id, keepLast) {
    delete memKeys[id]; ls.del('music:key:' + id);
    if (!keepLast && ls.get('music:last') === id) ls.del('music:last');
  }

  /** Try a passcode: resolves to the key, or null when it doesn't match. */
  async function unlock(id, pass) {
    const key = await derive(id, pass);
    if (!(await checks(id, key))) return null;
    await remember(id, key); return key;
  }

  /** Download, decrypt and unpack a person's data. onProgress(fraction or null) while downloading. */
  async function open(id, key, onProgress) {
    const r = await fetchOK(`${BASE}data/${encodeURIComponent(id)}/bundle.bin?v=${(await info(id)).build || ''}`, 'this person\'s listening data');
    const total = +r.headers.get('content-length') || 0;
    let buf;
    if (r.body && r.body.getReader && onProgress) {
      const reader = r.body.getReader(), parts = []; let got = 0;
      try {
        for (;;) { const { done, value } = await reader.read(); if (done) break; parts.push(value); got += value.length; onProgress(total ? Math.min(1, got / total) : null); }
      } catch (e) { throw new LockError('network', 'The download stopped partway. Check your connection and try again.'); }
      buf = new Uint8Array(got); let o = 0; for (const p of parts) { buf.set(p, o); o += p.length; }
    } else buf = new Uint8Array(await r.arrayBuffer());
    if (String.fromCharCode(...buf.subarray(0, 4)) !== MAGIC) throw new LockError('format', 'This page\'s data is in a format this version can\'t read. Reload the page to get the latest version.');
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(4, 16) }, key, buf.subarray(16)); }
    catch (e) { forget(id, true); throw new LockError('key', 'The saved passcode no longer opens this page. Enter it again.'); }
    return gunzipJSON(plain);
  }
  async function gunzipJSON(buf) {
    const text = await new Response(new Blob([buf]).stream().pipeThrough(new DecompressionStream('gzip'))).text();
    return JSON.parse(text);
  }

  /** Friends data (data/social.bin): its key K is wrapped with each signed-in person's key. null if this person isn't in it yet. */
  async function openSocial(id) {
    const key = await validKey(id);
    if (!key) throw new LockError('key', 'Enter your passcode again to see your friends.');
    const kr = await fetchOK(BASE + 'data/social.keys.json?t=' + Date.now(), 'the friends data');
    const j = await kr.json(), w = j.keys && j.keys[id];
    if (!w) return null;
    let K;
    try { K = await crypto.subtle.importKey('raw', await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.from(w.iv) }, key, b64.from(w.ct)), { name: 'AES-GCM' }, false, ['decrypt']); }
    catch (e) { throw new LockError('format', 'The friends data is out of date. Reload in a minute.'); }
    const r = await fetchOK(BASE + 'data/social.bin?v=' + (j.build || ''), 'the friends data');
    const buf = new Uint8Array(await r.arrayBuffer());
    if (String.fromCharCode(...buf.subarray(0, 4)) !== MAGIC) throw new LockError('format', 'The friends data is in a format this version can\'t read. Reload the page.');
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(4, 16) }, K, buf.subarray(16)); }
    catch (e) { throw new LockError('format', 'The friends data is out of date. Reload in a minute.'); }
    return gunzipJSON(plain);
  }

  /** A friend's full data, opened with the key they share with this person (social.keys.json bundles). */
  async function openFriend(owner, viewer) {
    const key = await validKey(viewer);
    if (!key) throw new LockError('key', 'Enter your passcode again first.');
    const j = await (await fetchOK(BASE + 'data/social.keys.json?t=' + Date.now(), 'the friends data')).json();
    const w = j.bundles && j.bundles[owner] && j.bundles[owner][viewer];
    if (!w) throw new LockError('missing', 'That friend\'s history isn\'t shared with you yet.');
    let fk;
    try { fk = await crypto.subtle.importKey('raw', await crypto.subtle.decrypt({ name: 'AES-GCM', iv: b64.from(w.iv) }, key, b64.from(w.ct)), { name: 'AES-GCM' }, true, ['decrypt']); }
    catch (e) { throw new LockError('format', 'The shared data is out of date. Reload in a minute.'); }
    const r = await fetchOK(`${BASE}data/${encodeURIComponent(owner)}/bundle.bin?v=${(await info(owner)).build || ''}`, 'that friend\'s history');
    const buf = new Uint8Array(await r.arrayBuffer());
    if (String.fromCharCode(...buf.subarray(0, 4)) !== MAGIC) throw new LockError('format', 'That friend\'s data is in a format this version can\'t read.');
    let plain;
    try { plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: buf.subarray(4, 16) }, fk, buf.subarray(16)); }
    catch (e) { throw new LockError('format', 'The shared data is out of date. Reload in a minute.'); }
    return gunzipJSON(plain);
  }

  /** Proof for the chat Worker: SHA-256(raw key || "music-chat") as hex. Only someone who unlocked the page has it. */
  async function chatProof(id) {
    const key = await validKey(id); if (!key) return null;
    const raw = new Uint8Array(await crypto.subtle.exportKey('raw', key)), tag = new TextEncoder().encode('music-chat');
    const buf = new Uint8Array(raw.length + tag.length); buf.set(raw); buf.set(tag, raw.length);
    return Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256', buf)), b => b.toString(16).padStart(2, '0')).join('');
  }

  /** Renders the passcode form into el. Calls done(key) after a correct code. */
  function prompt(el, person, done, opts = {}) {
    const why = opts.message ? `<p class="lock-note" role="status">${opts.message}</p>` : '';
    const store = storageOK ? 'This device will remember you.' : 'This browser blocks saved data (private browsing?), so you\'ll be asked each visit.';
    el.innerHTML = `<form class="lock-form" novalidate>
      ${why}
      <label for="lockCode">Passcode for ${escapeHTML(person.name)}</label>
      <input id="lockCode" name="code" type="password" autocomplete="current-password" autocapitalize="none" autocorrect="off" spellcheck="false" enterkeyhint="go" required>
      <p class="lock-err" id="lockErr" role="alert" hidden></p>
      <button class="btn lock-go" type="submit">Open</button>
      <p class="lock-small">${store}</p>
    </form>`;
    const f = el.querySelector('form'), input = f.code, err = f.querySelector('#lockErr'), go = f.querySelector('button');
    if (opts.focus !== false) setTimeout(() => input.focus(), 30);
    f.onsubmit = async e => {
      e.preventDefault();
      const pass = input.value; err.hidden = true;
      if (!pass.trim()) { err.textContent = 'Type the passcode first.'; err.hidden = false; input.focus(); return; }
      go.disabled = true; go.textContent = 'Checking';
      try {
        const key = await unlock(person.id, pass);
        if (!key) { err.textContent = 'That passcode didn\'t match. Check it and try again.'; err.hidden = false; input.select(); return; }
        done(key);
      } catch (ex) { err.textContent = ex.message; err.hidden = false; }
      finally { go.disabled = false; go.textContent = 'Open'; }
    };
  }
  function escapeHTML(s) { return String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c])); }

  return { BASE, supported, people, info, validKey, unlock, open, openSocial, openFriend, chatProof, forget, prompt, LockError, storageOK,
    last: () => ls.get('music:last'), setLast: id => ls.set('music:last', id), clearLast: () => ls.del('music:last') };
})();
