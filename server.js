// Watch Party server: serves the pages, keeps each room's playback state,
// and relays video-call signaling between browsers.
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
// The Chrome extension connects from streaming sites (tubitv.com etc.), so allow other origins.
const io = new Server(server, { cors: { origin: '*' } });
const PUBLIC = path.join(__dirname, 'public');

app.use(express.static(PUBLIC));
app.get('/room/:id', (req, res) => res.sendFile(path.join(PUBLIC, 'room.html')));

// ICE servers for the video call. STUN works for most home networks.
// For strict networks (some phones, work Wi-Fi) add a TURN server via env vars.
app.get('/config', (req, res) => {
  const iceServers = [{ urls: ['stun:stun.l.google.com:19302', 'stun:stun1.l.google.com:19302'] }];
  if (process.env.TURN_URL) {
    iceServers.push({
      urls: process.env.TURN_URL.split(',').map(s => s.trim()),
      username: process.env.TURN_USERNAME,
      credential: process.env.TURN_CREDENTIAL,
    });
  }
  res.json({ iceServers });
});

// ---- Free movies: search the Internet Archive's public-domain film collections ----
const cache = new Map();
async function cachedJson(url) {
  const hit = cache.get(url);
  if (hit && Date.now() - hit.at < 10 * 60 * 1000) return hit.data;
  const r = await fetch(url, { headers: { 'User-Agent': 'WatchParty/1.0' } });
  if (!r.ok) throw new Error('archive.org ' + r.status);
  const data = await r.json();
  cache.set(url, { at: Date.now(), data });
  if (cache.size > 300) cache.delete(cache.keys().next().value);
  return data;
}
const CATS = {
  popular: '',
  horror: 'subject:(horror)',
  comedy: 'subject:(comedy)',
  scifi: 'subject:("science fiction" OR "sci-fi" OR scifi)',
  western: 'subject:(western OR westerns)',
  noir: 'subject:("film noir" OR noir)',
  action: 'subject:(action OR adventure)',
};
const first = v => (Array.isArray(v) ? v[0] : v) || '';

app.get('/api/movies', async (req, res) => {
  try {
    const cat = String(req.query.cat || 'popular');
    const text = String(req.query.q || '').replace(/[^\p{L}\p{N} ]/gu, ' ').trim().slice(0, 60);
    let q = cat === 'cartoons'
      ? 'mediatype:(movies) AND collection:(classic_cartoons)'
      : 'mediatype:(movies) AND collection:(feature_films)';
    if (CATS[cat]) q += ' AND ' + CATS[cat];
    if (text) q += ` AND (title:(${text}) OR subject:(${text}) OR creator:(${text}))`;
    // Only movies that have a browser-playable .mp4, and no adult titles.
    q += ' AND format:(MPEG4 OR "h.264" OR "h.264 IA" OR "512Kb MPEG4")';
    q += ' AND NOT subject:(erotic OR sexploitation OR adult OR xxx OR nudity)';
    const p = new URLSearchParams({ q, rows: '60', page: '1', output: 'json' });
    ['identifier', 'title', 'year'].forEach(f => p.append('fl[]', f));
    p.append('sort[]', 'downloads desc');
    const d = await cachedJson('https://archive.org/advancedsearch.php?' + p);
    const RIP = /rarbg|y-?2-?mate|\byts\b|blu-?ray|bdrip|brrip|webrip|web-dl|dvdrip|x26[45]|h-?26[45]|1080p|720p|2160p/i;
    const ADULT = /\bsex|erotic|nude|naked|xxx|porn|strip/i;
    res.json((d.response && d.response.docs || [])
      .map(x => ({
        id: x.identifier,
        title: String(first(x.title) || x.identifier.replace(/[_-]+/g, ' ').replace(/\b(ipod|512kb)\b/gi, '').trim()).slice(0, 120),
        year: String(first(x.year) || '').slice(0, 4),
      }))
      .filter(x => !RIP.test(x.id) && !RIP.test(x.title) && !ADULT.test(x.title))
      .slice(0, 36));
  } catch (e) {
    res.status(502).json({ error: "Couldn't reach the free movie library right now." });
  }
});

// Turn an archive.org item into a playable .mp4 link.
app.get('/api/movies/:id', async (req, res) => {
  try {
    const id = String(req.params.id).replace(/[^\w.\-]/g, '').slice(0, 120);
    const d = await cachedJson('https://archive.org/metadata/' + encodeURIComponent(id));
    const files = (d.files || []).filter(f => /\.(mp4|m4v|webm)$/i.test(f.name));
    if (!files.length) return res.status(404).json({ error: 'That movie has no playable video file.' });
    // Best Chrome-friendly version first, then fallbacks the page tries if one won't play.
    const rank = f => {
      const fmt = f.format || '';
      if (/h\.264/i.test(fmt)) return 0;          // modern H.264 copy made by archive.org
      if (/512kb/i.test(fmt + f.name)) return 2;   // smaller H.264 copy, plays almost anywhere
      if (/^MPEG4$/i.test(fmt)) return 1;          // the uploader's original, codec varies
      return 3;
    };
    files.sort((a, b) => rank(a) - rank(b));
    const link = f => `https://archive.org/download/${encodeURIComponent(id)}/${f.name.split('/').map(encodeURIComponent).join('/')}`;
    const urls = [...new Set(files.map(link))].slice(0, 4);
    res.json({
      url: urls[0],
      alts: urls.slice(1),
      title: String(first(d.metadata && d.metadata.title) || id).slice(0, 200),
      thumb: `https://archive.org/services/img/${encodeURIComponent(id)}`,
    });
  } catch (e) {
    res.status(502).json({ error: "Couldn't load that movie right now." });
  }
});

// rooms: id -> { members: Map(socketId -> name), call: Set(socketId), media }
// media: { type: 'youtube'|'url'|'file', id, title, playing, time, updatedAt }
const rooms = new Map();
// site = a page on a streaming service (Tubi, Pluto TV...), synced by the Chrome extension
const TYPES = new Set(['youtube', 'vimeo', 'url', 'file', 'site']);

const cleanRoom = r => String(r || '').toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 12);
const nowTime = m => (m.playing ? m.time + (Date.now() - m.updatedAt) / 1000 : m.time);
const snapshot = m => (m ? { ...m, time: nowTime(m), updatedAt: Date.now() } : null);
const memberList = r =>
  [...r.members.entries()].map(([id, name]) => ({ id, name, inCall: r.call.has(id) }));

io.on('connection', socket => {
  let roomId = null;
  const room = () => rooms.get(roomId);

  socket.on('join', ({ room: id, name } = {}, ack) => {
    id = cleanRoom(id);
    if (!id) return;
    if (roomId && roomId !== id) socket.leave(roomId);
    roomId = id;
    if (!rooms.has(id)) rooms.set(id, { members: new Map(), call: new Set(), media: null });
    const r = rooms.get(id);
    const clean = String(name || 'Guest').trim().slice(0, 30) || 'Guest';
    r.members.set(socket.id, clean);
    socket.join(id);
    if (typeof ack === 'function') ack({ you: socket.id, media: snapshot(r.media), members: memberList(r) });
    socket.to(id).emit('members', memberList(r));
    socket.to(id).emit('notice', `${clean} joined`);
  });

  socket.on('load', src => {
    const r = room();
    if (!r || !src || !TYPES.has(src.type)) return;
    r.media = {
      type: src.type,
      id: String(src.id || '').slice(0, 2000),
      title: String(src.title || '').slice(0, 200),
      thumb: /^https:\/\//.test(String(src.thumb || '')) ? String(src.thumb).slice(0, 500) : '',
      alts: Array.isArray(src.alts) ? src.alts.filter(u => /^https:\/\//.test(String(u))).map(u => String(u).slice(0, 2000)).slice(0, 4) : [],
      playing: false,
      time: 0,
      updatedAt: Date.now(),
    };
    io.to(roomId).emit('load', { ...r.media, by: r.members.get(socket.id) });
  });

  socket.on('sync', ({ playing, time } = {}) => {
    const r = room();
    if (!r || !r.media) return;
    r.media.playing = !!playing;
    r.media.time = Math.max(0, Number(time) || 0);
    r.media.updatedAt = Date.now();
    socket.to(roomId).emit('sync', { playing: r.media.playing, time: r.media.time, by: r.members.get(socket.id) });
  });

  socket.on('state', ack => {
    const r = room();
    if (typeof ack === 'function') ack(snapshot(r && r.media));
  });

  // ---- video call (mesh: every caller connects to every other caller) ----
  socket.on('call-join', ack => {
    const r = room();
    if (!r) return;
    const others = [...r.call];
    r.call.add(socket.id);
    if (typeof ack === 'function') ack(others);
    io.to(roomId).emit('members', memberList(r));
  });

  const leaveCall = () => {
    const r = room();
    if (!r || !r.call.has(socket.id)) return;
    r.call.delete(socket.id);
    io.to(roomId).emit('peer-left', socket.id);
    io.to(roomId).emit('members', memberList(r));
  };
  socket.on('call-leave', leaveCall);

  socket.on('signal', ({ to, data } = {}) => {
    const r = room();
    if (!r || !r.members.has(to)) return;
    io.to(to).emit('signal', { from: socket.id, data });
  });

  socket.on('disconnect', () => {
    const r = room();
    if (!r) return;
    leaveCall();
    const name = r.members.get(socket.id);
    r.members.delete(socket.id);
    if (r.members.size === 0) {
      rooms.delete(roomId);
    } else {
      io.to(roomId).emit('members', memberList(r));
      if (name) io.to(roomId).emit('notice', `${name} left`);
    }
  });
});

const PORT = process.env.PORT || 3000;
server.listen(PORT, () => console.log(`Watch Party running at http://localhost:${PORT}`));
