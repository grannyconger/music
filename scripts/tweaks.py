#!/usr/bin/env python3
"""List "Ask for a tweak" requests from the music site, and mark them done.

    python3 scripts/tweaks.py              new requests, grouped by person
    python3 scripts/tweaks.py --all        every request, including done ones
    python3 scripts/tweaks.py --done ID    mark one request done (ID from the list)

Reads Firestore collection `musicTweaks` with a service-account key saved at
config/firebase-admin.local.json (git-ignored). Get the key from Firebase console >
Project settings > Service accounts > Generate new private key.
The project id comes from `tweaks_firebase.projectId` in config/users.json.
Needs only the `cryptography` package (to sign the sign-in token).
"""
import argparse, base64, json, os, sys, time, urllib.parse, urllib.request

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
KEY = os.path.join(ROOT, 'config', 'firebase-admin.local.json')
SCOPE = 'https://www.googleapis.com/auth/datastore'


def b64(b):
    return base64.urlsafe_b64encode(b).rstrip(b'=').decode()


def access_token(sa):
    from cryptography.hazmat.primitives import hashes, serialization
    from cryptography.hazmat.primitives.asymmetric import padding
    now = int(time.time())
    head = b64(json.dumps({'alg': 'RS256', 'typ': 'JWT'}).encode())
    body = b64(json.dumps({'iss': sa['client_email'], 'scope': SCOPE, 'aud': sa['token_uri'], 'iat': now, 'exp': now + 3600}).encode())
    key = serialization.load_pem_private_key(sa['private_key'].encode(), password=None)
    sig = b64(key.sign(f'{head}.{body}'.encode(), padding.PKCS1v15(), hashes.SHA256()))
    data = urllib.parse.urlencode({'grant_type': 'urn:ietf:params:oauth:grant-type:jwt-bearer', 'assertion': f'{head}.{body}.{sig}'}).encode()
    with urllib.request.urlopen(urllib.request.Request(sa['token_uri'], data=data)) as r:
        return json.load(r)['access_token']


def call(token, url, body=None, method=None):
    req = urllib.request.Request(url, data=json.dumps(body).encode() if body is not None else None,
                                 method=method or ('POST' if body is not None else 'GET'),
                                 headers={'Authorization': f'Bearer {token}', 'Content-Type': 'application/json'})
    try:
        with urllib.request.urlopen(req) as r:
            return json.load(r)
    except urllib.error.HTTPError as e:
        sys.exit(f'error: Firestore said {e.code}: {e.read().decode()[:300]}')


def val(f):
    return next(iter(f.values())) if f else None


def main():
    ap = argparse.ArgumentParser(description=__doc__.splitlines()[0])
    ap.add_argument('--all', action='store_true', help='include requests already marked done')
    ap.add_argument('--done', metavar='ID', help='mark this request done')
    a = ap.parse_args()

    cfg = json.load(open(os.path.join(ROOT, 'config', 'users.json'), encoding='utf-8')).get('tweaks_firebase')
    if not cfg:
        sys.exit('error: config/users.json has no tweaks_firebase block, so the form is off.')
    if not os.path.exists(KEY):
        sys.exit(f'error: no service-account key at {KEY}.\n       Firebase console > Project settings > Service accounts > Generate new private key, then save it there.')
    sa = json.load(open(KEY, encoding='utf-8'))
    token = access_token(sa)
    base = f"https://firestore.googleapis.com/v1/projects/{cfg['projectId']}/databases/(default)/documents"

    if a.done:
        call(token, f"{base}/musicTweaks/{urllib.parse.quote(a.done)}?updateMask.fieldPaths=status&currentDocument.exists=true",
             {'fields': {'status': {'stringValue': 'done'}}}, method='PATCH')
        print(f'Marked {a.done} done.')
        return

    q = {'structuredQuery': {'from': [{'collectionId': 'musicTweaks'}], 'orderBy': [{'field': {'fieldPath': 'createdAt'}}]}}
    rows = [r['document'] for r in call(token, f'{base}:runQuery', q) if 'document' in r]
    by = {}
    for d in rows:
        f = d.get('fields', {})
        if not a.all and val(f.get('status')) == 'done':
            continue
        by.setdefault(val(f.get('person')) or '?', []).append((d['name'].rsplit('/', 1)[1], val(f.get('createdAt')) or '', val(f.get('status')), val(f.get('text')) or ''))
    if not by:
        print('No new requests.' if not a.all else 'No requests yet.')
        return
    for person in sorted(by):
        print(f'\n{person} ({len(by[person])})')
        for i, when, status, text in by[person]:
            print(f'  {when[:16].replace("T", " ")}  {i}{"  [done]" if status == "done" else ""}\n    {text}')
    print('\nMark one done: python3 scripts/tweaks.py --done ID')


if __name__ == '__main__':
    main()
