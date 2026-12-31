"use strict";
/* iOS Spotify Music — vanilla JS, no build step.
   Full songs: Audius public API (free, no login/key, independent artists).
   Plus your own MP3s (IndexedDB, offline). Legacy 30s-preview likes/playlists
   from the previous version are migrated and kept playable, labelled PREVIEW. */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const APP_NAME = "ios-spotify-music-app";
const AUDIUS = "https://api.audius.co/v1";
const LS = { liked: "ios-spotify-liked", playlists: "ios-spotify-playlists", recent: "ios-spotify-recent", installDismissed: "ios-spotify-install-dismissed" };

const audio = $("#audio");
const trackById = new Map();

const state = {
  lists: { top: [], made: [], search: [], detail: [], queue: [], mp3: [] },
  queue: [],
  queueContext: "Trending Now",
  currentIndex: -1,
  shuffle: false,
  repeat: 0, // 0 off, 1 all, 2 one
  liked: load(LS.liked, { order: [], tracks: {} }),
  playlists: load(LS.playlists, []),
  recent: load(LS.recent, []),
  mp3s: [], // metadata only; blobs live in IndexedDB
  detail: null, // {type:"liked"|"mp3"} | {type:"playlist", id}
  searchToken: 0,
};

function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; }
  catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode / quota */ }
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmt(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  sec = Math.round(sec);
  return Math.floor(sec / 60) + ":" + String(sec % 60).padStart(2, "0");
}
function register(tracks) { tracks.forEach((t) => trackById.set(String(t.id), t)); return tracks; }
function currentTrack() { return state.queue[state.currentIndex] || null; }
function isLiked(id) { return Boolean(state.liked.tracks[String(id)]); }

let toastTimer;
function toast(msg) {
  const el = $("#toast");
  el.textContent = msg;
  el.hidden = false;
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => { el.hidden = true; }, 2600);
}

/* ---------------- Track model + legacy migration ----------------
   Unified track: {id, source:"audius"|"local"|"preview", audiusId?, title,
   artist, album, artwork, streamUrl, durationSec}
   Old preview tracks: {id, title, artist, artwork, previewUrl, durationMs}. */
function normalizeStored(t) {
  if (!t || typeof t !== "object") return null;
  if (t.source && t.streamUrl !== undefined) return t;
  if (t.previewUrl) {
    return {
      id: String(t.id), source: "preview",
      title: t.title || "Unknown title", artist: t.artist || "Unknown artist",
      album: t.album || "", artwork: t.artwork || "icon-192.png",
      streamUrl: t.previewUrl, durationSec: 30,
    };
  }
  return null; // incompatible entry: safely dropped
}
function migrateLibrary() {
  const order = [], tracks = {};
  (state.liked.order || []).forEach((id) => {
    const t = normalizeStored(state.liked.tracks?.[id]);
    if (t) { tracks[String(t.id)] = t; order.push(String(t.id)); }
  });
  state.liked = { order, tracks };
  state.playlists = (Array.isArray(state.playlists) ? state.playlists : [])
    .filter((p) => p && p.id && p.name)
    .map((p) => ({ id: p.id, name: p.name, tracks: (p.tracks || []).map(normalizeStored).filter(Boolean) }));
  save(LS.liked, state.liked);
  save(LS.playlists, state.playlists);
}
/* Never persist blob: URLs or signed stream URLs are fine, but local MP3
   object URLs die on reload — strip them; playback re-resolves from IndexedDB. */
function storable(track) {
  const copy = { ...track };
  if (copy.source === "local") copy.streamUrl = "";
  delete copy._retried;
  return copy;
}

/* ---------------- Audius data (full songs, no login) ---------------- */
async function fetchJSON(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 20000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally { clearTimeout(timer); }
}

function normalizeAudius(t) {
  const art = t.artwork || {};
  return {
    id: "audius:" + t.id,
    source: "audius",
    audiusId: t.id,
    title: (t.title || "Unknown title").trim(),
    artist: t.user?.name || t.user?.handle || "Unknown artist",
    album: t.genre || "",
    artwork: art["480x480"] || art["150x150"] || art["1000x1000"] || "icon-192.png",
    streamUrl: t.stream?.url || `${AUDIUS}/tracks/${t.id}/stream?app_name=${APP_NAME}`,
    durationSec: Number(t.duration) || 0,
  };
}
function playableAudius(list) {
  return (list || []).filter((t) =>
    t && t.id && t.is_streamable !== false && !t.is_delete && !t.is_stream_gated)
    .map(normalizeAudius);
}
async function audiusTrending(limit = 50) {
  const data = await fetchJSON(`${AUDIUS}/tracks/trending?app_name=${APP_NAME}&limit=${limit}`);
  return register(playableAudius(data.data));
}
async function audiusSearch(term, limit = 50) {
  const data = await fetchJSON(
    `${AUDIUS}/tracks/search?query=${encodeURIComponent(term)}&app_name=${APP_NAME}&limit=${limit}`);
  return register(playableAudius(data.data));
}

/* ---------------- Rendering ---------------- */
function eqHtml() { return `<span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>`; }
function pillFor(track) {
  if (track.source === "preview") return `<span class="preview-pill" title="Old 30-second preview from the previous version">PREVIEW</span>`;
  if (track.source === "local") return `<span class="full-pill" title="Your MP3 — full song, offline">MP3</span>`;
  return `<span class="full-pill" title="Full song">FULL</span>`;
}
function kindLabel(track) {
  return track.source === "preview" ? "30s preview" : track.source === "local" ? "your MP3 · full song" : "full song";
}

function songRow(track, { list, index, rank = null, removeFrom = null }) {
  const liked = isLiked(track.id);
  const dur = track.durationSec ? ` · ${fmt(track.durationSec)}` : "";
  return `<li class="song-row" data-track-id="${esc(track.id)}">
    ${rank !== null ? `<span class="rank">${rank}</span>` : ""}
    <button class="song-main" type="button" data-action="play" data-list="${list}" data-index="${index}"
      aria-label="Play ${esc(track.title)} by ${esc(track.artist)} (${kindLabel(track)})">
      <img src="${esc(track.artwork)}" alt="" width="50" height="50" loading="lazy" />
      <span class="song-meta"><strong>${esc(track.title)}</strong><small>${esc(track.artist)}${dur}</small></span>
      ${eqHtml()}
    </button>
    ${pillFor(track)}
    <button class="icon-btn ${liked ? "liked" : ""}" type="button" data-action="like" data-id="${esc(track.id)}"
      aria-label="${liked ? "Remove from" : "Add to"} Liked Songs: ${esc(track.title)}" aria-pressed="${liked}">${liked ? "♥" : "♡"}</button>
    ${removeFrom
      ? `<button class="icon-btn" type="button" data-action="remove" data-id="${esc(track.id)}" data-playlist="${esc(removeFrom)}" aria-label="Remove ${esc(track.title)}">${removeFrom === "__mp3" ? "🗑" : "✕"}</button>`
      : `<button class="icon-btn" type="button" data-action="add" data-id="${esc(track.id)}" aria-label="Add ${esc(track.title)} to a playlist">＋</button>`}
  </li>`;
}

function renderList(el, tracks, listName, opts = {}) {
  el.innerHTML = tracks.map((t, i) =>
    songRow(t, { list: listName, index: i, rank: opts.ranked ? i + 1 : null, removeFrom: opts.removeFrom || null })
  ).join("");
  refreshDynamic();
}

function stateBox(title, msg, retryId) {
  return `<div class="state-box"><strong>${esc(title)}</strong><p>${esc(msg)}</p>
    <button class="retry-btn" type="button" id="${retryId}">Try again</button></div>`;
}

function renderQuick(tracks) {
  $("#quickGrid").innerHTML = tracks.slice(0, 6).map((t, i) =>
    `<button class="quick-item" type="button" data-action="play" data-list="top" data-index="${i}"
       data-track-id="${esc(t.id)}" aria-label="Play ${esc(t.title)} by ${esc(t.artist)} (full song)">
       <img src="${esc(t.artwork)}" alt="" width="56" height="56" loading="lazy" /><span>${esc(t.title)}</span>
     </button>`).join("");
}

function renderMade(tracks) {
  $("#madeRow").innerHTML = tracks.map((t, i) =>
    `<button class="card" type="button" data-action="play" data-list="made" data-index="${i}"
       data-track-id="${esc(t.id)}" aria-label="Play ${esc(t.title)} by ${esc(t.artist)} (full song)">
       <img src="${esc(t.artwork)}" alt="Artwork for ${esc(t.title)}" width="148" height="148" loading="lazy" />
       <strong>${esc(t.title)}</strong><small>${esc(t.artist)} · ${fmt(t.durationSec)}</small>
     </button>`).join("");
  refreshDynamic();
}

/* ---------------- Home data ---------------- */
async function loadTop() {
  $("#topState").innerHTML = `<div class="skeleton row-skel"></div><div class="skeleton row-skel"></div><div class="skeleton row-skel"></div>`;
  try {
    const tracks = await audiusTrending(50);
    if (!tracks.length) throw new Error("Empty chart");
    state.lists.top = tracks;
    $("#topState").innerHTML = "";
    renderQuick(tracks);
    renderList($("#topList"), tracks, "top", { ranked: true });
  } catch {
    $("#quickGrid").innerHTML = "";
    $("#topList").innerHTML = "";
    $("#topState").innerHTML = stateBox("Couldn't load trending full songs",
      "Check your connection and try again. Search, your library and your MP3s still work.", "retryTop");
    $("#retryTop").addEventListener("click", loadTop);
  }
}

async function loadMade() {
  const queries = ["bollywood", "punjabi", "hindi lofi", "pop", "hip hop", "electronic"];
  const q = queries[new Date().getDate() % queries.length];
  try {
    const tracks = await audiusSearch(q, 20);
    if (!tracks.length) throw new Error("Empty");
    state.lists.made = tracks;
    renderMade(tracks);
  } catch {
    $("#madeRow").innerHTML = `<p class="empty-note">Couldn't load recommendations right now.</p>`;
  }
}

/* ---------------- Search ---------------- */
const GENRES = [
  ["Bollywood", "#e13300"], ["Punjabi", "#7358ff"], ["Hindi", "#e8115b"],
  ["Hip-Hop", "#bc5900"], ["Pop", "#148a08"], ["Lo-Fi", "#0d73ec"],
  ["Electronic", "#a56752"], ["Workout", "#777777"],
];
function renderGenres() {
  $("#genreGrid").innerHTML = GENRES.map(([name, color]) =>
    `<button class="genre-tile" type="button" data-genre="${esc(name)}" style="background:${color}">${esc(name)}</button>`).join("");
}
function renderRecent() {
  $("#recentWrap").hidden = !state.recent.length;
  $("#recentRow").innerHTML = state.recent.map((r) =>
    `<button class="chip" type="button" data-recent="${esc(r)}">${esc(r)}</button>`).join("");
}

let searchDebounce;
async function runSearch(term) {
  term = term.trim();
  const token = ++state.searchToken;
  $("#clearSearch").hidden = !term;
  if (!term) {
    $("#searchIdle").hidden = false;
    $("#searchState").innerHTML = "";
    $("#searchResults").innerHTML = "";
    state.lists.search = [];
    return;
  }
  $("#searchIdle").hidden = true;
  $("#searchState").innerHTML = `<div class="skeleton row-skel"></div><div class="skeleton row-skel"></div><div class="skeleton row-skel"></div>`;
  try {
    const tracks = await audiusSearch(term, 50);
    if (token !== state.searchToken) return; // stale response
    state.lists.search = tracks;
    if (!tracks.length) {
      $("#searchResults").innerHTML = "";
      $("#searchState").innerHTML = stateBox(`No full songs for “${term}”`,
        "Audius has independent artists, so some hits won't be here. Try Bollywood, Punjabi, Hindi or an artist name.", "retrySearch");
      $("#retrySearch").addEventListener("click", () => { $("#searchInput").value = ""; runSearch(""); $("#searchInput").focus(); });
      return;
    }
    $("#searchState").innerHTML = "";
    renderList($("#searchResults"), tracks, "search");
    state.recent = [term, ...state.recent.filter((r) => r.toLowerCase() !== term.toLowerCase())].slice(0, 8);
    save(LS.recent, state.recent);
    renderRecent();
  } catch {
    if (token !== state.searchToken) return;
    $("#searchResults").innerHTML = "";
    $("#searchState").innerHTML = stateBox("Search didn't work",
      "Check your connection and try again.", "retrySearch");
    $("#retrySearch").addEventListener("click", () => runSearch(term));
  }
}

function goSearch(term) {
  switchTab("search");
  $("#searchInput").value = term;
  runSearch(term);
}

/* ---------------- My MP3s (IndexedDB, full + offline) ---------------- */
const IDB = { name: "ios-spotify-music", store: "mp3s" };
function idbOpen() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(IDB.name, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(IDB.store, { keyPath: "id" });
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbAll() {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const req = db.transaction(IDB.store).objectStore(IDB.store).getAll();
    req.onsuccess = () => resolve(req.result || []);
    req.onerror = () => reject(req.error);
  });
}
async function idbPut(record) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB.store, "readwrite");
    tx.objectStore(IDB.store).put(record);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
async function idbGet(id) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const req = db.transaction(IDB.store).objectStore(IDB.store).get(id);
    req.onsuccess = () => resolve(req.result || null);
    req.onerror = () => reject(req.error);
  });
}
async function idbDelete(id) {
  const db = await idbOpen();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(IDB.store, "readwrite");
    tx.objectStore(IDB.store).delete(id);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}
function mp3Track(meta) {
  return {
    id: meta.id, source: "local",
    title: meta.title, artist: "My MP3", album: "On this device",
    artwork: "icon-192.png", streamUrl: "", durationSec: meta.durationSec || 0,
  };
}
async function loadMp3s() {
  try {
    const rows = await idbAll();
    state.mp3s = rows.sort((a, b) => (b.addedAt || 0) - (a.addedAt || 0));
  } catch { state.mp3s = []; }
  state.lists.mp3 = register(state.mp3s.map(mp3Track));
  renderLibrary();
}
function probeDuration(file) {
  return new Promise((resolve) => {
    const url = URL.createObjectURL(file);
    const probe = new Audio();
    const done = (v) => { URL.revokeObjectURL(url); resolve(v); };
    probe.addEventListener("loadedmetadata", () => done(isFinite(probe.duration) ? probe.duration : 0), { once: true });
    probe.addEventListener("error", () => done(0), { once: true });
    probe.src = url;
  });
}
async function addMp3Files(files) {
  const audioFiles = [...files].filter((f) => f.type.startsWith("audio") || /\.(mp3|m4a|wav|ogg)$/i.test(f.name));
  if (!audioFiles.length) { toast("No audio files selected"); return; }
  let added = 0;
  for (const file of audioFiles) {
    try {
      const durationSec = await probeDuration(file);
      await idbPut({
        id: "local:" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 8),
        title: file.name.replace(/\.[^.]+$/, ""),
        blob: file, durationSec, addedAt: Date.now(),
      });
      added++;
    } catch { /* skip unreadable file */ }
  }
  await loadMp3s();
  toast(added ? `Added ${added} song${added === 1 ? "" : "s"} — full & offline ♫` : "Couldn't add those files");
  if (added && state.detail?.type !== "mp3") openDetail({ type: "mp3" });
}
async function deleteMp3(id) {
  try { await idbDelete(id); } catch { /* already gone */ }
  await loadMp3s();
  toast("MP3 deleted from this device");
}

/* ---------------- Library ---------------- */
function likedTracks() {
  return state.liked.order.map((id) => state.liked.tracks[id]).filter(Boolean);
}
function saveLiked() { save(LS.liked, state.liked); }
function savePlaylists() { save(LS.playlists, state.playlists); }

function toggleLike(track) {
  if (!track) return;
  const id = String(track.id);
  if (isLiked(id)) {
    delete state.liked.tracks[id];
    state.liked.order = state.liked.order.filter((x) => x !== id);
    toast("Removed from Liked Songs");
  } else {
    state.liked.tracks[id] = storable(track);
    state.liked.order.unshift(id);
    toast("Added to Liked Songs ♥");
  }
  saveLiked();
  renderLibrary();
  refreshDynamic();
}

function renderLibrary() {
  const liked = likedTracks();
  register(liked);
  $("#likedCount").textContent = `${liked.length} song${liked.length === 1 ? "" : "s"}`;
  $("#mp3Count").textContent = state.mp3s.length
    ? `${state.mp3s.length} song${state.mp3s.length === 1 ? "" : "s"} · full & offline`
    : "Add your own songs — full & offline";
  $("#playlistEmpty").hidden = state.playlists.length > 0;
  $("#playlistList").innerHTML = state.playlists.map((p) => {
    const first = p.tracks[0];
    return `<button class="playlist-row" type="button" data-open-playlist="${esc(p.id)}"
        aria-label="Open playlist ${esc(p.name)}, ${p.tracks.length} songs">
      <span class="playlist-art">${first?.artwork ? `<img src="${esc(first.artwork)}" alt="" />` : "♪"}</span>
      <span class="song-meta"><strong>${esc(p.name)}</strong><small>Playlist · ${p.tracks.length} song${p.tracks.length === 1 ? "" : "s"}</small></span>
      <span class="chevron" aria-hidden="true">›</span>
    </button>`;
  }).join("");
  if (state.detail) renderDetail(false);
}

function openDetail(detail) {
  state.detail = detail;
  $("#libraryMain").hidden = true;
  $("#libraryDetail").hidden = false;
  renderDetail(true);
}

function renderDetail(scrollTop) {
  const d = state.detail;
  if (!d) return;
  let tracks, title, artHtml, removeFrom = null;
  if (d.type === "liked") {
    tracks = likedTracks(); title = "Liked Songs"; artHtml = "♥";
    $("#detailArt").style.background = "";
  } else if (d.type === "mp3") {
    tracks = state.lists.mp3; title = "My MP3s"; artHtml = "♫"; removeFrom = "__mp3";
    $("#detailArt").style.background = "linear-gradient(135deg,#0d7a36,#1ed760)";
  } else {
    const p = state.playlists.find((x) => x.id === d.id);
    if (!p) { closeDetail(); return; }
    tracks = p.tracks; title = p.name; removeFrom = p.id;
    artHtml = tracks[0]?.artwork ? `<img src="${esc(tracks[0].artwork)}" alt="" />` : "♪";
    $("#detailArt").style.background = tracks[0]?.artwork ? "#282828" : "linear-gradient(135deg,#333,#1c1c1e)";
  }
  register(tracks);
  state.lists.detail = tracks;
  $("#detailTitle").textContent = title;
  const previews = tracks.filter((t) => t.source === "preview").length;
  $("#detailSub").textContent = `${tracks.length} song${tracks.length === 1 ? "" : "s"}` +
    (previews ? ` · ${previews} old preview${previews === 1 ? "" : "s"}` : " · full songs");
  $("#detailArt").innerHTML = artHtml;
  $("#detailDelete").hidden = d.type !== "playlist";
  $("#detailAddMp3").hidden = d.type !== "mp3";
  $("#detailEmpty").hidden = tracks.length > 0;
  $("#detailEmpty").textContent = d.type === "mp3"
    ? "No MP3s yet. Tap “＋ Add MP3s” and pick songs from your phone — they play full and offline."
    : "Nothing here yet. Like a song with ♥ or add songs to this playlist.";
  renderList($("#detailList"), tracks, "detail", { removeFrom });
  if (scrollTop) $("#appScroll").scrollTop = 0;
}

function closeDetail() {
  state.detail = null;
  $("#libraryDetail").hidden = true;
  $("#libraryMain").hidden = false;
  renderLibrary();
}

function createPlaylist(name, trackToAdd) {
  const p = { id: "pl-" + Date.now().toString(36), name: name.trim() || "My Playlist", tracks: [] };
  state.playlists.unshift(p);
  if (trackToAdd) p.tracks.push(storable(trackToAdd));
  savePlaylists();
  renderLibrary();
  toast(trackToAdd ? `Added to ${p.name}` : `Playlist “${p.name}” created`);
  return p;
}

/* ---------------- Modal ---------------- */
let modalTrack = null;
function openModal(title, sub, bodyHtml) {
  $("#modalTitle").textContent = title;
  $("#modalSub").textContent = sub || "";
  $("#modalBody").innerHTML = bodyHtml;
  $("#overlay").hidden = false;
}
function closeModal() { $("#overlay").hidden = true; modalTrack = null; }

function openAddModal(track) {
  modalTrack = track;
  const rows = state.playlists.map((p) => {
    const has = p.tracks.some((t) => String(t.id) === String(track.id));
    return `<button class="modal-row" type="button" data-add-to="${esc(p.id)}">
      <span class="playlist-art" style="width:46px;height:46px">${p.tracks[0]?.artwork ? `<img src="${esc(p.tracks[0].artwork)}" alt="" />` : "♪"}</span>
      <span>${esc(p.name)}<small>${has ? "Already in this playlist" : p.tracks.length + " songs"}</small></span>
    </button>`;
  }).join("");
  openModal("Add to playlist", `${track.title} — ${track.artist}`,
    `<button class="modal-row" type="button" id="modalNewPlaylist">
       <span class="playlist-art" style="width:46px;height:46px;background:var(--green);color:#000;font-weight:800">＋</span>
       <span>New playlist</span>
     </button>${rows}`);
  $("#modalNewPlaylist").addEventListener("click", () => openCreateModal(track));
  $$("[data-add-to]").forEach((btn) => btn.addEventListener("click", () => {
    const p = state.playlists.find((x) => x.id === btn.dataset.addTo);
    if (!p) return;
    if (p.tracks.some((t) => String(t.id) === String(track.id))) toast(`Already in ${p.name}`);
    else { p.tracks.push(storable(track)); savePlaylists(); renderLibrary(); toast(`Added to ${p.name}`); }
    closeModal();
  }));
}

function openCreateModal(trackToAdd = null) {
  modalTrack = trackToAdd;
  openModal("New playlist", trackToAdd ? `“${trackToAdd.title}” will be added` : "Give your playlist a name",
    `<label class="sr-only" for="playlistName">Playlist name</label>
     <input class="modal-input" id="playlistName" type="text" maxlength="60"
       placeholder="Playlist name" value="My Playlist #${state.playlists.length + 1}" />
     <button class="modal-primary" type="button" id="createPlaylistGo">Create</button>`);
  const input = $("#playlistName");
  input.focus(); input.select();
  const go = () => { createPlaylist(input.value, trackToAdd); closeModal(); };
  $("#createPlaylistGo").addEventListener("click", go);
  input.addEventListener("keydown", (e) => { if (e.key === "Enter") go(); });
}

function openDeleteModal() {
  const p = state.playlists.find((x) => x.id === state.detail?.id);
  if (!p) return;
  openModal("Delete playlist?", `“${p.name}” will be removed from your library.`,
    `<button class="modal-primary" type="button" id="deleteGo" style="background:#ff453a;color:#fff">Delete playlist</button>`);
  $("#deleteGo").addEventListener("click", () => {
    state.playlists = state.playlists.filter((x) => x.id !== p.id);
    savePlaylists(); closeModal(); closeDetail(); toast("Playlist deleted");
  });
}

/* ---------------- Playback (full songs) ---------------- */
async function resolveStream(track) {
  if (track.source === "local") {
    if (track.streamUrl && track.streamUrl.startsWith("blob:")) return track.streamUrl;
    const row = await idbGet(track.id).catch(() => null);
    if (!row?.blob) return "";
    track.streamUrl = URL.createObjectURL(row.blob);
    return track.streamUrl;
  }
  return track.streamUrl || "";
}

function playFrom(listName, index, context) {
  const list = state.lists[listName] || [];
  if (!list[index]) return;
  state.queue = [...list];
  state.queueContext = context || { top: "Trending Now", made: "Made for you", search: "Search results", detail: $("#detailTitle").textContent }[listName] || "Queue";
  playAt(index);
}

async function playAt(index) {
  const track = state.queue[index];
  if (!track) return;
  state.currentIndex = index;
  track._retried = false;
  const src = await resolveStream(track);
  if (state.currentIndex !== index) return; // user already skipped
  if (!src) { toast("Couldn't load this song"); updatePlayerUI(); return; }
  if (audio.src !== src) audio.src = src;
  audio.play().catch(() => toast("Tap play to start"));
  updatePlayerUI();
  renderQueue();
}

function togglePlay() {
  const track = currentTrack();
  if (!track) {
    if (state.lists.top.length) playFrom("top", 0);
    return;
  }
  if (audio.paused) {
    if (!audio.src) playAt(state.currentIndex);
    else audio.play().catch(() => {});
  } else audio.pause();
}

function next(auto = false) {
  if (!state.queue.length) return;
  if (auto && state.repeat === 2) { audio.currentTime = 0; audio.play().catch(() => {}); return; }
  let idx;
  if (state.shuffle && state.queue.length > 1) {
    do { idx = Math.floor(Math.random() * state.queue.length); } while (idx === state.currentIndex);
  } else {
    idx = state.currentIndex + 1;
    if (idx >= state.queue.length) {
      if (auto && state.repeat !== 1) { audio.pause(); audio.currentTime = 0; updatePlayerUI(); return; }
      idx = 0;
    }
  }
  playAt(idx);
}

function prev() {
  if (!state.queue.length) return;
  if (audio.currentTime > 3) { audio.currentTime = 0; return; }
  playAt((state.currentIndex - 1 + state.queue.length) % state.queue.length);
}

function renderQueue() {
  state.lists.queue = state.queue;
  $("#queueList").innerHTML = state.queue.map((t, i) => songRow(t, { list: "queue", index: i })).join("");
  refreshDynamic();
}

function updateMediaSession(track, playing) {
  if (!("mediaSession" in navigator) || !track) return;
  try {
    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title, artist: track.artist, album: track.album || "iOS Spotify Music",
      artwork: track.artwork ? [{ src: track.artwork, sizes: "480x480", type: "image/jpeg" }] : [],
    });
    navigator.mediaSession.playbackState = playing ? "playing" : "paused";
    navigator.mediaSession.setActionHandler("play", () => audio.play().catch(() => {}));
    navigator.mediaSession.setActionHandler("pause", () => audio.pause());
    navigator.mediaSession.setActionHandler("nexttrack", () => next(false));
    navigator.mediaSession.setActionHandler("previoustrack", prev);
    navigator.mediaSession.setActionHandler("seekto", (d) => { if (d.seekTime != null) audio.currentTime = d.seekTime; });
  } catch { /* unsupported browser */ }
}

function updatePlayerUI() {
  const track = currentTrack();
  const playing = Boolean(track && !audio.paused);
  $("#miniPlayer").hidden = !track;
  if (track) {
    $("#miniArt").src = track.artwork;
    $("#miniArt").alt = `Artwork for ${track.title}`;
    $("#miniTitle").textContent = track.title;
    $("#miniArtist").textContent = track.artist;
    $("#npArt").src = track.artwork;
    $("#npArt").alt = `Artwork for ${track.title} by ${track.artist}`;
    $("#npTitle").textContent = track.title;
    $("#npArtist").textContent = track.artist;
    $("#npContext").textContent = state.queueContext;
    $("#npKind").textContent = track.source === "preview" ? "PLAYING OLD 30s PREVIEW" : "PLAYING FULL SONG";
    $("#fullTag").textContent = track.source === "preview" ? "30s preview" : track.source === "local" ? "MY MP3 · FULL" : "FULL SONG";
    document.title = `${playing ? "▶ " : ""}${track.title} · ${track.artist} — iOS Spotify Music`;
    updateMediaSession(track, playing);
  }
  $("#miniPlay").textContent = playing ? "⏸" : "▶";
  $("#playBtn").textContent = playing ? "⏸" : "▶";
  $("#npArt").classList.toggle("playing", playing);
  $("#miniEq").className = "eq" + (track ? " on" : "") + (playing ? "" : " paused");
  refreshDynamic();
  paintProgress();
}

function refreshDynamic() {
  const track = currentTrack();
  const playing = Boolean(track && !audio.paused);
  $$("[data-track-id]").forEach((el) => {
    const isCurrent = track && el.dataset.trackId === String(track.id);
    el.classList.toggle("is-playing", Boolean(isCurrent));
    const eq = el.querySelector(".eq");
    if (eq) eq.classList.toggle("paused", !playing);
  });
  $$('[data-action="like"]').forEach((btn) => {
    const liked = isLiked(btn.dataset.id);
    btn.classList.toggle("liked", liked);
    btn.textContent = liked ? "♥" : "♡";
    btn.setAttribute("aria-pressed", String(liked));
  });
  const liked = Boolean(track && isLiked(track.id));
  [$("#miniLike"), $("#npLike")].forEach((b) => {
    b.classList.toggle("liked", liked);
    b.textContent = liked ? "♥" : "♡";
    b.setAttribute("aria-pressed", String(liked));
  });
  const sh = $("#shuffleBtn");
  sh.classList.toggle("on", state.shuffle);
  sh.setAttribute("aria-pressed", String(state.shuffle));
  const rp = $("#repeatBtn");
  rp.classList.toggle("on", state.repeat > 0);
  rp.setAttribute("aria-pressed", String(state.repeat > 0));
  rp.innerHTML = state.repeat === 2 ? `↻<span class="badge">1</span>` : "↻";
  rp.setAttribute("aria-label", ["Repeat off", "Repeat all", "Repeat one"][state.repeat]);
}

/* ---------------- Tabs ---------------- */
function switchTab(name) {
  $$(".tab").forEach((t) => {
    const on = t.dataset.tab === name;
    t.classList.toggle("is-active", on);
    if (on) t.setAttribute("aria-current", "page"); else t.removeAttribute("aria-current");
  });
  ["home", "search", "library"].forEach((n) => { $("#screen-" + n).hidden = n !== name; });
  $("#appScroll").scrollTop = 0;
  if (name === "library") renderLibrary();
}

/* ---------------- Install (PWA) + service worker ---------------- */
let deferredInstall = null;
const isStandalone = () =>
  window.matchMedia("(display-mode: standalone)").matches || window.navigator.standalone === true;
const isIOS = () => /iphone|ipad|ipod/i.test(navigator.userAgent);

function maybeShowInstall() {
  if (isStandalone() || load(LS.installDismissed, false)) return;
  if (deferredInstall) {
    $("#installText").textContent = "Full songs, home-screen icon, fullscreen — no login.";
    $("#installBtn").textContent = "Install app";
    $("#installBanner").hidden = false;
  } else if (isIOS()) {
    $("#installText").textContent = "Tap Share, then “Add to Home Screen”.";
    $("#installBtn").textContent = "How?";
    $("#installBanner").hidden = false;
  }
}
window.addEventListener("beforeinstallprompt", (e) => {
  e.preventDefault();
  deferredInstall = e;
  maybeShowInstall();
});
window.addEventListener("appinstalled", () => {
  deferredInstall = null;
  $("#installBanner").hidden = true;
  toast("App installed 🎉 Open it from your home screen");
});
$("#installBtn").addEventListener("click", async () => {
  if (deferredInstall) {
    deferredInstall.prompt();
    const choice = await deferredInstall.userChoice.catch(() => null);
    if (choice?.outcome === "accepted") $("#installBanner").hidden = true;
    deferredInstall = null;
  } else if (isIOS()) {
    toast("Safari: tap Share ⎙ → Add to Home Screen");
  } else {
    toast("Browser menu ⋮ → Install app / Add to Home screen");
  }
});
$("#installDismiss").addEventListener("click", () => {
  save(LS.installDismissed, true);
  $("#installBanner").hidden = true;
});

if ("serviceWorker" in navigator &&
    (location.protocol === "https:" || ["localhost", "127.0.0.1"].includes(location.hostname))) {
  window.addEventListener("load", () => {
    navigator.serviceWorker.register("sw.js").catch(() => { /* app still works online */ });
  });
}

/* ---------------- Events ---------------- */
document.addEventListener("click", (e) => {
  const tab = e.target.closest(".tab");
  if (tab) { switchTab(tab.dataset.tab); return; }

  const chipSearch = e.target.closest("[data-chip-search]");
  if (chipSearch) { goSearch(chipSearch.dataset.chipSearch); return; }

  const genre = e.target.closest("[data-genre]");
  if (genre) { goSearch(genre.dataset.genre); return; }

  const recent = e.target.closest("[data-recent]");
  if (recent) { goSearch(recent.dataset.recent); return; }

  const openPl = e.target.closest("[data-open-playlist]");
  if (openPl) { openDetail({ type: "playlist", id: openPl.dataset.openPlaylist }); return; }

  const btn = e.target.closest("[data-action]");
  if (!btn) return;
  const { action, id, list, index, playlist } = btn.dataset;
  if (action === "play") {
    const tracks = list === "queue" ? state.queue : state.lists[list];
    const track = tracks?.[Number(index)];
    if (track && currentTrack() && String(track.id) === String(currentTrack().id) && list === "queue") togglePlay();
    else if (list === "queue") playAt(Number(index));
    else playFrom(list, Number(index));
  } else if (action === "like") {
    toggleLike(trackById.get(String(id)));
  } else if (action === "add") {
    const track = trackById.get(String(id));
    if (track) openAddModal(track);
  } else if (action === "remove") {
    if (playlist === "__mp3") { deleteMp3(String(id)); return; }
    const p = state.playlists.find((x) => x.id === playlist);
    if (p) {
      p.tracks = p.tracks.filter((t) => String(t.id) !== String(id));
      savePlaylists(); renderLibrary(); toast("Removed from playlist");
    }
  }
});

/* Broken artwork -> app icon */
document.addEventListener("error", (e) => {
  if (e.target.tagName === "IMG" && !e.target.src.endsWith("icon-192.png")) e.target.src = "icon-192.png";
}, true);

$("#searchInput").addEventListener("input", (e) => {
  clearTimeout(searchDebounce);
  const term = e.target.value;
  $("#clearSearch").hidden = !term;
  searchDebounce = setTimeout(() => runSearch(term), 350);
});
$("#clearSearch").addEventListener("click", () => { $("#searchInput").value = ""; runSearch(""); $("#searchInput").focus(); });
$("#clearRecent").addEventListener("click", () => { state.recent = []; save(LS.recent, []); renderRecent(); });

$("#avatarBtn").addEventListener("click", () => toast("No login needed — full songs, library saved on this device"));
$("#chipAll").addEventListener("click", () => { $("#appScroll").scrollTo({ top: 0, behavior: "smooth" }); });
$("#likedCard").addEventListener("click", () => openDetail({ type: "liked" }));
$("#mp3Card").addEventListener("click", () => {
  if (!state.mp3s.length) $("#mp3Input").click();
  else openDetail({ type: "mp3" });
});
$("#detailAddMp3").addEventListener("click", () => $("#mp3Input").click());
$("#mp3Input").addEventListener("change", (e) => {
  addMp3Files(e.target.files);
  e.target.value = "";
});
$("#libraryBack").addEventListener("click", closeDetail);
$("#newPlaylistBtn").addEventListener("click", () => openCreateModal());
$("#newPlaylistBtn2").addEventListener("click", () => openCreateModal());
$("#detailDelete").addEventListener("click", openDeleteModal);
$("#detailPlay").addEventListener("click", () => {
  if (state.lists.detail.length) playFrom("detail", 0);
  else toast("Nothing to play yet");
});
$("#detailShuffle").addEventListener("click", () => {
  if (!state.lists.detail.length) { toast("Nothing to shuffle yet"); return; }
  state.shuffle = true;
  playFrom("detail", Math.floor(Math.random() * state.lists.detail.length));
  refreshDynamic();
});
$("#playTopBtn").addEventListener("click", () => {
  if (state.lists.top.length) playFrom("top", 0);
  else toast("Trending is still loading…");
});

$("#miniOpen").addEventListener("click", () => { $("#nowPlaying").hidden = false; renderQueue(); });
$("#npClose").addEventListener("click", () => { $("#nowPlaying").hidden = true; });
$("#miniPlay").addEventListener("click", togglePlay);
$("#playBtn").addEventListener("click", togglePlay);
$("#miniNext").addEventListener("click", () => next(false));
$("#nextBtn").addEventListener("click", () => next(false));
$("#prevBtn").addEventListener("click", prev);
$("#miniLike").addEventListener("click", () => toggleLike(currentTrack()));
$("#npLike").addEventListener("click", () => toggleLike(currentTrack()));
$("#npAdd").addEventListener("click", () => { const t = currentTrack(); if (t) openAddModal(t); });
$("#shuffleBtn").addEventListener("click", () => {
  state.shuffle = !state.shuffle;
  toast(state.shuffle ? "Shuffle on" : "Shuffle off");
  refreshDynamic();
});
$("#repeatBtn").addEventListener("click", () => {
  state.repeat = (state.repeat + 1) % 3;
  toast(["Repeat off", "Repeat all", "Repeat one"][state.repeat]);
  refreshDynamic();
});
$("#modalCancel").addEventListener("click", closeModal);
$("#overlay").addEventListener("click", (e) => { if (e.target === $("#overlay")) closeModal(); });
document.addEventListener("keydown", (e) => {
  if (e.key === "Escape") { closeModal(); $("#nowPlaying").hidden = true; }
  if (e.key === " " && !/INPUT|TEXTAREA|BUTTON|SELECT|A/.test(document.activeElement?.tagName || "") && currentTrack()) {
    e.preventDefault(); togglePlay();
  }
});

/* Seek + progress (full duration) */
let seeking = false;
const seek = $("#seek");
seek.addEventListener("pointerdown", () => { seeking = true; });
seek.addEventListener("input", () => {
  const d = audio.duration || currentTrack()?.durationSec || 0;
  if (d) $("#timeNow").textContent = fmt((seek.value / 1000) * d);
});
seek.addEventListener("change", () => {
  const d = audio.duration || 0;
  if (d) audio.currentTime = (seek.value / 1000) * d;
  seeking = false;
});

function paintProgress() {
  const track = currentTrack();
  const d = audio.duration || track?.durationSec || 0;
  const pct = d ? Math.min(100, (audio.currentTime / d) * 100) : 0;
  if (!seeking) seek.value = String(Math.round(pct * 10));
  seek.style.background = `linear-gradient(90deg,#fff ${pct}%,rgba(255,255,255,.25) ${pct}%)`;
  $("#miniProgressFill").style.width = pct + "%";
  $("#timeNow").textContent = fmt(audio.currentTime);
  $("#timeLeft").textContent = "-" + fmt(Math.max(0, d - audio.currentTime));
}
audio.addEventListener("timeupdate", paintProgress);
audio.addEventListener("loadedmetadata", paintProgress);
audio.addEventListener("durationchange", paintProgress);
audio.addEventListener("play", updatePlayerUI);
audio.addEventListener("pause", updatePlayerUI);
audio.addEventListener("ended", () => next(true));
audio.addEventListener("error", () => {
  const track = currentTrack();
  if (!track || !audio.src) return;
  /* Signed Audius stream URLs can expire (e.g. old likes): retry once via
     the stable stream endpoint. */
  if (track.source === "audius" && !track._retried) {
    track._retried = true;
    audio.src = `${AUDIUS}/tracks/${track.audiusId}/stream?app_name=${APP_NAME}`;
    audio.play().catch(() => toast("Couldn't play this song"));
    return;
  }
  toast("Couldn't play this song");
});

/* ---------------- Init ---------------- */
function tickClock() {
  const now = new Date();
  $("#statusTime").textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M/i, "");
  const h = now.getHours();
  $("#greeting").textContent = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
tickClock();
setInterval(tickClock, 30000);

migrateLibrary();
register(likedTracks());
state.playlists.forEach((p) => register(p.tracks));
renderGenres();
renderRecent();
renderLibrary();
loadMp3s();
loadTop();
loadMade();
maybeShowInstall();
