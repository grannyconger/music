# Listening History

A static site for exploring a full Spotify Extended Streaming History export (2015 → today):
a story for every year, automatically found listening eras, lasting favorites and short obsessions,
rediscovery, seasonal binges, connections between artists (playlists from one artist to another, how you found
each favorite, bridge artists, similar artists you've never played), a searchable library, artist and song pages
(with "goes with" songs), and long-term patterns. Lists can be saved as Spotify playlists.

One site serves several people at **https://coachw.club/music/**. The main link asks "Who's listening?", then that
person's passcode. Each person's data is encrypted (AES-256-GCM, key from PBKDF2 of their passcode), so the public
repo holds no readable listening data. The device remembers the last person and their unlock, so the main link
goes straight to their page next time. Each person's page is `coachw.club/music/<id>/`. Pages are served from
`docs/` (GitHub Pages: `main` / `docs`).

## Folders on this computer

```
Spotify History/
  inbox/<id>/            drop a friend's Spotify zip here (see inbox/README.txt)
  exports/<id>/          raw exports, filed by scripts/import_exports.py (private, never in the repo)
    extended-YYYY-MM-DD/   Extended Streaming History (what the site builds from; newest wins)
    account-YYYY-MM-DD/    basic Account Data (can't be built)
    originals/             zips as received
  music/                 this repo
  notes/                 research notes
```

## Repo layout

```
config/users.json               everyone: id, public name, status (live | pending)
config/users/<id>/              settings.json, exclusions.json, artist_tags.json for one person
config/users/_template/         starting files for a new person (no personal rules)
config/passcodes.local.json     git-ignored passcodes (pack.py makes one up if missing)
config/artist_genres.json       shared Apple Music genre cache
scripts/person.py               --user handling and paths shared by every script
scripts/import_exports.py       inbox -> exports, sets up new people
scripts/build_data.py           raw export -> build/<id>/{meta,library,plays}.json
scripts/fetch_art.py            -> build/<id>/art.json
scripts/fetch_similar.py        -> build/<id>/similar.json
scripts/pack.py                 build/<id>/ -> docs/data/<id>/{bundle.bin,key.json} (encrypted)
scripts/social.py               docs/data/social.{bin,keys.json}: encrypted Friends summaries, openable by every live person
scripts/site.py                 docs/people.json, docs/index.html (picker), docs/<id>/index.html
templates/                      picker.html and app.html (edit these, not the generated pages)
docs/                           app.js, lock.js, picker.js, styles.css, 404.html + generated files
build/                          git-ignored plaintext output
```

## Adding a person

1. Ask them for **Extended streaming history** (spotify.com/account/privacy). The basic Account Data isn't enough.
2. Put the zip in `Spotify History/inbox/<id>/`, then run `python3 scripts/import_exports.py`.
3. Check `config/users/<id>/settings.json` (home timezone) and their name in `config/users.json`.
4. Build: `python3 scripts/build_data.py --user <id>`, then `fetch_art.py --user <id>`, then optionally `fetch_similar.py --user <id>`.
5. Set `"status": "live"`, then run `python3 scripts/pack.py --user <id>` (it prints their new passcode), `python3 scripts/social.py` (Friends data for everyone) and `python3 scripts/site.py`.
6. Preview (below), commit, push. Send them the link and passcode.
7. For Save to Spotify, add them as a user of the Spotify app (Development Mode allows 5).

## Rebuilding after a new export

Same as above: import it, then build, fetch, pack, social, site. Re-run `social.py` whenever anyone's data or passcode changes. Devices stay signed in unless the passcode changes.
Changing a passcode in `config/passcodes.local.json` and re-running `pack.py` signs everyone out of that page.

Preview: `cd docs && python3 -m http.server 8000 --bind 127.0.0.1` → http://127.0.0.1:8000 (use 127.0.0.1, not
localhost, so Spotify login works). The old address coachw.club/listening-history redirects to `/music/brian/`.

## Friends

Every signed-in person gets a **Friends** page comparing them with everyone else. It shows:
- taste match
- shared artists and songs, with a blend playlist
- who found an artist first (only counting the years when both histories exist)
- each friend's last 30 days
- their favorites you've never played
- year by year
- the club's top artists (everyone's last 24 months added up; nobody counts for more than 20% of the hours, and no one fan for more than half of an artist)

It is built from summaries only: artists with 30+ minutes, the top 400 songs, monthly hours. It never includes single plays or times. Each person's default filters are applied first.

## Ask (chat with Claude)

Each person's **Ask** page lets them ask questions about their own listening. The site is static, so the Claude API key lives in a small Cloudflare Worker (`worker/`), never in the page or the repo.

- **How a question runs:** the browser sends the conversation to the Worker. The Worker adds the system prompt and ten tool definitions and calls Claude (`claude-opus-5-5`, effort medium, refusal fallbacks on).
- **Where the tools run:** Claude asks for facts through the tools (overview, top items, artist, song, search, day, habits, eras, binges, friends). The browser runs them against the person's decrypted data with their filters applied, so only the answers leave the device.
- **Who can ask:** the Worker accepts only requests carrying the person's proof, `SHA-256(passcode key || "music-chat")`. It allows 30 questions per person per day, counted in Workers KV.

Setup, one time:
1. `cd worker && npm install && npx wrangler login`
2. `npx wrangler kv namespace create USAGE`, then paste the id into `wrangler.toml`
3. `npx wrangler secret put ANTHROPIC_API_KEY` (paste the key when asked)
4. `python3 ../scripts/chat_proofs.py | npx wrangler secret put PROOFS`
5. `npx wrangler deploy`, then put the printed URL in `config/users.json` as `chat_url` and run `scripts/site.py`

Re-run step 4 whenever a passcode changes or a new person goes live. Set a monthly spend limit in the Anthropic Console as the final guard.

## Cleaning applied by the build

- **Exact duplicate records** (identical in every field) are removed.
- **Same song, different release**: plays of the same title by the same artist are merged into one song.
- **VPN**: plays logged in `vpn_countries` (Japan, Romania, Poland) are treated as home listening and kept out of trips.
- **Times** are local: home timezone for US/VPN/unknown plays, the country's timezone on trips. Spotify stamps each stream when it *ended*; start times are back-calculated.

## Exclusion rules

`config/users/<id>/exclusions.json` lists that person's rules (artist names, track/album/show regexes, optional weekday + time window).
Each rule's `enabled` flag sets the site default; viewers can toggle rules in the **Exclusions** panel and turn
all of them off with **Personal only**. The **Excluded plays** page (`#/excluded`) shows what each rule removes.
Edit the person's `config/users/<id>/exclusions.json` and re-run `build_data.py --user <id>` to add or change rules.

## Privacy

The published data includes every track, podcast and audiobook played, with timestamps and the exclusion-rule
flags. It does **not** include IP addresses, usernames, devices, countries, trips or offline timestamps.
To publish country/trip or device data again, set `publish_countries` / `publish_devices` to `true` in
`config/users/<id>/settings.json` (the site's Places and Devices pages were removed and would need restoring).

The repository and the GitHub Pages site are public, but the listening data is encrypted per person. Older commits\n(before the move to coachw.club/music) still hold Brian's data unencrypted. The pages ask search engines not to index them.

## Design

The site follows a calm, presenter-style rule set: no cards, boxes, pills or gradients, square corners, big type and
white space. Colors keep one meaning everywhere (blue music, orange podcasts, green audiobooks, red excluded), and
shading appears only inside heatmaps.

## Cover art

`scripts/fetch_art.py` uses the Spotify Web API when `SPOTIFY_CLIENT_ID` and `SPOTIFY_CLIENT_SECRET` are set in a
git-ignored `.env` file (see `.env.example`); otherwise it falls back to Spotify's public oEmbed endpoint
(album/podcast/audiobook art, no artist photos). Secrets are only used locally; the site just stores image URLs.

## Save as a Spotify playlist

Playlist lists (eras, binges, forgotten favorites, "goes with", artist-to-artist paths, lifecycles) have a
**Save as a Spotify playlist** button. It logs in with Spotify using Authorization Code with PKCE, so only the
public Client ID is needed. `build_data.py` copies `SPOTIFY_CLIENT_ID` from `.env` into `meta.json`; the Client
Secret is never published. In the Spotify developer dashboard the app needs these Redirect URIs:
`https://coachw.club/music/` and `http://127.0.0.1:8000/` (the site root handles every person's login and sends them back to their page). In Spotify's Development Mode only
accounts added to the app (up to 5) can save; others see a message and can still use **Copy song links**.
The login is stored in the viewer's browser, and Spotify asks again after its refresh token expires.

**Full songs on desktop (Web Playback SDK).** The player bar has **Play full songs** on computers. It connects
Spotify with the extra playback scopes (`streaming user-read-email user-read-private user-modify-playback-state`),
loads Spotify's Web Playback SDK so the page becomes a Spotify device, and plays whole songs with the page's own
play/pause controls. It needs Spotify Premium, **Web Playback SDK** turned on in the app's dashboard settings, and
(in Development Mode) the account added under User Management. Without those, it explains why and plays the preview.
Phones keep the embed, and **Open in Spotify** opens the song in the Spotify app.

**Home Screen.** `docs/manifest.webmanifest` and `docs/icons/` let people add the site to an iPhone or Android
Home Screen. It then opens full screen with its own icon.

## Similar artists

`scripts/fetch_similar.py` matches each top artist to a MusicBrainz ID (exact name, high score only), asks
ListenBrainz's experimental similar-artists dataset for neighbours, and adds Deezer photos for artists you have
never played. The site uses it for **You might like** (Connections) and **Similar artists** (artist pages). No
Spotify API data is used for recommendations.
