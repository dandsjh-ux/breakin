// Procedural multi-storey house + neighbourhood generator. Pure ES module: runs in the browser
// and in Node, so the server and both players build the exact same house from one seed.
// Coordinates: x = east, z = south (the street is at +z), y = up. Units are metres.
// Levels: 0 = basement, 1 = ground floor, 2.. = upper floors. Floors are joined by ladders.

export const CELL = 6;          // one room is CELL x CELL
export const LEVEL_H = 3;       // floor-to-floor height
export const WALL_H = LEVEL_H;
export const WALL_T = 0.2;
export const FOUND = 0.8;       // the ground floor sits this far above the lawn
export const DOOR_W = 1.1, DOOR_H = 2.2;
export const WIN_W = 1.5, WIN_BOTTOM = 0.9, WIN_TOP = 2.1;
export const BWIN_W = 1.1, BWIN_BOTTOM = 2.3, BWIN_TOP = 2.9; // basement hopper windows, just above the lawn
export const ARCH_W = 2.2, ARCH_H = 2.4;
export const floorY = l => FOUND + (l - 1) * LEVEL_H;

export function rng(seed) {
  let a = seed >>> 0;
  return () => {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const GOAL_NAMES = ['Diamond Necklace', 'Gold Bars', 'Rare Painting', 'Antique Watch', 'Jeweled Egg'];
const ROOMS_BY_LEVEL = {
  0: ['Storage', 'Workshop', 'Boiler Room', 'Wine Cellar', 'Utility', 'Laundry', 'Storage', 'Workshop'],
  1: ['Kitchen', 'Dining Room', 'Den', 'Office', 'Hallway', 'Bathroom', 'Game Room', 'Kitchen'],
  2: ['Bedroom', 'Bathroom', 'Study', 'Nursery', 'Guest Room', 'Library', 'Bedroom', 'Closet'],
};
const GOAL_ROOM = { 0: 'Vault', 1: 'Study', 2: 'Master Bedroom' };

// furniture templates: [kind, width, depth, height, colour, placement]
const F = {
  sofa: ['sofa', 2.2, 0.9, 0.85, 0x5a4a6a, 'wall'],
  armchair: ['armchair', 0.9, 0.9, 0.85, 0x6a4a3a, 'mid'],
  coffee: ['table', 1.2, 0.6, 0.45, 0x4a3424, 'mid'],
  tv: ['tv', 1.6, 0.45, 0.6, 0x222226, 'wall'],
  counter: ['counter', 2.6, 0.65, 0.95, 0xbfb8a8, 'wall'],
  island: ['counter', 1.6, 0.9, 0.95, 0xa8a090, 'mid'],
  fridge: ['fridge', 0.8, 0.75, 1.9, 0xd8dcdc, 'wall'],
  table: ['table', 1.3, 0.85, 0.75, 0x5c3e26, 'mid'],
  dtable: ['table', 1.9, 1.0, 0.75, 0x4e3420, 'mid'],
  cabinet: ['cabinet', 1.4, 0.5, 1.1, 0x3e2a1a, 'wall'],
  bed: ['bed', 1.6, 2.1, 0.6, 0x7a5a5a, 'wall'],
  kbed: ['bed', 2.0, 2.2, 0.65, 0x5a2a34, 'wall'],
  wardrobe: ['wardrobe', 1.3, 0.6, 2.0, 0x4a3020, 'wall'],
  night: ['cabinet', 0.5, 0.45, 0.55, 0x4a3020, 'wall'],
  tub: ['tub', 1.7, 0.8, 0.6, 0xe8ecec, 'wall'],
  sink: ['sink', 0.7, 0.5, 0.85, 0xdde2e2, 'wall'],
  toilet: ['toilet', 0.45, 0.65, 0.8, 0xeef0f0, 'wall'],
  desk: ['desk', 1.4, 0.7, 0.75, 0x5a3c22, 'mid'],
  bench: ['desk', 2.0, 0.8, 0.9, 0x6a5030, 'wall'],
  shelf: ['shelf', 1.3, 0.4, 2.1, 0x3a2616, 'wall'],
  rack: ['shelf', 1.6, 0.45, 2.0, 0x4a4440, 'wall'],
  chair: ['chair', 0.5, 0.5, 0.9, 0x3a2a1e, 'mid'],
  pool: ['pooltable', 2.2, 1.2, 0.85, 0x1f5a2c, 'mid'],
  washer: ['washer', 0.65, 0.65, 0.9, 0xe0e0e0, 'wall'],
  console: ['cabinet', 1.2, 0.4, 0.8, 0x4a3020, 'wall'],
  crib: ['crib', 1.3, 0.7, 1.0, 0xd8d0c0, 'wall'],
  boxes: ['boxes', 0.8, 0.8, 0.9, 0x8a6a44, 'mid'],
  crates: ['boxes', 1.0, 1.0, 1.2, 0x6a5234, 'wall'],
  plant: ['plant', 0.5, 0.5, 1.2, 0x2f5a2a, 'mid'],
  boiler: ['boiler', 1.0, 1.0, 1.9, 0x6a6e72, 'wall'],
  barrel: ['barrel', 0.7, 0.7, 0.9, 0x5a3a22, 'mid'],
  safe: ['cabinet', 0.9, 0.7, 1.4, 0x2a2e32, 'wall'],
};
const ROOM_FURNITURE = {
  'Living Room': ['sofa', 'armchair', 'coffee', 'tv', 'plant'],
  'Kitchen': ['counter', 'fridge', 'island', 'counter'],
  'Dining Room': ['dtable', 'cabinet', 'plant'],
  'Bedroom': ['bed', 'wardrobe', 'night'],
  'Master Bedroom': ['kbed', 'wardrobe', 'night', 'night', 'armchair'],
  'Guest Room': ['bed', 'night', 'boxes'],
  'Bathroom': ['tub', 'sink', 'toilet'],
  'Den': ['sofa', 'tv', 'armchair', 'coffee'],
  'Laundry': ['washer', 'washer', 'cabinet', 'boxes'],
  'Office': ['desk', 'chair', 'shelf', 'boxes'],
  'Study': ['desk', 'chair', 'shelf', 'shelf', 'armchair'],
  'Library': ['shelf', 'shelf', 'shelf', 'armchair', 'table'],
  'Hallway': ['console', 'plant'],
  'Game Room': ['pool', 'sofa', 'tv'],
  'Nursery': ['crib', 'armchair', 'night'],
  'Closet': ['wardrobe', 'wardrobe', 'boxes'],
  'Storage': ['crates', 'crates', 'rack', 'boxes', 'boxes'],
  'Workshop': ['bench', 'rack', 'boxes', 'barrel'],
  'Boiler Room': ['boiler', 'rack', 'barrel'],
  'Wine Cellar': ['rack', 'rack', 'rack', 'barrel', 'barrel'],
  'Utility': ['washer', 'rack', 'crates'],
  'Vault': ['safe', 'rack', 'crates'],
};

export function generateHouse(seed) {
  const R = rng(seed);
  const pick = a => a[Math.floor(R() * a.length)];
  const range = (a, b) => a + R() * (b - a);

  const cols = R() < 0.5 ? 3 : 4;
  const rows = R() < 0.55 ? 2 : 3;
  const levels = R() < 0.35 ? 4 : 3;          // basement + ground + 1 or 2 upper floors
  const top = levels - 1;
  const W = cols * CELL, D = rows * CELL;
  const x0 = -W / 2, z0 = -D / 2;
  const T = WALL_T;
  const perLevel = cols * rows;

  const cells = [];
  for (let l = 0; l < levels; l++) for (let r = 0; r < rows; r++) for (let c = 0; c < cols; c++) {
    cells.push({ id: l * perLevel + r * cols + c, l, c, r, x: x0 + c * CELL + CELL / 2, z: z0 + r * CELL + CELL / 2, type: '' });
  }
  const cellAt = (l, c, r) => (c < 0 || r < 0 || c >= cols || r >= rows) ? -1 : l * perLevel + r * cols + c;

  // ---- edges, per level --------------------------------------------------------------------
  const edges = [];
  for (let l = 0; l < levels; l++) {
    for (let r = 0; r <= rows; r++) for (let c = 0; c < cols; c++) {
      const a = cellAt(l, c, r - 1), b = cellAt(l, c, r);
      edges.push({ l, axis: 'x', x: x0 + c * CELL + CELL / 2, z: z0 + r * CELL, a, b, ext: a < 0 || b < 0, side: r === 0 ? 'N' : r === rows ? 'S' : '', hole: null, k: `x${c},${r}` });
    }
    for (let c = 0; c <= cols; c++) for (let r = 0; r < rows; r++) {
      const a = cellAt(l, c - 1, r), b = cellAt(l, c, r);
      edges.push({ l, axis: 'z', x: x0 + c * CELL, z: z0 + r * CELL + CELL / 2, a, b, ext: a < 0 || b < 0, side: c === 0 ? 'W' : c === cols ? 'E' : '', hole: null, k: `z${c},${r}` });
    }
  }
  const E = l => edges.filter(e => e.l === l);

  // interior doors/arches: a random spanning tree per level so every room is reachable
  for (let l = 0; l < levels; l++) {
    const parent = new Map();
    const find = i => { while (parent.has(i) && parent.get(i) !== i) i = parent.get(i); return i; };
    for (const c of cells) if (c.l === l) parent.set(c.id, c.id);
    const inner = E(l).filter(e => !e.ext);
    for (let i = inner.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [inner[i], inner[j]] = [inner[j], inner[i]]; }
    for (const e of inner) {
      const ra = find(e.a), rb = find(e.b);
      if (ra !== rb) {
        parent.set(ra, rb);
        e.hole = R() < 0.65 ? { type: 'door', off: range(-1.4, 1.4), w: DOOR_W } : { type: 'arch', off: range(-1.2, 1.2), w: ARCH_W };
      } else if (R() < 0.2) e.hole = { type: 'door', off: range(-1.4, 1.4), w: DOOR_W };
    }
  }

  // ground floor: front door (S), back door (N or a side), windows
  const ext1 = E(1).filter(e => e.ext);
  const south = ext1.filter(e => e.side === 'S');
  const frontEdge = pick(south);
  frontEdge.hole = { type: 'door', off: range(-1.2, 1.2), w: DOOR_W, front: true };
  const backEdge = pick(ext1.filter(e => e.side === 'N' || ((e.side === 'E' || e.side === 'W') && R() < 0.3)));
  backEdge.hole = { type: 'door', off: range(-1.2, 1.2), w: DOOR_W };
  for (const e of ext1) if (!e.hole && R() < 0.8) e.hole = { type: 'window', off: range(-1.1, 1.1), w: WIN_W };
  // basement: a cellar door (outside bulkhead) and low hopper windows
  const ext0 = E(0).filter(e => e.ext);
  const cellarCands = ext0.filter(e => e.side !== 'S' && !(e.k === backEdge.k));
  const cellarEdge = pick(cellarCands.length ? cellarCands : ext0.filter(e => e.side !== 'S'));
  cellarEdge.hole = { type: 'door', off: range(-1.2, 1.2), w: DOOR_W, cellar: true };
  for (const e of ext0) if (!e.hole && R() < 0.55) e.hole = { type: 'window', off: range(-1.4, 1.4), w: BWIN_W, bw: true };
  // upper floors: windows only
  for (let l = 2; l < levels; l++) for (const e of E(l)) if (e.ext && R() < 0.8) e.hole = { type: 'window', off: range(-1.1, 1.1), w: WIN_W };

  // ---- openings (doors + windows: the things that have state) -----------------------------
  const openings = [];
  edges.forEach((e, ei) => {
    if (!e.hole || e.hole.type === 'arch') return;
    const cx = e.axis === 'x' ? e.x + e.hole.off : e.x;
    const cz = e.axis === 'z' ? e.z + e.hole.off : e.z;
    let nx = e.axis === 'z' ? 1 : 0, nz = e.axis === 'x' ? 1 : 0;
    if (e.ext && e.b >= 0) { nx = -nx; nz = -nz; } // exterior: point outward
    const h = e.hole;
    const [y0, y1] = h.type === 'door' ? [0, DOOR_H] : h.bw ? [BWIN_BOTTOM, BWIN_TOP] : [WIN_BOTTOM, WIN_TOP];
    e.opening = openings.length;
    openings.push({
      i: openings.length, type: h.type, ext: e.ext, front: !!h.front, cellar: !!h.cellar, bw: !!h.bw, l: e.l, edge: ei, axis: e.axis,
      x: cx, z: cz, w: h.w, y0, y1, nx, nz, rooms: [e.a, e.b].filter(v => v >= 0),
    });
  });

  // ---- interior ladders: one between each pair of floors ---------------------------------
  const clear = Array.from({ length: levels }, () => []);  // keep-free circles per level
  for (const e of edges) if (e.hole) {
    const cx = e.axis === 'x' ? e.x + e.hole.off : e.x, cz = e.axis === 'z' ? e.z + e.hole.off : e.z;
    for (const s of [-1, 1]) clear[e.l].push({ x: cx + (e.axis === 'z' ? s * 0.9 : 0), z: cz + (e.axis === 'x' ? s * 0.9 : 0), r: 1.35 });
  }
  let zoneK = 1; // relaxed if a ladder will not fit
  const inZone = (l, x, z, r) => clear[l].some(q => (q.x - x) ** 2 + (q.z - z) ** 2 < (q.r * zoneK + r) ** 2);
  const ladders = [];
  const usedCells = new Set();
  for (let l = 0; l < levels - 1; l++) {
    for (let t = 0; t < 400; t++) {
      zoneK = t < 200 ? 1 : t < 300 ? 0.6 : 0.3;
      const c = cells[cellAt(l, Math.floor(R() * cols), Math.floor(R() * rows))];
      if (usedCells.has(c.c + ',' + c.r) && t < 150) continue;
      const side = Math.floor(R() * 4); // 0 N, 1 S, 2 W, 3 E (the wall the ladder leans on)
      const off = range(-1.8, 1.8);
      const half = CELL / 2 - T / 2;
      const dir = [[0, 1], [0, -1], [1, 0], [-1, 0]][side]; // into the room
      const wx = side < 2 ? c.x + off : c.x + (side === 2 ? -half : half);
      const wz = side < 2 ? c.z + (side === 0 ? -half : half) : c.z + off;
      const bottom = { x: wx + dir[0] * 1.0, z: wz + dir[1] * 1.0 };
      const top = { x: wx + dir[0] * 1.75, z: wz + dir[1] * 1.75 };
      const holeC = { x: wx + dir[0] * 0.6, z: wz + dir[1] * 0.6 };
      if (inZone(l, bottom.x, bottom.z, 0.6) || inZone(l + 1, holeC.x, holeC.z, 0.8) || inZone(l + 1, top.x, top.z, 0.5)) continue;
      const across = 1.15, along = 1.1;
      const hole = side < 2
        ? { x0: wx - along / 2, x1: wx + along / 2, z0: Math.min(wz, wz + dir[1] * across), z1: Math.max(wz, wz + dir[1] * across) }
        : { x0: Math.min(wx, wx + dir[0] * across), x1: Math.max(wx, wx + dir[0] * across), z0: wz - along / 2, z1: wz + along / 2 };
      ladders.push({ id: ladders.length, l, cell: c.id, upCell: c.id + perLevel, x: wx + dir[0] * 0.2, z: wz + dir[1] * 0.2, dx: dir[0], dz: dir[1], bottom, top, hole });
      usedCells.add(c.c + ',' + c.r);
      clear[l].push({ x: bottom.x, z: bottom.z, r: 1.0 }, { x: wx + dir[0] * 0.3, z: wz + dir[1] * 0.3, r: 0.6 });
      clear[l + 1].push({ x: holeC.x, z: holeC.z, r: 1.0 }, { x: top.x, z: top.z, r: 0.9 });
      break;
    }
  }

  // weak floor spots: one patch of rotten boards in every room above the basement. The intruder can
  // smash through from above (and drop down) or from below (and climb up).
  const HATCH = 1.2;
  const hatches = [];
  for (const c of cells) {
    if (c.l < 1) continue;
    const ladderHole = h => ladders.some(L => (L.l + 1 === c.l || L.l + 2 === c.l) && h.x + HATCH / 2 + 0.6 > L.hole.x0 && h.x - HATCH / 2 - 0.6 < L.hole.x1 && h.z + HATCH / 2 + 0.6 > L.hole.z0 && h.z - HATCH / 2 - 0.6 < L.hole.z1);
    let spot = null;
    for (let t = 0; t < 160 && !spot; t++) {
      zoneK = t < 80 ? 1 : t < 120 ? 0.6 : 0.3;
      const h = { x: c.x + range(-2.1, 2.1), z: c.z + range(-2.1, 2.1) };
      if (ladderHole(h) || inZone(c.l, h.x, h.z, 1.0)) continue;
      // below: keep off doorways (relaxed later), and never stack over another weak spot
      if (hatches.some(q => q.l === c.l - 1 && Math.hypot(q.x - h.x, q.z - h.z) < 2.0)) continue;
      if (t < 100 && inZone(c.l - 1, h.x, h.z, 0.9)) continue;
      spot = h;
    }
    if (!spot) continue;
    // where you come up: a step from the hole toward the middle of the room
    let ux = c.x - spot.x, uz = c.z - spot.z; const ul = Math.hypot(ux, uz);
    if (ul < 0.3) { ux = 1; uz = 0; } else { ux /= ul; uz /= ul; }
    const up = { x: spot.x + ux * 1.15, z: spot.z + uz * 1.15 };
    hatches.push({ i: hatches.length, l: c.l, cell: c.id, below: c.id - perLevel, x: spot.x, z: spot.z, s: HATCH, up });
    clear[c.l].push({ x: spot.x, z: spot.z, r: 1.0 }, { x: up.x, z: up.z, r: 0.6 });
    clear[c.l - 1].push({ x: spot.x, z: spot.z, r: 0.95 });
  }
  zoneK = 1;

  // outside climbs: ladders and vine trellises up to upper-floor windows
  const climbs = [];
  {
    const ups = openings.filter(o => o.l >= 2 && o.ext && o.type === 'window');
    for (let i = ups.length - 1; i > 0; i--) { const j = Math.floor(R() * (i + 1)); [ups[i], ups[j]] = [ups[j], ups[i]]; }
    const want = 1 + Math.floor(R() * 3); // 1-3 ways up
    for (const o of ups) {
      if (climbs.length >= want) break;
      if (climbs.some(c => Math.hypot(c.x - o.x, c.z - o.z) < 4)) continue; // one per spot
      const cel = openings.find(q => q.cellar);
      if (cel && Math.hypot(cel.x - o.x, cel.z - o.z) < 3.8) continue; // keep clear of the cellar steps
      const kind = R() < 0.5 ? 'ladder' : 'vines';
      o.climb = climbs.length;
      climbs.push({
        id: climbs.length, kind, op: o.i, l: o.l, x: o.x, z: o.z, nx: o.nx, nz: o.nz, axis: o.axis,
        foot: { x: o.x + o.nx * (kind === 'ladder' ? 1.3 : 0.15), z: o.z + o.nz * (kind === 'ladder' ? 1.3 : 0.15) },
        bottom: { x: o.x + o.nx * 1.9, z: o.z + o.nz * 1.9 },
        perch: { x: o.x + o.nx * 0.6, z: o.z + o.nz * 0.6 },
        inside: { x: o.x - o.nx * 0.9, z: o.z - o.nz * 0.9 },
        time: kind === 'ladder' ? 2.2 : 4.0, // vines are slower to climb
      });
    }
  }

  // ---- wall boxes ---------------------------------------------------------------------------
  const walls = [];
  const addPiece = (e, from, to, y0, y1) => {
    if (to - from < 0.01 || y1 - y0 < 0.01) return;
    const mid = (from + to) / 2, len = to - from, fy = floorY(e.l);
    const full = y0 <= 0.01 && y1 >= 1.8; // tall enough to block walking
    const base = { y0: fy + y0, y1: fy + y1, ext: e.ext, side: e.side, full, edge: edges.indexOf(e), l: e.l };
    if (e.axis === 'x') walls.push({ x: e.x + mid, z: e.z, sx: len, sz: T, ...base });
    else walls.push({ x: e.x, z: e.z + mid, sx: T, sz: len, ...base });
  };
  for (const e of edges) {
    const half = CELL / 2 + (e.axis === 'x' ? T / 2 : -T / 2);
    if (!e.hole) { addPiece(e, -half, half, 0, LEVEL_H); continue; }
    const h = e.hole, a = h.off - h.w / 2, b = h.off + h.w / 2;
    addPiece(e, -half, a, 0, LEVEL_H);
    addPiece(e, b, half, 0, LEVEL_H);
    const topY = h.type === 'door' ? DOOR_H : h.type === 'arch' ? ARCH_H : h.bw ? BWIN_TOP : WIN_TOP;
    const botY = h.type === 'window' ? (h.bw ? BWIN_BOTTOM : WIN_BOTTOM) : 0;
    addPiece(e, a, b, topY, LEVEL_H);
    if (botY > 0) addPiece(e, a, b, 0, botY);
  }
  // the ground-floor walls stand on a foundation strip (0 .. FOUND) that the basement walls provide

  // ---- room types + goal --------------------------------------------------------------------
  const adj = new Map(cells.map(c => [c.id, []]));
  for (const e of edges) if (!e.ext && e.hole) { adj.get(e.a).push(e.b); adj.get(e.b).push(e.a); }
  for (const L of ladders) { adj.get(L.cell).push(L.upCell); adj.get(L.upCell).push(L.cell); }
  const frontCell = frontEdge.a >= 0 ? frontEdge.a : frontEdge.b;
  const bfs = start => {
    const d = new Map([[start, 0]]), q = [start];
    while (q.length) { const c = q.shift(); for (const n of adj.get(c)) if (!d.has(n)) { d.set(n, d.get(c) + 1); q.push(n); } }
    return d;
  };
  const fromFront = bfs(frontCell);
  const gl = R() < 0.3 ? 0 : R() < 0.35 ? 1 : top; // which floor the valuables are on
  const onLevel = cells.filter(c => c.l === gl && c.id !== frontCell && !ladders.some(L => L.cell === c.id || L.upCell === c.id));
  const pool0 = onLevel.length ? onLevel : cells.filter(c => c.l === gl);
  const maxD = Math.max(...pool0.map(c => fromFront.get(c.id) ?? 0));
  const goalCell = pick(pool0.filter(c => (fromFront.get(c.id) ?? 0) >= maxD - 1));
  cells[frontCell].type = 'Living Room';
  goalCell.type = GOAL_ROOM[Math.min(gl, 2)];
  for (let l = 0; l < levels; l++) {
    const names = ROOMS_BY_LEVEL[Math.min(l, 2)].slice();
    for (const c of cells) if (c.l === l && !c.type) c.type = names.splice(Math.floor(R() * names.length), 1)[0] || 'Storage';
  }
  for (const c of cells) c.floor = c.l === 0 ? 'concrete' : /Kitchen|Bathroom|Laundry/.test(c.type) ? 'tile' : /Bed|Nursery|Guest|Den|Library|Closet/.test(c.type) ? 'carpet' : 'wood';

  // ---- furniture ----------------------------------------------------------------------------
  const furniture = [];
  const overlaps = (b, m) => furniture.some(f => f.l === b.l && b.x - b.w / 2 < f.x + f.w / 2 + m && b.x + b.w / 2 > f.x - f.w / 2 - m && b.z - b.d / 2 < f.z + f.d / 2 + m && b.z + b.d / 2 > f.z - f.d / 2 - m);
  const hitsZone = b => clear[b.l].some(z => {
    const px = Math.max(b.x - b.w / 2, Math.min(z.x, b.x + b.w / 2)), pz = Math.max(b.z - b.d / 2, Math.min(z.z, b.z + b.d / 2));
    return (px - z.x) ** 2 + (pz - z.z) ** 2 < z.r * z.r;
  });
  // goal pedestal first
  let goal = null, best = -1e9;
  for (let t = 0; t < 160; t++) { // the spot furthest from doorways, ladders and weak floor
    const x = goalCell.x + range(-2.0, 2.0), z = goalCell.z + range(-2.0, 2.0);
    const score = Math.min(...clear[gl].map(q => Math.hypot(q.x - x, q.z - z) - q.r - 0.45));
    if (score > best) { best = score; goal = { x, z }; }
    if (score > 0.4) break;
  }
  Object.assign(goal, { room: goalCell.id, l: gl, name: pick(GOAL_NAMES), y: floorY(gl) + 1.15 });
  furniture.push({ kind: 'pedestal', l: gl, x: goal.x, z: goal.z, w: 0.6, d: 0.6, h: 1.0, color: 0x2a2a30, rot: 0, room: goalCell.id });
  clear[gl].push({ x: goal.x, z: goal.z, r: 1.1 });

  const inset = T / 2 + 0.02;
  for (const c of cells) {
    const list = ROOM_FURNITURE[c.type] || ['boxes'];
    const rx0 = c.x - CELL / 2 + inset, rx1 = c.x + CELL / 2 - inset, rz0 = c.z - CELL / 2 + inset, rz1 = c.z + CELL / 2 - inset;
    for (const key of list) {
      const [kind, fw, fd, fh, color, place] = F[key];
      for (let t = 0; t < 24; t++) {
        let b;
        if (place === 'wall') {
          const side = Math.floor(R() * 4);
          if (side < 2) {
            const x = range(rx0 + fw / 2, rx1 - fw / 2);
            b = { x, z: side === 0 ? rz0 + fd / 2 : rz1 - fd / 2, w: fw, d: fd, rot: side === 0 ? 0 : Math.PI };
          } else {
            const z = range(rz0 + fw / 2, rz1 - fw / 2);
            b = { x: side === 2 ? rx0 + fd / 2 : rx1 - fd / 2, z, w: fd, d: fw, rot: side === 2 ? Math.PI / 2 : -Math.PI / 2 };
          }
        } else {
          const turn = R() < 0.5;
          const w = turn ? fd : fw, d = turn ? fw : fd;
          b = { x: range(rx0 + 1.0 + w / 2, rx1 - 1.0 - w / 2), z: range(rz0 + 1.0 + d / 2, rz1 - 1.0 - d / 2), w, d, rot: turn ? Math.PI / 2 : 0 };
        }
        b.l = c.l;
        if (overlaps(b, 0.25) || hitsZone(b)) continue;
        furniture.push({ kind, ...b, h: fh, color, room: c.id });
        break;
      }
    }
  }

  // ---- fuse box on an outside wall, near a corner, clear of holes ---------------------------
  let fuse = null;
  const fuseCands = ext1.filter(e => e.side !== 'S');
  for (let t = 0; t < 40 && !fuse; t++) {
    const e = pick(fuseCands);
    const off = (R() < 0.5 ? -1 : 1) * (CELL / 2 - 0.8);
    if (e.hole && Math.abs(off - e.hole.off) < e.hole.w / 2 + 0.5) continue;
    const e0 = edges.find(q => q.l === 0 && q.k === e.k);
    if (e0 && e0.hole && Math.abs(off - e0.hole.off) < e0.hole.w / 2 + 0.6) continue;
    const nx = e.axis === 'z' ? (e.side === 'W' ? -1 : 1) : 0, nz = e.axis === 'x' ? (e.side === 'N' ? -1 : 1) : 0;
    fuse = { x: (e.axis === 'x' ? e.x + off : e.x) + nx * (T / 2 + 0.08), z: (e.axis === 'z' ? e.z + off : e.z) + nz * (T / 2 + 0.08), y: 1.5, nx, nz };
  }

  // ---- the lot, street and neighbourhood ----------------------------------------------------
  const lot = { x0: x0 - 9, x1: x0 + W + 9, z0: z0 - 10, z1: z0 + D + 12 };
  // while casing, the intruder must keep at least this far from the house
  const CASE = 13;
  const caseZone = { x0: x0 - CASE, x1: x0 + W + CASE, z0: z0 - CASE, z1: z0 + D + CASE };
  const street = { z0: lot.z1 + 4, z1: lot.z1 + 12 };
  const world = { x0: lot.x0 - 18, x1: lot.x1 + 18, z0: lot.z0 - 16, z1: street.z1 + 16 };
  const frontDoor = openings[frontEdge.opening];
  const path = { x: frontDoor.x, z0: z0 + D, z1: lot.z1 };
  const drive = { x: (frontDoor.x > 0 ? x0 + 2.5 : x0 + W - 2.5), z0: z0 + D + 1, z1: street.z0 };
  const cellarOp = openings[cellarEdge.opening];
  const cellar = { op: cellarOp.i, x: cellarOp.x + cellarOp.nx * 1.0, z: cellarOp.z + cellarOp.nz * 1.0, nx: cellarOp.nx, nz: cellarOp.nz,
    outside: { x: cellarOp.x + cellarOp.nx * 2.6, z: cellarOp.z + cellarOp.nz * 2.6 }, inside: { x: cellarOp.x - cellarOp.nx * 0.9, z: cellarOp.z - cellarOp.nz * 0.9 } };
  const keepOut = [ // yard spots that must stay clear (cellar bulkhead, outside ladder)
    { x: cellar.x, z: cellar.z, r: 2.6 }, ...climbs.map(c => ({ x: c.bottom.x, z: c.bottom.z, r: 2.2 })),
  ];

  const trees = [];
  const freeOfHouse = (x, z, m) => x < x0 - m || x > x0 + W + m || z < z0 - m || z > z0 + D + m;
  for (let t = 0; trees.length < 70 && t < 600; t++) {
    const x = range(world.x0 + 2, world.x1 - 2), z = range(world.z0 + 2, street.z0 - 3);
    const inLot = x > lot.x0 - 1 && x < lot.x1 + 1 && z > lot.z0 - 1 && z < lot.z1 + 1;
    if (inLot && (R() < 0.85 || !freeOfHouse(x, z, 4))) continue;
    if (Math.abs(x - path.x) < 2.5 && z > z0 + D) continue;
    if (Math.abs(x - drive.x) < 3 && z > z0 + D) continue;
    if (trees.some(o => (o.x - x) ** 2 + (o.z - z) ** 2 < 9)) continue;
    if (keepOut.some(k => (k.x - x) ** 2 + (k.z - z) ** 2 < (k.r + 1.5) ** 2)) continue;
    trees.push({ x, z, s: range(0.8, 1.4), kind: R() < 0.35 ? 'pine' : 'oak' });
  }
  for (let t = 0; t < 14; t++) {
    trees.push({ x: range(world.x0 + 2, world.x1 - 2), z: range(street.z1 + 4, world.z1 - 2), s: range(0.8, 1.3), kind: R() < 0.5 ? 'pine' : 'oak' });
  }
  const bushes = [];
  for (const e of ext1) if (e.side === 'S' || R() < 0.4) {
    if (e.hole && e.hole.type === 'door') continue;
    const n = e.side === 'S' ? 1 : e.side === 'N' ? -1 : 0, m = e.side === 'E' ? 1 : e.side === 'W' ? -1 : 0;
    const b = { x: e.x + m * 0.9 + (e.axis === 'x' ? range(-2, 2) : 0), z: e.z + n * 0.9 + (e.axis === 'z' ? range(-2, 2) : 0), s: range(0.6, 1.0) };
    if (keepOut.some(k => (k.x - b.x) ** 2 + (k.z - b.z) ** 2 < k.r * k.r)) continue;
    bushes.push(b);
  }
  const neighbors = [];
  for (let i = -2; i <= 2; i++) neighbors.push({ x: i * 22 + range(-3, 3), z: street.z1 + 18 + range(0, 6), w: range(10, 15), d: range(8, 11), h: range(5, 8), lit: R() < 0.4 });
  neighbors.push({ x: lot.x0 - 16, z: range(-6, 6), w: range(9, 12), d: range(9, 12), h: range(5, 8), lit: R() < 0.4 });
  neighbors.push({ x: lot.x1 + 16, z: range(-6, 6), w: range(9, 12), d: range(9, 12), h: range(5, 8), lit: R() < 0.4 });
  const lamps = [];
  for (let x = world.x0 + 10; x < world.x1 - 6; x += 18) lamps.push({ x, z: street.z0 - 1.2 });
  const flicker = Math.floor(R() * lamps.length);
  const car = { x: drive.x, z: lot.z1 - 4, rot: 0, color: pick([0x3a1f1f, 0x1f2a3a, 0x2a2a2a, 0x3a3a30]) };
  const mailbox = { x: path.x + 2.2, z: lot.z1 + 1 };

  // ---- colliders (2D boxes on the floor plan, tagged with their level) -----------------------
  const colliders = [];
  for (const w of walls) if (w.full) colliders.push({ l: w.l, x0: w.x - w.sx / 2, x1: w.x + w.sx / 2, z0: w.z - w.sz / 2, z1: w.z + w.sz / 2 });
  for (const f of furniture) if (f.h > 0.3) colliders.push({ l: f.l, x0: f.x - f.w / 2, x1: f.x + f.w / 2, z0: f.z - f.d / 2, z1: f.z + f.d / 2 });
  for (const L of ladders) colliders.push({ l: L.l + 1, ...L.hole }); // don't walk into the hole upstairs
  // outside, the whole house footprint blocks the yard (its ground-floor walls do that already)
  for (const t of trees) colliders.push({ l: 1, x0: t.x - 0.3 * t.s, x1: t.x + 0.3 * t.s, z0: t.z - 0.3 * t.s, z1: t.z + 0.3 * t.s });
  colliders.push({ l: 1, x0: car.x - 1.0, x1: car.x + 1.0, z0: car.z - 2.2, z1: car.z + 2.2 });
  for (const n of neighbors) colliders.push({ l: 1, x0: n.x - n.w / 2, x1: n.x + n.w / 2, z0: n.z - n.d / 2, z1: n.z + n.d / 2 });
  { // cellar bulkhead
    const hw = cellarOp.axis === 'x' ? 0.8 : 1.0, hd = cellarOp.axis === 'x' ? 1.0 : 0.8;
    const cx = cellarOp.x + cellarOp.nx * 1.15, cz = cellarOp.z + cellarOp.nz * 1.15;
    colliders.push({ l: 1, x0: cx - hw, x1: cx + hw, z0: cz - hd, z1: cz + hd });
  }

  const spawn = {
    intruder: { x: path.x + (R() < 0.5 ? -8 : 8), z: (street.z0 + street.z1) / 2, ry: 0, l: 1 },
    defender: { x: cells[frontCell].x, z: cells[frontCell].z, ry: Math.PI, l: 1 },
  };

  return {
    seed, cols, rows, levels, W, D, x0, z0, cells, edges, openings, walls, furniture, goal, fuse, ladders, climbs, cellar, caseZone, hatches,
    lot, street, world, path, drive, trees, bushes, neighbors, lamps, flicker, car, mailbox,
    colliders, spawn, frontCell, goalCell: goalCell.id, perLevel,
  };
}

// which room (cell id) a point is in on a level, or -1 if outside the house
export function roomAt(h, l, x, z) {
  const c = Math.floor((x - h.x0) / CELL), r = Math.floor((z - h.z0) / CELL);
  if (c < 0 || r < 0 || c >= h.cols || r >= h.rows || l < 0 || l >= h.levels) return -1;
  return l * h.perLevel + r * h.cols + c;
}
export function insideHouse(h, x, z, m = 0.25) {
  return x > h.x0 + m && x < h.x0 + h.W - m && z > h.z0 + m && z < h.z0 + h.D - m;
}
// height of the floor under a point (the lawn is at 0)
export function groundY(h, l, x, z) {
  if (l === 1 && !insideHouse(h, x, z, -0.05)) return 0;
  return floorY(l);
}

// collider box for an opening (blocks the hole while it cannot be walked through)
// collider for a smashed floor spot (so you do not walk into the hole by accident)
export function hatchBox(h) {
  const r = h.s / 2;
  return { l: h.l, x0: h.x - r, x1: h.x + r, z0: h.z - r, z1: h.z + r };
}
export function openingBox(o) {
  const hw = o.w / 2, t = WALL_T * 0.75;
  const b = o.axis === 'x' ? { x0: o.x - hw, x1: o.x + hw, z0: o.z - t, z1: o.z + t } : { x0: o.x - t, x1: o.x + t, z0: o.z - hw, z1: o.z + hw };
  b.l = o.l;
  return b;
}
export function passable(o, s) {
  if (s.reinf) return false;
  return s.state === 'open' || s.state === 'broken';
}
// can you simply walk through this opening when it is passable? (the rest need climbing)
export function walkable(o) {
  return (o.type === 'door' && !o.cellar) || (o.type === 'window' && o.l === 1);
}
