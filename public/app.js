{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = t => { t = Math.max(0, Math.floor(t)); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };

const roomId = (location.pathname.split('/').filter(Boolean).pop() || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
if (!roomId) location.href = '/';
$('roomCode').innerHTML = [...roomId].map(c => `<span>${esc(c)}</span>`).join('');
for (const el of document.querySelectorAll('.rc')) el.textContent = roomId;
const hue = s => { let h = 0; for (const c of String(s)) h = (h * 31 + c.charCodeAt(0)) % 360; return h; };

const socket = io({ autoConnect: false });
const vid = $('vid');
let myName = '', myId = null, members = [];
let media = null, ready = false, applying = false, applyTimer = null, lastLocal = 0;
let yt = null, ytApi = null, ytLastStable = null, localFile = null, objUrl = null;

function toast(msg) {
  const t = $('toast');
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(t._h);
  t._h = setTimeout(() => t.classList.remove('show'), 2800);
}


// ---------- easter egg: Afia Darko (Fifi) always has a reserved seat ----------
const isFifi = n => /^\s*(afia(\s+darko)?|fifi)\s*$/i.test(String(n || ''));
const isRandy = n => /^\s*randy(\s+yeboah)?\s*$/i.test(String(n || ''));
const HEART = '<svg class="heart" viewBox="0 0 24 24" aria-label="and"><path d="M12 20.5s-7.5-4.6-7.5-10.1A4.3 4.3 0 0 1 12 7.6a4.3 4.3 0 0 1 7.5 2.8c0 5.5-7.5 10.1-7.5 10.1z"/></svg>';
let fifiTimer = null;
function showFifi(title, text) {
  $('fifiTitle').textContent = title;
  $('fifiText').textContent = text;
  $('fifi').hidden = false;
  clearTimeout(fifiTimer);
  fifiTimer = setTimeout(() => { $('fifi').hidden = true; }, 5000);
}
$('fifi').addEventListener('click', () => { $('fifi').hidden = true; });
$('nameInput').addEventListener('input', () => {
  $('nameForm').querySelector('button').textContent = isFifi($('nameInput').value) ? 'Take your reserved seat' : 'Take a seat';
});

function updateEmpty() {
  const date = members.length === 2 && members.some(m => isRandy(m.name)) && members.some(m => isFifi(m.name));
  $('emptyTitle').textContent = date ? 'Date night' : 'Nothing on screen yet';
  $('emptyText').textContent = date ? 'Now showing: whatever Fifi picks.' : 'Paste a link up top, pick a movie file, or browse free movies. Whatever you load plays for everyone in the room.';
}

// ---------- joining ----------
try { $('nameInput').value = localStorage.getItem('wp-name') || ''; } catch {}
$('nameModal').hidden = false;
$('nameInput').dispatchEvent(new Event('input'));
$('nameInput').focus();

$('nameForm').addEventListener('submit', e => {
  e.preventDefault();
  myName = $('nameInput').value.trim() || 'Guest';
  try { localStorage.setItem('wp-name', myName); } catch {}
  $('nameModal').hidden = true;
  socket.connect();
  if (isFifi(myName)) showFifi("Your seat's ready, Fifi", 'Randy saved the seat next to him.');
});

socket.on('connect', () => {
  socket.emit('join', { room: roomId, name: myName }, res => {
    myId = res.you;
    renderMembers(res.members);
    if (res.media) setMedia(res.media);
  });
});
socket.on('disconnect', () => { toast('Connection lost. Reconnecting…'); if (localStream) endCall(); });
socket.on('notice', toast);
socket.on('members', renderMembers);

let seenIds = null;
function renderMembers(list) {
  const prev = seenIds;
  members = list || [];
  seenIds = new Set(members.map(m => m.id));
  if (prev) {
    const arrived = members.find(m => !prev.has(m.id) && m.id !== myId && isFifi(m.name));
    if (arrived) showFifi('Fifi just walked in', isRandy(myName) ? 'Her seat is right next to yours. Lights down.' : 'Afia Darko has taken her seat. Lights down.');
  }
  const row = m =>
    `<li><span class="avatar" style="--h:${hue(m.name)}">${esc((m.name[0] || '?').toUpperCase())}</span>` +
    `<span class="pname">${esc(m.name)}${m.id === myId ? ' <em>(you)</em>' : ''}</span>` +
    (isFifi(m.name) ? '<span class="seat-tag">Row A, Seat 1</span>' : '') +
    (m.inCall ? '<span class="tag">on call</span>' : '') + '</li>';
  // Randy and Fifi sit together: one row, side by side
  const r = members.find(m => isRandy(m.name)), f = members.find(m => isFifi(m.name));
  let html;
  if (r && f) {
    html = `<li class="pair"><span class="avatars"><span class="avatar" style="--h:${hue(r.name)}">R</span><span class="avatar" style="--h:${hue(f.name)}">F</span></span>` +
      `<span class="pname">${esc(r.name)} ${HEART} ${esc(f.name)}</span>` +
      `<span class="seat-tag">Seats 1 &amp; 2</span>` +
      (r.inCall && f.inCall ? '<span class="tag">on call</span>' : '') + '</li>' +
      members.filter(m => m !== r && m !== f).map(row).join('');
  } else html = members.map(row).join('');
  $('people').innerHTML = html;
  updateEmpty();
  $('count').textContent = members.length;
  for (const f of document.querySelectorAll('#tiles figure[data-peer]')) {
    if (f.dataset.peer !== 'me') f.querySelector('figcaption').textContent = nameOf(f.dataset.peer);
  }
}
const nameOf = id => (members.find(m => m.id === id) || {}).name || 'Guest';

$('copyBtn').addEventListener('click', () => {
  const link = location.origin + '/room/' + roomId;
  navigator.clipboard.writeText(link).then(() => toast('Invite link copied'), () => toast(link));
});

// ---------- choosing what to watch ----------
const STREAM_SITES = /(tubitv\.com|pluto\.tv|plex\.tv|therokuchannel\.roku\.com)/i;
const PAID_SITES = /(netflix|hulu|disneyplus|max\.com|hbomax|primevideo|amazon\.|peacocktv|paramountplus|apple\.com\/tv)/i;

function titleFromUrl(u, fallback) {
  try { return decodeURIComponent(new URL(u).pathname.split('/').filter(Boolean).pop() || '') || fallback; }
  catch { return fallback; }
}

async function archiveSource(id, title) {
  const r = await fetch('/api/movies/' + encodeURIComponent(id));
  const d = await r.json();
  if (!r.ok) throw new Error(d.error || "Couldn't load that movie.");
  return { type: 'url', id: d.url, alts: d.alts || [], title: title || d.title, thumb: d.thumb };
}

async function parseSource(text) {
  text = text.trim();
  if (!text) return null;
  let m;
  if ((m = text.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/))) return { type: 'youtube', id: m[1], title: 'YouTube video' };
  if (/^[\w-]{11}$/.test(text)) return { type: 'youtube', id: text, title: 'YouTube video' };
  if ((m = text.match(/vimeo\.com\/(?:video\/|channels\/[\w-]+\/|groups\/[\w-]+\/videos\/)?(\d+)(?:\/([0-9a-f]{6,}))?/i))) {
    return { type: 'vimeo', id: m[1] + (m[2] ? '/' + m[2] : ''), title: 'Vimeo video' };
  }
  if ((m = text.match(/archive\.org\/(?:details|embed|download)\/([^/?#]+)/i))) return archiveSource(m[1]);
  if (STREAM_SITES.test(text)) {
    let site = 'that site';
    try { site = new URL(text).hostname.replace(/^www\./, ''); } catch {}
    return { type: 'site', id: text, title: 'Movie on ' + site };
  }
  if (PAID_SITES.test(text)) throw new Error("Netflix and other paid services aren't supported yet. Tubi, Pluto TV, Plex and The Roku Channel work with the extension.");
  if (/drive\.google\.com/i.test(text)) throw new Error("Google Drive blocks playback in other sites. Try a Dropbox link instead.");
  if (/^https?:\/\//i.test(text)) {
    let u = text;
    if (/dropbox\.com/i.test(u)) { try { const x = new URL(u); x.searchParams.delete('dl'); x.searchParams.set('raw', '1'); u = x.toString(); } catch {} }
    return { type: 'url', id: u, title: titleFromUrl(u, 'Video link') };
  }
  return null;
}

$('srcForm').addEventListener('submit', async e => {
  e.preventDefault();
  const text = $('srcInput').value;
  try {
    if (/archive\.org/i.test(text)) toast('Finding the movie…');
    const src = await parseSource(text);
    if (!src) return toast("That doesn't look like a video link");
    socket.emit('load', src);
    $('srcInput').value = '';
  } catch (err) { toast(err.message); }
});

$('fileInput').addEventListener('change', e => {
  const f = e.target.files[0];
  if (!f) return;
  localFile = f;
  socket.emit('load', { type: 'file', id: f.name, title: f.name });
  e.target.value = '';
});

$('pickInput').addEventListener('change', e => {
  const f = e.target.files[0];
  if (!f || !media) return;
  if (f.name !== media.id) toast("That file has a different name. It'll still sync by time.");
  localFile = f;
  $('pickFile').hidden = true;
  attachSrc(fileUrl(f));
  e.target.value = '';
});

function fileUrl(f) {
  if (objUrl) URL.revokeObjectURL(objUrl);
  objUrl = URL.createObjectURL(f);
  return objUrl;
}

socket.on('load', m => {
  toast(`${m.by || 'Someone'} loaded ${m.title || 'a video'}`);
  setMedia(m);
});

// ---------- free movies browser ----------
const browse = $('browse'), grid = $('browseGrid');
let browseCat = 'popular', browseDocs = [];
function openBrowse() { browse.hidden = false; if (!grid.children.length) runBrowse(); $('browseQ').focus(); }
$('browseBtn').addEventListener('click', openBrowse);
$('emptyBrowse').addEventListener('click', openBrowse);
$('browseClose').addEventListener('click', () => { browse.hidden = true; });
browse.addEventListener('click', e => { if (e.target === browse) browse.hidden = true; });
document.addEventListener('keydown', e => { if (e.key === 'Escape') browse.hidden = true; });
$('browseChips').addEventListener('click', e => {
  const b = e.target.closest('button[data-cat]');
  if (!b) return;
  browseCat = b.dataset.cat;
  for (const c of $('browseChips').children) c.classList.toggle('on', c === b);
  runBrowse();
});
$('browseForm').addEventListener('submit', e => { e.preventDefault(); runBrowse(); });

async function runBrowse() {
  grid.innerHTML = Array.from({ length: 12 }, () => '<div class="mcard skel"></div>').join('');
  try {
    const p = new URLSearchParams({ cat: browseCat, q: $('browseQ').value });
    const r = await fetch('/api/movies?' + p);
    const d = await r.json();
    if (!r.ok) throw new Error(d.error);
    browseDocs = d;
    grid.innerHTML = d.length ? d.map((x, i) =>
      `<button class="mcard" data-i="${i}"><img loading="lazy" alt="" onerror="this.style.opacity=0" src="https://archive.org/services/img/${encodeURIComponent(x.id)}">` +
      `<span class="mt">${esc(x.title)}</span><span class="my">${esc(x.year)}</span></button>`).join('')
      : '<p class="hint">No movies found. Try another word.</p>';
  } catch (err) {
    grid.innerHTML = `<p class="hint">${esc(err.message || "Couldn't load movies.")}</p>`;
  }
}
grid.addEventListener('click', async e => {
  const b = e.target.closest('.mcard[data-i]');
  if (!b) return;
  const x = browseDocs[+b.dataset.i];
  b.classList.add('busy');
  try {
    const src = await archiveSource(x.id, x.title);
    socket.emit('load', src);
    browse.hidden = true;
  } catch (err) { toast(err.message); }
  b.classList.remove('busy');
});

// ---------- the players ----------
const scripts = {};
function loadScript(src) {
  return scripts[src] || (scripts[src] = new Promise((res, rej) => {
    const s = document.createElement('script');
    s.src = src; s.onload = res;
    s.onerror = () => { delete scripts[src]; rej(new Error('Could not load ' + src)); };
    document.head.appendChild(s);
  }));
}
function loadYT() {
  if (ytApi) return ytApi;
  ytApi = new Promise(res => {
    window.onYouTubeIframeAPIReady = res;
    const s = document.createElement('script');
    s.src = 'https://www.youtube.com/iframe_api';
    document.head.appendChild(s);
  });
  return ytApi;
}

let vm = null, vmT = 0, vmP = false, hls = null;
const kindOf = m => !m ? null : m.type === 'youtube' ? 'yt' : m.type === 'vimeo' ? 'vm' : m.type === 'site' ? 'site' : 'video';
const K = () => kindOf(media);
const isYT = () => K() === 'yt';
const isLive = () => K() === 'video' && vid.duration === Infinity;

async function showYouTube(id) {
  await loadYT();
  if (!yt) {
    await new Promise(res => {
      yt = new YT.Player('yt', {
        width: '100%', height: '100%', videoId: id,
        playerVars: { playsinline: 1, rel: 0 },
        events: { onReady: res, onStateChange: onYTState },
      });
    });
  } else {
    yt.cueVideoById(id);
  }
}

async function showVimeo(id) {
  await loadScript('https://player.vimeo.com/api/player.js');
  const el = document.createElement('div');
  el.className = 'fill';
  $('vmWrap').appendChild(el);
  vmT = 0; vmP = false;
  vm = new Vimeo.Player(el, { url: 'https://vimeo.com/' + id, playsinline: true });
  const me = vm;
  vm.on('timeupdate', d => { if (vm === me) vmT = d.seconds; });
  vm.on('play', d => { if (vm !== me) return; vmP = true; vmT = d.seconds; emitSync(); });
  vm.on('pause', d => { if (vm !== me) return; vmP = false; vmT = d.seconds; emitSync(); });
  vm.on('seeked', d => { if (vm !== me) return; vmT = d.seconds; emitSync(); });
  vm.on('ended', () => { if (vm !== me) return; vmP = false; emitSync(); });
  await vm.ready();
  vm.getVideoTitle().then(t => { if (vm === me && media && t) { media.title = t; $('nowTitle').textContent = t; } }).catch(() => {});
}

function teardown() {
  if (yt && yt.pauseVideo) { try { yt.pauseVideo(); } catch {} }
  if (vm) { vm.destroy().catch(() => {}); vm = null; }
  $('vmWrap').innerHTML = '';
  if (hls) { hls.destroy(); hls = null; }
  vid.pause();
  vid.removeAttribute('src');
  vid.load();
}

async function setMedia(m) {
  media = m;
  ready = false;
  ytLastStable = null;
  altIdx = 0;
  $('empty').hidden = $('pickFile').hidden = $('tapPlay').hidden = $('siteCard').hidden = true;
  $('nowTitle').textContent = m.title || m.id;
  teardown();
  const k = kindOf(m);
  $('ytWrap').hidden = k !== 'yt';
  $('vmWrap').hidden = k !== 'vm';
  vid.hidden = k !== 'video';
  setLook(m);
  try {
    if (k === 'yt') await showYouTube(m.id);
    else if (k === 'vm') await showVimeo(m.id);
    else if (k === 'site') return showSiteCard(m);
    else {
      if (m.type === 'url') attachSrc(m.id);
      else if (localFile && localFile.name === m.id) attachSrc(fileUrl(localFile));
      else {
        $('pickName').textContent = m.title || m.id;
        $('pickFile').hidden = false;
      }
      return;
    }
    if (media === m) markReady();
  } catch (err) {
    console.warn(err);
    if (media === m) toast("Couldn't load that player. Check the link and try again.");
  }
}

// Streaming sites play in their own tab; the extension keeps them in sync.
function showSiteCard(m) {
  let host = 'the site';
  try { host = new URL(m.id).hostname.replace(/^www\./, ''); } catch {}
  $('siteHost').textContent = host;
  const a = $('siteLink');
  a.href = /^https:\/\//.test(m.id) ? m.id : '#';
  $('siteCard').hidden = false;
}

async function attachSrc(src) {
  const m = media;
  if (/\.m3u8(\?|$)/i.test(src) && !vid.canPlayType('application/vnd.apple.mpegurl')) {
    try {
      await loadScript('https://cdn.jsdelivr.net/npm/hls.js@1.5.17/dist/hls.min.js');
      if (media !== m) return;
      hls = new Hls();
      hls.loadSource(src);
      hls.attachMedia(vid);
    } catch { return toast("Couldn't load the live stream player."); }
  } else {
    vid.src = src;
  }
  // If this version hasn't started loading in 15s, move on to the next version (if any).
  clearTimeout(stallTimer);
  if (media && (media.alts || []).length > altIdx) {
    stallTimer = setTimeout(() => {
      if (media === m && vid.getAttribute('src') === src && vid.readyState === 0) vid.dispatchEvent(new Event('error'));
    }, 15000);
  }
  vid.addEventListener('loadedmetadata', () => { clearTimeout(stallTimer); if (media === m) markReady(); }, { once: true });
}
let stallTimer = null;

// If a version won't play, quietly try the next one (archive.org movies come in several).
let altIdx = 0;
vid.addEventListener('error', () => {
  if (!media || K() !== 'video' || !vid.getAttribute('src')) return;
  const alts = media.alts || [];
  if (altIdx < alts.length) {
    const next = alts[altIdx++];
    toast('Trying another version of this movie…');
    attachSrc(next);
    return;
  }
  toast("This video can't play in your browser. Try another movie, an .mp4 link or a file.");
});

// ---------- looks: thumbnail, ambient glow, live status ----------
const amb = $('ambient'), ambCtx = $('ambCanvas').getContext('2d');
function paintLook(img) {
  const css = img ? `url("${String(img).replace(/["\\\n]/g, '')}")` : '';
  const thumb = $('thumb');
  thumb.style.backgroundImage = css;
  thumb.querySelector('svg').style.display = img ? 'none' : '';
  const useCanvas = K() === 'video';
  amb.style.backgroundImage = useCanvas ? '' : css;
  $('ambCanvas').hidden = !useCanvas;
}
function setLook(m) {
  let img = m.thumb || '';
  if (m.type === 'youtube') img = `https://i.ytimg.com/vi/${encodeURIComponent(m.id)}/hqdefault.jpg`;
  paintLook(img);
  if (m.type === 'vimeo') {
    fetch('https://vimeo.com/api/oembed.json?url=' + encodeURIComponent('https://vimeo.com/' + m.id))
      .then(r => r.json())
      .then(d => {
        if (media !== m) return;
        if (d.thumbnail_url) paintLook(d.thumbnail_url);
        if (d.title) { m.title = d.title; $('nowTitle').textContent = d.title; }
      }).catch(() => {});
  }
}
// Paint a tiny copy of the current frame; CSS blurs it into a glow.
setInterval(() => {
  if (K() !== 'video' || vid.readyState < 2) return;
  try { ambCtx.drawImage(vid, 0, 0, 32, 18); } catch {}
}, 400);
setInterval(() => {
  if (!media) return;
  const el = $('status');
  if (K() === 'site') {
    el.classList.toggle('live', !!media.playing);
    $('statusText').textContent = 'Synced through the extension';
    return;
  }
  const live = ready && pPlaying();
  el.classList.toggle('live', live);
  $('statusText').textContent = !ready ? 'Loading…'
    : isLive() ? (live ? 'Live · playing in sync' : 'Live · paused')
    : live ? `Playing in sync · ${fmt(pTime())}` : `Paused · ${fmt(pTime())}`;
}, 500);

function markReady() { ready = true; requestState(); }
function requestState() { socket.emit('state', s => { if (s) applyState(s); }); }

function pTime() {
  switch (K()) {
    case 'yt': return yt && yt.getCurrentTime ? yt.getCurrentTime() || 0 : 0;
    case 'vm': return vmT;
    case 'video': return vid.currentTime || 0;
    default: return 0;
  }
}
function pPlaying() {
  switch (K()) {
    case 'yt': { const s = yt && yt.getPlayerState ? yt.getPlayerState() : -1; return s === 1 || s === 3; }
    case 'vm': return vmP;
    case 'video': return !vid.paused && !vid.ended;
    default: return false;
  }
}
function pSeek(t) {
  if (isLive()) return;
  switch (K()) {
    case 'yt': yt.seekTo(t, true); break;
    case 'vm': vmT = t; vm.setCurrentTime(t).catch(() => {}); break;
    case 'video': vid.currentTime = t; break;
  }
}
function pPlay() {
  const blocked = () => { $('tapPlay').hidden = false; };
  switch (K()) {
    case 'yt': yt.playVideo(); break;
    case 'vm': vm.play().catch(blocked); break;
    case 'video': { const p = vid.play(); if (p) p.catch(blocked); break; }
  }
}
function pPause() {
  switch (K()) {
    case 'yt': yt.pauseVideo(); break;
    case 'vm': vm.pause().catch(() => {}); break;
    case 'video': vid.pause(); break;
  }
}

// Apply the room's state without echoing it back to everyone.
function applyState(s) {
  if (!media) return;
  if (K() === 'site') { media.playing = s.playing; return; }
  if (!ready) return;
  applying = true;
  clearTimeout(applyTimer);
  if (Math.abs(pTime() - s.time) > 1) pSeek(s.time);
  if (s.playing) pPlay(); else pPause();
  applyTimer = setTimeout(() => {
    applying = false;
    resetWatch();
    if (s.playing && !pPlaying()) $('tapPlay').hidden = false;
  }, 1200);
}

function emitSync() {
  if (applying || !ready || !media || K() === 'site') return;
  lastLocal = Date.now();
  socket.emit('sync', { playing: pPlaying(), time: pTime() });
}

// <video>: native events tell us about play, pause and seeking.
vid.addEventListener('play', emitSync);
vid.addEventListener('pause', emitSync);
vid.addEventListener('seeked', emitSync);

// YouTube: react to real play/pause changes, not buffering hiccups.
function onYTState(e) {
  const st = e.data;
  if (st === 1 || st === 2) {
    const changed = st !== ytLastStable;
    ytLastStable = st;
    if (changed) emitSync();
    const d = yt.getVideoData && yt.getVideoData();
    if (d && d.title && media && media.type === 'youtube') { media.title = d.title; $('nowTitle').textContent = d.title; }
  } else if (st === 0) {
    ytLastStable = 2;
    emitSync();
  }
}

// YouTube has no "seeked" event, so watch for jumps in time.
let wT = 0, wAt = 0;
function resetWatch() { wT = pTime(); wAt = performance.now(); }
setInterval(() => {
  if (!isYT() || !ready || !yt || !yt.getPlayerState) return;
  const st = yt.getPlayerState(), t = pTime(), now = performance.now();
  const expected = wT + (st === 1 ? (now - wAt) / 1000 : 0);
  if (!applying && Math.abs(t - expected) > 1.5) emitSync();
  wT = t; wAt = now;
}, 500);

// Every few seconds, quietly pull anyone who drifted back in line.
setInterval(() => {
  if (!ready || !media || applying || document.hidden || K() === 'site') return;
  socket.emit('state', s => {
    if (!s || applying || Date.now() - lastLocal < 3000) return;
    const off = isLive() ? false : Math.abs(pTime() - s.time) > 2;
    if (off || s.playing !== pPlaying()) applyState(s);
  });
}, 6000);

socket.on('sync', s => {
  applyState(s);
  if (s.by) toast(`${s.by} ${s.playing ? 'played' : 'paused'} at ${fmt(s.time)}`);
});

$('tapPlay').addEventListener('click', () => { $('tapPlay').hidden = true; requestState(); });
$('syncBtn').addEventListener('click', () => { if (!media) return toast('Nothing is playing yet'); requestState(); toast('Synced with the room'); });

// ---------- video call (WebRTC mesh) ----------
let localStream = null, rtcConfig = { iceServers: [{ urls: 'stun:stun.l.google.com:19302' }] };
const peers = new Map(), queues = new Map();
fetch('/config').then(r => r.json()).then(c => { rtcConfig = c; }).catch(() => {});

$('callBtn').addEventListener('click', () => (localStream ? endCall() : startCall()));

async function startCall() {
  if (!window.isSecureContext) return toast('Video calls need https. They work on localhost and once the app is online.');
  try {
    localStream = await navigator.mediaDevices.getUserMedia({ video: { width: 640, height: 360 }, audio: { echoCancellation: true, noiseSuppression: true } });
  } catch {
    try { localStream = await navigator.mediaDevices.getUserMedia({ audio: true }); toast('No camera found, joined with mic only'); }
    catch { localStream = null; return toast("Couldn't reach your camera or mic. Check your browser's permissions."); }
  }
  addTile('me', localStream, 'You', true);
  $('callBtn').textContent = 'Leave call';
  $('callBtn').classList.replace('primary', 'danger');
  $('micBtn').hidden = false;
  $('camBtn').hidden = !localStream.getVideoTracks().length;
  socket.emit('call-join', others => others.forEach(id => makePeer(id, true)));
}

function endCall() {
  for (const id of [...peers.keys()]) removePeer(id);
  if (localStream) localStream.getTracks().forEach(t => t.stop());
  localStream = null;
  removeTile('me');
  if (socket.connected) socket.emit('call-leave');
  $('callBtn').textContent = 'Join call';
  $('callBtn').classList.remove('danger');
  $('callBtn').classList.add('primary');
  $('micBtn').hidden = $('camBtn').hidden = true;
  $('micBtn').textContent = 'Mute';
  $('camBtn').textContent = 'Camera off';
}

function makePeer(id, initiator) {
  const pc = new RTCPeerConnection(rtcConfig);
  peers.set(id, pc);
  localStream.getTracks().forEach(t => pc.addTrack(t, localStream));
  pc.onicecandidate = e => { if (e.candidate) socket.emit('signal', { to: id, data: { candidate: e.candidate } }); };
  pc.ontrack = e => addTile(id, e.streams[0], nameOf(id), false);
  pc.onconnectionstatechange = () => {
    if (pc.connectionState === 'failed') { toast(`Couldn't connect the call with ${nameOf(id)}`); removePeer(id); }
  };
  if (initiator) {
    pc.createOffer()
      .then(o => pc.setLocalDescription(o))
      .then(() => socket.emit('signal', { to: id, data: { sdp: pc.localDescription } }))
      .catch(console.warn);
  }
  return pc;
}

async function handleSignal(from, data) {
  if (!localStream) return;
  let pc = peers.get(from);
  if (data.sdp) {
    if (data.sdp.type === 'offer') {
      if (!pc) pc = makePeer(from, false);
      await pc.setRemoteDescription(data.sdp);
      await pc.setLocalDescription(await pc.createAnswer());
      socket.emit('signal', { to: from, data: { sdp: pc.localDescription } });
    } else if (pc) {
      await pc.setRemoteDescription(data.sdp);
    }
  } else if (data.candidate && pc) {
    try { await pc.addIceCandidate(data.candidate); } catch {}
  }
}

// Handle each peer's messages in order so candidates never beat their offer.
socket.on('signal', ({ from, data }) => {
  const q = (queues.get(from) || Promise.resolve()).then(() => handleSignal(from, data)).catch(console.warn);
  queues.set(from, q);
});
socket.on('peer-left', id => removePeer(id));

function removePeer(id) {
  const pc = peers.get(id);
  if (pc) pc.close();
  peers.delete(id);
  queues.delete(id);
  removeTile(id);
}

function addTile(id, stream, label, self) {
  let f = document.querySelector(`#tiles figure[data-peer="${CSS.escape(id)}"]`);
  if (!f) {
    f = document.createElement('figure');
    f.dataset.peer = id;
    f.innerHTML = '<video autoplay playsinline></video><figcaption></figcaption>';
    $('tiles').appendChild(f);
  }
  const v = f.querySelector('video');
  v.muted = !!self;
  if (self) v.classList.add('mirror');
  if (v.srcObject !== stream) v.srcObject = stream;
  f.querySelector('figcaption').textContent = label;
  $('callHint').hidden = true;
}

function removeTile(id) {
  const f = document.querySelector(`#tiles figure[data-peer="${CSS.escape(id)}"]`);
  if (f) f.remove();
  if (!$('tiles').children.length) $('callHint').hidden = false;
}

$('micBtn').addEventListener('click', () => {
  const t = localStream && localStream.getAudioTracks()[0];
  if (!t) return;
  t.enabled = !t.enabled;
  $('micBtn').textContent = t.enabled ? 'Mute' : 'Unmute';
});
$('camBtn').addEventListener('click', () => {
  const t = localStream && localStream.getVideoTracks()[0];
  if (!t) return;
  t.enabled = !t.enabled;
  $('camBtn').textContent = t.enabled ? 'Camera off' : 'Camera on';
});
}
