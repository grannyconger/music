#!/usr/bin/env python3
"""Build the Friends data: a summary of each live person's music, readable by everyone signed in.

For every live person (config/users.json) it reads build/<id>/{meta,library,plays,art}.json, leaves out
the plays their own default filters hide, and keeps only summaries (never single plays):
  - artists with at least 30 minutes: hours, plays, first and last day played, photo
  - top 400 songs: hours, plays, first day, Spotify id, cover
  - hours per month, top artists per year, hour-of-week grid
  - the last 30 days of their export: top songs and artists ("current obsession")

Encryption: one random key K encrypts docs/data/social.bin ("LHB1" | iv | AES-GCM(gzip(JSON))).
K is wrapped (AES-GCM) with each live person's passcode key into docs/data/social.keys.json, so any
signed-in person can open it with the key their device already remembers. Run after pack.py.

Each live person's full bundle key is also wrapped for every other live person (bundles in social.keys.json),
so friends can open each other's full history (used by Ask).

Usage: python3 scripts/social.py
"""
import base64, collections, gzip, hashlib, json, os, secrets, sys
from datetime import datetime, timezone
from cryptography.hazmat.primitives.ciphers.aead import AESGCM

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS_DATA = os.path.join(ROOT, 'docs', 'data')
PASS = json.load(open(os.path.join(ROOT, 'config', 'passcodes.local.json')))
b64 = lambda b: base64.b64encode(b).decode()
day = lambda t: datetime.fromtimestamp(t, timezone.utc).strftime('%Y-%m-%d')


def person_key(pid):
    k = json.load(open(os.path.join(DOCS_DATA, pid, 'key.json')))
    key = hashlib.pbkdf2_hmac('sha256', PASS[pid].strip().lower().encode(), base64.b64decode(k['salt']), k['iter'], 32)
    AESGCM(key).decrypt(base64.b64decode(k['check']['iv']), base64.b64decode(k['check']['ct']), None)  # fails if out of date
    return key


def summarize(pid, name):
    B = os.path.join(ROOT, 'build', pid)
    meta, lib, pl = (json.load(open(os.path.join(B, f + '.json'))) for f in ('meta', 'library', 'plays'))
    art = json.load(open(os.path.join(B, 'art.json'))) if os.path.exists(os.path.join(B, 'art.json')) else {}
    mask = 0
    for r in meta['rules']:
        if r['enabled']: mask |= 1 << r['bit']
    T, A, AL = lib['tracks'], lib['artists'], lib['albums']
    a_secs, a_plays, a_first, a_last = collections.Counter(), collections.Counter(), {}, {}
    t_secs, t_plays, t_first = collections.Counter(), collections.Counter(), {}
    month = collections.Counter(); year_art = collections.defaultdict(collections.Counter)
    grid = [[0.0] * 24 for _ in range(7)]
    rows = []
    t = 0
    for dt, s, k, i, x in zip(pl['t'], pl['s'], pl['k'], pl['i'], pl['x']):
        t += dt
        if k != 0 or (x & mask) or s <= 0: continue
        ai = T[i][1]
        rows.append((t, s, i, ai))
        a_secs[ai] += s; a_plays[ai] += 1; a_first.setdefault(ai, t); a_last[ai] = t
        t_secs[i] += s; t_plays[i] += 1; t_first.setdefault(i, t)
        d = datetime.fromtimestamp(t, timezone.utc)
        month[d.strftime('%Y-%m')] += s; year_art[d.year][ai] += s
        grid[d.weekday()][d.hour] += s
    if not rows:
        sys.exit(f'error: {pid} has no music plays left after filters')
    end = rows[-1][0]
    rec_a, rec_t = collections.Counter(), collections.Counter()
    for t, s, i, ai in rows:
        if t >= end - 30 * 86400: rec_a[ai] += s; rec_t[i] += s
    aurl = lambda ai: art.get('artists', {}).get(str(ai)) or None
    turl = lambda i: art.get('albums', {}).get(str(T[i][2])) or None
    h = lambda s: round(s / 3600, 2)
    artists = [[A[ai], h(a_secs[ai]), a_plays[ai], day(a_first[ai]), day(a_last[ai]), aurl(ai)]
               for ai, s in a_secs.most_common() if s >= 1800]
    tracks = [[T[i][0], A[T[i][1]], h(t_secs[i]), t_plays[i], day(t_first[i]), T[i][3] or None, turl(i)]
              for i, _ in t_secs.most_common(400)]
    return {
        'id': pid, 'name': name, 'from': day(rows[0][0]), 'to': day(end),
        'hours': h(sum(a_secs.values())), 'artist_count': len(a_secs),
        'artists': artists, 'tracks': tracks,
        'months': {m: h(s) for m, s in sorted(month.items())},
        'year_top': {str(y): [[A[ai], h(s)] for ai, s in c.most_common(10)] for y, c in sorted(year_art.items())},
        'grid': [[round(v / 3600, 1) for v in row] for row in grid],
        'recent': {'artists': [[A[ai], h(s), aurl(ai)] for ai, s in rec_a.most_common(8)],
                   'tracks': [[T[i][0], A[T[i][1]], h(s), T[i][3] or None, turl(i)] for i, s in rec_t.most_common(8)]},
    }


def main():
    people = [p for p in json.load(open(os.path.join(ROOT, 'config', 'users.json')))['people'] if p.get('status') == 'live']
    summaries = []
    for p in people:
        s = summarize(p['id'], p['name']); summaries.append(s)
        print(f"  {p['name']}: {s['hours']:.0f} h, {len(s['artists'])} artists, {s['from']} to {s['to']}")
    data = {'v': 1, 'built': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'people': summaries}
    packed = gzip.compress(json.dumps(data, ensure_ascii=False, separators=(',', ':')).encode(), 9, mtime=0)
    K = secrets.token_bytes(32); iv = secrets.token_bytes(12)
    with open(os.path.join(DOCS_DATA, 'social.bin'), 'wb') as f:
        f.write(b'LHB1' + iv + AESGCM(K).encrypt(iv, packed, None))
    pkeys = {p['id']: person_key(p['id']) for p in people}
    keys = {}
    for p in people:
        wiv = secrets.token_bytes(12)
        keys[p['id']] = {'iv': b64(wiv), 'ct': b64(AESGCM(pkeys[p['id']]).encrypt(wiv, K, None))}
    # Full sharing (owner's choice, 2026-11-27): every live person can open every other live person's full
    # bundle. bundles[owner][viewer] = the owner's data key, encrypted with the viewer's key.
    bundles = {}
    for owner in people:
        bundles[owner['id']] = {}
        for viewer in people:
            if viewer['id'] == owner['id']: continue
            wiv = secrets.token_bytes(12)
            bundles[owner['id']][viewer['id']] = {'iv': b64(wiv), 'ct': b64(AESGCM(pkeys[viewer['id']]).encrypt(wiv, pkeys[owner['id']], None))}
    with open(os.path.join(DOCS_DATA, 'social.keys.json'), 'w') as f:
        json.dump({'v': 1, 'build': hashlib.sha256(packed).hexdigest()[:12], 'keys': keys, 'bundles': bundles}, f)
    print(f"social.bin: {len(people)} people, {os.path.getsize(os.path.join(DOCS_DATA, 'social.bin')) / 1e3:.0f} KB")


if __name__ == '__main__':
    main()
