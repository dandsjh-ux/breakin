// Break In: the match rules. One Game per match. Pure ES module: the Node server runs it for
// online matches and the browser runs it for solo practice against a bot.
// The game talks to players only through out(playerId, message).

import { generateHouse, insideHouse, roomAt, groundY } from './house.js';

export const BUDGET = 1600;
// how long the homeowner gets to fortify (and the intruder to case the house) before the break-in
export const SETUP_TIMES = [60, 90, 120, 180, 240, 300];
export const DEFAULT_SETUP = 180;
// if the intruder still has not got in this long into the break-in, a neighbour calls the police
export const NEIGHBOR_TIME = 240;
export const ITEMS = {
  bars:     { name: 'Window Bars',     cost: 150, on: 'window', key: '2', desc: 'Steel bars. Need bolt cutters or a long, loud pry.' },
  planks:   { name: 'Plank Barricade', cost: 100, on: 'opening', key: '3', desc: 'Boards nailed over a door or window. Four crowbar hits.' },
  deadbolt: { name: 'Deadbolt',        cost: 60,  on: 'door',   key: '4', desc: 'Locks a door and makes it slow to pick or pry.' },
  paint:    { name: 'Paint Can Trap',  cost: 90,  on: 'door',   key: '5', desc: 'Drops on whoever forces the door. Hurts and blinds.' },
  bear:     { name: 'Bear Trap',       cost: 140, on: 'floor',  key: '6', desc: 'Big damage. Pins the intruder in place.' },
  nails:    { name: 'Nail Board',      cost: 60,  on: 'floor',  key: '7', desc: 'Hurts and slows.' },
  marbles:  { name: 'Marbles',         cost: 40,  on: 'floor',  key: '8', desc: 'Slippery and noisy. Slows them down.' },
  tripwire: { name: 'Tripwire Alarm',  cost: 90,  on: 'floor',  key: '9', desc: 'Calls the police sooner and reveals the intruder.' },
};
export const TIMES = { pick: 5, pickBolt: 8, pry: 3, pryBolt: 5.5, pryWindow: 4, cut: 4, pryBars: 9, fuse: 3, restore: 3, take: 2, smashFloor: 6, disarm: 2.5 };
// the intruder is tougher and hits harder, so camping on the valuables is a losing bet for the homeowner
export const DMG = { crowbar: 30, bat: 18 };
export const MAXHP = { intruder: 150, defender: 100 };
const REACH = 3.4;

const dist2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;
// can player p reach opening o? (basement windows and the cellar door are reached from the lawn)
export function canReach(H, p, o, reach = REACH) {
  if (dist2(o, p) > reach * reach) return false;
  return p.l === o.l || (o.l === 0 && o.ext && p.l === 1 && !insideHouse(H, p.x, p.z, -0.3));
}
function segDist(px, pz, ax, az, bx, bz) {
  const dx = bx - ax, dz = bz - az, l = dx * dx + dz * dz || 1;
  const t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / l));
  return Math.hypot(px - (ax + t * dx), pz - (az + t * dz));
}

export class Game {
  constructor({ seed, out, policeTime = 180, setupTime = 180 }) {
    this.seed = seed;
    this.house = generateHouse(seed);
    this.out = out;
    this.policeTime = policeTime;
    this.setupTime = setupTime;
    this.phase = 'lobby';
    this.players = {};
    this.ops = this.house.openings.map(o => ({
      state: o.type === 'door' && o.ext ? 'locked' : 'closed', reinf: null, rhp: 0, bolt: false, paint: false,
    }));
    this.traps = [];
    this.nextTrap = 1;
    this.hatches = this.house.hatches.map(() => false); // weak floor spots: smashed open?
    this.budget = BUDGET;
    this.power = true;
    this.police = null;
    this.entered = false;
    this.setupLeft = setupTime;
    this.breakinT = 0;
    this.snapT = 0;
    this.decoys = 2;
    this.revealUntil = 0;
    this.now = 0;
    this.over = null;
  }

  // ---- helpers ----
  send(id, m) { this.out(id, m); }
  all(m) { for (const id in this.players) this.out(id, m); }
  role(r) { return Object.values(this.players).find(p => p.role === r); }
  toDefender(m) { const d = this.role('defender'); if (d) this.out(d.id, m); }
  noise(x, z, lvl, kind, l = 1) { this.toDefender({ t: 'noise', x, z, lvl, kind, l }); }
  ev(k, extra = {}) { this.all({ t: 'ev', k, ...extra }); }

  addPlayer(id, role, name) {
    const sp = this.house.spawn[role];
    this.players[id] = {
      id, role, name: name || role, x: sp.x, z: sp.z, l: sp.l, y: groundY(this.house, sp.l, sp.x, sp.z), ry: sp.ry, rx: 0, hp: MAXHP[role] || 100, tool: role === 'intruder' ? 'crowbar' : 'bat',
      flash: false, crouch: false, sprint: false, moving: false, stunUntil: 0, rootUntil: 0, slowUntil: 0, blindUntil: 0, slipUntil: 0,
      lastHit: -9, noiseT: 0,
    };
  }

  removePlayer(id) {
    const p = this.players[id];
    if (!p) return;
    delete this.players[id];
    if (this.phase === 'setup' || this.phase === 'breakin') {
      this.finish(p.role === 'intruder' ? 'defender' : 'intruder', 'forfeit');
    }
  }

  start() {
    this.phase = 'setup';
    for (const p of Object.values(this.players)) {
      const sp = this.house.spawn[p.role];
      Object.assign(p, { x: sp.x, z: sp.z, ry: sp.ry, l: sp.l, y: groundY(this.house, sp.l, sp.x, sp.z) });
    }
    for (const id in this.players) this.send(id, { t: 'state', ...this.full(id) });
    this.ev('phase', { phase: 'setup' });
  }

  full(id) {
    const me = this.players[id];
    return {
      seed: this.seed, you: id, role: me && me.role, phase: this.phase, policeTime: this.policeTime, setupTime: this.setupTime,
      ops: this.ops, traps: this.traps, budget: this.budget, power: this.power, decoys: this.decoys, hatches: this.hatches,
      setupLeft: this.setupLeft, police: this.police, entered: this.entered,
      me: me && { x: me.x, z: me.z, y: me.y, l: me.l, ry: me.ry, hp: me.hp, tool: me.tool, ready: !!me.ready },
      players: Object.values(this.players).map(p => ({ id: p.id, role: p.role, name: p.name })),
    };
  }

  finish(winner, reason) {
    if (this.phase === 'over') return;
    this.phase = 'over';
    this.over = { winner, reason };
    this.all({ t: 'over', winner, reason, goal: this.house.goal.name });
  }

  opMsg(i) { this.all({ t: 'op', i, ...this.ops[i] }); }

  hurt(p, dmg, cause) {
    if (this.phase !== 'breakin' && this.phase !== 'setup') return;
    if (p.stunUntil > this.now) return;
    p.hp = Math.max(0, p.hp - dmg);
    this.ev('hurt', { id: p.id, hp: p.hp, dmg, cause });
    if (p.hp <= 0) {
      if (p.role === 'intruder') this.finish('defender', 'ko');
      else { p.stunUntil = this.now + 7; this.ev('stun', { id: p.id, until: 7 }); }
    }
  }

  // ---- messages from players ----
  handle(id, m) {
    const p = this.players[id];
    if (!p || !m || typeof m.t !== 'string') return;
    if (this.phase === 'over' || this.phase === 'lobby') return;
    if (m.t === 'ready' && this.phase !== 'setup') return;
    const H = this.house;
    const stunned = p.stunUntil > this.now;
    switch (m.t) {
      case 'pos': {
        if (stunned) return;
        for (const k of ['x', 'z', 'ry', 'rx', 'y']) if (Number.isFinite(m[k])) p[k] = m[k];
        if (Number.isInteger(m.l) && m.l >= 0 && m.l < H.levels) p.l = m.l;
        if (this.phase === 'setup' && p.role === 'intruder') { // casing: keep your distance
          const Z = H.caseZone;
          if (p.x > Z.x0 && p.x < Z.x1 && p.z > Z.z0 && p.z < Z.z1) {
            const d = [p.x - Z.x0, Z.x1 - p.x, p.z - Z.z0, Z.z1 - p.z], i = d.indexOf(Math.min(...d));
            if (i === 0) p.x = Z.x0; else if (i === 1) p.x = Z.x1; else if (i === 2) p.z = Z.z0; else p.z = Z.z1;
            p.l = 1; p.y = 0;
          }
        }
        p.crouch = !!m.crouch; p.sprint = !!m.sprint; p.moving = !!m.moving; p.flash = !!m.flash;
        if (typeof m.tool === 'string') p.tool = m.tool.slice(0, 12);
        break;
      }
      case 'swing': this.ev('swing', { id }); break;
      case 'ready': // both ready during setup: skip the rest of the countdown
        p.ready = true;
        if (this.phase === 'setup' && Object.values(this.players).every(q => q.ready)) this.setupLeft = Math.min(this.setupLeft, 3.5);
        this.ev('ready', { id });
        break;

      case 'hit': { // a melee swing that connected with something
        if (stunned || this.now - p.lastHit < 0.6) return;
        p.lastHit = this.now;
        if (this.phase !== 'breakin') return;
        if (m.target === 'player') {
          const o = Object.values(this.players).find(q => q.id !== id);
          if (!o || dist2(o, p) > 3.0 * 3.0 || o.l !== p.l) return;
          if (p.role === 'intruder' && p.tool !== 'crowbar') return;
          this.hurt(o, p.role === 'intruder' ? DMG.crowbar : DMG.bat, 'melee');
          this.noise(o.x, o.z, 1, 'fight', o.l);
        } else if (m.target === 'op' && p.role === 'intruder' && p.tool === 'crowbar') {
          const o = H.openings[m.i], s = this.ops[m.i];
          if (!o || !canReach(H, p, o)) return;
          if (s.reinf === 'planks') {
            s.rhp--; if (s.rhp <= 0) { s.reinf = null; s.rhp = 0; }
            this.opMsg(m.i); this.ev('plank', { i: m.i, gone: !s.reinf }); this.noise(o.x, o.z, 2, 'bang', o.l);
          } else if (o.type === 'window' && s.state !== 'broken') {
            s.state = 'broken'; this.opMsg(m.i); this.ev('smash', { i: m.i }); this.noise(o.x, o.z, 3, 'glass', o.l);
          }
        } else if (m.target === 'trap' && p.role === 'intruder' && p.tool === 'crowbar') {
          const t = this.traps.find(t => t.id === m.id);
          if (!t || !t.armed || dist2(t, p) > REACH * REACH || t.l !== p.l) return;
          t.armed = false; this.all({ t: 'trap', trap: t }); this.ev('disarm', { id: t.id, x: t.x, z: t.z });
          this.noise(t.x, t.z, 2, 'metal', t.l);
        }
        break;
      }

      case 'actStart': { // a timed action began: loud ones make noise right away
        if (p.role !== 'intruder') return;
        if (m.a === 'smashFloor') { const h = H.hatches[m.i]; if (h) { this.noise(h.x, h.z, 3, 'smash', h.l); this.ev('floorHit', { i: m.i }); } return; }
        if (m.a === 'disarm') return;
        const o = H.openings[m.i];
        const x = o ? o.x : H.fuse.x, z = o ? o.z : H.fuse.z;
        if (m.a === 'pry' || m.a === 'pryBars') { this.noise(x, z, 2, 'pry', o ? o.l : 1); this.ev('prying', { i: m.i }); }
        else if (m.a === 'fuse') this.noise(x, z, 1, 'fuse');
        break;
      }

      case 'act': this.act(p, m); break;

      case 'place': this.place(p, m); break;
      case 'refund': this.refund(p, m); break;

      case 'decoy': {
        if (p.role !== 'intruder' || this.decoys <= 0 || this.phase !== 'breakin') return;
        if (!Number.isFinite(m.x) || !Number.isFinite(m.z)) return;
        this.decoys--;
        this.noise(m.x, m.z, 3, 'glass', Number.isInteger(m.l) ? m.l : p.l);
        this.ev('decoy', { x: m.x, z: m.z, l: m.l, left: this.decoys });
        break;
      }
    }
  }

  act(p, m) {
    const H = this.house, a = m.a;
    if (p.stunUntil > this.now) return;
    if (a === 'fuse' || a === 'restore') {
      if (!H.fuse || dist2(H.fuse, p) > REACH * REACH || p.l !== 1 || this.phase !== 'breakin') return;
      if (a === 'fuse' && p.role === 'intruder' && this.power) { this.power = false; this.ev('power', { on: false }); this.noise(H.fuse.x, H.fuse.z, 1, 'fuse'); }
      if (a === 'restore' && p.role === 'defender' && !this.power) { this.power = true; this.ev('power', { on: true }); }
      return;
    }
    if (a === 'smashFloor') { // break through a weak floor spot, from above or from below
      const h = H.hatches[m.i];
      if (!h || this.hatches[m.i] || p.role !== 'intruder' || p.tool !== 'crowbar' || this.phase !== 'breakin') return;
      if ((p.l !== h.l && p.l !== h.l - 1) || dist2(h, p) > 2.8 * 2.8) return;
      this.hatches[m.i] = true;
      this.all({ t: 'hatch', i: m.i, broken: true });
      this.ev('floorBroken', { i: m.i });
      this.noise(h.x, h.z, 3, 'smash', h.l);
      return;
    }
    if (a === 'disarm') { // quietly take a trap apart with the crowbar
      const t = this.traps.find(t => t.id === m.id);
      if (!t || !t.armed || p.role !== 'intruder' || p.tool !== 'crowbar' || this.phase !== 'breakin') return;
      if (dist2(t, p) > REACH * REACH || t.l !== p.l) return;
      t.armed = false; this.all({ t: 'trap', trap: t }); this.ev('disarm', { id: t.id, x: t.x, z: t.z, quiet: true });
      return;
    }
    if (a === 'take') {
      if (p.role !== 'intruder' || this.phase !== 'breakin') return;
      const g = H.goal;
      if (dist2(g, p) > REACH * REACH || p.l !== g.l) return;
      this.ev('taken', { id: p.id });
      this.finish('intruder', 'loot');
      return;
    }
    const o = H.openings[m.i], s = this.ops[m.i];
    if (!o || !canReach(H, p, o)) return;
    const intr = p.role === 'intruder';
    if (intr && this.phase !== 'breakin') return;
    const forced = () => { // intruder forced a door: paint can drops
      if (s.paint) { s.paint = false; this.hurt(p, 20, 'paint'); p.blindUntil = this.now + 4; this.ev('paint', { i: m.i, id: p.id }); this.noise(o.x, o.z, 2, 'bang', o.l); }
    };
    switch (a) {
      case 'toggle':
        if (s.reinf) return;
        if (s.state === 'locked') { if (intr) return; s.state = 'open'; }
        else if (s.state === 'closed') { if (intr && o.type === 'window') return; s.state = 'open'; if (intr && o.type === 'door') forced(); }
        else if (s.state === 'open') s.state = 'closed';
        else return;
        this.opMsg(m.i); this.ev('door', { i: m.i, open: s.state === 'open' });
        break;
      case 'lock':
        if (intr || o.type !== 'door' || s.reinf) return;
        if (s.state === 'closed') s.state = 'locked';
        else if (s.state === 'locked' && !s.bolt) s.state = 'closed';
        else if (s.state === 'open') s.state = 'locked';
        else return;
        this.opMsg(m.i); this.ev('lock', { i: m.i, locked: s.state === 'locked' });
        break;
      case 'pick':
        if (!intr || o.type !== 'door' || s.state !== 'locked' || s.reinf || p.tool !== 'lockpick') return;
        s.state = 'open'; s.bolt = false; this.opMsg(m.i); this.ev('picked', { i: m.i }); forced();
        break;
      case 'pry':
        if (!intr || s.reinf || p.tool !== 'crowbar') return;
        if (o.type === 'door' && (s.state === 'locked' || s.state === 'closed')) { s.state = 'broken'; s.bolt = false; forced(); }
        else if (o.type === 'window' && s.state === 'closed') s.state = 'open';
        else return;
        this.opMsg(m.i); this.ev('pried', { i: m.i }); this.noise(o.x, o.z, 2, 'pry', o.l);
        break;
      case 'cut': case 'pryBars':
        if (!intr || s.reinf !== 'bars') return;
        if (a === 'cut' && p.tool !== 'cutters') return;
        if (a === 'pryBars' && p.tool !== 'crowbar') return;
        s.reinf = null; this.opMsg(m.i); this.ev('bars', { i: m.i }); this.noise(o.x, o.z, a === 'cut' ? 1 : 3, 'metal', o.l);
        break;
    }
  }

  place(p, m) {
    if (p.role !== 'defender' || (this.phase !== 'setup' && this.phase !== 'breakin')) return;
    if (p.stunUntil > this.now) return;
    const it = ITEMS[m.kind];
    if (!it || it.cost > this.budget) return;
    const H = this.house;
    if (it.on === 'floor') {
      if (!Number.isFinite(m.x) || !Number.isFinite(m.z)) return;
      if (dist2(m, p) > 6 * 6) return;
      const inside = insideHouse(H, m.x, m.z, 0.1);
      if (p.l !== 1 && !inside) return;
      if (m.x < H.lot.x0 || m.x > H.lot.x1 || m.z < H.lot.z0 || m.z > H.lot.z1) return;
      if (this.traps.some(t => t.l === p.l && dist2(t, m) < 0.7 * 0.7)) return;
      const trap = { id: this.nextTrap++, kind: m.kind, x: m.x, z: m.z, l: p.l, y: groundY(H, p.l, m.x, m.z), a: Number.isFinite(m.a) ? m.a : 0, armed: true };
      this.traps.push(trap);
      this.budget -= it.cost;
      this.all({ t: 'trap', trap });
    } else {
      const o = H.openings[m.i], s = this.ops[m.i];
      if (!o || !canReach(H, p, o)) return;
      if (it.on === 'window' && o.type !== 'window') return;
      if (it.on === 'door' && o.type !== 'door') return;
      if (m.kind === 'bars' || m.kind === 'planks') {
        if (s.reinf) return;
        if (o.type === 'door' && s.state === 'broken') return;
        if (s.state === 'open') s.state = o.type === 'door' ? 'closed' : 'closed';
        s.reinf = m.kind; s.rhp = m.kind === 'planks' ? 4 : 0;
      } else if (m.kind === 'deadbolt') {
        if (s.bolt || s.state === 'broken') return;
        s.bolt = true; s.state = 'locked';
      } else if (m.kind === 'paint') {
        if (s.paint || s.state === 'broken') return;
        s.paint = true;
      }
      this.budget -= it.cost;
      this.opMsg(m.i);
    }
    this.send(p.id, { t: 'budget', budget: this.budget });
    this.ev('placed', { kind: m.kind });
  }

  refund(p, m) {
    if (p.role !== 'defender' || this.phase !== 'setup') return;
    if (m.trap) {
      const k = this.traps.findIndex(t => t.id === m.trap);
      if (k < 0) return;
      const t = this.traps[k];
      this.traps.splice(k, 1);
      this.budget += ITEMS[t.kind].cost;
      this.all({ t: 'trapGone', id: t.id });
    } else {
      const s = this.ops[m.i];
      if (!s) return;
      if (s.paint) { s.paint = false; this.budget += ITEMS.paint.cost; }
      else if (s.reinf) { this.budget += ITEMS[s.reinf].cost; s.reinf = null; s.rhp = 0; }
      else if (s.bolt) { s.bolt = false; this.budget += ITEMS.deadbolt.cost; }
      else return;
      this.opMsg(m.i);
    }
    this.send(p.id, { t: 'budget', budget: this.budget });
  }

  trigger(t, p) {
    t.armed = false;
    const n = this.now;
    switch (t.kind) {
      case 'bear': this.hurt(p, 35, 'bear'); p.rootUntil = n + 3.5; break;
      case 'nails': this.hurt(p, 15, 'nails'); p.slowUntil = n + 6; break;
      case 'marbles': p.slowUntil = n + 3; p.slipUntil = n + 2; break;
      case 'tripwire':
        this.revealUntil = n + 8;
        if (this.police == null) this.police = this.policeTime; else this.police = Math.max(5, this.police - 25);
        break;
    }
    this.all({ t: 'trap', trap: t });
    this.ev('sprung', { kind: t.kind, id: t.id, x: t.x, z: t.z, pid: p.id });
    this.noise(t.x, t.z, t.kind === 'marbles' ? 2 : 3, t.kind, t.l);
  }

  tick(dt) {
    this.now += dt;
    const H = this.house;
    if (this.phase === 'setup') {
      this.setupLeft -= dt;
      if (this.setupLeft <= 0) { this.phase = 'breakin'; this.breakinT = 0; this.ev('phase', { phase: 'breakin' }); }
    } else if (this.phase === 'breakin') {
      this.breakinT += dt;
      const intr = this.role('intruder');
      if (intr) {
        if (!this.entered && insideHouse(H, intr.x, intr.z)) {
          this.entered = true;
          if (this.police == null) { this.police = this.policeTime; this.ev('entered', { police: this.police }); }
          else this.ev('entered', { police: this.police, already: true });
        }
        // traps
        for (const t of this.traps) {
          if (!t.armed || t.l !== intr.l) continue;
          let hit;
          if (t.kind === 'tripwire') {
            const ax = t.x - Math.cos(t.a) * 0.9, az = t.z + Math.sin(t.a) * 0.9, bx = t.x + Math.cos(t.a) * 0.9, bz = t.z - Math.sin(t.a) * 0.9;
            hit = segDist(intr.x, intr.z, ax, az, bx, bz) < 0.3;
          } else hit = dist2(t, intr) < 0.45 * 0.45;
          if (hit) this.trigger(t, intr);
        }
        // running is loud once you're on the property
        intr.noiseT -= dt;
        const onLot = intr.x > H.lot.x0 && intr.x < H.lot.x1 && intr.z > H.lot.z0 && intr.z < H.lot.z1;
        if (onLot && intr.sprint && intr.moving && intr.noiseT <= 0) { intr.noiseT = 0.9; this.noise(intr.x, intr.z, 1, 'steps', intr.l); }
      }
      if (!this.entered && this.police == null && this.breakinT > NEIGHBOR_TIME) {
        this.police = 90; this.ev('neighbor', { police: 90 });
      }
      if (this.police != null) {
        const before = this.police;
        this.police -= dt;
        for (const mark of [120, 60, 30, 10]) if (before > mark && this.police <= mark) this.ev('police', { left: mark });
        if (this.police <= 0) this.finish('defender', 'police');
      }
    }
    // stun recovery
    for (const p of Object.values(this.players)) {
      if (p.stunUntil && p.stunUntil <= this.now && p.hp <= 0) { p.hp = 60; this.ev('hurt', { id: p.id, hp: p.hp, dmg: 0 }); }
    }
    this.snapT -= dt;
    if (this.snapT <= 0 && this.phase !== 'lobby') {
      this.snapT = 0.066;
      const n = this.now;
      this.all({
        t: 'snap', phase: this.phase, setup: Math.max(0, this.setupLeft), police: this.police, power: this.power,
        reveal: this.revealUntil > n,
        players: Object.values(this.players).map(p => ({
          id: p.id, role: p.role, x: +p.x.toFixed(2), z: +p.z.toFixed(2), l: p.l, y: +p.y.toFixed(2), ry: +p.ry.toFixed(3), rx: +p.rx.toFixed(3),
          hp: p.hp, tool: p.tool, flash: p.flash, crouch: p.crouch, moving: p.moving,
          stun: p.stunUntil > n, root: p.rootUntil > n, slow: p.slowUntil > n, blind: p.blindUntil > n, slip: p.slipUntil > n,
        })),
      });
    }
  }
}

export { roomAt };
