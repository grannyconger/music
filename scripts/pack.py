#!/usr/bin/env python3
"""Encrypt a person's built data for the site.

Reads build/<id>/{meta,library,plays,art,similar}.json and writes
  docs/data/<id>/bundle.bin   "LHB1" | iv(12) | AES-256-GCM(gzip(JSON bundle))
  docs/data/<id>/key.json     salt, iterations and a small check value (lets the page test a passcode quickly)
The key is PBKDF2-SHA256 of the person's passcode (trimmed, lowercased) from the git-ignored
config/passcodes.local.json. If the person has no passcode yet, one is made up and saved there.
The salt is kept between runs while the passcode stays the same, so devices that remember the
person stay unlocked after a rebuild. Change the passcode to sign everyone out.

Usage: python3 scripts/pack.py --user <id>
"""
import base64, gzip, hashlib, json, os, secrets, sys
from datetime import datetime, timezone
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))
import person
from cryptography.hazmat.primitives.ciphers.aead import AESGCM
from cryptography.exceptions import InvalidTag

ITER = 600_000
PASS_PATH = os.path.join(person.ROOT, 'config', 'passcodes.local.json')
OUT = os.path.join(person.ROOT, 'docs', 'data', person.ID)
WORDS = ('navy gold slab vinyl tempo chorus encore bridge verse remix shuffle treble bass drum piano banjo '
         'echo groove lyric record mixtape anthem ballad cadence harmony melody rhythm octave tuba violin').split()

b64 = lambda b: base64.b64encode(b).decode()


def passcode():
    codes = json.load(open(PASS_PATH)) if os.path.exists(PASS_PATH) else {}
    if not codes.get(person.ID):
        codes[person.ID] = f'{secrets.choice(WORDS)}-{secrets.choice(WORDS)}-{secrets.randbelow(9000) + 1000}'
        with open(PASS_PATH, 'w') as f: json.dump(codes, f, indent=2)
        os.chmod(PASS_PATH, 0o600)
        print(f'New passcode for {person.ID}: {codes[person.ID]}  (saved in config/passcodes.local.json)')
    return codes[person.ID].strip().lower()


def derive(pw, salt):
    return hashlib.pbkdf2_hmac('sha256', pw.encode(), salt, ITER, 32)


def main():
    pw = passcode()
    key_path = os.path.join(OUT, 'key.json')
    salt = None
    if os.path.exists(key_path):  # keep the salt if the passcode hasn't changed
        old = json.load(open(key_path))
        if old.get('iter') == ITER:
            s = base64.b64decode(old['salt'])
            try:
                AESGCM(derive(pw, s)).decrypt(base64.b64decode(old['check']['iv']), base64.b64decode(old['check']['ct']), None)
                salt = s
            except InvalidTag:
                print('Passcode changed: devices that remembered this person will be asked again.')
    salt = salt or secrets.token_bytes(16)
    key = derive(pw, salt)

    bundle = {'v': 1, 'person': person.ID}
    for name in ('meta', 'library', 'plays', 'art', 'similar'):
        p = person.build_path(name + '.json')
        if os.path.exists(p):
            bundle[name] = json.load(open(p, encoding='utf-8'))
        elif name in ('meta', 'library', 'plays'):
            person.need_build(name + '.json')
    raw = json.dumps(bundle, ensure_ascii=False, separators=(',', ':')).encode()
    packed = gzip.compress(raw, 9, mtime=0)
    build = hashlib.sha256(packed).hexdigest()[:12]
    iv = secrets.token_bytes(12)
    os.makedirs(OUT, exist_ok=True)
    with open(os.path.join(OUT, 'bundle.bin'), 'wb') as f:
        f.write(b'LHB1' + iv + AESGCM(key).encrypt(iv, packed, None))
    civ = secrets.token_bytes(12)
    check = AESGCM(key).encrypt(civ, json.dumps({'person': person.ID}).encode(), None)
    with open(key_path, 'w') as f:
        json.dump({'v': 1, 'iter': ITER, 'salt': b64(salt), 'check': {'iv': b64(civ), 'ct': b64(check)}, 'build': build,
                   'packed': datetime.now(timezone.utc).isoformat(timespec='seconds')}, f)
    print(f'{person.ID}: {len(raw) / 1e6:.1f} MB of data -> bundle.bin {os.path.getsize(os.path.join(OUT, "bundle.bin")) / 1e6:.2f} MB (build {build})')


if __name__ == '__main__':
    main()
