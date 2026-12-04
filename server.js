// Watch Party server: serves the pages, keeps each room's playback state,
// and relays video-call signaling between browsers.
const express = require('express');
const http = require('http');
const path = require('path');
const { Server } = require('socket.io');

const app = express();
const server = http.createServer(app);
const io = new Server(server);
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

// rooms: id -> { members: Map(socketId -> name), call: Set(socketId), media }
// media: { type: 'youtube'|'url'|'file', id, title, playing, time, updatedAt }
const rooms = new Map();
const TYPES = new Set(['youtube', 'url', 'file']);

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
