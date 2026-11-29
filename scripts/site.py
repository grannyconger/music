#!/usr/bin/env python3
"""Write the site's public pages from config/users.json.

  docs/people.json         [{id, name, status}] only: what the picker lists
  docs/index.html          the picker (from templates/picker.html)
  docs/<id>/index.html     each live person's page (from templates/app.html)
Asset links get ?v=<hash of app.js, lock.js, picker.js, styles.css>, so phones don't keep a stale copy after a deploy.
A live person must already have docs/data/<id>/bundle.bin (scripts/pack.py). Pages of people who are no longer
live are removed.

Usage: python3 scripts/site.py
"""
import hashlib, json, os, re, shutil, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
DOCS = os.path.join(ROOT, 'docs')
RESERVED = {'data', 'assets', 'templates'}


def render(tpl, **vals):
    s = open(os.path.join(ROOT, 'templates', tpl), encoding='utf-8').read()
    s = re.sub(r'^<!-- Template:.*?-->\n', '', s)
    for k, v in vals.items():
        s = s.replace('{{' + k + '}}', v)
    left = re.findall(r'{{\w+}}', s)
    if left:
        sys.exit(f'error: {tpl} has unfilled placeholders {left}')
    return s


def main():
    reg = json.load(open(os.path.join(ROOT, 'config', 'users.json'), encoding='utf-8'))
    people, chat_url = reg['people'], reg.get('chat_url', '')
    tweaks = reg.get('tweaks_firebase')  # public Firebase web config for the "Ask for a tweak" form, or None
    h = hashlib.sha256()
    for f in ('app.js', 'lock.js', 'picker.js', 'styles.css'):
        h.update(open(os.path.join(DOCS, f), 'rb').read())
    v = h.hexdigest()[:10]

    public, errors = [], []
    for p in people:
        pid, status = p['id'], p.get('status', 'pending')
        if pid in RESERVED or not re.match(r'^[a-z0-9][a-z0-9-]*$', pid):
            errors.append(f'"{pid}" is not a usable id (lowercase letters, numbers, hyphens; not {sorted(RESERVED)})'); continue
        if status == 'live' and not os.path.exists(os.path.join(DOCS, 'data', pid, 'bundle.bin')):
            errors.append(f'{pid} is live but has no data. Run: python3 scripts/pack.py --user {pid}'); continue
        public.append({'id': pid, 'name': p['name'], 'status': status})
    if errors:
        sys.exit('error: ' + '\n       '.join(errors))

    with open(os.path.join(DOCS, 'people.json'), 'w', encoding='utf-8') as f:
        json.dump({'people': public}, f, ensure_ascii=False, indent=1)
    with open(os.path.join(DOCS, 'index.html'), 'w', encoding='utf-8') as f:
        f.write(render('picker.html', V=v))
    for p in public:
        d = os.path.join(DOCS, p['id'])
        if p['status'] != 'live':
            if os.path.isdir(d): shutil.rmtree(d)
            continue
        name = p['name']
        os.makedirs(d, exist_ok=True)
        html = render('app.html', V=v, NAME=esc(name), NAME_POSSESSIVE=esc(name + "'s"),
                      PERSON_JSON=json.dumps({'id': p['id'], 'name': name}, ensure_ascii=False).replace('<', '\\u003c'),
                      CHAT_URL_JSON=json.dumps(chat_url),
                      TWEAKS_JSON=json.dumps(tweaks).replace('<', '\\u003c'))
        with open(os.path.join(d, 'index.html'), 'w', encoding='utf-8') as f:
            f.write(html)
    print(f'people.json: ' + ', '.join(f"{p['name']} ({p['status']})" for p in public) + f'; assets v={v}')


def esc(s):
    return s.replace('&', '&amp;').replace('<', '&lt;').replace('>', '&gt;').replace('"', '&quot;')


if __name__ == '__main__':
    main()
