// Break In: client. Menus, networking (online or local practice), first-person controls for
// keyboard+mouse and touch, interaction, HUD and the render loop.
import * as THREE from 'three';
import { generateHouse, insideHouse, roomAt, openingBox, hatchBox, passable, walkable, groundY, floorY, FOUND, LEVEL_H, STAIR_W, stairT, stairQ, stairPt, onStairFoot, STAIR_ENTER, STAIR_TOP_OPEN } from '../shared/house.js';
import { Game, ITEMS, TIMES, BUDGET, MAXHP, DEFAULT_SETUP, SETUP_TIMES } from '../shared/game.js';
import { buildWorld, makeGhost } from './world.js';
import { makeAvatar, makeViewModel } from './avatar.js';
import { initAudio, sfx, step, setListener, updateAmbience, say, setSubtitleEl, setNarration, setVolume } from './audio.js';
import { DefenderBot, IntruderBot } from './bot.js';

const $ = id => document.getElementById(id);
const isTouch = /[?&]touch=1/.test(location.search) || matchMedia('(pointer: coarse)').matches || navigator.maxTouchPoints > 1 && !matchMedia('(pointer: fine)').matches;
if (isTouch) document.body.classList.add('touch');

// ---------------------------------------------------------------- settings
const settings = Object.assign({ name: '', quality: isTouch ? 'low' : 'high', sens: 1, volume: 0.9, narration: true, invert: false, prep: DEFAULT_SETUP },
  JSON.parse(localStorage.getItem('breakin.settings') || '{}'));
const saveSettings = () => localStorage.setItem('breakin.settings', JSON.stringify(settings));

// ---------------------------------------------------------------- renderer
const canvas = $('c');
const renderer = new THREE.WebGLRenderer({ canvas, antialias: settings.quality === 'high', powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(devicePixelRatio, settings.quality === 'high' ? 1.75 : 1));
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.toneMapping = THREE.ACESFilmicToneMapping;
renderer.toneMappingExposure = 1.1;
if (settings.quality === 'high') { renderer.shadowMap.enabled = true; renderer.shadowMap.type = THREE.PCFSoftShadowMap; }
const scene = new THREE.Scene();
const camera = new THREE.PerspectiveCamera(75, 1, 0.05, 400);
camera.rotation.order = 'YXZ';
scene.add(camera);
const flashlight = new THREE.SpotLight(0xfff2d0, 0, 26, 0.48, 0.5, 1.5);
flashlight.position.set(0.15, -0.15, 0); camera.add(flashlight);
flashlight.target.position.set(0, -0.3, -6); camera.add(flashlight.target);
const viewModel = makeViewModel(camera);
function resize() { const w = innerWidth, h = innerHeight; renderer.setSize(w, h, false); camera.aspect = w / h; camera.updateProjectionMatrix(); }
addEventListener('resize', resize); resize();
setSubtitleEl($('subtitle'));
setVolume(settings.volume); setNarration(settings.narration);

// ---------------------------------------------------------------- state
const INTR_TOOLS = [
  { id: 'crowbar', name: 'Crowbar', ic: '🔧' }, { id: 'lockpick', name: 'Lockpick', ic: '🗝' },
  { id: 'cutters', name: 'Bolt Cutters', ic: '✂' }, { id: 'decoy', name: 'Decoy', ic: '🍾' },
];
const ITEM_IC = { bars: '▥', planks: '▤', deadbolt: '🔒', paint: '🪣', bear: '⚙', nails: '📌', marbles: '⚪', tripwire: '〰' };
const DEF_TOOLS = [{ id: 'bat', name: 'Bat', ic: '🏏' }, ...Object.keys(ITEMS).map(k => ({ id: k, name: ITEMS[k].name, ic: ITEM_IC[k], item: true }))];

const S = {
  mode: 'menu', net: null, myId: null, role: null, H: null, world: null, phase: 'lobby',
  ops: [], traps: new Map(), budget: BUDGET, power: true, police: null, policeTime: 180, setup: 90, setupTime: 90, decoys: 2,
  me: { x: 0, z: 0, yaw: 0, pitch: 0, hp: 100, crouch: false, sprint: false, flash: false, tool: 'crowbar', stun: false, root: false, slow: false, blind: false, slip: false },
  remote: null, remoteId: null, remoteName: '', reveal: false,
  dyn: [], noises: [], marks: [], visited: new Set(), goalSpotted: false, knownTraps: new Set(),
  hold: null, swingCd: 0, zoom: false, lobby: null, solo: null, ready: false, lastHp: 100, lowSaid: false,
  results: null, ghost: null, ghostKind: null, tripA: 0, focus: null, sendT: 0, stepAcc: 0, remoteStepAcc: 0, spotT: 0,
  lightningT: 20 + Math.random() * 20, inbox: [], said: {},
};
const keys = {};
const mouse = { left: false, right: false };
const raycaster = new THREE.Raycaster();
const tmpV = new THREE.Vector3();

// ---------------------------------------------------------------- networking
// a dropped or closed game can be resumed: the server holds our place for a minute
const RESUME_KEY = 'breakin.resume';
function saveResume() { if (!S.token) return; try { localStorage.setItem(RESUME_KEY, JSON.stringify({ token: S.token, t: Date.now() })); } catch { } }
function loadResume() { try { const r = JSON.parse(localStorage.getItem(RESUME_KEY) || 'null'); return r && Date.now() - r.t < 70000 ? r.token : null; } catch { return null; } }
function clearResume() { try { localStorage.removeItem(RESUME_KEY); } catch { } }
class OnlineNet {
  constructor(onOpen) {
    const url = location.origin.replace(/^http/, 'ws') + '/ws';
    this.queue = [];
    const tok = S.reconnecting ? S.token : loadResume();
    this.ws = new WebSocket(url);
    this.ws.onopen = () => {
      if (tok) this.ws.send(JSON.stringify({ t: 'resume', token: tok }));
      for (const m of this.queue) this.ws.send(JSON.stringify(m)); this.queue = []; onOpen && onOpen();
    };
    this.ws.onmessage = e => { try { S.inbox.push(JSON.parse(e.data)); } catch { } };
    this.ws.onclose = () => { if (S.net === this) netLost(); };
    this.ws.onerror = () => { };
  }
  send(m) { if (this.ws.readyState === 1) this.ws.send(JSON.stringify(m)); else if (this.ws.readyState === 0 && m.t !== 'pos') this.queue.push(m); }
  tick() { }
  close() { try { this.ws.close(); } catch { } }
}
class LocalNet {
  constructor(role) {
    this.local = true;
    const botRole = role === 'intruder' ? 'defender' : 'intruder';
    this.game = new Game({
      seed: Math.floor(Math.random() * 2 ** 31), policeTime: 180, setupTime: SETUP_TIMES.includes(settings.prep) ? settings.prep : DEFAULT_SETUP,
      out: (id, m) => { if (id === 'me') S.inbox.push(JSON.parse(JSON.stringify(m))); else this.bot && this.bot.onMsg(m); },
    });
    this.game.addPlayer('me', role, settings.name || 'You');
    this.game.addPlayer('bot', botRole, botRole === 'defender' ? 'Homeowner Bot' : 'Burglar Bot');
    this.bot = botRole === 'defender' ? new DefenderBot(this.game, 'bot') : new IntruderBot(this.game, 'bot');
    S.myId = 'me';
    this.game.start();
  }
  send(m) {
    if (m.t === 'rematch') { startSolo(S.role === 'intruder' ? 'defender' : 'intruder'); return; }
    if (m.t === 'leave') return;
    this.game.handle('me', m);
  }
  tick(dt) { this.game.tick(dt); this.bot.update(dt); }
  close() { }
}
function netLost() {
  if ((S.mode === 'match' && S.phase !== 'over') || S.mode === 'lobby') { startReconnect(); return; }
  if (S.mode === 'menu') { $('netStatus').textContent = 'Could not reach the game server. Practice mode still works.'; return; }
  toast('Connection lost.');
  showMenu();
}
function startReconnect() {
  if (!S.reconnecting) { S.reconnecting = Date.now(); reconnectBanner(true); }
  if (Date.now() - S.reconnecting > 60000) { S.reconnecting = 0; reconnectBanner(false); clearResume(); toast('Could not reconnect.'); showMenu(); return; }
  setTimeout(() => { if (S.reconnecting) S.net = new OnlineNet(null); }, 1500);
}
function reconnectBanner(on) {
  let b = document.getElementById('reconnect');
  if (!b) { b = document.createElement('div'); b.id = 'reconnect'; b.textContent = 'Connection lost. Reconnecting…'; document.body.appendChild(b); }
  b.classList.toggle('on', on);
}
addEventListener('online', () => { if (S.reconnecting && S.net && S.net.ws && S.net.ws.readyState > 1) S.net = new OnlineNet(null); });
function connectOnline(then) {
  if (S.net && !S.net.local && S.net.ws.readyState <= 1) { then(); return; }
  if (S.net) S.net.close();
  $('netStatus').textContent = 'Connecting…';
  S.net = new OnlineNet(() => { $('netStatus').textContent = ''; });
  then();
}

// ---------------------------------------------------------------- menus
function showScreen(id) { for (const s of ['menu', 'lobby', 'how', 'settings', 'results', 'pause', 'loading']) $(s).classList.toggle('hidden', s !== id); }
function hideScreens() { showScreen(null); }
let menuWorld = null, menuT = 0;
function showMenu() {
  if (S.net) { S.net.send({ t: 'leave' }); if (S.net.local) S.net = null; }
  if (S.mode === 'match' || S.mode === 'lobby') clearResume(); // leaving on purpose (not the first menu at start-up)
  S.reconnecting = 0; reconnectBanner(false);
  S.mode = 'menu'; S.solo = null;
  $('hud').classList.add('hidden'); $('touch').classList.add('hidden');
  if (document.pointerLockElement) document.exitPointerLock();
  teardownMatch();
  if (!menuWorld) { menuWorld = buildWorld(scene, generateHouse(1234567), { quality: settings.quality, renderer }); menuWorld.setPower(true); }
  showScreen('menu');
}
function name() { return ($('nameIn').value || '').trim().slice(0, 16) || 'Player'; }
$('nameIn').value = settings.name;
$('nameIn').onchange = () => { settings.name = name(); saveSettings(); };
const clickSfx = () => { initAudio(); sfx('beep', null, 0.5); };
$('quickBtn').onclick = () => { clickSfx(); connectOnline(() => S.net.send({ t: 'quick', name: name() })); };
$('createBtn').onclick = () => { clickSfx(); connectOnline(() => S.net.send({ t: 'create', name: name(), role: 'intruder', policeTime: 180, setupTime: DEFAULT_SETUP })); };
$('joinBtn').onclick = () => { clickSfx(); const code = $('codeIn').value.trim().toUpperCase(); if (code.length !== 4) { $('netStatus').textContent = 'Enter the 4-letter room code.'; return; } connectOnline(() => S.net.send({ t: 'join', name: name(), code })); };
$('codeIn').onkeydown = e => { if (e.key === 'Enter') $('joinBtn').onclick(); };
$('prepSel').value = String(settings.prep);
$('prepSel').onchange = () => { settings.prep = +$('prepSel').value; saveSettings(); };
$('soloInt').onclick = () => { clickSfx(); startSolo('intruder'); };
$('soloDef').onclick = () => { clickSfx(); startSolo('defender'); };
$('howBtn').onclick = () => { clickSfx(); showScreen('how'); };
$('setBtn').onclick = () => {
  clickSfx();
  $('qualSel').value = settings.quality; $('sensIn').value = settings.sens; $('volIn').value = settings.volume; $('narrIn').checked = settings.narration; $('invIn').checked = settings.invert;
  showScreen('settings');
};
$('fsBtn').onclick = () => { const d = document.documentElement; (d.requestFullscreen || d.webkitRequestFullscreen || (() => { })).call(d); };
for (const b of document.querySelectorAll('.back')) b.onclick = () => {
  if (!$('settings').classList.contains('hidden')) {
    const q = $('qualSel').value; const reload = q !== settings.quality;
    Object.assign(settings, { quality: q, sens: +$('sensIn').value, volume: +$('volIn').value, narration: $('narrIn').checked, invert: $('invIn').checked });
    saveSettings(); setVolume(settings.volume); setNarration(settings.narration);
    if (reload) { location.reload(); return; }
  }
  showScreen(S.mode === 'lobby' ? 'lobby' : 'menu');
};
$('swapBtn').onclick = () => S.net && S.net.send({ t: 'swap' });
$('startBtn').onclick = () => { initAudio(); S.net && S.net.send({ t: 'start' }); };
$('leaveBtn').onclick = () => { S.net && S.net.send({ t: 'leave' }); showMenu(); };
$('policeSel').onchange = $('setupSel').onchange = () => S.net && S.net.send({ t: 'settings', policeTime: +$('policeSel').value, setupTime: +$('setupSel').value });
$('againBtn').onclick = () => { if (!S.net) return; if (S.pendingLobby) { const l = S.pendingLobby; S.pendingLobby = null; $('results').classList.add('hidden'); showLobby(l); return; } S.net.send({ t: 'rematch' }); if (!S.net.local) { $('againBtn').disabled = true; $('resHint').textContent = 'Waiting for your opponent… (roles swap)'; } };
$('menuBtn').onclick = () => showMenu();
$('resumeBtn').onclick = () => { hideScreens(); if (!isTouch) lockPointer(); };
function lockPointer() { try { const p = canvas.requestPointerLock(); if (p && p.catch) p.catch(() => { }); } catch { } }
$('quitBtn').onclick = () => showMenu();

function showLobby(m) {
  S.mode = 'lobby'; S.lobby = m; S.myId = m.you;
  if (!$('results').classList.contains('hidden') || S.phase === 'over' && S.mode === 'match') { // stay on the results until they choose
    S.pendingLobby = m; S.mode = 'lobby';
    $('resHint').textContent = m.members.length < 2 ? 'Your opponent left the room.' : '';
    $('againBtn').textContent = 'Back to Lobby'; $('againBtn').disabled = false;
    return;
  }
  teardownMatch();
  showScreen('lobby');
  $('lobbyCode').textContent = m.code;
  const me = m.members.find(x => x.id === m.you), host = me && me.host;
  const rows = m.members.map(x => `<div class="member ${x.role}"><span>${esc(x.name)}${x.id === m.you ? ' (you)' : ''}${x.host ? ' ★' : ''}</span><span class="r">${x.role === 'intruder' ? 'Intruder' : 'Homeowner'}</span></div>`);
  if (m.members.length < 2) rows.push('<div class="member empty"><span>Waiting for an opponent…</span></div>');
  $('members').innerHTML = rows.join('');
  $('policeSel').value = m.policeTime; $('setupSel').value = String(m.setupTime);
  $('policeSel').disabled = $('setupSel').disabled = !host;
  $('startBtn').disabled = !host || m.members.length < 2;
  $('startBtn').textContent = host ? 'Start Match' : 'Host starts the match';
  if (m.members.length < 2) say('lobby_wait', { cooldown: 60 });
}
const esc = s => String(s).replace(/[&<>"]/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));

function startSolo(role) {
  initAudio();
  if (S.net && !S.net.local) { S.net.send({ t: 'leave' }); S.net.close(); }
  S.net = new LocalNet(role);
  S.solo = role;
}

// ---------------------------------------------------------------- match setup / teardown
function teardownMatch() {
  if (S.world) { S.world.dispose(); S.world = null; }
  if (S.remote) { scene.remove(S.remote.group); S.remote = null; }
  if (S.ghost) { scene.remove(S.ghost); S.ghost = null; }
  S.H = null; S.traps.clear(); S.noises = []; S.marks = []; S.hold = null; S.hatches = null; S.climb = null; S.perch = null; S.me.stair = null;
  $('goalPtr').classList.remove('on'); $('goalMark').classList.remove('on');
}
function beginMatch(m) {
  if (menuWorld) { menuWorld.dispose(); menuWorld = null; }
  teardownMatch();
  S.mode = 'match'; S.role = m.role; S.myId = m.you; S.phase = m.phase;
  S.H = generateHouse(m.seed);
  S.ops = m.ops.map(o => ({ ...o }));
  S.budget = m.budget; S.power = m.power; S.policeTime = m.policeTime; S.setupTime = m.setupTime; S.setup = m.setupTime;
  S.police = null; S.decoys = m.decoys; S.ready = false; S.lastHp = MAXHP[m.role] || 100; S.lowSaid = false; S.goalSpotted = false; S.knownTraps = new Set();
  S.visited = new Set(); S.said = {}; S.results = null;
  S.world = buildWorld(scene, S.H, { quality: settings.quality, role: S.role, renderer });
  S.ops.forEach((s, i) => S.world.setOp(i, s));
  for (const t of m.traps) { S.traps.set(t.id, t); S.world.addTrap(t, S.role === 'defender'); }
  S.world.setPower(S.power);
  S.world.boundary.visible = S.role === 'intruder';
  const sp = S.H.spawn[S.role];
  S.colsByLevel = Array.from({ length: S.H.levels }, (_, l) => S.H.colliders.filter(c => c.l === l));
  S.climb = null; S.perch = null;
  Object.assign(S.me, { stair: null, l: sp.l, y: groundY(S.H, sp.l, sp.x, sp.z), x: sp.x, z: sp.z, yaw: S.role === 'intruder' ? Math.atan2(sp.x, sp.z) : sp.ry, pitch: 0, hp: MAXHP[S.role] || 100, crouch: false, sprint: false, flash: false, stun: false, root: false, slow: false, blind: false, slip: false });
  S.pendingLobby = null;
  S.me.tool = S.role === 'intruder' ? 'crowbar' : 'bat';
  const other = m.players.find(p => p.id !== m.you);
  S.remoteId = other && other.id;
  if (other) {
    S.remote = makeAvatar(other.role, other.name);
    S.remote.snap(S.H.spawn[other.role]);
    scene.add(S.remote.group);
    S.remote.hit.userData = { type: 'player' };
  }
  rebuildDyn();
  buildToolbar();
  hideScreens();
  $('hud').classList.remove('hidden');
  $('touch').classList.toggle('hidden', !isTouch);
  $('roleName').textContent = S.role === 'intruder' ? 'INTRUDER' : 'HOMEOWNER';
  $('roleName').className = S.role;
  $('readyBtn').classList.remove('hidden', 'done');
  $('readyBtn').textContent = isTouch ? 'Ready ▸' : 'Ready ▸ (Enter)';
  $('budget').classList.toggle('hidden', S.role !== 'defender');
  $('tbZoom').classList.toggle('hidden', S.role !== 'intruder');
  $('tbMark').classList.toggle('hidden', S.role !== 'intruder');
  $('tbRotate').classList.toggle('hidden', S.role !== 'defender');
  $('tbSell').classList.toggle('hidden', S.role !== 'defender');
  $('results').classList.add('hidden');
  viewModel.setTool(S.me.tool, S.role === 'intruder' ? 0x1a1a1e : 0xc89a7a);
  updateObjective();
  if (!isTouch) lockPointer();
  // weak floor spots already smashed
  S.hatches = (m.hatches || S.H.hatches.map(() => false)).slice();
  S.hatches.forEach((b, i) => b && S.world.setHatch(i, true));
  rebuildDyn();
  if (m.resume && m.me) { // back after a disconnect: pick up exactly where we were
    const r = m.me;
    Object.assign(S.me, { x: r.x, z: r.z, y: r.y ?? groundY(S.H, r.l, r.x, r.z), l: r.l ?? 1, yaw: r.ry ?? S.me.yaw, hp: r.hp ?? 100, tool: r.tool || S.me.tool });
    { const L = S.H.stairs.find(L => L.l === S.me.l && onStairFoot(L, S.me.x, S.me.z)); S.me.stair = L ? L.id : null; }
    S.lastHp = S.me.hp;
    S.setup = m.setupLeft ?? S.setup; S.police = m.police ?? null;
    if (r.ready || S.phase !== 'setup') { S.ready = true; $('readyBtn').classList.add('hidden'); }
    S.world.boundary.visible = S.role === 'intruder' && S.phase === 'setup';
    viewModel.setTool(S.me.tool, S.role === 'intruder' ? 0x1a1a1e : 0xc89a7a); refreshToolbar();
    S.reconnecting = 0; reconnectBanner(false);
    updateObjective();
    return;
  }
  if (S.role === 'defender') toast(`Your ${S.H.goal.name} is in the ${S.H.cells[S.H.goal.room].type}, ${floorName(S.H.goal.l)}. Follow the ★ arrow.`);
  say(S.role === 'defender' ? 'setup_def' : 'setup_int', { priority: 2 });
  setTimeout(() => S.mode === 'match' && S.phase === 'setup' && say(S.role === 'defender' ? 'setup_def_tip' : 'setup_int_tip'), 400);
}
function rebuildDyn() {
  S.dyn = S.H.openings.filter((o, i) => !passable(o, S.ops[i]) || !walkable(o)).map(openingBox);
  if (S.hatches) S.H.hatches.forEach((h, i) => { if (S.hatches[i]) S.dyn.push(hatchBox(h)); });
}
function updateObjective() {
  let t;
  if (S.role === 'intruder') {
    t = S.phase === 'setup' ? 'Case the house from a distance. Find a way in (doors, windows, the cellar, outside stairs, vines) and spot the prize.'
      : `Break in and take the ${S.H.goal.name}.` + (S.police != null ? ' Get it before the police arrive!' : '');
  } else {
    t = S.phase === 'setup' ? `Fortify the house. Protect the ${S.H.goal.name} on the ${floorName(S.H.goal.l)}. Follow the ★ arrow.`
      : 'Stop the intruder. Hold out until the police arrive, or knock them out.';
  }
  $('objective').textContent = t;
}

// ---------------------------------------------------------------- toolbar
function tools() { return S.role === 'intruder' ? INTR_TOOLS : DEF_TOOLS; }
function buildToolbar() {
  const tb = $('toolbar'); tb.innerHTML = '';
  tools().forEach((t, i) => {
    const d = document.createElement('div'); d.className = 'slot'; d.dataset.tool = t.id;
    const cost = t.item ? `<div class="cost">$${ITEMS[t.id].cost}</div>` : t.id === 'decoy' ? `<div class="cost" id="decoyN">x${S.decoys}</div>` : '';
    d.innerHTML = `<span class="key">${i + 1}</span><div class="ic">${t.ic}</div><div>${t.name}</div>${cost}`;
    d.addEventListener('pointerdown', e => { e.stopPropagation(); selectTool(t.id); });
    tb.appendChild(d);
  });
  refreshToolbar();
}
function refreshToolbar() {
  for (const d of $('toolbar').children) {
    d.classList.toggle('sel', d.dataset.tool === S.me.tool);
    if (ITEMS[d.dataset.tool]) d.classList.toggle('poor', ITEMS[d.dataset.tool].cost > S.budget);
  }
  const dn = $('decoyN'); if (dn) dn.textContent = 'x' + S.decoys;
  $('budget').textContent = '$' + S.budget;
}
function selectTool(id) {
  if (S.me.tool === id) return;
  S.me.tool = id; S.hold = null;
  const t = tools().find(x => x.id === id);
  viewModel.setTool(t && t.item ? 'item' : id, S.role === 'intruder' ? 0x1a1a1e : 0xc89a7a);
  if (S.ghost) { scene.remove(S.ghost); S.ghost = null; S.ghostKind = null; }
  sfx('click', null, 0.6);
  refreshToolbar();
}
function cycleTool(dir) { const ts = tools(); const i = ts.findIndex(t => t.id === S.me.tool); selectTool(ts[(i + dir + ts.length) % ts.length].id); }

// ---------------------------------------------------------------- input: keyboard + mouse
addEventListener('keydown', e => {
  if (e.target.tagName === 'INPUT') return;
  const k = e.key.toLowerCase();
  if (S.mode !== 'match') return;
  if (keys[k]) return;
  keys[k] = true;
  if (/^[1-9]$/.test(k)) { const t = tools()[+k - 1]; if (t) selectTool(t.id); }
  if (k === 'f') toggleFlash();
  if (k === 'c' || k === 'control') pressCrouch();
  if (k === 'q') cycleTool(-1);
  if (k === 'r') pressR();
  if (k === 'x') pressSell();
  if (k === 't') dropMark();
  if (k === 'enter') pressReady();
  if (k === 'escape' && isTouch) togglePause();
});
addEventListener('keyup', e => { keys[e.key.toLowerCase()] = false; });
addEventListener('blur', () => { for (const k in keys) keys[k] = false; mouse.left = mouse.right = false; });
canvas.addEventListener('mousedown', e => {
  if (S.mode !== 'match' || isTouch) return;
  initAudio();
  if (document.pointerLockElement !== canvas) { lockPointer(); return; }
  if (e.button === 0) { mouse.left = true; primary(); }
  if (e.button === 2) mouse.right = true;
});
addEventListener('mouseup', e => { if (e.button === 0) mouse.left = false; if (e.button === 2) mouse.right = false; });
addEventListener('contextmenu', e => e.preventDefault());
addEventListener('wheel', e => { if (S.mode === 'match' && document.pointerLockElement) cycleTool(e.deltaY > 0 ? 1 : -1); }, { passive: true });
addEventListener('mousemove', e => {
  if (document.pointerLockElement !== canvas || S.mode !== 'match') return;
  look(e.movementX, e.movementY, 0.0022);
});
document.addEventListener('pointerlockchange', () => {
  if (S.mode === 'match' && !document.pointerLockElement && !isTouch && $('results').classList.contains('hidden')) showScreen('pause');
});
function look(dx, dy, k) {
  const z = S.zoom ? 0.3 : 1;
  S.me.yaw -= dx * k * settings.sens * z;
  S.me.pitch -= dy * k * settings.sens * z * (settings.invert ? -1 : 1);
  S.me.pitch = Math.max(-1.45, Math.min(1.45, S.me.pitch));
}
function togglePause() { if ($('pause').classList.contains('hidden')) showScreen('pause'); else hideScreens(); }

// ---------------------------------------------------------------- input: touch
const touch = { joy: null, jx: 0, jy: 0, look: null, use: false, sprint: false };
if (isTouch) {
  const jz = $('joyZone'), base = $('joyBase'), knob = $('joyKnob');
  jz.addEventListener('pointerdown', e => {
    initAudio(); touch.joy = e.pointerId; jz.setPointerCapture(e.pointerId);
    base.style.left = (e.clientX - 65) + 'px'; base.style.top = (e.clientY - 65) + 'px'; base.style.bottom = 'auto';
    touch.ox = e.clientX; touch.oy = e.clientY;
  });
  jz.addEventListener('pointermove', e => {
    if (e.pointerId !== touch.joy) return;
    let dx = e.clientX - touch.ox, dy = e.clientY - touch.oy; const d = Math.hypot(dx, dy), max = 55;
    if (d > max) { dx *= max / d; dy *= max / d; }
    touch.jx = dx / max; touch.jy = dy / max;
    knob.style.transform = `translate(${dx}px, ${dy}px)`;
  });
  const endJoy = e => { if (e.pointerId !== touch.joy) return; touch.joy = null; touch.jx = touch.jy = 0; knob.style.transform = ''; };
  jz.addEventListener('pointerup', endJoy); jz.addEventListener('pointercancel', endJoy);
  const lz = $('lookZone');
  lz.addEventListener('pointerdown', e => { initAudio(); touch.look = e.pointerId; touch.lx = e.clientX; touch.ly = e.clientY; lz.setPointerCapture(e.pointerId); });
  lz.addEventListener('pointermove', e => { if (e.pointerId !== touch.look) return; look(e.clientX - touch.lx, e.clientY - touch.ly, 0.0055); touch.lx = e.clientX; touch.ly = e.clientY; });
  const endLook = e => { if (e.pointerId === touch.look) touch.look = null; };
  lz.addEventListener('pointerup', endLook); lz.addEventListener('pointercancel', endLook);
  for (const b of document.querySelectorAll('#tbtns .tb')) {
    const k = b.dataset.k;
    b.addEventListener('pointerdown', e => {
      e.preventDefault(); e.stopPropagation(); initAudio(); b.classList.add('pressed');
      if (k === 'attack') { mouse.left = true; primary(); }
      else if (k === 'use') touch.use = true;
      else if (k === 'tool') cycleTool(1);
      else if (k === 'flash') toggleFlash();
      else if (k === 'crouch') pressCrouch();
      else if (k === 'sprint') { touch.sprint = !touch.sprint; }
      else if (k === 'zoom') { touch.zoom = !touch.zoom; }
      else if (k === 'rotate') pressR();
      else if (k === 'sell') pressSell();
      else if (k === 'mark') dropMark();
    });
    const up = e => { b.classList.remove('pressed'); if (k === 'attack') mouse.left = false; if (k === 'use') touch.use = false; };
    b.addEventListener('pointerup', up); b.addEventListener('pointercancel', up); b.addEventListener('pointerleave', up);
  }
  $('tbPause').addEventListener('pointerdown', e => { e.stopPropagation(); togglePause(); });
}
$('readyBtn').addEventListener('pointerdown', e => { e.stopPropagation(); pressReady(); });

// ---------------------------------------------------------------- actions
function pressCrouch() {
  if (S.perch != null && !S.climb) { climbDown(); return; }
  S.me.crouch = !S.me.crouch;
}
function toggleFlash() { S.me.flash = !S.me.flash; sfx('click', null, 0.8); }
function pressReady() {
  if (S.phase !== 'setup' || S.ready) return;
  S.ready = true; S.net.send({ t: 'ready' });
  $('readyBtn').classList.add('done'); $('readyBtn').textContent = 'Ready ✓';
}
function pressR() {
  if (S.role !== 'defender') return;
  if (S.me.tool === 'tripwire') { S.tripA += Math.PI / 4; return; }
  const f = S.focus;
  if (f && f.type === 'op' && S.H.openings[f.i].type === 'door') S.net.send({ t: 'act', a: 'lock', i: f.i });
}
function pressSell() {
  if (S.role !== 'defender' || S.phase !== 'setup') return;
  const f = S.focus;
  if (!f) return;
  if (f.type === 'trap') S.net.send({ t: 'refund', trap: f.id });
  else if (f.type === 'op') S.net.send({ t: 'refund', i: f.i });
  sfx('place', null, 0.6);
}
function dropMark() {
  if (S.role !== 'intruder') return;
  const h = castView(60);
  if (!h) return;
  S.marks.push({ x: h.point.x, z: h.point.z });
  if (S.marks.length > 8) S.marks.shift();
  sfx('beep', null, 0.5); toast('Marked on your map');
}
function primary() {
  if (S.mode !== 'match' || S.phase === 'over' || S.me.stun) return;
  const tool = S.me.tool;
  if (ITEMS[tool]) { placeItem(); return; }
  if (tool === 'decoy') { throwDecoy(); return; }
  if (tool !== 'crowbar' && tool !== 'bat') return;
  if (S.swingCd > 0) return;
  S.swingCd = 0.7;
  viewModel.swing(); sfx('swing', null, 0.7);
  S.net.send({ t: 'swing' });
  if (S.phase !== 'breakin') return;
  const f = S.focus;
  if (!f || f.dist > 2.5) return;
  setTimeout(() => {
    if (f.type === 'player') { S.net.send({ t: 'hit', target: 'player' }); sfx('thud', null, 0.8); }
    else if (f.type === 'op' && S.role === 'intruder' && tool === 'crowbar') {
      const s = S.ops[f.i];
      if (s.reinf === 'planks' || (S.H.openings[f.i].type === 'window' && s.state !== 'broken' && !s.reinf)) S.net.send({ t: 'hit', target: 'op', i: f.i });
      else if (s.reinf === 'bars') sfx('metal', null, 0.5);
      else sfx('wood', null, 0.4);
    } else if (f.type === 'trap' && S.role === 'intruder' && tool === 'crowbar') S.net.send({ t: 'hit', target: 'trap', id: f.id });
  }, 120);
}
function throwDecoy() {
  if (S.phase !== 'breakin') { toast('Save decoys for the break-in.'); return; }
  if (S.decoys <= 0) { sfx('deny'); toast('No decoys left.'); return; }
  const h = castView(22, true);
  let x, z;
  if (h) { x = h.point.x; z = h.point.z; }
  else { const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(camera.quaternion); x = S.me.x + fwd.x * 14; z = S.me.z + fwd.z * 14; }
  viewModel.swing(); sfx('swing', null, 0.6);
  S.net.send({ t: 'decoy', x, z, l: h ? levelAtY(h.point.y) : S.me.l });
}

// placement (homeowner)
function canPlaceOn(kind, i) {
  const o = S.H.openings[i], s = S.ops[i], it = ITEMS[kind];
  if (it.on === 'window' && o.type !== 'window') return 'Bars go on windows.';
  if (it.on === 'door' && o.type !== 'door') return 'That goes on a door.';
  if ((kind === 'bars' || kind === 'planks') && s.reinf) return 'Already reinforced.';
  if ((kind === 'bars' || kind === 'planks') && o.type === 'door' && s.state === 'broken') return 'The door is smashed.';
  if (kind === 'deadbolt' && (s.bolt || s.state === 'broken')) return s.bolt ? 'Already deadbolted.' : 'The door is smashed.';
  if (kind === 'paint' && (s.paint || s.state === 'broken')) return s.paint ? 'Already has a paint can.' : 'The door is smashed.';
  return null;
}
function floorSpot() {
  const h = castView(5.5);
  if (!h || h.object.userData.type !== 'floor') return null;
  const p = h.point, L = S.H.lot;
  if (levelAtY(p.y) !== S.me.l) return { p, bad: 'Place it on this floor.' };
  if (p.x < L.x0 || p.x > L.x1 || p.z < L.z0 || p.z > L.z1) return { p, bad: 'Stay inside your yard.' };
  for (const t of S.traps.values()) if ((t.x - p.x) ** 2 + (t.z - p.z) ** 2 < 0.49) return { p, bad: 'Too close to another trap.' };
  return { p };
}
function placeItem() {
  if (S.phase !== 'setup' && S.phase !== 'breakin') return;
  const kind = S.me.tool, it = ITEMS[kind];
  if (it.cost > S.budget) { sfx('deny'); if (!S.said.budget) { S.said.budget = 1; say('budget_out'); } toast('Not enough money.'); return; }
  if (it.on === 'floor') {
    const f = floorSpot();
    if (!f || f.bad) { sfx('deny'); if (f) toast(f.bad); return; }
    S.net.send({ t: 'place', kind, x: f.p.x, z: f.p.z, a: S.tripA });
  } else {
    const f = S.focus;
    if (!f || f.type !== 'op') { sfx('deny'); toast(it.on === 'window' ? 'Look at a window.' : it.on === 'door' ? 'Look at a door.' : 'Look at a door or window.'); return; }
    const bad = canPlaceOn(kind, f.i);
    if (bad) { sfx('deny'); toast(bad); return; }
    S.net.send({ t: 'place', kind, i: f.i });
  }
  sfx('place', null, 0.8);
}

// ---------------------------------------------------------------- raycasting
function visibleChain(o) { for (let p = o; p; p = p.parent) if (!p.visible) return false; return true; }
function castView(far, ignoreGlass) {
  if (!S.world) return null;
  raycaster.setFromCamera({ x: 0, y: 0 }, camera);
  raycaster.far = far;
  const list = S.remote ? [...S.world.pickables, S.remote.hit] : S.world.pickables;
  const hits = raycaster.intersectObjects(list, false);
  for (const h of hits) {
    if (!visibleChain(h.object)) continue;
    if (ignoreGlass && h.object.userData.glass) continue;
    return h;
  }
  return null;
}
function computeFocus() {
  const h = castView(30);
  S.focus = null;
  if (!h) return;
  const u = h.object.userData, dist = h.distance;
  if (u.type === 'goal' && S.role === 'intruder' && !S.goalSpotted && dist < 30) spotGoal();
  let reach = 2.7;
  if (u.type === 'op') { const o = S.H.openings[u.i]; if (o.cellar || o.bw) reach = 4.6; }
  if (dist > reach) return;
  if (u.type === 'op') S.focus = { type: 'op', i: u.i, dist };
  else if (u.type === 'fuse') S.focus = { type: 'fuse', dist };
  else if (u.type === 'goal') S.focus = { type: 'goal', dist };
  else if (u.type === 'trap') { const t = S.traps.get(u.id); if (t) S.focus = { type: 'trap', id: u.id, dist, trap: t }; }
  else if (u.type === 'hatch' && h.instanceId != null && h.instanceId < S.H.hatches.length) S.focus = { type: 'hatch', i: h.instanceId, dist };
  else if (u.type === 'player') S.focus = { type: 'player', dist };
}
function spotGoal() { S.goalSpotted = true; say('goal_spotted', { priority: 2 }); toast(`Spotted: ${S.H.goal.name}`); }
// can the intruder see the prize (it glows through windows)? cheap periodic test
function checkGoalVisible() {
  if (S.role !== 'intruder' || S.goalSpotted || !S.world) return;
  const g = S.H.goal, gp = tmpV.set(g.x, g.y, g.z);
  const d = gp.distanceTo(camera.position);
  if (d > (S.zoom ? 45 : 16)) return;
  const ndc = gp.clone().project(camera);
  if (Math.abs(ndc.x) > (S.zoom ? 0.6 : 0.35) || Math.abs(ndc.y) > 0.5 || ndc.z > 1) return;
  raycaster.set(camera.position, gp.clone().sub(camera.position).normalize()); raycaster.far = d + 0.5;
  for (const h of raycaster.intersectObjects(S.world.pickables, false)) {
    if (!visibleChain(h.object) || h.object.userData.glass) continue;
    if (h.object.userData.type === 'goal') spotGoal();
    return;
  }
}

// ---------------------------------------------------------------- prompts + timed actions
const K = isTouch ? { E: 'USE', LMB: '⚔', R: '⟳', X: '$' } : { E: 'E', LMB: 'CLICK', R: 'R', X: 'X' };
const kk = (k, t, cls = '') => `<span class="k">${K[k] || k}</span><span class="${cls}">${t}</span>`;
function promptFor() {
  const f = S.focus, me = S.me, H = S.H, lines = [];
  let hold = null; // {a, i, time}
  const intr = S.role === 'intruder', breakin = S.phase === 'breakin';
  if (S.role === 'defender' && ITEMS[me.tool]) {
    const it = ITEMS[me.tool];
    if (it.on !== 'floor') {
      if (f && f.type === 'op') { const bad = canPlaceOn(me.tool, f.i); lines.push(bad ? `<span class="warn">${bad}</span>` : kk('LMB', `Install ${it.name} ($${it.cost})`)); }
      else lines.push(`<span class="dim">${it.desc}<br>Look at ${it.on === 'window' ? 'a window' : it.on === 'door' ? 'a door' : 'a door or window'}</span>`);
    } else {
      const fs = floorSpot();
      lines.push(fs && !fs.bad ? kk('LMB', `Place ${it.name} ($${it.cost})`) + (me.tool === 'tripwire' ? '  ' + kk('R', 'Rotate') : '') : `<span class="dim">${fs ? fs.bad : it.desc}</span>`);
    }
    if (it.cost > S.budget) lines.push('<span class="warn">Not enough money</span>');
  }
  if (f) {
    if (f.type === 'op') {
      const o = H.openings[f.i], s = S.ops[f.i];
      const door = o.type === 'door';
      if (intr) {
        if (!breakin) lines.push('<span class="dim">Wait for the break-in.</span>');
        else if (s.reinf === 'planks') lines.push(me.tool === 'crowbar' ? kk('LMB', `Smash planks (${s.rhp} left)`) : '<span class="dim">Barricaded. Crowbar [1] smashes planks.</span>');
        else if (s.reinf === 'bars') {
          if (me.tool === 'cutters') hold = { a: 'cut', i: f.i, time: TIMES.cut, label: 'Cut the bars' };
          else if (me.tool === 'crowbar') hold = { a: 'pryBars', i: f.i, time: TIMES.pryBars, label: 'Pry the bars off (LOUD)' };
          else lines.push('<span class="dim">Barred. Bolt Cutters [3] or Crowbar [1].</span>');
        } else if (door) {
          if (s.state === 'locked') {
            if (me.tool === 'lockpick') hold = { a: 'pick', i: f.i, time: s.bolt ? TIMES.pickBolt : TIMES.pick, label: s.bolt ? 'Pick the deadbolt (quiet)' : 'Pick the lock (quiet)' };
            else if (me.tool === 'crowbar') hold = { a: 'pry', i: f.i, time: s.bolt ? TIMES.pryBolt : TIMES.pry, label: 'Pry the door (loud)' };
            else lines.push('<span class="dim">Locked. Lockpick [2] or Crowbar [1].</span>');
          } else if (s.state === 'closed') lines.push(kk('E', 'Open door'));
          else if (s.state === 'open') lines.push(kk('E', 'Close door'));
        } else { // window
          if (s.state === 'closed') {
            if (me.tool === 'crowbar') { hold = { a: 'pry', i: f.i, time: TIMES.pryWindow, label: 'Pry the window open' }; lines.push(kk('LMB', 'Smash the glass (LOUD)')); }
            else lines.push('<span class="dim">Window. Crowbar [1] to pry or smash.</span>');
          } else lines.push('<span class="dim">Climb through</span>');
        }
      } else { // homeowner
        if (door && s.state !== 'broken' && !s.reinf) {
          lines.push(kk('E', s.state === 'open' ? 'Close door' : 'Open door') + '   ' + (me.tool !== 'tripwire' ? kk('R', s.state === 'locked' ? (s.bolt ? 'Deadbolted' : 'Unlock') : 'Lock') : ''));
        } else if (!door && !s.reinf && s.state !== 'broken') lines.push(kk('E', s.state === 'open' ? 'Close window' : 'Open window'));
        if (S.phase === 'setup' && (s.reinf || s.bolt || s.paint)) lines.push(kk('X', 'Sell back'));
      }
    } else if (f.type === 'fuse') {
      if (intr && breakin && S.power) hold = { a: 'fuse', time: TIMES.fuse, label: 'Cut the power' };
      else if (!intr && !S.power) hold = { a: 'restore', time: TIMES.restore, label: 'Restore the power' };
      else lines.push(`<span class="dim">Fuse box${S.power ? '' : ' (power off)'}</span>`);
    } else if (f.type === 'goal') {
      if (intr && breakin) hold = { a: 'take', time: TIMES.take, label: `Take the ${H.goal.name}` };
      else lines.push(`<span class="dim">${H.goal.name}</span>`);
    } else if (f.type === 'trap') {
      const t = f.trap, name = ITEMS[t.kind].name;
      if (intr && t.armed && me.tool === 'crowbar' && breakin) { hold = { a: 'disarm', i: t.id, id: t.id, time: TIMES.disarm, label: `Disarm the ${name} (quiet)` }; lines.push(kk('LMB', `Smash it (loud)`)); }
      else if (intr && t.armed && breakin) lines.push(`<span class="warn">${name}</span> <span class="dim">Crowbar [1] disarms it.</span>`);
      else if (!intr && S.phase === 'setup') lines.push(`${name}  ` + kk('X', 'Sell back'));
      else lines.push(`<span class="dim">${name}${t.armed ? '' : ' (sprung)'}</span>`);
    } else if (f.type === 'hatch') {
      const broken = S.hatches[f.i], above = me.l === H.hatches[f.i].l;
      if (broken) { /* the hole: climbing is offered below */ }
      else if (intr && breakin && me.tool === 'crowbar') hold = { a: 'smashFloor', i: f.i, time: TIMES.smashFloor, label: above ? 'Smash through the floor (LOUD)' : 'Smash up through the ceiling (LOUD)' };
      else if (intr && breakin) lines.push('<span class="dim">Rotten boards. Crowbar [1] smashes through.</span>');
      else lines.push('<span class="dim">Rotten floorboards</span>');
    } else if (f.type === 'player') {
      if (me.tool === 'crowbar' || me.tool === 'bat') lines.push(breakin ? kk('LMB', 'Attack') : '<span class="dim">Not yet…</span>');
    }
  }
  const mv = hold ? null : moveOption();
  if (mv) lines.unshift(kk('E', mv.label));
  if (S.perch != null) lines.push(kk(isTouch ? '⇩' : 'C', 'Climb down'));
  if (hold) lines.unshift(kk('E', `Hold: ${hold.label} (${hold.time}s)`));
  return { html: lines.join('<br>'), hold, mv };
}
function updateHold(dt, hold, mvOpt) {
  const pressing = keys.e || touch.use;
  const keyOf = h => h ? `${h.a}:${h.i ?? ''}` : '';
  if (S.hold && (!pressing || keyOf(S.hold) !== keyOf(hold) || S.me.stun)) { S.hold = null; viewModel.working(false); }
  if (pressing && hold && !S.hold && !S.holdBlocked) {
    S.hold = { ...hold, t: 0, tick: 0 };
    S.net.send({ t: 'actStart', a: hold.a, i: hold.i });
    viewModel.working(true);
  }
  if (S.hold) {
    S.hold.t += dt; S.hold.tick -= dt;
    if (S.hold.tick <= 0) {
      S.hold.tick = 0.55;
      const a = S.hold.a, pos = S.hold.i != null ? S.H.openings[S.hold.i] : null;
      if (a === 'smashFloor') { sfx('wood', null, 0.9); viewModel.swing(); S.hold.tick = 0.7; }
      else if (a === 'disarm') sfx('metal', null, 0.3);
      else if (a === 'pick') sfx('click', null, 0.6); else if (a === 'cut') sfx('cut', null, 0.6); else if (a === 'pry' || a === 'pryBars') sfx('pry', null, 0.6); else sfx('click', null, 0.4);
    }
    const p = Math.min(1, S.hold.t / S.hold.time);
    $('progress').style.display = 'block';
    $('progressArc').style.strokeDashoffset = 100.5 * (1 - p);
    if (p >= 1) {
      S.net.send({ t: 'act', a: S.hold.a, i: S.hold.i, id: S.hold.id });
      S.hold = null; S.holdBlocked = true; viewModel.working(false);
    }
  } else $('progress').style.display = 'none';
  if (!pressing) S.holdBlocked = false;
  // single-press E: climb / crawl / go through
  if (pressing && !S.eLatch && !hold && mvOpt && !S.climb) { mvOpt.go(); S.eLatch = pressing; return; }
  // single-press E (no hold needed): open/close
  if (pressing && !S.eLatch && !hold && S.focus && S.focus.type === 'op') {
    const s = S.ops[S.focus.i];
    const win = S.H.openings[S.focus.i].type === 'window';
    if (!s.reinf && ((s.state === 'closed' && !(win && S.role === 'intruder')) || s.state === 'open' || (s.state === 'locked' && S.role === 'defender'))) {
      if (S.role === 'defender' || S.phase === 'breakin') S.net.send({ t: 'act', a: 'toggle', i: S.focus.i });
    }
  }
  S.eLatch = pressing;
}

// ---------------------------------------------------------------- movement
function collide(px, pz, r, boxes) {
  for (const b of boxes) {
    const cx = Math.max(b.x0, Math.min(px, b.x1)), cz = Math.max(b.z0, Math.min(pz, b.z1));
    const dx = px - cx, dz = pz - cz, d2 = dx * dx + dz * dz;
    if (d2 >= r * r) continue;
    if (d2 > 1e-9) { const d = Math.sqrt(d2); px = cx + dx / d * r; pz = cz + dz / d * r; }
    else {
      const l = px - b.x0, rr = b.x1 - px, t = pz - b.z0, bb = b.z1 - pz, m = Math.min(l, rr, t, bb);
      if (m === l) px = b.x0 - r; else if (m === rr) px = b.x1 + r; else if (m === t) pz = b.z0 - r; else pz = b.z1 + r;
    }
  }
  return [px, pz];
}
function movePlayer(dt) {
  const me = S.me, H = S.H;
  if (S.climb) { updateClimb(dt); return; }
  if (S.perch != null) { me.moving = false; me.sprint = false; return; }
  let ix = 0, iz = 0;
  if (keys.w || keys.arrowup) iz += 1; if (keys.s || keys.arrowdown) iz -= 1;
  if (keys.a || keys.arrowleft) ix -= 1; if (keys.d || keys.arrowright) ix += 1;
  if (touch.joy != null) { ix += touch.jx; iz -= touch.jy; }
  const mag = Math.hypot(ix, iz); if (mag > 1) { ix /= mag; iz /= mag; }
  me.sprint = (keys.shift || touch.sprint) && iz > 0.3 && !me.crouch;
  let speed = me.crouch ? 1.7 : me.sprint ? 5.6 : 3.3;
  if (me.slow) speed *= 0.5;
  if (me.root || me.stun || S.hold) speed = 0;
  if (S.zoom) speed *= 0.4;
  const fx = -Math.sin(me.yaw), fz = -Math.cos(me.yaw), rx = Math.cos(me.yaw), rz = -Math.sin(me.yaw);
  let vx = (rx * ix + fx * iz) * speed, vz = (rz * ix + fz * iz) * speed;
  if (me.slip) { vx += Math.sin(performance.now() / 130) * 1.5; vz += Math.cos(performance.now() / 170) * 1.5; }
  const moving = Math.hypot(vx, vz) > 0.1;
  const ox = me.x, oz = me.z;
  let x = me.x + vx * dt, z = me.z + vz * dt;
  const onSt = me.stair != null ? H.stairs[me.stair] : null;
  if (onSt) [x, z] = stairMove(onSt, x, z);
  else {
    const boxes = S.colsByLevel[me.l].concat(S.dyn.filter(b => b.l === me.l));
    for (let k = 0; k < 2; k++) [x, z] = collide(x, z, 0.32, boxes);
  }
  // intruder must stay off the property during setup
  if (S.role === 'intruder' && S.phase === 'setup') { // casing: you may not get close until the break-in
    const L = H.caseZone, m = 0;
    if (x > L.x0 - m && x < L.x1 + m && z > L.z0 - m && z < L.z1 + m) {
      const d = [x - (L.x0 - m), (L.x1 + m) - x, z - (L.z0 - m), (L.z1 + m) - z], i = d.indexOf(Math.min(...d));
      if (i === 0) x = L.x0 - m; else if (i === 1) x = L.x1 + m; else if (i === 2) z = L.z0 - m; else z = L.z1 + m;
      if (!S.boundaryWarned || performance.now() - S.boundaryWarned > 3000) { S.boundaryWarned = performance.now(); toast('Keep your distance while casing. Use your binoculars.'); }
    }
  }
  const W = H.world;
  x = Math.max(W.x0, Math.min(W.x1, x)); z = Math.max(W.z0, Math.min(W.z1, z));
  if (me.stair == null) enterStair(x, z);
  me.x = x; me.z = z; me.moving = moving; me.y = groundY(H, me.l, x, z);
  // footsteps
  S.stepAcc += Math.hypot(x - ox, z - oz);
  if (S.stepAcc > (me.sprint ? 2.4 : 1.9)) { S.stepAcc = 0; step(null, me.crouch, me.crouch ? 0.35 : 0.6); }
  const r = roomAt(H, me.l, x, z); if (r >= 0) S.visited.add(r);
}

// ---------------------------------------------------------------- floors, stairs, climbing
// walking on a flight: you are held between the wall and the banister; walk off the top onto the
// floor above, or off the bottom (or the low side) back onto this floor
function stairMove(L, x, z) {
  const me = S.me, pad = 0.3 / STAIR_W;
  const t = stairT(L, x, z), q = stairQ(L, x, z);
  if (t > 1) { me.stair = null; me.l = L.l + 1; const p = stairPt(L, t, Math.max(pad, Math.min(1 - pad, q))); return [p.x, p.z]; }
  if (t < 0 || (t < STAIR_ENTER && q > 1)) { me.stair = null; return [x, z]; }
  const p = stairPt(L, t, Math.max(pad, Math.min(1 - pad, q)));
  return [p.x, p.z];
}
function enterStair(x, z) {
  const me = S.me;
  for (const L of S.H.stairs) {
    if (!onStairFoot(L, x, z)) continue;
    const t = stairT(L, x, z);
    if (me.l === L.l && t <= STAIR_ENTER + 0.03) { me.stair = L.id; return; }
    if (me.l === L.l + 1 && t >= STAIR_TOP_OPEN - 0.03) { me.stair = L.id; me.l = L.l; return; }
  }
}
const floorName = l => l === 0 ? 'basement' : l === 1 ? 'ground floor' : l === 2 ? 'first floor (upstairs)' : `floor ${l} (top floor)`;
const floorShort = l => l === 0 ? 'BASEMENT' : l === 1 ? 'GROUND FLOOR' : l === 2 ? 'FIRST FLOOR' : `FLOOR ${l}`;
// the route up an outside deck staircase: across to its bottom step, up the flight, onto the landing
function deckPath(C, from) {
  const f = C.flight;
  return [from, { x: f.low.x, y: 0.05, z: f.low.z }, { x: f.top.x, y: C.rise, z: f.top.z }, { x: C.perch.x, y: C.rise, z: C.perch.z }];
}
function levelAtY(y) { return y < FOUND - 0.3 ? 0 : Math.min(S.H.levels - 1, 1 + Math.floor((y - FOUND + 0.3) / LEVEL_H)); }
const NOISE_T = 5;
const near = (a, b, r) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2 < r * r;
// what E does here that moves you between floors or in/out of the house
function moveOption() {
  const me = S.me, H = S.H;
  if (!H || S.climb || me.stun || me.root || S.phase === 'over') return null;
  if (S.role === 'intruder' && S.phase !== 'breakin') return null;
  const outside = me.l === 1 && !insideHouse(H, me.x, me.z, -0.2);
  if (S.perch != null) {
    const C = H.climbs[S.perch];
    if (passable(H.openings[C.op], S.ops[C.op])) return { label: 'Climb in through the window', go: () => startClimb({ x: C.inside.x, z: C.inside.z, l: C.l }, 0.9) };
    return null;
  }
  const opts = [];
  H.hatches.forEach((h, i) => {
    if (!S.hatches[i]) return;
    if (me.l === h.l && near(me, h, 1.35)) opts.push({ d: h, label: 'Drop down through the hole', go: () => startClimb({ x: h.x, z: h.z, l: h.l - 1 }, 0.7) });
    if (me.l === h.l - 1 && near(me, h, 1.2)) opts.push({ d: h, label: 'Climb up through the hole', go: () => startClimb({ ...h.up, l: h.l }, 1.6) });
  });
  for (const C of H.climbs) {
    const deck = C.kind === 'stairs';
    const open = passable(H.openings[C.op], S.ops[C.op]);
    if (outside && near(me, C.bottom, 1.7)) {
      const up = deck ? deckPath(C, { x: me.x, y: me.y, z: me.z }) : null;
      const label = deck ? (open ? 'Go up the steps and climb in' : 'Go up the steps to the window') : (open ? 'Climb the vines and in' : 'Climb the vines to the window');
      opts.push({ d: C.bottom, label, go: () => open
        ? startClimb({ ...C.inside, l: C.l }, C.time + 0.6, up && up.concat([{ x: C.inside.x, y: floorY(C.l), z: C.inside.z }]))
        : startClimb({ ...C.perch, l: C.l, perch: C.id }, C.time, up) });
    }
    if (me.l === C.l && open && near(me, C.inside, 1.3)) {
      const down = deck ? [{ x: me.x, y: me.y, z: me.z }, ...deckPath(C, null).slice(1).reverse(), { x: C.bottom.x, y: 0, z: C.bottom.z }] : null;
      opts.push({ d: C.inside, label: deck ? 'Climb out and go down the steps' : 'Climb out and down the vines', go: () => startClimb({ ...C.bottom, l: 1 }, C.time + 0.6, down) });
    }
  }
  for (const o of H.openings) {
    if (!o.ext || o.l !== 0 || !passable(o, S.ops[o.i])) continue;
    if (o.cellar) {
      if (outside && near(me, H.cellar.outside, 1.9)) opts.push({ d: H.cellar.outside, label: 'Go down the cellar steps', go: () => startClimb({ ...H.cellar.inside, l: 0 }, 1.2) });
      if (me.l === 0 && near(me, H.cellar.inside, 1.4)) opts.push({ d: H.cellar.inside, label: 'Go up the cellar steps', go: () => startClimb({ ...H.cellar.outside, l: 1 }, 1.2) });
    } else {
      const out = { x: o.x + o.nx * 0.9, z: o.z + o.nz * 0.9 }, inn = { x: o.x - o.nx * 0.9, z: o.z - o.nz * 0.9 };
      if (outside && near(me, out, 1.4)) opts.push({ d: out, label: 'Crawl in through the basement window', go: () => startClimb({ ...inn, l: 0 }, 1.6) });
      if (me.l === 0 && near(me, inn, 1.3)) opts.push({ d: inn, label: 'Climb out of the basement window', go: () => startClimb({ x: o.x + o.nx * 1.2, z: o.z + o.nz * 1.2, l: 1 }, 1.8) });
    }
  }
  if (!opts.length) return null;
  opts.sort((a, b) => ((a.d.x - me.x) ** 2 + (a.d.z - me.z) ** 2) - ((b.d.x - me.x) ** 2 + (b.d.z - me.z) ** 2));
  return opts[0];
}
function startClimb(to, dur, path) {
  const me = S.me;
  const ty = to.perch != null ? S.H.climbs[to.perch].perchY : groundY(S.H, to.l, to.x, to.z);
  let pts = null, total = 0;
  if (path) { // follow a set route (outside deck stairs) instead of rising straight up
    pts = path.map(p => p ? { ...p } : { x: me.x, y: me.y, z: me.z });
    pts[0] = { x: me.x, y: me.y, z: me.z };
    for (let i = 1; i < pts.length; i++) { total += Math.hypot(pts[i].x - pts[i - 1].x, pts[i].y - pts[i - 1].y, pts[i].z - pts[i - 1].z); pts[i].s = total; }
    pts[0].s = 0;
  }
  S.climb = { fx: me.x, fy: me.y, fz: me.z, tx: to.x, ty, tz: to.z, tl: to.l, perch: to.perch, t: 0, dur, stepT: 0, pts, total };
  S.perch = null; S.hold = null; me.crouch = false; me.stair = null;
  sfx(path ? 'wood' : 'creak', null, 0.35);
}
function climbDown() {
  const C = S.H.climbs[S.perch];
  if (C.kind === 'stairs') {
    const down = [null, ...deckPath(C, null).slice(1, 3).reverse(), { x: C.bottom.x, y: 0, z: C.bottom.z }];
    startClimb({ ...C.bottom, l: 1 }, C.time * 0.8, down);
  } else startClimb({ ...C.bottom, l: 1 }, C.time * 0.7);
}
function updateClimb(dt) {
  const me = S.me, c = S.climb;
  c.t += dt;
  const k = Math.min(1, c.t / c.dur), e = k * k * (3 - 2 * k);
  if (c.pts) { // walk the route at a steady pace
    const sd = k * c.total; let i = 1;
    while (i < c.pts.length - 1 && c.pts[i].s < sd) i++;
    const a = c.pts[i - 1], b = c.pts[i], f = b.s > a.s ? (sd - a.s) / (b.s - a.s) : 1;
    me.x = a.x + (b.x - a.x) * f; me.y = a.y + (b.y - a.y) * f; me.z = a.z + (b.z - a.z) * f;
  } else {
    // rise (or drop) first, then move across, so you go up the vines and not through the floor
    const up = c.ty > c.fy;
    const kv = up ? Math.min(1, e * 1.25) : Math.max(0, e * 1.25 - 0.25), kh = up ? Math.max(0, e * 1.25 - 0.25) : Math.min(1, e * 1.25);
    me.y = c.fy + (c.ty - c.fy) * kv;
    me.x = c.fx + (c.tx - c.fx) * kh; me.z = c.fz + (c.tz - c.fz) * kh;
  }
  me.moving = true; me.sprint = false;
  c.stepT -= dt; if (c.stepT <= 0) { c.stepT = 0.32; step(null, true, 0.5); }
  if (k >= 1) {
    me.l = c.tl; me.x = c.tx; me.z = c.tz; me.y = c.ty;
    S.perch = c.perch != null ? c.perch : null;
    S.climb = null;
    if (S.perch != null) { const w = S.H.climbs[S.perch].kind === 'stairs' ? 'On the landing.' : 'On the vines.'; toast(isTouch ? `${w} Crouch to go back down.` : `${w} C to go back down.`); }
  }
}

// ---------------------------------------------------------------- messages
function handle(m) {
  switch (m.t) {
    case 'hello':
      S.myId = m.id; S.token = m.token;
      if (m.resumed) { S.reconnecting = 0; reconnectBanner(false); if (S.mode === 'match') toast('Reconnected.'); }
      break;
    case 'resumeFail':
      clearResume();
      if (S.reconnecting) { S.reconnecting = 0; reconnectBanner(false); toast('The match could not be resumed.'); showMenu(); }
      break;
    case 'error': $('netStatus').textContent = m.msg; toast(m.msg); break;
    case 'lobby': showLobby(m); if (S.net && !S.net.local) saveResume(); break;
    case 'left': break;
    case 'state': beginMatch(m); if (S.net && !S.net.local) saveResume(); break;
    case 'snap': onSnap(m); break;
    case 'op': {
      const i = m.i; delete m.t; delete m.i;
      S.ops[i] = m; S.world && S.world.setOp(i, m); rebuildDyn();
      break;
    }
    case 'trap': S.traps.set(m.trap.id, m.trap); S.world && S.world.addTrap(m.trap, S.role === 'defender'); if (!m.trap.armed) S.knownTraps.add(m.trap.id); break;
    case 'hatch': S.hatches[m.i] = true; S.world && S.world.setHatch(m.i, true); rebuildDyn(); break;
    case 'trapGone': S.traps.delete(m.id); S.world && S.world.removeTrap(m.id); break;
    case 'budget': S.budget = m.budget; refreshToolbar(); break;
    case 'noise': if (S.role === 'defender') { S.noises.push({ x: m.x, z: m.z, l: m.l ?? 1, lvl: m.lvl, kind: m.kind, t: NOISE_T }); if (S.noises.length > 8) S.noises.shift(); } break;
    case 'ev': onEvent(m); break;
    case 'over': onOver(m); break;
    case 'rematchVote': $('resHint').textContent = m.votes >= 2 ? 'Starting…' : `${m.votes}/2 want a rematch (roles swap)`; break;
  }
}
function onSnap(m) {
  if (S.mode !== 'match') return;
  if (m.phase !== S.phase) { S.phase = m.phase; updateObjective(); }
  const prevSetup = S.setup;
  S.setup = m.setup; S.police = m.police; S.reveal = m.reveal;
  if (S.phase === 'setup') { if (prevSetup > 30 && m.setup <= 30) say('setup_30'); if (prevSetup > 10 && m.setup <= 10) say('setup_10'); }
  if (m.power !== S.power) { S.power = m.power; S.world.setPower(m.power); }
  for (const p of m.players) {
    if (p.id === S.myId) {
      const me = S.me;
      if (p.hp < S.lastHp) { flashHurt(); }
      S.lastHp = p.hp; me.hp = p.hp;
      if (p.stun && !me.stun) { say('stun_def', { priority: 2 }); }
      me.stun = p.stun; me.root = p.root; me.slow = p.slow; me.blind = p.blind; me.slip = p.slip;
      if (me.hp < 0.35 * (MAXHP[S.role] || 100) && !S.lowSaid && me.hp > 0) { S.lowSaid = true; say(S.role === 'intruder' ? 'low_int' : 'low_def'); }
    } else if (S.remote) {
      S.remote.setState(p);
      S.remote.reveal(S.role === 'defender' && S.reveal);
      S.remoteHp = p.hp;
    }
  }
}
function opPos(i) { const o = S.H.openings[i]; return { x: o.x, z: o.z }; }
function remotePos() { return S.remote ? { x: S.remote.group.position.x, z: S.remote.group.position.z } : null; }
function onEvent(m) {
  if (S.mode !== 'match') return;
  const D = S.role === 'defender', me = m.id === S.myId;
  switch (m.k) {
    case 'phase':
      if (m.phase === 'breakin') {
        S.phase = 'breakin'; updateObjective();
        S.world.boundary.visible = false;
        $('readyBtn').classList.add('hidden');
        if (S.ghost && ITEMS[S.me.tool] && ITEMS[S.me.tool].on === 'floor') { /* keep */ }
        say(D ? 'breakin_def' : 'breakin_int', { priority: 3 });
        sfx('alarm', null, 0.25);
        if (D) selectTool('bat');
      }
      break;
    case 'ready': if (!me) toast('Opponent is ready.'); break;
    case 'swing': if (!me && S.remote) { S.remote.swing(); sfx('swing', remotePos(), 0.8); } break;
    case 'hurt': if (!me && m.dmg > 0) sfx('hurt', remotePos(), 0.9); if (me && m.dmg > 0) sfx('hurt', null, 0.8); break;
    case 'stun': if (!me) toast('The homeowner is down!'); break;
    case 'plank': sfx('wood', opPos(m.i), 1, 40); if (m.gone) sfx('crack', opPos(m.i), 1, 40); if (D) say('pry_def', { cooldown: 20 }); break;
    case 'smash': sfx('glass', opPos(m.i), 1.2, 50); if (D) say('smash_def', { cooldown: 15 }); break;
    case 'prying': sfx('pry', opPos(m.i), 1, 35); if (D) say('pry_def', { cooldown: 20 }); break;
    case 'pried': sfx('crack', opPos(m.i), 1, 40); break;
    case 'picked': sfx('lock', opPos(m.i), 0.8, 12); sfx('creak', opPos(m.i), 0.6, 15); break;
    case 'door': sfx('creak', opPos(m.i), 0.7, 18); break;
    case 'lock': sfx('lock', opPos(m.i), 0.7, 12); if (D) toast(m.locked ? 'Door locked' : 'Door unlocked'); break;
    case 'bars': sfx('metal', opPos(m.i), 1, 35); if (D) say('bars_def'); break;
    case 'paint': sfx('splash', opPos(m.i), 1, 25); if (m.id === S.myId) say('paint_int', { priority: 2 }); else if (D) say('paint_def'); break;
    case 'placed': break;
    case 'disarm': sfx('metal', { x: m.x, z: m.z }, 0.8, 20); S.knownTraps.add(m.id); break;
    case 'decoy': sfx('glass', { x: m.x, z: m.z }, 1.2, 50); if (!D) { S.decoys = m.left; refreshToolbar(); say('decoy_int', { cooldown: 30 }); } break;
    case 'sprung': {
      const p = { x: m.x, z: m.z };
      S.knownTraps.add(m.id);
      if (m.kind === 'bear') sfx('snap', p, 1.2, 40);
      else if (m.kind === 'nails') { sfx('wood', p, 0.6); sfx('hurt', p, 0.7); }
      else if (m.kind === 'marbles') sfx('marbles', p, 1, 30);
      else if (m.kind === 'tripwire') sfx('alarm', p, 1, 60);
      if (D) say(m.kind === 'tripwire' ? 'tripwire_def' : 'trap_def', { cooldown: 6 });
      else say(m.kind + '_int', { priority: 2, cooldown: 4 });
      break;
    }
    case 'power':
      sfx(m.on ? 'powerUp' : 'powerDown', null, 0.8);
      say(m.on ? 'power_on' : D ? 'power_off_def' : 'power_off_int', { priority: 2 });
      break;
    case 'entered': if (!m.already) say('entered_' + S.policeTime, { priority: 3 }); updateObjective(); break;
    case 'neighbor': say('neighbor', { priority: 3 }); break;
    case 'police': say('police_' + m.left, { priority: 3 }); break;
    case 'taken': sfx('pickup', null, 0.9); break;
    case 'floorHit': { const h = S.H.hatches[m.i]; sfx('wood', h, 1.1, 45); if (D) say('pry_def', { cooldown: 20 }); break; }
    case 'floorBroken': { const h = S.H.hatches[m.i]; sfx('crack', h, 1.3, 55); sfx('wood', h, 1, 45); if (D) say('smash_def', { cooldown: 15 }); break; }
    case 'away': toast(`Opponent disconnected. Waiting up to ${m.secs || 60}s for them…`); break;
    case 'back': toast('Opponent reconnected.'); break;
  }
}
function onOver(m) {
  S.phase = 'over'; S.results = m.reason;
  S.hold = null;
  const won = m.winner === S.role;
  const D = S.role === 'defender';
  const reasonText = {
    loot: D ? `The intruder escaped with the ${m.goal}.` : `You grabbed the ${m.goal}. Clean getaway.`,
    police: D ? 'The police arrived. Your house is safe.' : 'The police arrived. You were caught red-handed.',
    ko: D ? 'You knocked the intruder out cold.' : 'The homeowner knocked you out.',
    forfeit: 'Your opponent left the match.',
  }[m.reason] || '';
  const line = { loot: D ? 'lose_def_loot' : 'win_int_loot', police: D ? 'win_def_police' : 'lose_int_police', ko: D ? 'win_def_ko' : 'lose_int_ko', forfeit: 'win_forfeit' }[m.reason];
  if (line) say(line, { priority: 5 });
  sfx(won ? 'win' : 'lose', null, 0.8);
  if (m.reason === 'police') $('sirens').classList.add('on');
  setTimeout(() => {
    if (S.mode !== 'match' && S.mode !== 'lobby') return;
    if (document.pointerLockElement) document.exitPointerLock();
    $('resTitle').textContent = won ? 'YOU WIN' : 'YOU LOSE';
    $('resTitle').className = won ? 'win' : 'lose';
    $('resText').textContent = reasonText;
    if (!S.pendingLobby) {
      $('againBtn').disabled = false;
      $('againBtn').textContent = S.net && S.net.local ? 'Play Again (swap roles)' : 'Rematch (swap roles)';
      $('resHint').textContent = '';
    }
    showScreen('results');
    $('sirens').classList.remove('on');
  }, 2600);
}

// ---------------------------------------------------------------- HUD
const fmt = t => { t = Math.max(0, Math.ceil(t)); return `${Math.floor(t / 60)}:${String(t % 60).padStart(2, '0')}`; };
function toast(text) {
  const d = document.createElement('div'); d.textContent = text; $('feed').prepend(d);
  setTimeout(() => d.remove(), 4000);
  while ($('feed').children.length > 4) $('feed').lastChild.remove();
}
function flashHurt() { const h = $('hurt'); h.style.transition = 'none'; h.style.opacity = 1; requestAnimationFrame(() => { h.style.transition = 'opacity .8s'; h.style.opacity = 0; }); }
function updateHud(dt) {
  const tm = $('timer'), ph = $('phase'), sub = $('subtimer');
  tm.classList.remove('police', 'urgent');
  if (S.phase === 'setup') { ph.textContent = 'SETUP'; tm.textContent = fmt(S.setup); sub.textContent = S.role === 'intruder' ? 'Casing the house' : 'Fortify!'; }
  else if (S.phase === 'breakin') {
    if (S.police != null) { ph.textContent = 'POLICE ARRIVE IN'; tm.textContent = fmt(S.police); tm.classList.add('police'); if (S.police < 30) tm.classList.add('urgent'); sub.textContent = ''; }
    else { ph.textContent = 'BREAK-IN'; tm.textContent = '--:--'; sub.textContent = 'Police not called yet'; }
  } else if (S.phase === 'over') { ph.textContent = 'MATCH OVER'; }
  $('hpfill').style.width = (100 * S.me.hp / (MAXHP[S.role] || 100)) + '%';
  const fx = [];
  if (S.me.root) fx.push('PINNED'); if (S.me.slow) fx.push('SLOWED'); if (S.me.blind) fx.push('BLINDED'); if (S.me.slip) fx.push('SLIPPING');
  if (S.me.crouch) fx.push('CROUCHED'); if (S.me.sprint) fx.push('RUNNING');
  $('statusfx').innerHTML = fx.map(f => `<span${f === 'CROUCHED' || f === 'RUNNING' ? ' style="background:rgba(40,50,70,.75)"' : ''}>${f}</span>`).join('');
  $('paint').style.opacity = S.me.blind ? 1 : 0;
  $('stunned').classList.toggle('on', S.me.stun);
  $('binoc').classList.toggle('on', S.zoom && S.role === 'intruder');
  $('sirens').classList.toggle('on', S.phase === 'over' && S.results === 'police' || (S.police != null && S.police < 12 && S.phase === 'breakin'));
  document.getElementById('tbCrouch').classList.toggle('on', S.me.crouch);
  document.getElementById('tbSprint').classList.toggle('on', touch.sprint);
  document.getElementById('tbZoom').classList.toggle('on', !!touch.zoom);
  // sound tags: a red marker pinned where each noise came from (on the edge of the screen if it is behind you)
  const nz = $('noise'); nz.innerHTML = '';
  const Wd = innerWidth, Ht = innerHeight, pad = 46;
  for (const n of S.noises) {
    n.t -= dt;
    const d = Math.hypot(n.x - S.me.x, n.z - S.me.z);
    tmpV.set(n.x, floorY(n.l) + 1.2, n.z).project(camera);
    let sx = (tmpV.x + 1) / 2 * Wd, sy = (1 - tmpV.y) / 2 * Ht;
    const behind = tmpV.z > 1;
    let edge = behind || sx < pad || sx > Wd - pad || sy < pad || sy > Ht - pad;
    if (edge) { // push to the screen edge in the right direction
      let vx = sx - Wd / 2, vy = sy - Ht / 2; if (behind) { vx = -vx; vy = -vy; }
      if (Math.abs(vx) < 1 && Math.abs(vy) < 1) vy = 1;
      const k = Math.min((Wd / 2 - pad) / Math.abs(vx || 1e-6), (Ht / 2 - pad) / Math.abs(vy || 1e-6));
      sx = Wd / 2 + vx * k; sy = Ht / 2 + vy * k;
    }
    const e = document.createElement('div'); e.className = 'stag' + (n.lvl >= 2 ? ' loud' : '') + (edge ? ' edge' : '');
    e.style.left = sx + 'px'; e.style.top = sy + 'px'; e.style.opacity = Math.min(1, n.t);
    const fl = n.l > S.me.l ? ' ▲' : n.l < S.me.l ? ' ▼' : '';
    e.innerHTML = `<b></b><span>${n.kind.toUpperCase()} · ${Math.round(d)}m${fl}</span>`;
    nz.appendChild(e);
  }
  S.noises = S.noises.filter(n => n.t > 0);
}

// ---------------------------------------------------------------- treasure guide (homeowner)
// an arrow at the top of the screen and a marker in the world, pointing at the valuables, or at the
// stairs you need when they are on another floor
function guideTarget() {
  const H = S.H, me = S.me, g = H.goal;
  const here = me.stair != null ? H.stairs[me.stair] : null;
  if (here) return g.l > here.l
    ? { p: { x: here.top.x, z: here.top.z }, y: floorY(here.l + 1), hint: 'Keep going up ▲' }
    : { p: { x: here.bottom.x, z: here.bottom.z }, y: floorY(here.l), hint: 'Keep going down ▼' };
  if (me.l === 1 && !insideHouse(H, me.x, me.z, -0.2)) {
    const fd = H.openings.find(o => o.front);
    return { p: { x: fd.x + fd.nx * 0.8, z: fd.z + fd.nz * 0.8 }, y: FOUND, hint: 'Go back inside: front door' };
  }
  if (me.l === g.l) return { p: { x: g.x, z: g.z }, y: g.y - 1.15, goal: true, hint: '' };
  if (me.l < g.l) { const L = H.stairs.find(L => L.l === me.l); if (L) return { p: L.bottom, y: floorY(me.l), hint: `Take the stairs UP ▲ (${g.l - me.l} floor${g.l - me.l > 1 ? 's' : ''})` }; }
  else { const L = H.stairs.find(L => L.l === me.l - 1); if (L) return { p: L.top, y: floorY(me.l), hint: `Take the stairs DOWN ▼ (${me.l - g.l} floor${me.l - g.l > 1 ? 's' : ''})` }; }
  return { p: { x: g.x, z: g.z }, y: g.y - 1.15, goal: true, hint: '' };
}
function updateGuide() {
  const on = S.role === 'defender' && (S.phase === 'setup' || S.phase === 'breakin') && !!S.H;
  $('goalPtr').classList.toggle('on', on);
  if (!on) { $('goalMark').classList.remove('on'); return; }
  const H = S.H, me = S.me, g = H.goal, T = guideTarget();
  const dx = T.p.x - me.x, dz = T.p.z - me.z, dist = Math.hypot(dx, dz);
  let rel = Math.atan2(-dx, -dz) - me.yaw; rel = Math.atan2(Math.sin(rel), Math.cos(rel));
  $('goalArrow').style.transform = `rotate(${-rel}rad)`;
  const sameFloor = T.goal;
  $('goalPtr').classList.toggle('there', sameFloor && dist < 2.2);
  $('goalTxt').innerHTML = `<b>★ ${esc(g.name)}</b> · ${floorShort(g.l)} · ${esc(H.cells[g.room].type)}<br><span>${sameFloor ? (dist < 2.2 ? 'You are guarding it' : `${Math.round(dist)} m ahead`) : `${T.hint} · ${Math.round(dist)} m`}</span>`;
  // marker in the world
  const mk = $('goalMark');
  tmpV.set(T.p.x, T.y + (T.goal ? 1.6 : 1.4), T.p.z).project(camera);
  const vis = tmpV.z < 1 && Math.abs(tmpV.x) < 1.05 && Math.abs(tmpV.y) < 1.05 && dist > 1.2;
  mk.classList.toggle('on', vis);
  if (vis) {
    mk.style.left = ((tmpV.x + 1) / 2 * innerWidth) + 'px'; mk.style.top = ((1 - tmpV.y) / 2 * innerHeight) + 'px';
    mk.innerHTML = T.goal ? `<b>★</b><span>${Math.round(dist)}m</span>` : `<b>${g.l > me.l || (me.stair != null && g.l > H.stairs[me.stair].l) ? '▲' : '▼'}</b><span>STAIRS ${Math.round(dist)}m</span>`;
  }
}

// minimap
const mm = $('minimap'), mctx = mm.getContext('2d');
function drawMinimap() {
  const H = S.H; if (!H) return;
  const c = mctx, Wd = mm.width, L = H.lot;
  const span = Math.max(L.x1 - L.x0, L.z1 - L.z0) + 6, sc = Wd / span;
  const cx = (L.x0 + L.x1) / 2, cz = (L.z0 + L.z1) / 2 + 2;
  const P = (x, z) => [Wd / 2 + (x - cx) * sc, Wd / 2 + (z - cz) * sc];
  c.clearRect(0, 0, Wd, Wd);
  c.strokeStyle = 'rgba(200,200,200,.25)'; c.lineWidth = 1;
  { const [a, b] = P(L.x0, L.z0), [d, e] = P(L.x1, L.z1); c.setLineDash([3, 3]); c.strokeRect(a, b, d - a, e - b); c.setLineDash([]); }
  { const [a, b] = P(-200, H.street.z0), [, e] = P(0, H.street.z1); c.fillStyle = 'rgba(80,80,90,.35)'; c.fillRect(0, b, Wd, e - b); }
  const D = S.role === 'defender';
  // house
  { const [a, b] = P(H.x0, H.z0), [d, e] = P(H.x0 + H.W, H.z0 + H.D); c.fillStyle = 'rgba(70,60,50,.55)'; c.fillRect(a, b, d - a, e - b); }
  const VL = S.me.l;
  c.fillStyle = '#c8c0b0';
  for (const w of H.walls) {
    if (w.l !== VL || (!w.full && !(w.y0 <= floorY(w.l) + 0.01))) continue;
    if (!w.ext && !D) {
      const e = H.edges[w.edge];
      if (!S.visited.has(e.a) && !S.visited.has(e.b)) continue;
    }
    const [a, b] = P(w.x - w.sx / 2, w.z - w.sz / 2);
    c.fillRect(a, b, Math.max(1.5, w.sx * sc), Math.max(1.5, w.sz * sc));
  }
  // openings
  H.openings.forEach((o, i) => {
    if (o.l !== VL && !(VL === 1 && o.l === 0 && o.ext)) return;
    if (!o.ext && !D && !S.visited.has(o.rooms[0]) && !S.visited.has(o.rooms[1])) return;
    const s = S.ops[i];
    let col = o.type === 'door' ? '#a06a3a' : '#6aa8e0';
    if (s.reinf === 'bars') col = '#9aa0a8'; else if (s.reinf === 'planks') col = '#e09030';
    else if (s.state === 'broken') col = '#ff4040'; else if (s.state === 'open') col = '#50e070';
    const [a, b] = P(o.x, o.z);
    c.fillStyle = col;
    const l = o.w * sc;
    if (o.axis === 'x') c.fillRect(a - l / 2, b - 2, l, 4); else c.fillRect(a - 2, b - l / 2, 4, l);
    if (D && s.state === 'locked') { c.fillStyle = '#ffd050'; c.fillRect(a - 1.5, b - 1.5, 3, 3); }
  });
  // staircases (inside: treads, with an arrow pointing up the flight) and climbs (outside)
  for (const L of H.stairs) if (L.l === VL || L.l + 1 === VL) {
    const [a, b] = P(L.x0, L.z0), [d, e] = P(L.x1, L.z1);
    c.fillStyle = 'rgba(216,176,96,.35)'; c.fillRect(a, b, d - a, e - b);
    c.strokeStyle = '#d8b060'; c.lineWidth = 1;
    for (let k = 1; k < 8; k++) { const p0 = stairPt(L, k / 8, 0), p1 = stairPt(L, k / 8, 1), [u0, v0] = P(p0.x, p0.z), [u1, v1] = P(p1.x, p1.z); c.beginPath(); c.moveTo(u0, v0); c.lineTo(u1, v1); c.stroke(); }
    const pa = stairPt(L, 0.15), pb = stairPt(L, 0.85), [ua, va] = P(pa.x, pa.z), [ub, vb] = P(pb.x, pb.z);
    c.strokeStyle = '#fff0c0'; c.lineWidth = 1.5; c.beginPath(); c.moveTo(ua, va); c.lineTo(ub, vb); c.stroke();
    const ang = Math.atan2(vb - va, ub - ua); c.beginPath(); c.moveTo(ub, vb); c.lineTo(ub - Math.cos(ang - 0.5) * 4, vb - Math.sin(ang - 0.5) * 4); c.moveTo(ub, vb); c.lineTo(ub - Math.cos(ang + 0.5) * 4, vb - Math.sin(ang + 0.5) * 4); c.stroke();
  }
  if (VL === 1 || D) for (const C of H.climbs) {
    if (C.kind === 'stairs') { const [a, b] = P(C.flight.top.x, C.flight.top.z), [d, e] = P(C.flight.low.x, C.flight.low.z); c.strokeStyle = '#c8a070'; c.lineWidth = 4; c.beginPath(); c.moveTo(a, b); c.lineTo(d, e); c.stroke(); }
    else { const [a, b] = P(C.bottom.x, C.bottom.z); c.fillStyle = '#50a050'; c.fillRect(a - 2, b - 2, 4, 4); }
  }
  if (VL === 1) { const [a, b] = P(H.cellar.x, H.cellar.z); c.strokeStyle = '#a0a090'; c.lineWidth = 1; c.strokeRect(a - 4, b - 4, 8, 8); }
  // fuse
  if (H.fuse && VL === 1) { const [a, b] = P(H.fuse.x, H.fuse.z); c.fillStyle = S.power ? '#e0e040' : '#ff3030'; c.fillRect(a - 3, b - 3, 6, 6); }
  // traps
  for (const t of S.traps.values()) {
    if ((t.l ?? 1) !== VL) continue;
    const [a, b] = P(t.x, t.z);
    c.fillStyle = t.armed ? '#ff5050' : '#666';
    c.beginPath(); c.arc(a, b, 2.5, 0, 7); c.fill();
  }
  // goal
  if (D || S.goalSpotted) { const [a, b] = P(H.goal.x, H.goal.z); star(c, a, b, H.goal.l === VL ? 6 : 4, H.goal.l === VL ? '#ffd050' : 'rgba(255,208,80,.45)'); }
  // marks
  for (const m of S.marks) { const [a, b] = P(m.x, m.z); c.strokeStyle = '#ff9a40'; c.lineWidth = 2; c.beginPath(); c.moveTo(a - 3, b - 3); c.lineTo(a + 3, b + 3); c.moveTo(a + 3, b - 3); c.lineTo(a - 3, b + 3); c.stroke(); }
  // noises
  // weak floor spots on this floor (and holes above you)
  H.hatches.forEach((h, i) => {
    if (h.l !== VL && !(S.hatches[i] && h.l - 1 === VL)) return;
    const [a, b] = P(h.x, h.z); c.fillStyle = S.hatches[i] ? '#ff5030' : 'rgba(160,120,80,.8)'; c.fillRect(a - 2.5, b - 2.5, 5, 5);
  });
  // sound tags: a red pulse where each noise came from
  if (D) for (const n of S.noises) {
    const [a, b] = P(n.x, n.z), age = NOISE_T - n.t, al = Math.min(1, n.t);
    c.strokeStyle = n.lvl >= 2 ? `rgba(255,50,50,${al})` : `rgba(255,170,60,${al})`; c.lineWidth = 2;
    c.beginPath(); c.arc(a, b, 3 + (age % 1.2) * 9, 0, 7); c.stroke();
    c.fillStyle = n.lvl >= 2 ? `rgba(255,50,50,${al})` : `rgba(255,170,60,${al})`; c.beginPath(); c.arc(a, b, 3, 0, 7); c.fill();
  }
  // remote (revealed, or in setup for the homeowner watching the street)
  if (S.remote && D && S.reveal) { const p = S.remote.group.position, [a, b] = P(p.x, p.z); c.fillStyle = '#ff3030'; c.beginPath(); c.arc(a, b, 4, 0, 7); c.fill(); }
  // which floor
  c.fillStyle = 'rgba(255,255,255,.8)'; c.font = 'bold 11px system-ui, sans-serif';
  c.fillText(floorShort(VL), 6, 14);
  if ((D || S.goalSpotted) && H.goal.l !== VL) { c.fillStyle = '#ffd050'; c.fillText(`★ ${floorShort(H.goal.l)} ${H.goal.l > VL ? '▲' : '▼'}`, 6, 28); }
  // me
  { const [a, b] = P(S.me.x, S.me.z); c.save(); c.translate(a, b); c.rotate(-S.me.yaw); c.fillStyle = D ? '#8cc8ff' : '#ff7a7a'; c.beginPath(); c.moveTo(0, -6); c.lineTo(4.5, 5); c.lineTo(-4.5, 5); c.closePath(); c.fill(); c.restore(); }
}
function star(c, x, y, r, col) { c.fillStyle = col; c.beginPath(); for (let i = 0; i < 10; i++) { const a = i * Math.PI / 5 - Math.PI / 2, rr = i % 2 ? r * 0.45 : r; c.lineTo(x + Math.cos(a) * rr, y + Math.sin(a) * rr); } c.closePath(); c.fill(); }

// placement ghost
function updateGhost() {
  const tool = S.me.tool;
  const floorItem = S.role === 'defender' && ITEMS[tool] && ITEMS[tool].on === 'floor';
  if (!floorItem) { if (S.ghost) { scene.remove(S.ghost); S.ghost = null; } }
  else {
    if (S.ghostKind !== tool || !S.ghost) { if (S.ghost) scene.remove(S.ghost); S.ghost = makeGhost(tool); S.ghostKind = tool; scene.add(S.ghost); }
    const f = floorSpot();
    S.ghost.visible = !!f;
    if (f) { S.ghost.position.set(f.p.x, f.p.y + 0.01, f.p.z); S.ghost.rotation.y = S.tripA; const bad = !!f.bad || ITEMS[tool].cost > S.budget; S.ghost.traverse(o => { if (o.isMesh && o.material.color && o.material.visible !== false) o.material.opacity = bad ? 0.2 : 0.6; }); }
  }
  // highlight targeted opening for door/window items
  for (const o of S.world.ops) o.hl.visible = false;
  if (S.role === 'defender' && ITEMS[tool] && ITEMS[tool].on !== 'floor' && S.focus && S.focus.type === 'op') {
    const ok = !canPlaceOn(tool, S.focus.i) && ITEMS[tool].cost <= S.budget;
    const hl = S.world.ops[S.focus.i].hl; hl.visible = true; hl.material.color.set(ok ? 0x40ff80 : 0xff4040);
  }
}

// ---------------------------------------------------------------- main loop
let last = performance.now(), t = 0, mmT = 0;
function frame(now) {
  requestAnimationFrame(frame);
  tickFrame(now);
}
function tickFrame(now) {
  const dt = Math.min(0.05, (now - last) / 1000); last = now; t += dt;
  if (S.net) S.net.tick(dt);
  if (S.net && !S.net.local && !S.reconnecting && (S.mode === 'match' || S.mode === 'lobby') && S.net.ws.readyState === 1) { S.resumeT = (S.resumeT || 0) - dt; if (S.resumeT <= 0) { S.resumeT = 5; saveResume(); } }
  while (S.inbox.length) handle(S.inbox.shift());

  viewModel.setVisible(S.mode === 'match' && !!S.world);
  if (S.mode === 'match' && S.world) {
    const me = S.me;
    S.swingCd -= dt;
    S.zoom = S.role === 'intruder' && (mouse.right || !!touch.zoom) && !me.stun;
    if (S.phase !== 'over') movePlayer(dt);
    // camera
    let eye = me.crouch ? 1.05 : 1.62;
    if (me.stun) eye = 0.35;
    const camY = me.y + eye;
    camera.position.set(me.x, S.climb || Math.abs(camY - camera.position.y) > 2 ? camY : camera.position.y + (camY - camera.position.y) * Math.min(1, dt * 12), me.z);
    S.world.setViewLevel(me.l);
    camera.rotation.y = me.yaw; camera.rotation.x = me.pitch;
    camera.rotation.z = me.slip ? Math.sin(t * 6) * 0.12 : me.stun ? 0.5 : 0;
    const fov = S.zoom ? 18 : 75;
    if (Math.abs(camera.fov - fov) > 0.1) { camera.fov += (fov - camera.fov) * Math.min(1, dt * 10); camera.updateProjectionMatrix(); }
    flashlight.intensity = me.flash ? 55 : 0; viewModel.setFlash(me.flash);
    viewModel.update(dt, me.moving, me.sprint);
    computeFocus();
    const pr = promptFor();
    $('prompt').innerHTML = S.phase === 'over' ? '' : (!isTouch && !document.pointerLockElement && $('pause').classList.contains('hidden') ? '<span class="k">CLICK</span>to play' : pr.html);
    $('crosshair').classList.toggle('active', !!S.focus);
    if (S.phase !== 'over') updateHold(dt, pr.hold, pr.mv);
    if (mouse.left && (me.tool === 'crowbar' || me.tool === 'bat')) primary(); // hold to keep swinging
    updateGhost();
    // remote
    if (S.remote) {
      S.remote.update(dt);
      const p = S.remote.group.position;
      if (S.remote.moving && !S.remote.crouch) { S.remoteStepAcc += dt; if (S.remoteStepAcc > 0.5) { S.remoteStepAcc = 0; step({ x: p.x, z: p.z }, false, 0.9); } }
    }
    // network: my position ~15 Hz
    S.sendT -= dt;
    if (S.sendT <= 0) {
      S.sendT = 0.066;
      S.net.send({ t: 'pos', x: +me.x.toFixed(3), z: +me.z.toFixed(3), y: +me.y.toFixed(2), l: me.l, ry: +me.yaw.toFixed(3), rx: +me.pitch.toFixed(3), crouch: me.crouch, sprint: me.sprint, moving: me.moving, flash: me.flash, tool: me.tool });
    }
    S.spotT -= dt; if (S.spotT <= 0) { S.spotT = 0.4; checkGoalVisible(); }
    // ambience
    setListener(me.x, me.z, me.yaw);
    const indoor = insideHouse(S.H, me.x, me.z, -0.2) || (me.l !== 1 && S.perch == null) ? 1 : 0;
    updateAmbience(dt, { indoor, siren: S.police != null ? Math.max(0, Math.min(1, 1 - S.police / 75)) : (S.phase === 'over' && S.results === 'police' ? 1 : 0), low: me.hp > 0 && me.hp < 0.35 * (MAXHP[S.role] || 100) && S.phase === 'breakin' });
    S.world.update(dt, t, camera.position, indoor);
    // lightning
    S.lightningT -= dt;
    if (S.lightningT <= 0) { S.lightningT = 25 + Math.random() * 40; S.world.lightningFlash = 0.3; setTimeout(() => sfx('thunder', null, indoor ? 0.5 : 0.9), 900 + Math.random() * 2000); }
    updateHud(dt);
    updateGuide();
    mmT -= dt; if (mmT <= 0) { mmT = 0.1; drawMinimap(); }
  } else if (menuWorld) {
    menuT += dt * 0.05;
    camera.position.set(Math.sin(menuT) * 30, 7 + Math.sin(menuT * 2) * 1.5, Math.cos(menuT) * 30 + 4);
    camera.fov = 60; camera.updateProjectionMatrix();
    camera.rotation.set(0, 0, 0); camera.lookAt(0, 2, 0);
    menuWorld.update(dt, t, camera.position, 0);
    flashlight.intensity = 0;
    if (S.inited) updateAmbience(dt, {});
  }
  renderer.render(scene, camera);
}

// ---------------------------------------------------------------- boot
showMenu();
$('loading').classList.add('hidden');
showScreen('menu');
requestAnimationFrame(frame);
addEventListener('pointerdown', () => { initAudio(); S.inited = true; if (!S.titleSaid && S.mode === 'menu') { S.titleSaid = true; say('title'); } }, { once: false });
// connect in the background so Quick Match is instant (and we learn whether a server exists)
if (location.protocol.startsWith('http') && !/github\.io$/.test(location.hostname)) {
  try { S.net = new OnlineNet(() => { $('netStatus').textContent = 'Online.'; }); } catch { }
}
window.__breakin = S; window.__bi = { renderer, scene, camera, advance(n, ms = 33) { for (let i = 0; i < n; i++) tickFrame(last + ms); } }; // handy for debugging
