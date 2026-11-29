#!/usr/bin/env python3
"""Fetch cover art / artist images and save their URLs to build/<id>/art.json.

Sources, in order:
  1. Spotify Web API (optional) - if SPOTIFY_CLIENT_ID / SPOTIFY_CLIENT_SECRET are in the
     git-ignored .env file. New apps get rate-limited hard, so this is skipped on a long ban.
  2. Deezer (no key) - artist photos, matched by exact (normalised) artist name only.
  3. Spotify oEmbed (no key) - album, podcast and audiobook art, matched exactly by Spotify ID.

Runs locally; secrets never reach the website. Incremental: re-running only fetches what's missing.
Usage: python3 scripts/fetch_art.py --user <id> [--limit N albums] [--no-api] [--no-deezer] [--no-oembed]
"""
import json, os, sys, time, base64, re, unicodedata, threading, urllib.request, urllib.parse, urllib.error, collections
from concurrent.futures import ThreadPoolExecutor

sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import person
ROOT = person.ROOT
DATA = person.BUILD
person.need_build('library.json')
ART = os.path.join(DATA, 'art.json')
args = sys.argv[1:]
LIMIT = int(args[args.index('--limit') + 1]) if '--limit' in args else 100000
NO_API, NO_DEEZER, NO_OEMBED = '--no-api' in args or '--oembed' in args, '--no-deezer' in args, '--no-oembed' in args

def load_env():
    p = os.path.join(ROOT, '.env')
    if os.path.exists(p):
        for line in open(p):
            line = line.strip()
            if line and not line.startswith('#') and '=' in line:
                k, v = line.split('=', 1)
                os.environ.setdefault(k.strip(), v.strip().strip('"').strip("'"))
load_env()

lib = json.load(open(os.path.join(DATA, 'library.json')))
plays = json.load(open(os.path.join(DATA, 'plays.json')))
art = json.load(open(ART)) if os.path.exists(ART) else {}
for k in ('albums', 'artists', 'shows', 'books'):
    art.setdefault(k, {})

def seed_from_others():
    """Reuse art other people already fetched: artists, albums (name + artist) and shows matched by name."""
    import glob
    f = lambda x: str(x).strip().casefold()
    mine = {'artists': {f(n): i for i, n in enumerate(lib['artists'])},
            'albums': {(f(al[0]), f(lib['artists'][al[1]])): i for i, al in enumerate(lib['albums'])},
            'shows': {f(n): i for i, n in enumerate(lib.get('shows', []))}}
    got = collections.Counter()
    for other in glob.glob(os.path.join(person.ROOT, 'build', '*')):
        if os.path.abspath(other) == os.path.abspath(DATA) or not os.path.exists(os.path.join(other, 'art.json')):
            continue
        try:
            ol = json.load(open(os.path.join(other, 'library.json'))); oa = json.load(open(os.path.join(other, 'art.json')))
        except (OSError, ValueError):
            continue
        for kind, keyof in (('artists', lambda i: f(ol['artists'][i])),
                            ('albums', lambda i: (f(ol['albums'][i][0]), f(ol['artists'][ol['albums'][i][1]]))),
                            ('shows', lambda i: f(ol['shows'][i]))):
            for i, url in oa.get(kind, {}).items():
                try: j = mine[kind].get(keyof(int(i)))
                except (IndexError, ValueError): continue
                if j is not None and str(j) not in art[kind]:
                    art[kind][str(j)] = url; got[kind] += 1
                    art.get('artists_nomatch', {}).pop(str(j), None) if kind == 'artists' else None
    if got:
        print('Reused from other people: ' + ', '.join(f'{n} {k}' for k, n in got.items()))
        json.dump(art, open(ART, 'w'), separators=(',', ':'))  # saved now, so a publish can use it before lookups finish
seed_from_others()

# listening seconds per album / track / show / book, to prioritise and pick representatives
album_secs, track_secs, show_secs, ep_secs, book_secs = (collections.Counter() for _ in range(5))
for k, i, s in zip(plays['k'], plays['i'], plays['s']):
    if k == 0:
        track_secs[i] += s; album_secs[lib['tracks'][i][2]] += s
    elif k == 1:
        ep_secs[i] += s; show_secs[lib['episodes'][i][1]] += s
    elif k == 2:
        book_secs[i] += s
rep_track = {}
for ti, s in track_secs.most_common():
    rep_track.setdefault(lib['tracks'][ti][2], ti)
rep_ep = {}
for ei, s in ep_secs.most_common():
    rep_ep.setdefault(lib['episodes'][ei][1], ei)

def save():
    art['updated'] = time.strftime('%Y-%m-%d')
    json.dump(art, open(ART, 'w'), separators=(',', ':'))

class RateLimited(Exception):
    """Spotify asked us to back off for longer than is reasonable to sleep."""

def get_json(url, headers=None, data=None, tries=5):
    for attempt in range(tries):
        req = urllib.request.Request(url, data=data, headers=headers or {})
        try:
            with urllib.request.urlopen(req, timeout=20) as r:
                return json.loads(r.read())
        except urllib.error.HTTPError as e:
            if e.code == 429:
                wait = int(e.headers.get('Retry-After', '5')) + 1
                if wait > 300:
                    raise RateLimited(wait)
                print(f'  rate limited, waiting {wait}s'); time.sleep(wait); continue
            if e.code in (500, 502, 503, 504):
                time.sleep(2 ** attempt); continue
            raise
        except (urllib.error.URLError, TimeoutError, OSError):
            time.sleep(2 ** attempt)
    return None

def pick(images):
    if not images: return None
    imgs = sorted(images, key=lambda im: abs((im.get('width') or 300) - 300))
    return imgs[0]['url']

# ---------------- Web API mode ----------------
def api_mode(cid, secret):
    tok = get_json('https://accounts.spotify.com/api/token', data=b'grant_type=client_credentials',
                   headers={'Authorization': 'Basic ' + base64.b64encode(f'{cid}:{secret}'.encode()).decode(),
                            'Content-Type': 'application/x-www-form-urlencoded'})
    if not tok or 'access_token' not in tok:
        print('Could not get an access token - check the client ID/secret.'); return False
    H = {'Authorization': 'Bearer ' + tok['access_token']}

    def batch(endpoint, key, ids, extra=''):
        out = {}
        for j in range(0, len(ids), 50):
            chunk = ids[j:j + 50]
            try:
                res = get_json(f'https://api.spotify.com/v1/{endpoint}?ids={",".join(chunk)}{extra}', H)
                for obj in (res or {}).get(key, []):
                    if obj: out[obj['id']] = obj
            except urllib.error.HTTPError as e:
                if e.code in (403, 404):  # batch endpoint unavailable for this app -> single lookups
                    for one in chunk:
                        try:
                            obj = get_json(f'https://api.spotify.com/v1/{endpoint}/{one}?{extra.lstrip("&")}', H)
                            if obj: out[obj['id']] = obj
                        except urllib.error.HTTPError:
                            pass
                else:
                    raise
            if (j // 50) % 20 == 0:
                print(f'  {endpoint}: {min(j + 50, len(ids))}/{len(ids)}')
        return out

    # albums (+ artist ids) via one representative track per album
    todo = [a for a, _ in album_secs.most_common() if str(a) not in art['albums'] and a in rep_track]
    tid2album = {lib['tracks'][rep_track[a]][3]: a for a in todo}
    got = batch('tracks', 'tracks', list(tid2album))
    artist_ids = {}
    for tid, t in got.items():
        a = tid2album.get(tid)
        if a is None: continue
        url = pick(t.get('album', {}).get('images'))
        if url: art['albums'][str(a)] = url
        ai = lib['albums'][a][1]
        for ar in t.get('artists', []) + t.get('album', {}).get('artists', []):
            if ar.get('name') == lib['artists'][ai]:
                artist_ids.setdefault(ai, ar['id'])
    save()
    print(f'albums with art: {len(art["albums"])}')

    todo_ar = {ar_id: ai for ai, ar_id in artist_ids.items() if str(ai) not in art['artists']}
    got = batch('artists', 'artists', list(todo_ar))
    for ar_id, obj in got.items():
        url = pick(obj.get('images'))
        if url: art['artists'][str(todo_ar[ar_id])] = url
    save()
    print(f'artists with images: {len(art["artists"])}')

    todo_sh = {lib['episodes'][e][2]: s for s, e in rep_ep.items() if str(s) not in art['shows']}
    got = batch('episodes', 'episodes', list(todo_sh), '&market=US')
    for eid, obj in got.items():
        url = pick((obj.get('show') or {}).get('images') or obj.get('images'))
        if url: art['shows'][str(todo_sh[eid])] = url
    todo_bk = {lib['books'][b][1]: b for b in book_secs if str(b) not in art['books']}
    got = batch('audiobooks', 'audiobooks', list(todo_bk), '&market=US')
    for bid, obj in got.items():
        url = pick(obj.get('images'))
        if url: art['books'][str(todo_bk[bid])] = url
    save()
    print(f'shows: {len(art["shows"])}, books: {len(art["books"])}')
    art['source'] = 'Spotify Web API'
    return True

# ---------------- oEmbed mode ----------------
def oembed(kind, sid):
    u = 'https://open.spotify.com/oembed?url=' + urllib.parse.quote(f'https://open.spotify.com/{kind}/{sid}')
    try:
        res = get_json(u, {'User-Agent': 'listening-history-site/1.0'}, tries=3)
        return (res or {}).get('thumbnail_url')
    except urllib.error.HTTPError:
        return None

def oembed_mode():
    jobs = []
    for a, _ in album_secs.most_common(LIMIT):
        if str(a) not in art['albums'] and a in rep_track:
            jobs.append(('albums', a, 'track', lib['tracks'][rep_track[a]][3]))
    for s, e in rep_ep.items():
        if str(s) not in art['shows']:
            jobs.append(('shows', s, 'episode', lib['episodes'][e][2]))
    for b in book_secs:
        if str(b) not in art['books']:
            # Spotify's oEmbed times out (504) on /audiobook/ links, but the same id as /show/ returns the cover
            jobs.append(('books', b, 'show', lib['books'][b][1]))
    print(f'oEmbed: {len(jobs)} lookups')
    done = 0
    with ThreadPoolExecutor(6) as ex:
        for (bucket, key, _, _), url in zip(jobs, ex.map(lambda j: oembed(j[2], j[3]), jobs)):
            if url: art[bucket][str(key)] = url
            done += 1
            if done % 250 == 0:
                print(f'  {done}/{len(jobs)}'); save()
    art.setdefault('source', 'Spotify oEmbed')
    save()
    print(f'albums: {len(art["albums"])}, shows: {len(art["shows"])}, books: {len(art["books"])}')

# ---------------- Deezer artist photos ----------------
def norm(s):
    s = unicodedata.normalize('NFKD', s or '').encode('ascii', 'ignore').decode().casefold()
    s = s.replace('&', 'and')
    return re.sub(r'[^a-z0-9]', '', re.sub(r'^the ', '', s))

_dz_lock = threading.Lock(); _dz_times = collections.deque()
def dz_throttle():  # Deezer allows 50 requests / 5 s; stay well under
    with _dz_lock:
        now = time.time()
        while _dz_times and now - _dz_times[0] > 5: _dz_times.popleft()
        if len(_dz_times) >= 40: time.sleep(5 - (now - _dz_times[0]) + 0.05)
        _dz_times.append(time.time())

FAILED = object()  # a lookup that errored (not a real miss), so re-runs try it again

def deezer_artist(name):
    """Deezer photo for an exact (normalised) name match. Tries the strict artist:"name" search, then a plain one,
    since Deezer's search ranks oddly for some names. Returns None for a real miss, FAILED on errors."""
    target = norm(name)
    if not target: return None
    errored = False
    for q in (f'artist:"{name}"', name):
        res = None
        for attempt in range(4):
            dz_throttle()
            try:
                res = get_json('https://api.deezer.com/search/artist?limit=25&q=' + urllib.parse.quote(q),
                               {'User-Agent': 'listening-history-site/1.0'}, tries=3)
            except urllib.error.HTTPError:
                res = None
            if res and 'error' in res:  # quota exceeded -> back off
                time.sleep(5); res = None; continue
            break
        if res is None:
            errored = True; continue
        for a in res.get('data', []):
            pic = a.get('picture_big') or a.get('picture_medium')
            # exact (normalised) name match only; skip Deezer's blank placeholder images
            if norm(a.get('name')) == target and pic and '/artist//' not in pic:
                return pic
    return FAILED if errored else None

def deezer_mode():
    artist_secs = collections.Counter()
    for a, s in album_secs.items():
        artist_secs[lib['albums'][a][1]] += s
    todo = [a for a, _ in artist_secs.most_common() if str(a) not in art['artists'] and str(a) not in art.setdefault('artists_nomatch', {})]
    print(f'Deezer: looking up {len(todo)} artists')
    found = done = 0
    with ThreadPoolExecutor(4) as ex:
        for a, url in zip(todo, ex.map(lambda a: deezer_artist(lib['artists'][a]), todo)):
            done += 1
            if url is FAILED:
                continue
            if url:
                art['artists'][str(a)] = url; found += 1
            else:
                art['artists_nomatch'][str(a)] = 1  # remember misses so re-runs skip them
            if done % 500 == 0:
                print(f'  {done}/{len(todo)} ({found} photos)'); save()
    art['artist_source'] = 'Deezer'
    save()
    print(f'artists with photos: {len(art["artists"])}')

cid, secret = os.environ.get('SPOTIFY_CLIENT_ID'), os.environ.get('SPOTIFY_CLIENT_SECRET')
if cid and secret and not NO_API:
    print('Using Spotify Web API')
    try:
        api_mode(cid, secret)
    except RateLimited as e:
        save()
        print(f'Spotify Web API is rate-limiting this app for {e.args[0] / 3600:.1f} h - skipping it this run.')
if not NO_DEEZER:
    deezer_mode()
if not NO_OEMBED:
    oembed_mode()
