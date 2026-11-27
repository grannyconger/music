#!/usr/bin/env python3
"""Print the PROOFS secret for the chat Worker: {"<id>": "<hex>"} for every live person.

proof = SHA-256(passcode-derived key || "music-chat"), the same value the page computes after unlocking,
so only someone who knows a person's passcode can chat as them. Re-run and re-set the secret whenever a
passcode changes or someone goes live:
    python3 scripts/chat_proofs.py | (cd worker && npx wrangler secret put PROOFS)
"""
import base64, hashlib, json, os
ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
codes = json.load(open(os.path.join(ROOT, 'config', 'passcodes.local.json')))
people = [p for p in json.load(open(os.path.join(ROOT, 'config', 'users.json')))['people'] if p.get('status') == 'live']
out = {}
for p in people:
    k = json.load(open(os.path.join(ROOT, 'docs', 'data', p['id'], 'key.json')))
    key = hashlib.pbkdf2_hmac('sha256', codes[p['id']].strip().lower().encode(), base64.b64decode(k['salt']), k['iter'], 32)
    out[p['id']] = hashlib.sha256(key + b'music-chat').hexdigest()
print(json.dumps(out))
