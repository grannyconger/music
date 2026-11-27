"""Shared helper: which person a script is building for.

Every script takes `--user <id>` (an id from config/users.json). This module
removes that flag from sys.argv, so each script's own positional arguments
keep working, and it exposes that person's paths:

  CONFIG  config/users/<id>/          settings.json, exclusions.json, artist_tags.json
  BUILD   build/<id>/                 git-ignored plaintext output (meta, library, plays, art, similar)
  RAW     the person's raw export folder (settings.raw_data_dir, relative to the repo root)
"""
import json, os, sys

ROOT = os.path.dirname(os.path.dirname(os.path.abspath(__file__)))
USERS_PATH = os.path.join(ROOT, 'config', 'users.json')


def _fail(msg):
    sys.exit('error: ' + msg)


def users():
    if not os.path.exists(USERS_PATH):
        _fail(f'{USERS_PATH} is missing.')
    return json.load(open(USERS_PATH, encoding='utf-8'))['people']


def _take_user_flag():
    argv = sys.argv
    for i, a in enumerate(argv):
        if a == '--user' and i + 1 < len(argv):
            uid = argv[i + 1]; del argv[i:i + 2]; return uid
        if a.startswith('--user='):
            uid = a.split('=', 1)[1]; del argv[i]; return uid
    return None


ID = _take_user_flag()
_people = {p['id']: p for p in users()}
if not ID:
    _fail('pass --user <id>. Known people: ' + ', '.join(_people))
if ID not in _people:
    _fail(f'unknown person "{ID}". Known people: ' + ', '.join(_people) + ' (add them to config/users.json).')
PERSON = _people[ID]
CONFIG = os.path.join(ROOT, 'config', 'users', ID)
BUILD = os.path.join(ROOT, 'build', ID)
os.makedirs(BUILD, exist_ok=True)


def config(name, default=None):
    p = os.path.join(CONFIG, name)
    if not os.path.exists(p):
        if default is not None:
            return default
        _fail(f'{p} is missing. Copy config/users/_template/{name} to start.')
    return json.load(open(p, encoding='utf-8'))


SETTINGS = config('settings.json')
# Raw exports live outside the repo in ../exports/<id>/<kind>-<YYYY-MM-DD>/ (see scripts/import_exports.py).
# The newest extended-* folder is used unless settings.raw_data_dir overrides it.
EXPORTS = os.path.normpath(os.path.join(ROOT, '..', 'exports', ID))


def _newest_extended():
    import glob
    found = sorted(glob.glob(os.path.join(EXPORTS, 'extended-*')))
    return found[-1] if found else os.path.join(EXPORTS, 'extended-(none yet)')


RAW = (os.path.normpath(os.path.join(ROOT, SETTINGS['raw_data_dir'])) if SETTINGS.get('raw_data_dir')
       else _newest_extended())


def raw_files():
    """The Extended Streaming History files, with clear messages for the usual mistakes."""
    import glob
    if not os.path.isdir(RAW):
        acct = glob.glob(os.path.join(EXPORTS, 'account-*'))
        hint = ('\n  Only a basic "Account Data" export is on file. Ask for "Extended streaming history".' if acct else
                f'\n  Drop their Spotify zip in ../inbox/{ID}/ and run: python3 scripts/import_exports.py')
        _fail(f'no Extended Streaming History export found for {ID} ({RAW}){hint}')
    files = sorted(glob.glob(os.path.join(RAW, 'Streaming_History_*.json')))
    if not files:
        hint = ''
        if glob.glob(os.path.join(RAW, 'StreamingHistory_music_*.json')):
            hint = ('\n  This folder is the basic "Account Data" export (StreamingHistory_music_*.json).'
                    '\n  The site needs "Extended streaming history": spotify.com/account/privacy -> Download your data.')
        _fail(f'no Streaming_History_*.json files in {RAW}{hint}')
    return files


def build_path(name):
    return os.path.join(BUILD, name)


def need_build(name):
    p = build_path(name)
    if not os.path.exists(p):
        _fail(f'{p} not found. Run: python3 scripts/build_data.py --user {ID}')
    return p
