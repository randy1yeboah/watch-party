{
const $ = id => document.getElementById(id);
const esc = s => String(s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const fmt = t => { t = Math.max(0, Math.floor(t)); const h = Math.floor(t / 3600), m = Math.floor(t / 60) % 60, s = t % 60; return (h ? h + ':' + String(m).padStart(2, '0') : m) + ':' + String(s).padStart(2, '0'); };

const roomId = (location.pathname.split('/').filter(Boolean).pop() || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
if (!roomId) location.href = '/';
$('roomCode').innerHTML = [...roomId].map(c => `<span>${esc(c)}</span>`).join('');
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

// ---------- joining ----------
try { $('nameInput').value = localStorage.getItem('wp-name') || ''; } catch {}
$('nameModal').hidden = false;
$('nameInput').focus();

$('nameForm').addEventListener('submit', e => {
  e.preventDefault();
  myName = $('nameInput').value.trim() || 'Guest';
  try { localStorage.setItem('wp-name', myName); } catch {}
  $('nameModal').hidden = true;
  socket.connect();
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

function renderMembers(list) {
  members = list || [];
  $('people').innerHTML = members.map(m =>
    `<li><span class="avatar" style="--h:${hue(m.name)}">${esc((m.name[0] || '?').toUpperCase())}</span>` +
    `<span class="pname">${esc(m.name)}${m.id === myId ? ' <em>(you)</em>' : ''}</span>` +
    (m.inCall ? '<span class="tag">on call</span>' : '') + '</li>'
  ).join('');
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
function parseSource(text) {
  text = text.trim();
  if (!text) return null;
  const m = text.match(/(?:youtube\.com\/(?:watch\?(?:.*&)?v=|embed\/|shorts\/|live\/)|youtu\.be\/)([\w-]{11})/);
  if (m) return { type: 'youtube', id: m[1], title: 'YouTube video' };
  if (/^[\w-]{11}$/.test(text)) return { type: 'youtube', id: text, title: 'YouTube video' };
  if (/^https?:\/\//i.test(text)) {
    let title = 'Video link';
    try { title = decodeURIComponent(new URL(text).pathname.split('/').pop()) || title; } catch {}
    return { type: 'url', id: text, title };
  }
  return null;
}

$('srcForm').addEventListener('submit', e => {
  e.preventDefault();
  const src = parseSource($('srcInput').value);
  if (!src) return toast("That doesn't look like a YouTube link or a video URL");
  socket.emit('load', src);
  $('srcInput').value = '';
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

// ---------- the player (YouTube or <video>) ----------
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

async function setMedia(m) {
  media = m;
  ready = false;
  ytLastStable = null;
  $('empty').hidden = true;
  $('pickFile').hidden = true;
  $('tapPlay').hidden = true;
  $('nowTitle').textContent = m.title || m.id;
  setLook(m);

  if (m.type === 'youtube') {
    vid.pause();
    vid.removeAttribute('src');
    vid.load();
    vid.hidden = true;
    $('ytWrap').hidden = false;
    await showYouTube(m.id);
    if (media === m) markReady();
    return;
  }

  if (yt && yt.pauseVideo) yt.pauseVideo();
  $('ytWrap').hidden = true;
  vid.hidden = false;
  if (m.type === 'url') attachSrc(m.id);
  else if (localFile && localFile.name === m.id) attachSrc(fileUrl(localFile));
  else {
    vid.removeAttribute('src');
    vid.load();
    $('pickName').textContent = m.title || m.id;
    $('pickFile').hidden = false;
  }
}

// ---------- looks: thumbnail, ambient glow, live status ----------
const amb = $('ambient'), ambCtx = $('ambCanvas').getContext('2d');
function setLook(m) {
  const thumb = $('thumb');
  if (m.type === 'youtube') {
    const url = `https://i.ytimg.com/vi/${encodeURIComponent(m.id)}/hqdefault.jpg`;
    amb.style.backgroundImage = thumb.style.backgroundImage = `url("${url}")`;
    $('ambCanvas').hidden = true;
    thumb.classList.add('has-img');
  } else {
    amb.style.backgroundImage = thumb.style.backgroundImage = '';
    $('ambCanvas').hidden = false;
  }
  thumb.querySelector('svg').style.display = m.type === 'youtube' ? 'none' : '';
}
// Paint a tiny copy of the current frame; CSS blurs it into a glow.
setInterval(() => {
  if (!media || isYT() || vid.readyState < 2) return;
  try { ambCtx.drawImage(vid, 0, 0, 32, 18); } catch {}
}, 400);
setInterval(() => {
  const el = $('status');
  if (!media) return;
  const live = ready && pPlaying();
  el.classList.toggle('live', live);
  $('statusText').textContent = !ready ? 'Loading…' : live ? `Playing in sync · ${fmt(pTime())}` : `Paused · ${fmt(pTime())}`;
}, 500);

function attachSrc(src) {
  const m = media;
  vid.src = src;
  vid.addEventListener('loadedmetadata', () => { if (media === m) markReady(); }, { once: true });
}

vid.addEventListener('error', () => {
  if (media && vid.getAttribute('src')) toast("This video can't play in your browser. Try an .mp4 link or file.");
});

function markReady() { ready = true; requestState(); }
function requestState() { socket.emit('state', s => { if (s) applyState(s); }); }

const isYT = () => media && media.type === 'youtube';
function pTime() { return isYT() ? (yt && yt.getCurrentTime ? yt.getCurrentTime() || 0 : 0) : vid.currentTime || 0; }
function pPlaying() {
  if (isYT()) { const s = yt && yt.getPlayerState ? yt.getPlayerState() : -1; return s === 1 || s === 3; }
  return !vid.paused && !vid.ended;
}
function pSeek(t) { isYT() ? yt.seekTo(t, true) : (vid.currentTime = t); }
function pPlay() {
  if (isYT()) return yt.playVideo();
  const p = vid.play();
  if (p) p.catch(() => { $('tapPlay').hidden = false; });
}
function pPause() { isYT() ? yt.pauseVideo() : vid.pause(); }

// Apply the room's state without echoing it back to everyone.
function applyState(s) {
  if (!ready || !media) return;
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
  if (applying || !ready || !media) return;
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
  if (!ready || !media || applying || document.hidden) return;
  socket.emit('state', s => {
    if (!s || applying || Date.now() - lastLocal < 3000) return;
    if (Math.abs(pTime() - s.time) > 2 || s.playing !== pPlaying()) applyState(s);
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
