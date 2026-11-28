# J.A.R.V.I.S. — your PC's AI co-pilot

A desktop app for Windows (also runs on macOS and Linux) that sits on your PC and:

- **Talks to you.** It's an AI chatbot powered by Claude, with a dry British wit, that can *actually do things* on your computer: launch games, open and close apps, play music, run commands, check your PC's health, look things up on the web, and remember your preferences. It can read its replies aloud.
- **Shows a live dashboard.** You get CPU, GPU, RAM, network and disk with live graphs, what's open right now, the heaviest processes, today's screen time per app, gaming hours over the last 7 days, and a timeline of everything that's happened: apps opened or closed, games started and stopped, music, alerts and permission prompts.
- **Knows your games.** It finds your **Steam** library automatically (every library folder), plus **Epic Games** installs and any game you add yourself. It reads your real Steam playtime and last-played dates, shows cover art, and launches games through Steam.
- **Recommends what to play.** You get picks like *Jump back in*, *On a streak*, *Rediscover* (lots of hours, not touched in a month), *Fresh update* and *Never played*, or you can ask JARVIS to pick for you.
- **Game Mode.** One button switches to the High Performance power plan, closes distractions, opens Discord (or anything else), starts your **YouTube Music** playlist and launches the game. When you finish, the power plan goes back to how it was.
- **YouTube Music built in.** You sign in once and JARVIS can play your playlists, links or any search ("play some synthwave"). It has play/pause/next controls in the app, the tray and your keyboard media keys.

Press **Ctrl + Alt + J** anywhere to summon JARVIS. Press **Ctrl + K** inside the app to quickly launch a game, open an app or ask something.

---

## Install (Windows)

1. Install **Node.js LTS** from <https://nodejs.org> (one time).
2. Download this folder (`jarvis/`).
3. Double-click **`Start JARVIS.bat`**. The first run installs everything, which takes a minute or two.

### Make it a proper installed app

In the `jarvis` folder, open a command window (click the address bar, type `cmd`, press Enter) and run:

```bash
npm run install-app
```

This copies JARVIS to `%LOCALAPPDATA%\Programs\JARVIS`, adds it to the Start menu and desktop, and lists it in **Settings → Apps → Installed apps** so you can uninstall it like any program. You don't need admin rights. Afterwards you can delete the downloaded folder. Turn on **Settings → System → Start JARVIS when the PC starts** so it's always in the tray. Your settings and API key carry over.

To update later, download the new version and run `npm install` and `npm run install-app` again.

### From a terminal

```bash
cd jarvis
```

```bash
npm install
```

```bash
npm start
```

To build a traditional setup .exe instead, run `npm run dist` (Windows), `npm run dist:mac` or `npm run dist:linux`.

---

## First-time setup

1. **Set up the free AI brain** in **Settings → AI brain**. Click **Install Ollama** (the free program that runs AI on your graphics card), then **Download model**. The default model is Qwen 3.8 27B (about 18 GB, best on a 24 GB card like an RTX 4090). Smaller options are listed for weaker GPUs. It's free, private and works offline. While you're gaming, JARVIS frees the GPU memory so your game gets all of it.
   *Optional:* switch the brain to **Claude** and add an API key from <https://console.anthropic.com/settings/keys> for the smartest answers and web search. That one is paid per use.
2. **Sign in to YouTube Music** once: go to **Game Mode → Open player** and log in. After that JARVIS can play your own playlists.
3. **Make a Game Mode preset**: pick a game, paste a YouTube Music playlist link, and list the apps to open (e.g. `Discord`) and close (e.g. `chrome`).
4. Optional: tell JARVIS your name in **Settings → Voice & you**, pick a voice, and turn on *Speak replies out loud*.

If Steam isn't found automatically, set its folder in **Settings → Games & music**.

---

## Reach me when I'm away

JARVIS can call your phone if something goes wrong while you're away from the PC: an alert like overheating or a full disk, a task stuck waiting for your Allow/Deny, a failed task, or a finished model download. You can also say *"call me when that's done"*. You count as away after a few minutes idle (you choose how many) or when the screen is locked. Set it up in **Settings → Reach me when I'm away**:

- **Telegram call (free):** JARVIS rings your Telegram app and reads the problem out loud. Install Telegram with your number, send **Start** to **@CallMeBot_txtbot** once, then click **Send test**.
- **Real phone call (Twilio, pennies per call):** rings your actual number. Create a Twilio account (the free trial can call your own verified number), then paste your Account SID, Auth Token and Twilio number.
- **Urgent phone notification (free, optional):** through the ntfy app, as a backup.

Your number is stored only on your PC, and JARVIS won't call about the same problem more than once every 30 minutes, or more than 4 times an hour.

## Things to say to JARVIS

- "What should I play tonight?"
- "Launch CS2" / "open elden ring" / "start gta"
- "Get me ready to game": runs your Game Mode preset
- "Play my gaming playlist" / "play some lofi" / "skip this song" / "turn the music down to 30"
- "Open Discord and Spotify" / "close chrome"
- "How's my PC doing?" / "What's eating my RAM?" / "Is anything running hot?"
- "What have I been doing today?" / "How much did I play this week?"
- "Any news or patch notes for the games I play?"
- "Set volume to 40" / "lock my PC"
- "Remember I main Jett in Valorant"
- Anything else: JARVIS can run PowerShell commands (for example "how much free space is on D:", "what's my IP", "install VLC with winget").

---

## Safety

JARVIS has real access to your PC. By default it **asks before** anything risky: running shell commands, closing apps, and sleep, restart or shut down. A native *Allow / Deny* box shows exactly what it wants to run. Every decision is logged in **Activity → Permissions**. If you want it fully hands-free, turn off *Ask before risky actions* in Settings.

Everything JARVIS tracks (screen time, sessions, activity, chat) is stored only on your PC, in `%APPDATA%\JARVIS`. The only things sent over the internet are your chat with Claude and the web pages it opens (Steam cover art, YouTube Music).

---

## How it's built

| Part | File |
|---|---|
| Window, tray, global hotkey, IPC | `main.js`, `preload.js` |
| UI (HTML / CSS / JS, no framework) | `renderer/index.html`, `renderer/styles.css`, `renderer/app.js` |
| AI brain (free local AI or Claude, plus the tools) | `src/ai.js`, `src/local-ai.js`, `src/tools.js` |
| Steam / Epic / custom library and recommendations | `src/games.js`, `src/vdf.js` |
| Live stats, open windows, screen time, game detection | `src/monitor.js`, `src/system.js` |
| YouTube Music player | `src/music.js` |
| Game Mode | `src/gamemode.js` |
| Settings and history storage | `src/store.js` |

- **Free brain (default):** an open model running locally through Ollama's chat API with tool calling (`src/local-ai.js`). JARVIS unloads it from the GPU when a game starts.
- **Claude brain (optional):** Claude Opus 5.5 by default (Sonnet, Haiku or Fable selectable) through the official `@anthropic-ai/sdk`, with streaming, prompt caching and server-side model fallback.
- Both use the same tools, and the agent loop runs inside the app because every tool acts on your machine.
- Game detection on Windows reads Steam's `RunningAppID` and matches open windows to game install folders, so it also tracks Epic and custom games.
- Run the tests with `npm test`.
