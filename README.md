# iOS Spotify Music 🎵

An **iOS-theme, Spotify-style music app** built as a plain static site — no build step, no frameworks. It looks like an iPhone app (Dynamic Island, status bar, liquid-glass tab bar) and plays real chart music previews.

> **Note on playback:** songs play as **30-second previews** from Apple Music / iTunes — not full songs. That's the limit of the free, no-login iTunes APIs this app uses. This is a fan-made UI project and is not affiliated with Spotify or Apple; no Spotify logos or branding assets are used.

## Features

- **iOS look & feel** — full-screen on mobile; a centered iPhone frame with Dynamic Island and status bar on desktop. Liquid-glass (blurred, translucent) tab bar, cards and sheets, SF-system font stack, Spotify green (`#1DB954`) on black, rounded artwork, smooth transitions.
- **Home**
  - Time-aware greeting and quick-pick grid
  - **India's Top Songs** — live chart from the Apple iTunes RSS feed (`https://itunes.apple.com/in/rss/topsongs/limit=50/json`)
  - **Made for you** — trending picks from the iTunes Search API
  - Loading skeletons plus friendly error states with **Try again** if a fetch fails (offline / CORS) — never a blank app
- **Search** — live, debounced search via the iTunes Search API (`country=IN`), genre tiles, and recent searches saved on-device.
- **Playback** — 30-second previews via `HTMLAudioElement`:
  - Mini-player above the tab bar with progress bar and playing equaliser
  - Full-screen **Now Playing** sheet: big artwork, seek bar, play/pause, next/previous, **shuffle**, **repeat** (off / all / one), like button, and the full queue
  - Spacebar toggles play/pause, `Esc` closes sheets
- **Library** — **Liked Songs** plus your own **playlists** (create, add/remove songs, delete), all persisted in `localStorage`. No account needed.
- **Accessible** — real `<button>` controls, `aria-label`s, visible keyboard focus, alt text, `prefers-reduced-motion` support.
- **Installable-ish** — includes `manifest.webmanifest` + icon, so it can be added to a phone home screen from the browser.

## Run it locally

No install or build needed. Either:

1. **Just open it** — double-click `index.html` in your browser, or
2. **Serve the folder** (recommended, closest to how GitHub Pages behaves):

   ```bash
   cd ios-spotify-music-app
   python3 -m http.server 8000
   # then open http://localhost:8000
   ```

   Any static server works (`npx serve .`, VS Code Live Server, etc.). An internet connection is required for the chart, search and previews.

## Publish with GitHub Pages

1. Push this folder to a GitHub repository (the files should sit at the **root** of the repo, with `index.html` at the top level).
2. On GitHub, open the repo → **Settings** → **Pages**.
3. Under **Build and deployment → Source**, choose **Deploy from a branch**.
4. Pick branch **`main`** and folder **`/ (root)`**, then **Save**.
5. After a minute or so, your app is live at `https://<your-username>.github.io/<repo-name>/`.

Because everything is relative paths (`styles.css`, `app.js`, `manifest.webmanifest`), it works both at a domain root and under a `/<repo-name>/` sub-path.

## Tech stack

- **HTML / CSS / vanilla JavaScript** — zero dependencies, no CDN assets, no build step
- **Apple iTunes RSS** for India's Top Songs chart
- **iTunes Search API** for search + recommendations (no API key required)
- **`localStorage`** for liked songs, playlists and recent searches

## Folder structure

```
ios-spotify-music-app/
├── index.html            # App shell: Home / Search / Library, mini-player, Now Playing sheet
├── styles.css            # iOS liquid-glass + Spotify-green theme
├── app.js                # Data fetching, playback, queue, library, search
├── manifest.webmanifest  # PWA / home-screen metadata
├── icon.svg              # App icon (simple music-note mark)
├── .gitignore
└── README.md
```

## Limitations

- Previews are **30 seconds**; full-song playback would need a licensed streaming service/API with user login.
- Liked songs and playlists live in your browser's `localStorage` — they don't sync between devices and are cleared if you clear site data.
- Chart/search availability depends on Apple's public iTunes endpoints being reachable from your network.
