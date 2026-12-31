"use strict";
/* iOS Spotify Music — vanilla JS, no build step.
   Data: Apple iTunes RSS (India Top Songs) + iTunes Search API.
   Playback: 30-second previews only (HTMLAudioElement). */

const $ = (s, r = document) => r.querySelector(s);
const $$ = (s, r = document) => [...r.querySelectorAll(s)];

const TOP_URL = "https://itunes.apple.com/in/rss/topsongs/limit=50/json";
const SEARCH_URL = "https://itunes.apple.com/search";
const LS = { liked: "ios-spotify-liked", playlists: "ios-spotify-playlists", recent: "ios-spotify-recent" };

const audio = $("#audio");
const trackById = new Map();

const state = {
  lists: { top: [], made: [], search: [], detail: [] },
  queue: [],
  queueContext: "India's Top Songs",
  currentIndex: -1,
  shuffle: false,
  repeat: 0, // 0 off, 1 all, 2 one
  liked: load(LS.liked, { order: [], tracks: {} }),
  playlists: load(LS.playlists, []),
  recent: load(LS.recent, []),
  detail: null, // { type: "liked" } | { type: "playlist", id }
  searchToken: 0,
};

function load(key, fallback) {
  try { const v = JSON.parse(localStorage.getItem(key)); return v ?? fallback; }
  catch { return fallback; }
}
function save(key, value) {
  try { localStorage.setItem(key, JSON.stringify(value)); } catch { /* private mode */ }
}
function esc(s) {
  return String(s ?? "").replace(/[&<>"']/g, (c) =>
    ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]));
}
function fmt(sec) {
  if (!isFinite(sec) || sec < 0) sec = 0;
  return Math.floor(sec / 60) + ":" + String(Math.floor(sec % 60)).padStart(2, "0");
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
  toastTimer = setTimeout(() => { el.hidden = true; }, 2400);
}

/* ---------------- Data ---------------- */
async function fetchJSON(url) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, { signal: ctrl.signal });
    if (!res.ok) throw new Error("HTTP " + res.status);
    return await res.json();
  } finally { clearTimeout(timer); }
}

function upscale(url) {
  return String(url || "").replace(/\d+x\d+bb/, "600x600bb");
}

function normalizeSearch(r) {
  return {
    id: String(r.trackId),
    title: r.trackName || "Unknown title",
    artist: r.artistName || "Unknown artist",
    album: r.collectionName || "",
    artwork: upscale(r.artworkUrl100 || r.artworkUrl60 || ""),
    previewUrl: r.previewUrl || "",
    durationMs: r.trackTimeMillis || 0,
  };
}

function normalizeRss(entry) {
  const links = Array.isArray(entry.link) ? entry.link : [entry.link].filter(Boolean);
  const enclosure = links.find((l) => l && l.attributes &&
    (l.attributes.rel === "enclosure" || String(l.attributes.type || "").startsWith("audio")));
  const images = entry["im:image"] || [];
  const img = images.length ? images[images.length - 1].label : "";
  return {
    id: String((entry.id && entry.id.attributes && entry.id.attributes["im:id"]) || entry.id?.label || entry["im:name"]?.label),
    title: entry["im:name"]?.label || "Unknown title",
    artist: entry["im:artist"]?.label || "Unknown artist",
    album: entry["im:collection"]?.["im:name"]?.label || "",
    artwork: upscale(img),
    previewUrl: enclosure?.attributes?.href || "",
    durationMs: Number(entry["im:duration"]?.label) || 0,
  };
}

async function searchItunes(term, limit = 50) {
  const url = `${SEARCH_URL}?term=${encodeURIComponent(term)}&media=music&entity=song&limit=${limit}&country=IN`;
  const data = await fetchJSON(url);
  return register((data.results || []).filter((r) => r.previewUrl).map(normalizeSearch));
}

/* ---------------- Rendering ---------------- */
function eqHtml() { return `<span class="eq" aria-hidden="true"><i></i><i></i><i></i></span>`; }

function songRow(track, { list, index, rank = null, removeFrom = null }) {
  const liked = isLiked(track.id);
  const dur = track.durationMs ? ` · ${fmt(track.durationMs / 1000)}` : "";
  return `<li class="song-row" data-track-id="${esc(track.id)}">
    ${rank !== null ? `<span class="rank">${rank}</span>` : ""}
    <button class="song-main" type="button" data-action="play" data-list="${list}" data-index="${index}"
      aria-label="Play ${esc(track.title)} by ${esc(track.artist)} (30 second preview)">
      <img src="${esc(track.artwork)}" alt="" width="50" height="50" loading="lazy" />
      <span class="song-meta"><strong>${esc(track.title)}</strong><small>${esc(track.artist)}${dur}</small></span>
      ${eqHtml()}
    </button>
    <span class="preview-pill" title="30-second preview">30s</span>
    <button class="icon-btn ${liked ? "liked" : ""}" type="button" data-action="like" data-id="${esc(track.id)}"
      aria-label="${liked ? "Remove from" : "Add to"} Liked Songs: ${esc(track.title)}" aria-pressed="${liked}">${liked ? "♥" : "♡"}</button>
    ${removeFrom
      ? `<button class="icon-btn" type="button" data-action="remove" data-id="${esc(track.id)}" data-playlist="${esc(removeFrom)}" aria-label="Remove ${esc(track.title)} from playlist">✕</button>`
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
       data-track-id="${esc(t.id)}" aria-label="Play ${esc(t.title)} by ${esc(t.artist)}">
       <img src="${esc(t.artwork)}" alt="" width="56" height="56" loading="lazy" /><span>${esc(t.title)}</span>
     </button>`).join("");
}

function renderMade(tracks) {
  $("#madeRow").innerHTML = tracks.map((t, i) =>
    `<button class="card" type="button" data-action="play" data-list="made" data-index="${i}"
       data-track-id="${esc(t.id)}" aria-label="Play ${esc(t.title)} by ${esc(t.artist)}">
       <img src="${esc(t.artwork)}" alt="Artwork for ${esc(t.title)}" width="148" height="148" loading="lazy" />
       <strong>${esc(t.title)}</strong><small>${esc(t.artist)}</small>
     </button>`).join("");
  refreshDynamic();
}

/* ---------------- Home data ---------------- */
async function loadTop() {
  $("#topState").innerHTML = `<div class="skeleton row-skel"></div><div class="skeleton row-skel"></div><div class="skeleton row-skel"></div>`;
  try {
    const data = await fetchJSON(TOP_URL);
    let entries = data?.feed?.entry || [];
    if (!Array.isArray(entries)) entries = [entries];
    const tracks = register(entries.map(normalizeRss).filter((t) => t.previewUrl));
    if (!tracks.length) throw new Error("Empty chart");
    state.lists.top = tracks;
    $("#topState").innerHTML = "";
    renderQuick(tracks);
    renderList($("#topList"), tracks, "top", { ranked: true });
  } catch {
    $("#quickGrid").innerHTML = "";
    $("#topList").innerHTML = "";
    $("#topState").innerHTML = stateBox("Couldn't load India's Top Songs",
      "Check your connection and try again. Search and your library still work.", "retryTop");
    $("#retryTop").addEventListener("click", loadTop);
  }
}

async function loadMade() {
  const queries = ["Arijit Singh hits", "Bollywood romantic hits", "Punjabi pop hits", "trending Hindi songs", "English pop hits 2025"];
  const q = queries[new Date().getDate() % queries.length];
  try {
    const tracks = await searchItunes(q, 15);
    if (!tracks.length) throw new Error("Empty");
    state.lists.made = tracks;
    renderMade(tracks);
  } catch {
    $("#madeRow").innerHTML = `<p class="empty-note">Couldn't load recommendations right now.</p>`;
  }
}

/* ---------------- Search ---------------- */
const GENRES = [
  ["Bollywood", "#e13300"], ["Punjabi", "#7358ff"], ["Romantic Hindi", "#e8115b"],
  ["Hip-Hop", "#bc5900"], ["Pop", "#148a08"], ["Lo-Fi", "#0d73ec"],
  ["Classical India", "#a56752"], ["Workout", "#777777"],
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
    const tracks = await searchItunes(term, 50);
    if (token !== state.searchToken) return; // stale response
    state.lists.search = tracks;
    if (!tracks.length) {
      $("#searchResults").innerHTML = "";
      $("#searchState").innerHTML = stateBox(`No results for “${term}”`,
        "Check the spelling, or try a different song or artist.", "retrySearch");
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
    state.liked.tracks[id] = track;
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
  $("#detailSub").textContent = `${tracks.length} song${tracks.length === 1 ? "" : "s"} · 30s previews`;
  $("#detailArt").innerHTML = artHtml;
  $("#detailDelete").hidden = d.type === "liked";
  $("#detailEmpty").hidden = tracks.length > 0;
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
  if (trackToAdd) p.tracks.push(trackToAdd);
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
    else { p.tracks.push(track); savePlaylists(); renderLibrary(); toast(`Added to ${p.name}`); }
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

/* ---------------- Playback ---------------- */
function playFrom(listName, index, context) {
  const list = state.lists[listName] || [];
  if (!list[index]) return;
  state.queue = [...list];
  state.queueContext = context || { top: "India's Top Songs", made: "Made for you", search: "Search results", detail: $("#detailTitle").textContent }[listName] || "Queue";
  playAt(index);
}

function playAt(index) {
  const track = state.queue[index];
  if (!track) return;
  if (!track.previewUrl) { toast("No preview available for this song"); return; }
  state.currentIndex = index;
  if (audio.src !== track.previewUrl) audio.src = track.previewUrl;
  audio.play().catch(() => toast("Tap play to start the preview"));
  updatePlayerUI();
  renderQueue();
}

function togglePlay() {
  const track = currentTrack();
  if (!track) {
    if (state.lists.top.length) playFrom("top", 0);
    return;
  }
  if (audio.paused) audio.play().catch(() => {});
  else audio.pause();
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
  const list = state.queue;
  $("#queueList").innerHTML = list.map((t, i) => songRow(t, { list: "queue", index: i })).join("");
  state.lists.queue = list;
  refreshDynamic();
}

function updatePlayerUI() {
  const track = currentTrack();
  const playing = track && !audio.paused;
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
    document.title = `${playing ? "▶ " : ""}${track.title} · ${track.artist} — iOS Spotify Music`;
  }
  $("#miniPlay").textContent = playing ? "⏸" : "▶";
  $("#playBtn").textContent = playing ? "⏸" : "▶";
  $("#npArt").classList.toggle("playing", Boolean(playing));
  $("#miniEq").className = "eq" + (track ? " on" : "") + (playing ? "" : " paused");
  refreshDynamic();
}

/* Sync playing / liked state across every rendered row without re-rendering. */
function refreshDynamic() {
  const track = currentTrack();
  const playing = track && !audio.paused;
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
  const miniLike = $("#miniLike"), npLike = $("#npLike");
  const liked = track && isLiked(track.id);
  [miniLike, npLike].forEach((b) => {
    b.classList.toggle("liked", Boolean(liked));
    b.textContent = liked ? "♥" : "♡";
    b.setAttribute("aria-pressed", String(Boolean(liked)));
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
    const p = state.playlists.find((x) => x.id === playlist);
    if (p) {
      p.tracks = p.tracks.filter((t) => String(t.id) !== String(id));
      savePlaylists(); renderLibrary(); toast("Removed from playlist");
    }
  }
});

/* Broken artwork -> app icon */
document.addEventListener("error", (e) => {
  if (e.target.tagName === "IMG" && !e.target.src.endsWith("icon.svg")) e.target.src = "icon.svg";
}, true);

$("#searchInput").addEventListener("input", (e) => {
  clearTimeout(searchDebounce);
  const term = e.target.value;
  $("#clearSearch").hidden = !term;
  searchDebounce = setTimeout(() => runSearch(term), 350);
});
$("#clearSearch").addEventListener("click", () => { $("#searchInput").value = ""; runSearch(""); $("#searchInput").focus(); });
$("#clearRecent").addEventListener("click", () => { state.recent = []; save(LS.recent, []); renderRecent(); });

$("#avatarBtn").addEventListener("click", () => toast("Guest mode — your library is saved on this device"));
$("#chipAll").addEventListener("click", () => { $("#appScroll").scrollTo({ top: 0, behavior: "smooth" }); });
$("#likedCard").addEventListener("click", () => openDetail({ type: "liked" }));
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
  else toast("Chart is still loading…");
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

/* Seek + progress */
let seeking = false;
const seek = $("#seek");
seek.addEventListener("pointerdown", () => { seeking = true; });
seek.addEventListener("input", () => {
  if (audio.duration) {
    $("#timeNow").textContent = fmt((seek.value / 1000) * audio.duration);
  }
});
seek.addEventListener("change", () => {
  if (audio.duration) audio.currentTime = (seek.value / 1000) * audio.duration;
  seeking = false;
});

function paintProgress() {
  const d = audio.duration || 30;
  const pct = Math.min(100, (audio.currentTime / d) * 100);
  if (!seeking) seek.value = String(Math.round((audio.currentTime / d) * 1000));
  seek.style.background = `linear-gradient(90deg,#fff ${pct}%,rgba(255,255,255,.25) ${pct}%)`;
  $("#miniProgressFill").style.width = pct + "%";
  $("#timeNow").textContent = fmt(audio.currentTime);
  $("#timeLeft").textContent = "-" + fmt(Math.max(0, d - audio.currentTime));
}
audio.addEventListener("timeupdate", paintProgress);
audio.addEventListener("loadedmetadata", paintProgress);
audio.addEventListener("play", updatePlayerUI);
audio.addEventListener("pause", updatePlayerUI);
audio.addEventListener("ended", () => next(true));
audio.addEventListener("error", () => { if (currentTrack()) toast("Couldn't play this preview"); });

/* ---------------- Init ---------------- */
function tickClock() {
  const now = new Date();
  $("#statusTime").textContent = now.toLocaleTimeString([], { hour: "numeric", minute: "2-digit" }).replace(/\s?[AP]M/i, "");
  const h = now.getHours();
  $("#greeting").textContent = h < 12 ? "Good morning" : h < 17 ? "Good afternoon" : "Good evening";
}
tickClock();
setInterval(tickClock, 30000);

register(likedTracks());
state.playlists.forEach((p) => register(p.tracks));
renderGenres();
renderRecent();
renderLibrary();
loadTop();
loadMade();
