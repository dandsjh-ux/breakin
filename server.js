// Break In multiplayer server: serves the game from /public and runs matches over WebSockets.
// Render: build "npm install", start "npm start". Listens on $PORT.
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { Game } from './public/shared/game.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'public');
const PORT = process.env.PORT || 8790;
const TYPES = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.mp3': 'audio/mpeg', '.png': 'image/png', '.svg': 'image/svg+xml', '.json': 'application/json', '.ico': 'image/x-icon', '.webmanifest': 'application/manifest+json' };

const server = http.createServer((req, res) => {
  let p = decodeURIComponent((req.url || '/').split('?')[0]);
  if (p === '/health') { res.writeHead(200); res.end('ok'); return; }
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(ROOT, p));
  if (!file.startsWith(ROOT)) { res.writeHead(403); res.end(); return; }
  fs.readFile(file, (err, data) => {
    if (err) { res.writeHead(404); res.end('not found'); return; }
    const ext = path.extname(file);
    res.writeHead(200, { 'Content-Type': TYPES[ext] || 'application/octet-stream', 'Cache-Control': ext === '.mp3' ? 'public, max-age=86400' : 'no-cache' });
    res.end(data);
  });
});

// ---- rooms -----------------------------------------------------------------------------
const rooms = new Map(); // code -> room
let nextId = 1;
const CODE_CHARS = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
const newCode = () => { let c; do { c = Array.from({ length: 4 }, () => CODE_CHARS[Math.floor(Math.random() * CODE_CHARS.length)]).join(''); } while (rooms.has(c)); return c; };
const clean = (s, n) => String(s || '').replace(/[^\w \-'.]/g, '').trim().slice(0, n);

function send(ws, m) { if (ws.readyState === 1) ws.send(JSON.stringify(m)); }

function makeRoom(opts) {
  const room = { code: newCode(), members: [], game: null, policeTime: opts.policeTime, setupTime: opts.setupTime, public: !!opts.public, rematch: new Set(), timer: null };
  rooms.set(room.code, room);
  return room;
}
function lobbyInfo(room) {
  return { t: 'lobby', code: room.code, policeTime: room.policeTime, setupTime: room.setupTime, members: room.members.map(m => ({ id: m.id, name: m.name, role: m.role, host: m === room.members[0] })) };
}
function broadcastLobby(room) { for (const m of room.members) send(m.ws, { ...lobbyInfo(room), you: m.id }); }

function join(room, client, name, role) {
  const taken = room.members.map(m => m.role);
  if (room.members.length >= 2) return send(client.ws, { t: 'error', msg: 'That room is full.' });
  if (room.game && room.game.phase !== 'over') return send(client.ws, { t: 'error', msg: 'That match has already started.' });
  if (!role || taken.includes(role)) role = taken.includes('intruder') ? 'defender' : taken.includes('defender') ? 'intruder' : (role || 'intruder');
  client.room = room; client.name = name; client.role = role;
  room.members.push(client);
  broadcastLobby(room);
}

function leave(client) {
  const room = client.room;
  if (!room) return;
  client.room = null;
  room.members = room.members.filter(m => m !== client);
  if (room.game) room.game.removePlayer(client.id);
  if (!room.members.length) { clearInterval(room.timer); rooms.delete(room.code); return; }
  if (room.game && room.game.phase === 'over') { clearInterval(room.timer); room.game = null; }
  if (!room.game) broadcastLobby(room);
}

function startMatch(room) {
  if (room.members.length !== 2) return;
  const roles = room.members.map(m => m.role);
  if (!roles.includes('intruder') || !roles.includes('defender')) return;
  clearInterval(room.timer);
  const byId = new Map(room.members.map(m => [m.id, m]));
  const game = new Game({
    seed: Math.floor(Math.random() * 2 ** 31), policeTime: room.policeTime, setupTime: room.setupTime,
    out: (id, msg) => { const m = byId.get(id); if (m) send(m.ws, msg); },
  });
  for (const m of room.members) game.addPlayer(m.id, m.role, m.name);
  room.game = game; room.rematch.clear();
  game.start();
  let last = Date.now();
  room.timer = setInterval(() => {
    const now = Date.now(); game.tick(Math.min(0.25, (now - last) / 1000)); last = now;
  }, 33);
}

const wss = new WebSocketServer({ server, path: '/ws', maxPayload: 16 * 1024 });
wss.on('connection', ws => {
  const client = { id: 'p' + nextId++, ws, room: null, name: 'Player', role: null, alive: true };
  ws.on('pong', () => { client.alive = true; });
  send(ws, { t: 'hello', id: client.id });
  ws.on('message', raw => {
    let m; try { m = JSON.parse(raw); } catch { return; }
    if (!m || typeof m.t !== 'string') return;
    const room = client.room;
    switch (m.t) {
      case 'create': {
        leave(client);
        const r = makeRoom({ policeTime: [120, 180, 240].includes(m.policeTime) ? m.policeTime : 180, setupTime: [60, 90, 120].includes(m.setupTime) ? m.setupTime : 90, public: !!m.public });
        join(r, client, clean(m.name, 16) || 'Player', m.role === 'defender' ? 'defender' : 'intruder');
        break;
      }
      case 'join': {
        const r = rooms.get(clean(m.code, 4).toUpperCase());
        if (!r) return send(ws, { t: 'error', msg: 'No room with that code.' });
        leave(client);
        join(r, client, clean(m.name, 16) || 'Player', m.role);
        break;
      }
      case 'quick': {
        leave(client);
        let r = [...rooms.values()].find(r => r.public && r.members.length === 1 && !r.game);
        if (!r) r = makeRoom({ policeTime: 180, setupTime: 90, public: true });
        join(r, client, clean(m.name, 16) || 'Player', m.role);
        break;
      }
      case 'swap': {
        if (!room || room.game) return;
        if (room.members.length === 1) client.role = client.role === 'intruder' ? 'defender' : 'intruder';
        else for (const x of room.members) x.role = x.role === 'intruder' ? 'defender' : 'intruder';
        broadcastLobby(room);
        break;
      }
      case 'settings': {
        if (!room || room.game || room.members[0] !== client) return;
        if ([120, 180, 240].includes(m.policeTime)) room.policeTime = m.policeTime;
        if ([60, 90, 120].includes(m.setupTime)) room.setupTime = m.setupTime;
        broadcastLobby(room);
        break;
      }
      case 'start': if (room && !room.game && room.members[0] === client) startMatch(room); break;
      case 'rematch': {
        if (!room || !room.game || room.game.phase !== 'over') return;
        room.rematch.add(client.id);
        for (const x of room.members) send(x.ws, { t: 'rematchVote', votes: room.rematch.size });
        if (room.rematch.size >= 2 && room.members.length === 2) {
          for (const x of room.members) x.role = x.role === 'intruder' ? 'defender' : 'intruder';
          startMatch(room);
        }
        break;
      }
      case 'leave': leave(client); send(ws, { t: 'left' }); break;
      case 'ping': send(ws, { t: 'pong', at: m.at }); break;
      default: if (room && room.game) room.game.handle(client.id, m);
    }
  });
  ws.on('close', () => leave(client));
  ws.on('error', () => {});
  ws.client = client;
});

// keep connections alive behind Render's proxy and drop dead ones
setInterval(() => {
  for (const ws of wss.clients) {
    const c = ws.client;
    if (!c) continue;
    if (!c.alive) { ws.terminate(); continue; }
    c.alive = false; ws.ping();
  }
}, 25000);

server.listen(PORT, () => console.log(`Break In running on http://localhost:${PORT}`));
