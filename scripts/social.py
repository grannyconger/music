#!/usr/bin/env python3
"""Build the Friends data: a summary of each live person's music, readable by everyone signed in.

For every live person (config/users.json) it reads build/<id>/{meta,library,plays,art}.json, leaves out
the plays their own default filters hide, and keeps only summaries (never single plays):
  - artists with at least 30 minutes: hours, plays, first and last day played, photo
  - top 400 songs: hours, plays, first day, Spotify id, cover
  - hours per month, top artists per year, hour-of-week grid
  - the last 30 days of their export: top songs and artists ("current obsession")
  - the last 6 months: artists with 30+ minutes, their hours and how many different weeks (for "Into lately")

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
    rows = []; pod = collections.Counter()
    t = 0
    for dt, s, k, i, x in zip(pl['t'], pl['s'], pl['k'], pl['i'], pl['x']):
        t += dt
        if k == 1 and not (x & mask) and s > 0: pod[datetime.fromtimestamp(t, timezone.utc).year] += s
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
    six_s, six_w = collections.Counter(), collections.defaultdict(set)  # last 182 days: hours and distinct weeks per artist
    two_s = collections.Counter()  # last 24 months: hours per artist (for the club's top artists)
    for t, s, i, ai in rows:
        if t >= end - CLUB_DAYS * 86400: two_s[ai] += s
        if t >= end - 30 * 86400: rec_a[ai] += s; rec_t[i] += s
        if t >= end - 182 * 86400: six_s[ai] += s; six_w[ai].add(t // (7 * 86400))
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
        'stats': crew_stats(rows, pod, T, A),
        # artists with 30+ minutes in the last 6 months of this history: [name, hours, distinct weeks, photo]
        # the last 24 months of this history: total music hours and [name, hours, photo] for artists with 30+ minutes
        'two': {'from': day(end - CLUB_DAYS * 86400), 'hours': h(sum(two_s.values())),
                'artists': [[A[ai], h(s), aurl(ai)] for ai, s in two_s.most_common() if s >= 1800]},
        'six': {'from': day(end - 182 * 86400), 'hours': h(sum(six_s.values())),
                'artists': [[A[ai], h(s), len(six_w[ai]), aurl(ai)] for ai, s in six_s.most_common() if s >= 1800]},
    }


CLUB_DAYS = 730   # the club looks at each person's last 24 months
CLUB_CAP = 0.20   # no one person can be more than 20% of the club's hours
# and no one person can be more than half of a single artist's hours: an artist ranks high only with several fans


def club_weights(hours):
    """Scale factors (0-1] per person so nobody is more than CLUB_CAP of the summed hours.
    Capped people end up at exactly CLUB_CAP of the new total; everyone else counts in full.
    With too few people for the cap to work (5 or fewer at 20%), everyone counts equally."""
    ids = [i for i, h in hours.items() if h > 0]
    if len(ids) * CLUB_CAP <= 1:
        return {i: (min(hours[j] for j in ids) / hours[i] if hours[i] else 0) for i in hours}
    capped = set()
    while True:
        free = sum(hours[i] for i in ids if i not in capped)
        total = free / (1 - CLUB_CAP * len(capped))
        over = [i for i in ids if i not in capped and hours[i] > CLUB_CAP * total]
        if not over: break
        capped.add(max(over, key=lambda i: hours[i]))
    return {i: (CLUB_CAP * total / hours[i] if i in capped else 1.0) if hours[i] else 0 for i in hours}


def club(summaries, top=12):
    """The club's top artists over everyone's last 24 months. Each person's hours are capped at 20% of the total,
    then for each artist the biggest fan counts for no more than everyone else put together (half the artist)."""
    hours = {p['id']: p['two']['hours'] for p in summaries}
    w = club_weights(hours)
    total = sum(hours[i] * w[i] for i in hours) or 1
    arts = {}
    for p in summaries:
        for name, hrs, img in p['two']['artists']:
            k = name.casefold()
            c = arts.setdefault(k, {'name': name, 'img': img, 'score': 0.0, 'who': []})
            c['img'] = c['img'] or img
            c['who'].append([p['name'], hrs, hrs * w[p['id']] / total])
    for c in arts.values():
        c['who'].sort(key=lambda x: -x[2])
        rest = sum(x[2] for x in c['who'][1:])
        c['who'][0][2] = min(c['who'][0][2], rest)
        c['score'] = sum(x[2] for x in c['who'])
    ranked = sorted((c for c in arts.values() if len(c['who']) > 1), key=lambda c: -c['score'])[:top]
    for c in ranked:
        c['score'] = round(c['score'], 5)
        for x in c['who']: x[2] = round(x[2], 5)
    return {'days': CLUB_DAYS, 'cap': CLUB_CAP, 'hours': round(total, 1),
            'people': [{'name': p['name'], 'hours': hours[p['id']], 'weight': round(w[p['id']], 4),
                        'share': round(hours[p['id']] * w[p['id']] / total, 4)} for p in summaries],
            'artists': ranked}


def crew_stats(rows, pod, T, A):
    """Big-number stats for the Everyone page, all time ('all') and per calendar year. Times are wall-clock local.
    A play counts when it ran 30 s or more; shorter starts count as skips. Days = days the history covers."""
    first_art, first_song = {}, {}
    for t, s, i, ai in rows:
        if s >= 30: first_art.setdefault(ai, t); first_song.setdefault(i, t)
    t0, t1 = rows[0][0] // 86400, rows[-1][0] // 86400
    groups = collections.defaultdict(list)
    for r in rows:
        groups[str(datetime.fromtimestamp(r[0], timezone.utc).year)].append(r)
    groups['all'] = rows
    out = {}
    for key, rs in groups.items():
        if key == 'all':
            lo, hi, pod_s = t0, t1, sum(pod.values())
        else:
            y = int(key)
            lo = max(t0, int(datetime(y, 1, 1, tzinfo=timezone.utc).timestamp()) // 86400)
            hi = min(t1, int(datetime(y, 12, 31, tzinfo=timezone.utc).timestamp()) // 86400)
            pod_s = pod.get(y, 0)
        span = hi - lo + 1
        secs = 0; plays = skips = 0; songs, artists, albums = collections.Counter(), collections.Counter(), set()
        day_s = collections.Counter(); hour = [0.0] * 24; dow = [0.0] * 7
        for t, s, i, ai in rs:
            secs += s; d = datetime.fromtimestamp(t, timezone.utc)
            day_s[t // 86400] += s; hour[d.hour] += s; dow[d.weekday()] += s
            if s >= 30:
                plays += 1; songs[i] += 1; artists[ai] += s; albums.add(T[i][2])
            else:
                skips += 1
        if not plays: continue
        streak = best = 0; prev = None
        for dn in sorted(day_s):
            streak = streak + 1 if prev is not None and dn == prev + 1 else 1; best = max(best, streak); prev = dn
        big_d, big_s = max(day_s.items(), key=lambda kv: kv[1])
        top_song, top_n = songs.most_common(1)[0]
        in_key = (lambda t: True) if key == 'all' else (lambda t: str(datetime.fromtimestamp(t, timezone.utc).year) == key)
        out[key] = {
            'days': span, 'partial': key != 'all' and span < (366 if int(key) % 4 == 0 else 365),
            'hours': round(secs / 3600, 1), 'pod_hours': round(pod_s / 3600, 1),
            'plays': plays, 'skips': skips, 'songs': len(songs), 'artists': len(artists), 'albums': len(albums),
            'new_artists': sum(1 for a, t in first_art.items() if in_key(t)),
            'new_songs': sum(1 for x, t in first_song.items() if in_key(t)),
            'active_days': len(day_s), 'streak': best,
            'big_day': [day(big_d * 86400), round(big_s / 3600, 1)],
            'top_song': [T[top_song][0], A[T[top_song][1]], top_n],
            'top10_share': round(sum(s for _, s in artists.most_common(10)) / max(1, sum(artists.values())), 3),
            'hour': [round(v / 3600, 1) for v in hour], 'dow': [round(v / 3600, 1) for v in dow],
        }
    return out


def main():
    people = [p for p in json.load(open(os.path.join(ROOT, 'config', 'users.json')))['people'] if p.get('status') == 'live']
    summaries = []
    for p in people:
        s = summarize(p['id'], p['name']); summaries.append(s)
        print(f"  {p['name']}: {s['hours']:.0f} h, {len(s['artists'])} artists, {s['from']} to {s['to']}")
    data = {'v': 1, 'built': datetime.now(timezone.utc).isoformat(timespec='seconds'), 'people': summaries, 'club': club(summaries)}
    for q in data['club']['people']:
        print(f"  club, last 24 months: {q['name']} {q['hours']:.0f} h -> {q['share']:.0%}{' (capped)' if q['weight'] < 1 else ''}")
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
