# Loadout

A single-page app for looking up games and apps: reviews, advanced reviews, real player ratings, best picks per theme, and Loadout Pro.

There are two builds from the same source:

- `index.html`: the Claude artifact demo, with a demo store and demo Pro.
- `site/`: the real website, with Google and email sign-in (Firebase) and a real Pro subscription (Stripe). Games and gift cards link to the official stores. To put it online, follow [SETUP.md](SETUP.md). The server code is in `backend/` (`firebase.json` sits in this folder).

## Loadout Gaming

A chat app for gaming groups, in the style of Discord: servers with text channels, invite links, direct messages, replies, edits, reactions, mentions, spoilers, typing indicators, unread markers, "looking for group" posts, "now playing" status, and owner tools (rename, channels, new invite, kick, ban, delete). There's no voice chat. The source is `src/gaming/app.html`, and there are two builds:

- `gaming.html`: the artifact demo. Sample members, and everything is saved in the browser.
- `site/gaming/`: the real app on the same Firebase project as the website (`/gaming/` on your site), with Google or email sign-in and live sync through Firestore. Who can read or write what is enforced by `backend/firestore.rules`. The rules tests run on the local emulator:

```sh
cd loadout/backend/rules-test && npm install && npm test   # needs Java 21+
```

Both are generated. Edit the files in `src/` (and `site.config.json` for the website), then rebuild:

```sh
python3 loadout/tools/build.py
```

## Real pictures and player ratings

`tools/fetch_store_data.py` imports pictures, ratings and review excerpts from Steam, the Apple App Store, Google Play, the PlayStation Store and Wikipedia into `data/store.json` and the sprite sheets in `img/`. It needs network access to those sites and Pillow:

```sh
pip install pillow
python3 loadout/tools/fetch_store_data.py
python3 loadout/tools/build.py
```

If a search matches the wrong title, pin the right one in `src/store-overrides.json` (Steam app id, App Store id, Google Play package, PlayStation concept id or Wikipedia title), or set a source to `false` to skip it.

## Full catalog (All platforms)

`tools/fetch_app_catalog.py` imports up to 1,200 top titles per platform into `data/catalog.json`, with one picture sprite per platform in `img/cat-*.jpg`:

| Platform | Source | Ratings |
| --- | --- | --- |
| iPhone, iPad | App Store top charts in every category, iTunes Lookup API | App Store stars and count |
| Mac | iTunes Search API across topic keywords (Apple's Mac chart feeds are retired) | Mac App Store stars and count |
| Android | Google Play category pages and app pages | Google Play stars and count |
| Steam | Steam top sellers | % positive and review count |
| PlayStation | PlayStation Store top sellers and product pages | Star rating and count |
| Xbox | Xbox store browse pages | Star rating and count |
| Nintendo Switch | Wikipedia's lists of Switch and Switch 2 games | None (Nintendo publishes no ratings) |

```sh
python3 loadout/tools/fetch_app_catalog.py            # uses per-platform checkpoints in .cache/catalog
python3 loadout/tools/fetch_app_catalog.py --refresh  # fetch everything again
python3 loadout/tools/build.py
```

When publishing, include every `img/*.jpg` file alongside `index.html`.

## Weekly refresh

A scheduled routine ("Loadout weekly ratings refresh", Mondays 05:47 UTC) reruns both importers with `--refresh`, rebuilds, commits, pushes and republishes the page. It skips any platform whose title count drops more than 10%.
