// Practice opponents for solo play. They run in the browser next to a local Game and talk to it
// with the same messages a real player sends.
import { CELL, rng, roomAt, insideHouse, groundY, floorY, passable, stairPt } from '../shared/house.js';
import { ITEMS, TIMES } from '../shared/game.js';

const d2 = (a, b) => (a.x - b.x) ** 2 + (a.z - b.z) ** 2;

// room graph: for each edge with a hole, the crossing points on either side
function navGraph(H) {
  const links = H.cells.map(() => []);
  H.edges.forEach(e => {
    if (e.ext || !e.hole) return;
    const cx = e.axis === 'x' ? e.x + e.hole.off : e.x, cz = e.axis === 'z' ? e.z + e.hole.off : e.z;
    const nx = e.axis === 'z' ? 1 : 0, nz = e.axis === 'x' ? 1 : 0;
    const pa = { x: cx - nx * 0.8, z: cz - nz * 0.8, l: e.l }, pb = { x: cx + nx * 0.8, z: cz + nz * 0.8, l: e.l };
    links[e.a].push({ to: e.b, from: pa, there: pb, op: e.opening });
    links[e.b].push({ to: e.a, from: pb, there: pa, op: e.opening });
  });
  for (const L of H.stairs) { // a staircase joins a room to the room above: walk up the flight
    const lo = { ...L.bottom, l: L.l }, hi = { ...L.top, l: L.l + 1 };
    const foot = { ...stairPt(L, 0.04), l: L.l }, head = { ...stairPt(L, 0.97), l: L.l };
    links[L.cell].push({ to: L.upCell, from: lo, via: [foot, head], there: { ...hi, climb: 0.05, stair: true } });
    links[L.upCell].push({ to: L.cell, from: hi, via: [{ ...head, climb: 0.05 }, foot], there: { ...lo, stair: true } });
  }
  return links;
}
function roomPath(links, a, b) {
  if (a === b) return [];
  const prev = new Map([[a, null]]), q = [a];
  while (q.length) {
    const c = q.shift();
    if (c === b) break;
    for (const l of links[c]) if (!prev.has(l.to)) { prev.set(l.to, { from: c, l }); q.push(l.to); }
  }
  if (!prev.has(b)) return null;
  const out = [];
  for (let c = b; prev.get(c); c = prev.get(c).from) out.unshift(prev.get(c).l);
  return out;
}

class BotBase {
  constructor(game, id, role) {
    this.g = game; this.id = id; this.role = role; this.H = game.house;
    this.links = navGraph(this.H);
    this.wp = []; this.busy = 0; this.swingCd = 0; this.R = rng(game.seed ^ 0x5bd1e995);
  }
  get me() { return this.g.players[this.id]; }
  get foe() { return Object.values(this.g.players).find(p => p.id !== this.id); }
  send(m) { this.g.handle(this.id, m); }
  // walk to the next waypoint; a waypoint on another floor is a climb (a short pause, then you are there)
  follow(dt, speed) {
    const w = this.wp[0], p = this.me;
    if (w.l != null && w.l !== p.l) {
      Object.assign(p, { x: w.x, z: w.z, l: w.l });
      this.perched = !!w.perch; this.perchY = w.perchY; this.wp.shift();
      this.busy = w.climb || 1; this.task = () => {};
      return;
    }
    if (this.moveTo(dt, w, speed)) this.wp.shift();
  }
  onMsg() {}
  moveTo(dt, t, speed) {
    const p = this.me, dx = t.x - p.x, dz = t.z - p.z, d = Math.hypot(dx, dz);
    if (d < 0.05) return true;
    const s = Math.min(d, speed * dt);
    p.x += dx / d * s; p.z += dz / d * s;
    const want = Math.atan2(-dx, -dz);
    let r = want - p.ry; r = Math.atan2(Math.sin(r), Math.cos(r)); p.ry += r * Math.min(1, dt * 8);
    return d < 0.25;
  }
  face(t) { const p = this.me; p.ry = Math.atan2(-(t.x - p.x), -(t.z - p.z)); }
  pushPos(moving, extra = {}) {
    const p = this.me;
    const y = this.perched ? (this.perchY ?? floorY(p.l) - 0.3) : groundY(this.H, p.l, p.x, p.z);
    this.send({ t: 'pos', x: p.x, z: p.z, y, l: p.l, ry: p.ry, rx: 0, moving, tool: extra.tool || p.tool, flash: extra.flash ?? !this.g.power, crouch: false, sprint: !!extra.sprint });
  }
  // build a waypoint list from my room to a target room (inside the house)
  planRooms(toRoom, finalPt) {
    const p = this.me, from = roomAt(this.H, p.l, p.x, p.z);
    const path = from < 0 ? null : roomPath(this.links, from, toRoom);
    if (!path) return false;
    this.wp = [];
    for (const l of path) { this.wp.push({ ...l.from, op: l.op }); if (l.via) for (const v of l.via) this.wp.push({ ...v }); this.wp.push({ ...l.there }); }
    if (finalPt) this.wp.push(finalPt);
    return true;
  }
  swingAt(target) {
    if (this.swingCd > 0) return;
    // practice bots are deliberately slower and clumsier than a person
    this.swingCd = this.role === 'defender' ? 1.35 + this.R() * 0.5 : 1.0;
    this.face(target);
    this.send({ t: 'swing' });
    if (d2(this.me, target) < 2.2 * 2.2 && this.R() < (this.role === 'defender' ? 0.65 : 0.8)) this.send({ t: 'hit', target: 'player' });
  }
}

// ---- the homeowner bot: fortifies during setup, then guards and hunts noise ----
export class DefenderBot extends BotBase {
  constructor(game, id) { super(game, id, 'defender'); this.state = 'setup'; this.placed = false; this.investigate = null; this.idleT = 0; }
  onMsg(m) {
    if (m.t === 'noise' && this.g.phase === 'breakin') this.investigate = { x: m.x, z: m.z, l: m.l ?? 1, t: 8 };
  }
  fortify() {
    const H = this.H, R = this.R, g = this.g;
    const tp = (p) => { const me = this.me; me.x = p.x; me.z = p.z; if (p.l != null) me.l = p.l; };
    const buy = (m, at) => { tp(at); this.send({ t: 'place', ...m }); };
    const ext = H.openings.filter(o => o.ext);
    const order = ext.slice().sort(() => R() - 0.5);
    for (const o of order) {
      const at = { x: o.x - o.nx * 0.8, z: o.z - o.nz * 0.8, l: o.l };
      if (o.type === 'window' && o.bw && R() < 0.6 && g.budget > 400) buy({ kind: 'planks', i: o.i }, at);
      else if (o.type === 'window' && R() < 0.5 && g.budget > 500) buy({ kind: 'bars', i: o.i }, at);
      else if (o.type === 'door') { if (R() < 0.6) buy({ kind: 'deadbolt', i: o.i }, at); if (!o.front && R() < 0.5) buy({ kind: 'planks', i: o.i }, at); }
    }
    // traps along the way to the valuables
    const goalRoom = H.goalCell;
    const path = roomPath(this.links, H.frontCell, goalRoom) || [];
    for (const l of path) {
      const o = l.op != null ? H.openings[l.op] : null;
      if (o && o.type === 'door' && R() < 0.6) buy({ kind: 'paint', i: o.i }, l.from);
      if (o && o.type === 'door' && R() < 0.5) { tp(l.from); this.send({ t: 'act', a: 'lock', i: o.i }); }
    }
    const kinds = ['bear', 'nails', 'marbles', 'tripwire', 'nails', 'bear', 'marbles'];
    // around the goal room's entrances
    for (const l of this.links[goalRoom]) {
      const k = kinds[Math.floor(R() * kinds.length)];
      if (l.there.climb || l.there.stair) continue;
      if (ITEMS[k].cost <= g.budget) buy({ kind: k, x: l.from.x + (R() - 0.5) * 0.6, z: l.from.z + (R() - 0.5) * 0.6, a: l.from.x === l.there.x ? 0 : Math.PI / 2 }, l.from);
    }
    for (let i = 0; i < 12 && g.budget >= 40; i++) {
      const c = H.cells[Math.floor(R() * H.cells.length)];
      const k = kinds[Math.floor(R() * kinds.length)];
      if (ITEMS[k].cost > g.budget) continue;
      const pt = { x: c.x + (R() - 0.5) * (CELL - 2), z: c.z + (R() - 0.5) * (CELL - 2), l: c.l };
      buy({ kind: k, x: pt.x, z: pt.z, a: R() * Math.PI }, pt);
    }
    const sp = H.cells[goalRoom];
    tp({ x: sp.x + 1, z: sp.z + 1, l: sp.l });
    this.placed = true;
    this.send({ t: 'ready' });
  }
  update(dt) {
    const g = this.g, p = this.me;
    if (!p || g.phase === 'over') return;
    this.swingCd -= dt;
    if (g.phase === 'setup') { if (!this.placed) this.fortify(); this.pushPos(false); return; }
    if (p.stunUntil > g.now) return;
    const foe = this.foe;
    const H = this.H, rm = q => roomAt(H, q.l, q.x, q.z);
    const foeIn = foe && (insideHouse(H, foe.x, foe.z, -0.5) || foe.l !== 1);
    const seen = foe && ((foe.l === p.l && d2(foe, p) < 4 * 4) || (rm(foe) === rm(p) && foeIn) || g.revealUntil > g.now);
    let moving = false;
    if (seen && foeIn) {
      if (foe.l === p.l && d2(foe, p) < 1.8 * 1.8) this.swingAt(foe);
      else {
        const fr = rm(foe), mr = rm(p);
        if ((fr === mr && fr >= 0) || (fr < 0 && foe.l === p.l)) moving = !this.moveTo(dt, foe, 3.4);
        else if (!this.wp.length || this.chaseRoom !== fr) { this.chaseRoom = fr; this.planRooms(fr, null); }
      }
    } else if (this.investigate) {
      this.investigate.t -= dt;
      if (this.investigate.t <= 0) this.investigate = null;
      else if (!this.wp.length) {
        let r = rm(this.investigate);
        if (r < 0) { // noise outside: go to the nearest ground-floor room to it
          let best = 1e9; for (const c of H.cells) { if (c.l !== 1) continue; const dd = d2(c, this.investigate); if (dd < best) { best = dd; r = c.id; } }
        }
        const c = this.H.cells[r];
        this.planRooms(r, { x: c.x + (this.R() - 0.5) * 2, z: c.z + (this.R() - 0.5) * 2 });
      }
    } else if (!this.wp.length) {
      this.idleT -= dt;
      if (this.idleT <= 0) { // patrol near the goal
        this.idleT = 3 + this.R() * 4;
        const opts = [this.H.goalCell, ...this.links[this.H.goalCell].map(l => l.to)];
        const r = opts[Math.floor(this.R() * opts.length)], c = this.H.cells[r];
        this.planRooms(r, { x: c.x + (this.R() - 0.5) * 3, z: c.z + (this.R() - 0.5) * 3 });
      }
    }
    if (this.busy > 0) { this.busy -= dt; this.pushPos(false); return; }
    if (this.wp.length && !(seen && foeIn && rm(foe) === rm(p))) {
      const w = this.wp[0];
      if (w.op != null) { // open a closed/locked door in the way
        const s = g.ops[w.op];
        if (s.state === 'closed' || s.state === 'locked') { this.send({ t: 'act', a: 'toggle', i: w.op }); }
      }
      moving = true;
      this.follow(dt, 3.0);
    }
    this.pushPos(moving);
  }
}

// ---- the intruder bot: loiters in setup, picks a way in, works through it, goes for the goal ----
export class IntruderBot extends BotBase {
  constructor(game, id) { super(game, id, 'intruder'); this.state = 'loiter'; this.task = null; this.tool = 'crowbar'; this.fuseFirst = this.R() < 0.4; }
  outsideRoute(to) { // walk around the house using the corners of a box around it
    const H = this.H, m = 2.6, p = this.me;
    const c = [{ x: H.x0 - m, z: H.z0 - m }, { x: H.x0 + H.W + m, z: H.z0 - m }, { x: H.x0 + H.W + m, z: H.z0 + H.D + m }, { x: H.x0 - m, z: H.z0 + H.D + m }];
    const side = (pt) => pt.z > H.z0 + H.D ? 2 : pt.z < H.z0 ? 0 : pt.x < H.x0 ? 3 : 1; // S=2, N=0, W=3, E=1
    const sideToCorners = { 0: [0, 1], 1: [1, 2], 2: [2, 3], 3: [3, 0] };
    const a = side(p), b = side(to);
    const route = [];
    if (a !== b) {
      // go round the shorter way
      const cw = []; let s = a; while (s !== b) { cw.push(sideToCorners[s][1]); s = (s + 1) % 4; }
      const ccw = []; s = a; while (s !== b) { ccw.push(sideToCorners[s][0]); s = (s + 3) % 4; }
      for (const i of (cw.length <= ccw.length ? cw : ccw)) route.push(c[i]);
    }
    route.push(to);
    return route;
  }
  chooseEntry() {
    const g = this.g;
    const cost = o => { const s = g.ops[o.i]; let k = 0; if (s.reinf === 'bars') k += 9; if (s.reinf === 'planks') k += 5; if (o.type === 'door') k += s.state === 'locked' ? (s.bolt ? 8 : 5) : 1; else k += 2; return k + this.R() * 3; };
    // ground-floor doors and windows, basement windows, the cellar door, and upper windows with stairs or vines
    const ext = this.H.openings.filter(o => o.ext && (o.l <= 1 || o.climb != null)).sort((a, b) => cost(a) - cost(b) + (a.climb != null ? 2 : 0) - (b.climb != null ? 2 : 0));
    return ext[0];
  }
  setTool(t) { this.tool = t; this.me.tool = t; }
  update(dt) {
    const g = this.g, p = this.me, H = this.H;
    if (!p || g.phase === 'over') return;
    this.swingCd -= dt;
    let moving = false;
    if (g.phase === 'setup') {
      // stroll along the street and stare at the house
      if (!this.wp.length) this.wp = [{ x: H.lot.x0 - 2 + this.R() * (H.lot.x1 - H.lot.x0 + 4), z: H.street.z0 + 1 + this.R() * 4 }];
      moving = !this.moveTo(dt, this.wp[0], 1.6);
      if (!moving) { this.wp = []; this.face({ x: 0, z: 0 }); }
      if (g.setupLeft < g.setupTime - 5 && !p.ready) this.send({ t: 'ready' });
      this.pushPos(moving);
      return;
    }
    if (p.rootUntil > g.now) { this.pushPos(false); return; }
    const speed = p.slowUntil > g.now ? 1.5 : 3.0;
    const foe = this.foe;
    if (foe && d2(foe, p) < 1.9 * 1.9 && foe.stunUntil <= g.now && this.R() < 0.9) {
      this.setTool('crowbar'); this.swingAt(foe); this.pushPos(false); return;
    }
    if (this.busy > 0) { // working on something
      this.busy -= dt;
      if (this.busy <= 0) { const t = this.task; this.task = null; t(); }
      this.pushPos(false);
      return;
    }
    switch (this.state) {
      case 'loiter': {
        if (this.fuseFirst && H.fuse) { this.wp = this.outsideRoute({ x: H.fuse.x + H.fuse.nx * 0.8, z: H.fuse.z + H.fuse.nz * 0.8 }); this.state = 'toFuse'; }
        else this.pickEntry();
        break;
      }
      case 'toFuse':
        if (this.wp.length) { moving = true; if (this.moveTo(dt, this.wp[0], speed)) this.wp.shift(); }
        else { this.setTool('crowbar'); this.send({ t: 'actStart', a: 'fuse' }); this.busy = TIMES.fuse; this.task = () => { this.send({ t: 'act', a: 'fuse' }); this.pickEntry(); }; }
        break;
      case 'toEntry':
        if (this.wp.length) { moving = true; this.follow(dt, speed); }
        else this.workEntry();
        break;
      case 'inside': {
        if (!this.wp.length) {
          const r = roomAt(H, p.l, p.x, p.z);
          if (r === H.goalCell || (p.l === H.goal.l && d2(p, H.goal) < 1.3 * 1.3)) {
            if (d2(p, H.goal) > 1.0) { this.wp = [{ x: H.goal.x + 0.7, z: H.goal.z + 0.7, l: H.goal.l }]; break; }
            this.busy = TIMES.take; this.task = () => this.send({ t: 'act', a: 'take' });
            break;
          }
          if (!this.planRooms(H.goalCell, { x: H.goal.x + 0.7, z: H.goal.z + 0.7, l: H.goal.l })) { this.wp = [{ x: H.goal.x + 0.7, z: H.goal.z + 0.7, l: H.goal.l }]; }
        }
        const w = this.wp[0];
        if (w.op != null) {
          const s = g.ops[w.op];
          if (s.reinf === 'planks') { this.setTool('crowbar'); this.face(H.openings[w.op]); this.send({ t: 'swing' }); this.send({ t: 'hit', target: 'op', i: w.op }); this.busy = 0.8; this.task = () => {}; break; }
          if (s.state === 'locked') { this.setTool('lockpick'); this.busy = s.bolt ? TIMES.pickBolt : TIMES.pick; this.task = () => this.send({ t: 'act', a: 'pick', i: w.op }); break; }
          if (s.state === 'closed') this.send({ t: 'act', a: 'toggle', i: w.op });
        }
        moving = true;
        this.follow(dt, speed);
        break;
      }
    }
    this.pushPos(moving, { tool: this.tool, flash: !g.power, sprint: false });
  }
  pickEntry() {
    const o = this.chooseEntry();
    this.entry = o;
    const H = this.H;
    if (o.climb != null) { // walk to the foot of the stairs/vines, then climb to the window
      const C = H.climbs[o.climb];
      this.wp = this.outsideRoute({ x: C.bottom.x, z: C.bottom.z });
      this.wp.push({ x: C.perch.x, z: C.perch.z, l: C.l, climb: C.time, perch: true, perchY: C.perchY });
    } else if (o.cellar) this.wp = this.outsideRoute({ ...H.cellar.outside });
    else this.wp = this.outsideRoute({ x: o.x + o.nx * 0.9, z: o.z + o.nz * 0.9 });
    this.state = 'toEntry';
  }
  workEntry() {
    const o = this.entry, s = this.g.ops[o.i];
    this.face(o);
    if (s.reinf === 'planks') { this.setTool('crowbar'); this.send({ t: 'swing' }); this.send({ t: 'hit', target: 'op', i: o.i }); this.busy = 0.8; this.task = () => {}; return; }
    if (s.reinf === 'bars') { this.setTool('cutters'); this.busy = TIMES.cut; this.task = () => this.send({ t: 'act', a: 'cut', i: o.i }); return; }
    if (o.type === 'window' && s.state === 'closed') { this.setTool('crowbar'); this.send({ t: 'swing' }); this.send({ t: 'hit', target: 'op', i: o.i }); this.busy = 0.6; this.task = () => {}; return; }
    if (o.type === 'door' && s.state === 'locked') { this.setTool('lockpick'); this.busy = s.bolt ? TIMES.pickBolt : TIMES.pick; this.task = () => this.send({ t: 'act', a: 'pick', i: o.i }); return; }
    if (o.type === 'door' && s.state === 'closed') { this.send({ t: 'act', a: 'toggle', i: o.i }); return; }
    // it's open: go through (ground floor: walk; basement, cellar and upper windows: climb)
    const H = this.H;
    if (o.l === 1) this.wp = [{ x: o.x - o.nx * 1.0, z: o.z - o.nz * 1.0 }];
    else if (o.cellar) this.wp = [{ ...H.cellar.inside, l: 0, climb: 1.4 }];
    else this.wp = [{ x: o.x - o.nx * 0.9, z: o.z - o.nz * 0.9, l: o.l, climb: 1.2 }];
    this.perched = false;
    this.state = 'inside';
    this.setTool('crowbar');
  }
}
