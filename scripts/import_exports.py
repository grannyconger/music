#!/usr/bin/env python3
"""File new Spotify exports from the inbox into exports/, and set up new people.

How to add someone's data:
  1. Make a folder named after them (lowercase, letters/numbers/hyphens) inside the inbox:
       Spotify History/inbox/brady/
  2. Drop the zip Spotify emailed them (my_spotify_data.zip), or the unzipped folder, into it.
  3. Run:  python3 scripts/import_exports.py

Each export is unpacked and moved to  Spotify History/exports/<id>/<kind>-<YYYY-MM-DD>/  where kind is
"extended" (Extended Streaming History: what the site needs) or "account" (basic Account Data), and the
date is the last play in it. The original zip is kept in exports/<id>/originals/. A new person also gets
config/users/<id>/ (copied from _template) and a "pending" entry in config/users.json.
Nothing in the export is published by this script.
"""
import glob, json, os, re, shutil, sys, tempfile, zipfile

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
HOME = os.path.dirname(ROOT)                      # Spotify History/
INBOX = os.path.join(HOME, 'inbox')
EXPORTS = os.path.join(HOME, 'exports')
USERS = os.path.join(ROOT, 'config', 'users.json')
ID_RE = re.compile(r'^[a-z0-9][a-z0-9-]{0,30}$')


def safe_extract(zpath, dest):
    """Unzip, refusing absolute paths, '..' and links (the export is untrusted data)."""
    with zipfile.ZipFile(zpath) as z:
        for m in z.infolist():
            name = m.filename
            if name.startswith('/') or '..' in name.replace('\\', '/').split('/') or (m.external_attr >> 16) & 0o170000 == 0o120000:
                raise ValueError(f'unsafe path in zip: {name}')
        z.extractall(dest)


def find_exports(root):
    """Folders under root holding history files -> [(folder, kind)]."""
    found = {}
    for f in glob.glob(os.path.join(root, '**', '*.json'), recursive=True):
        b = os.path.basename(f)
        if b.startswith('Streaming_History_'):
            found[os.path.dirname(f)] = 'extended'
        elif b.startswith('StreamingHistory_') and found.get(os.path.dirname(f)) != 'extended':
            found[os.path.dirname(f)] = 'account'
    return sorted(found.items())


def last_play(folder, kind):
    last = ''
    pat = 'Streaming_History_*.json' if kind == 'extended' else 'StreamingHistory_*.json'
    for f in glob.glob(os.path.join(folder, pat)):
        for r in json.load(open(f, encoding='utf-8')):
            t = r.get('ts') or r.get('endTime') or ''
            last = max(last, t)
    if not last:
        raise ValueError(f'no plays found in {folder}')
    return last[:10]


def ensure_person(pid):
    reg = json.load(open(USERS, encoding='utf-8'))
    if any(p['id'] == pid for p in reg['people']):
        return False
    reg['people'].append({'id': pid, 'name': pid.replace('-', ' ').title(), 'status': 'pending'})
    json.dump(reg, open(USERS, 'w', encoding='utf-8'), indent=2, ensure_ascii=False)
    cfg = os.path.join(ROOT, 'config', 'users', pid)
    if not os.path.exists(cfg):
        shutil.copytree(os.path.join(ROOT, 'config', 'users', '_template'), cfg)
    return True


def main():
    os.makedirs(INBOX, exist_ok=True)
    people = sorted(d for d in os.listdir(INBOX) if os.path.isdir(os.path.join(INBOX, d)))
    if not people:
        print(f'Inbox is empty. Make {INBOX}/<name>/ and drop their Spotify zip in it.')
        return
    for pid in people:
        src = os.path.join(INBOX, pid)
        items = [i for i in os.listdir(src) if not i.startswith('.')]
        if not items:
            continue
        if not ID_RE.match(pid):
            print(f'skip inbox/{pid}: use a lowercase name like "brady" (letters, numbers, hyphens)'); continue
        for item in items:
            path = os.path.join(src, item)
            with tempfile.TemporaryDirectory(dir=EXPORTS if os.path.isdir(EXPORTS) else None) as tmp:
                try:
                    if item.lower().endswith('.zip'):
                        safe_extract(path, tmp); scan = tmp
                    elif os.path.isdir(path):
                        scan = path
                    else:
                        print(f'skip inbox/{pid}/{item}: not a zip or folder'); continue
                    exports = find_exports(scan)
                    if not exports:
                        print(f'skip inbox/{pid}/{item}: no Spotify streaming history inside'); continue
                    new = ensure_person(pid)
                    for folder, kind in exports:
                        dest = os.path.join(EXPORTS, pid, f'{kind}-{last_play(folder, kind)}')
                        if os.path.exists(dest):
                            print(f'  already filed: {os.path.relpath(dest, HOME)} (left in inbox)'); continue
                        os.makedirs(os.path.dirname(dest), exist_ok=True)
                        shutil.move(folder, dest)
                        print(f'  filed {kind} export -> {os.path.relpath(dest, HOME)}')
                    keep = os.path.join(EXPORTS, pid, 'originals')
                    os.makedirs(keep, exist_ok=True)
                    if os.path.exists(path):
                        shutil.move(path, os.path.join(keep, item))
                    if new:
                        print(f'  new person "{pid}": added to config/users.json as pending, config in config/users/{pid}/')
                except (ValueError, zipfile.BadZipFile, json.JSONDecodeError) as e:
                    print(f'skip inbox/{pid}/{item}: {e}')
        kinds = {os.path.basename(d).split('-')[0] for d in glob.glob(os.path.join(EXPORTS, pid, '*-*'))}
        if 'extended' in kinds:
            print(f'{pid}: ready. Next: python3 scripts/build_data.py --user {pid}  (see README "Adding a person")')
        else:
            print(f'{pid}: only Account Data so far. Ask them for "Extended streaming history" on spotify.com/account/privacy.')


if __name__ == '__main__':
    main()
