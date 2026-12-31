# iOS Spotify Music 🎵

An **iOS-theme, Spotify-style music app** with **free full songs — no login** — built as a plain static site and an **installable real app (PWA)**. No build step, no frameworks. It looks like an iPhone app (Dynamic Island, status bar, liquid-glass tab bar) and plays complete songs, not 30-second previews.

**Live app:** https://icravefyt.github.io/ios-spotify-music-app/

> **Honest catalogue note:** full songs stream free from **[Audius](https://audius.co)** independent artists via its public API — this is **not** the Spotify/Bollywood catalogue, so some chart hits won't be here. Bollywood, Punjabi and Hindi searches return whatever full tracks Audius artists have uploaded. This is a fan-made UI project, not affiliated with Spotify; no Spotify logos or branding assets are used.

## Install the real app 📱

- **Android (Chrome):** open the live link → tap **Install app** in the app (or browser menu ⋮ → **Install app / Add to Home screen**). You get a home-screen icon, fullscreen app, and offline app shell.
- **iPhone (Safari):** open the live link → **Share** ⎙ → **Add to Home Screen** → **Add**.
- **Desktop (Chrome/Edge):** open the live link → install icon in the address bar.

## Features

- **Full songs, free, no login** — Audius trending + search streaming complete tracks (real durations, seek over the full song, `FULL` pill on every song).
- **iOS look & feel** — full-screen on mobile; centered iPhone frame with Dynamic Island and status bar on desktop. Liquid-glass (blurred, translucent) tab bar, cards and sheets, SF-system font stack, Spotify green (`#1DB954`) on black.
- **Home**
  - Time-aware greeting, quick-pick grid, genre chips (Bollywood / Punjabi / Hindi / Pop / Hip-Hop / Electronic)
  - **Made for you** — fresh full-song picks
  - **Trending Now** — Audius trending full songs, ranked, with Play all
  - Loading skeletons plus friendly error states with **Try again** — never a blank app
- **Search** — live, debounced Audius track search, browse tiles, recent searches saved on-device.
- **Playback**
  - Mini-player above the tab bar with progress bar and playing equaliser
  - Full-screen **Now Playing**: big artwork, full-duration seek bar, play/pause, next/previous, **shuffle**, **repeat** (off / all / one), like, add-to-playlist, queue
  - Lock-screen / notification controls via the Media Session API
  - Spacebar toggles play/pause, `Esc` closes sheets
- **Library** — **Liked Songs** plus your own **playlists** (create, add/remove, delete), persisted in `localStorage`. Likes/playlists from the old 30-second-preview version are migrated and kept playable, labelled `PREVIEW`.
- **My MP3s** — add your own audio files from your phone; they are stored on-device (IndexedDB) and play **full and offline**, with delete. Nothing is uploaded.
- **Installable PWA** — `manifest.webmanifest` (192/512 PNG + maskable icons), service worker caching the app shell for instant/offline launch (audio/API are network-only, never cached), install prompt banner with iOS fallback hint.
- **Accessible** — real `<button>` controls, `aria-label`s, visible keyboard focus, alt text, `prefers-reduced-motion` support.

## Run it locally

No install or build needed. Serve the folder (recommended — service workers and install need http(s) or localhost):

```bash
cd ios-spotify-music-app
python3 -m http.server 8000
# then open http://localhost:8000
```

Opening `index.html` directly also works for browsing/playback, but PWA install and the service worker require a server. An internet connection is required for Audius songs/search; your MP3s and the app shell work offline once installed.

## Publish with GitHub Pages

1. Push this folder to a GitHub repository (files at the **root**, `index.html` at the top level).
2. Repo → **Settings** → **Pages** → Source: **Deploy from a branch**, branch **`main`**, folder **`/ (root)`** → **Save**.
3. Live at `https://<your-username>.github.io/<repo-name>/`.

All paths are relative, so it works at a domain root and under a `/<repo-name>/` sub-path.

## Tech stack

- **HTML / CSS / vanilla JavaScript** — zero dependencies, no CDN assets, no build step
- **Audius public API** (`api.audius.co`) for trending, search and full-song streams (no key/login)
- **`localStorage`** for liked songs, playlists and recent searches; **IndexedDB** for your MP3 files
- **Service worker + Web App Manifest** for installability and offline shell

## Folder structure

```
ios-spotify-music-app/
├── index.html            # App shell: Home / Search / Library, mini-player, Now Playing
├── styles.css            # iOS liquid-glass + Spotify-green theme
├── app.js                # Audius data, full playback, queue, library, MP3s, install
├── sw.js                 # Service worker (offline app shell)
├── manifest.webmanifest  # PWA install metadata
├── icon-192.png          # App icon 192×192
├── icon-512.png          # App icon 512×512 (incl. maskable)
├── icon.svg              # Vector icon (simple music-note mark)
├── .gitignore
└── README.md
```

## Limitations

- Catalogue is Audius independent artists — not Spotify/Bollywood hits; full licensed catalogue playback would need a service like Spotify Premium with user login.
- Liked songs, playlists and MP3s live on your device only — they don't sync between devices and are cleared if you clear site data.
- Streaming needs internet; only the app shell and your own MP3s work offline.
