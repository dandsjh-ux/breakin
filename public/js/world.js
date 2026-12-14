// Builds the night-time neighbourhood and the house (from shared/house.js data) in three.js,
// and keeps the moving parts (doors, windows, barricades, traps, power, rain) in sync.
import * as THREE from 'three';
import { CELL, WALL_T, DOOR_H, LEVEL_H, FOUND, floorY } from '../shared/house.js';

function mulberry(a) { return () => { a |= 0; a = (a + 0x6D2B79F5) | 0; let t = Math.imul(a ^ (a >>> 15), 1 | a); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; }
// rectangle minus a hole -> up to 4 rectangles
function rectMinus(r, hole) {
  if (!hole || hole.x1 <= r.x0 || hole.x0 >= r.x1 || hole.z1 <= r.z0 || hole.z0 >= r.z1) return [r];
  const hx0 = Math.max(r.x0, hole.x0), hx1 = Math.min(r.x1, hole.x1), hz0 = Math.max(r.z0, hole.z0), hz1 = Math.min(r.z1, hole.z1);
  return [{ x0: r.x0, x1: r.x1, z0: r.z0, z1: hz0 }, { x0: r.x0, x1: r.x1, z0: hz1, z1: r.z1 }, { x0: r.x0, x1: hx0, z0: hz0, z1: hz1 }, { x0: hx1, x1: r.x1, z0: hz0, z1: hz1 }]
    .filter(q => q.x1 - q.x0 > 0.01 && q.z1 - q.z0 > 0.01);
}
// the dug-out stairwell outside the cellar door
function cellarPit(H) {
  const o = H.openings[H.cellar.op], w = 1.5, d = 2.2;
  const cx = o.x + o.nx * (d / 2 + WALL_T / 2), cz = o.z + o.nz * (d / 2 + WALL_T / 2);
  const sx = o.axis === 'x' ? w : d, sz = o.axis === 'x' ? d : w;
  return { o, w, d, cx, cz, sx, sz, x0: cx - sx / 2, x1: cx + sx / 2, z0: cz - sz / 2, z1: cz + sz / 2 };
}
// merge geometries that share the same attributes into one (non-indexed) geometry
function mergeGeos(list) {
  list = list.map(g => g.index ? g.toNonIndexed() : g);
  const names = Object.keys(list[0].attributes).filter(n => list.every(g => g.attributes[n]));
  const out = new THREE.BufferGeometry();
  for (const n of names) {
    const size = list[0].attributes[n].itemSize;
    const total = list.reduce((a, g) => a + g.attributes[n].count, 0);
    const arr = new Float32Array(total * size); let o = 0;
    for (const g of list) { arr.set(g.attributes[n].array, o); o += g.attributes[n].array.length; }
    out.setAttribute(n, new THREE.BufferAttribute(arr, size));
  }
  for (const g of list) g.dispose();
  out.computeBoundingSphere();
  return out;
}

// ---- procedural canvas textures ---------------------------------------------------------
function canvasTex(w, h, draw, rep = [1, 1]) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]);
  t.colorSpace = THREE.SRGBColorSpace; t.anisotropy = 4;
  return t;
}
const speckle = (g, w, h, n, cols, size = 2) => { for (let i = 0; i < n; i++) { g.fillStyle = cols[Math.floor(Math.random() * cols.length)]; g.fillRect(Math.random() * w, Math.random() * h, size, size); } };
function makeTextures() {
  return {
    grass: canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#1c2a17'; g.fillRect(0, 0, w, h); speckle(g, w, h, 5000, ['#253a1e', '#16220f', '#2c4223', '#1a2614'], 2); }, [60, 60]),
    wood: canvasTex(256, 256, (g, w, h) => {
      for (let i = 0; i < 8; i++) { const v = 90 + Math.random() * 30; g.fillStyle = `rgb(${v},${v * 0.65},${v * 0.4})`; g.fillRect(0, i * 32, w, 32); g.fillStyle = 'rgba(0,0,0,.35)'; g.fillRect(0, i * 32, w, 2); g.fillRect(((i * 97) % 200) + 20, i * 32, 2, 32); }
      speckle(g, w, h, 1500, ['rgba(0,0,0,.08)', 'rgba(255,220,180,.05)'], 3);
    }, [2, 2]),
    tile: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#b8b4aa'; g.fillRect(0, 0, w, h); g.fillStyle = '#d6d2c8'; g.fillRect(2, 2, 60, 60); g.fillRect(66, 66, 60, 60); g.fillStyle = '#9e9a90'; g.fillRect(66, 2, 60, 60); g.fillRect(2, 66, 60, 60); }, [6, 6]),
    carpet: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#5b4a5e'; g.fillRect(0, 0, w, h); speckle(g, w, h, 3000, ['#665468', '#4e3f51', '#57465a'], 2); }, [4, 4]),
    siding: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#5c6670'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) { g.fillStyle = '#48525c'; g.fillRect(0, y + 13, w, 3); g.fillStyle = '#66707a'; g.fillRect(0, y, w, 2); } }, [1, 1]),
    shingle: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#2a2624'; g.fillRect(0, 0, w, h); for (let y = 0; y < h; y += 16) for (let x = (y / 16) % 2 * 16; x < w; x += 32) { g.fillStyle = `rgb(${40 + Math.random() * 15},${36 + Math.random() * 10},${34})`; g.fillRect(x, y, 30, 14); } }, [8, 4]),
    asphalt: canvasTex(256, 256, (g, w, h) => { g.fillStyle = '#1a1b1d'; g.fillRect(0, 0, w, h); speckle(g, w, h, 6000, ['#222326', '#141516', '#2a2b2e'], 2); }, [30, 3]),
    concrete: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#55575a'; g.fillRect(0, 0, w, h); speckle(g, w, h, 2000, ['#5e6063', '#4a4c4f'], 2); g.fillStyle = '#3c3e40'; g.fillRect(0, 0, w, 2); }, [1, 6]),
    wallpaper: canvasTex(128, 128, (g, w, h) => { g.fillStyle = '#c8bca4'; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(120,90,60,.12)'; for (let x = 0; x < w; x += 16) g.fillRect(x, 0, 5, h); }, [1, 1]),
    glow: canvasTex(128, 128, (g, w, h) => { const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,.35)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); }),
    moon: canvasTex(128, 128, (g, w, h) => { const r = g.createRadialGradient(64, 64, 20, 64, 64, 64); r.addColorStop(0, 'rgba(230,235,255,1)'); r.addColorStop(0.45, 'rgba(200,210,255,.95)'); r.addColorStop(0.5, 'rgba(160,180,255,.25)'); r.addColorStop(1, 'rgba(120,140,255,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(150,160,190,.35)'; g.beginPath(); g.arc(54, 56, 8, 0, 7); g.arc(76, 74, 6, 0, 7); g.fill(); }),
  };
}

const lam = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });

export function buildWorld(scene, H, { quality = 'high', role = 'intruder' } = {}) {
  const TX = makeTextures();
  const group = new THREE.Group(); scene.add(group);
  const pickables = [];       // everything the crosshair can hit (incl. occluders)
  const floorMeshes = [];
  const box = (sx, sy, sz, mat, x, y, z, parent = group) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(x, y, z); parent.add(m); return m;
  };

  // ---- sky, fog, light ----
  scene.background = new THREE.Color(0x05070d);
  scene.fog = new THREE.FogExp2(0x070a12, 0.032);
  const hemi = new THREE.HemisphereLight(0x22305a, 0x0a0c0e, 1.1); scene.add(hemi);
  const moon = new THREE.DirectionalLight(0x8fa4d8, 0.55); moon.position.set(-30, 50, -20); scene.add(moon);
  const moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: TX.moon, fog: false, depthWrite: false }));
  moonSprite.scale.set(16, 16, 1); moonSprite.position.set(-90, 75, -120); group.add(moonSprite);
  { // stars
    const n = 700, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, e = 0.15 + Math.random() * 1.3, r = 180; p[i * 3] = Math.cos(a) * Math.cos(e) * r; p[i * 3 + 1] = Math.sin(e) * r; p[i * 3 + 2] = Math.sin(a) * Math.cos(e) * r; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    group.add(new THREE.Points(g, new THREE.PointsMaterial({ color: 0x8890b0, size: 0.6, fog: false, sizeAttenuation: true })));
  }

  // ---- ground, street, paths ----
  const W = H.world;
  { // lawn with a hole where the house (and its basement) stands
    const gm = lam(0xffffff, { map: TX.grass }), B = 120, hx0 = H.x0, hx1 = H.x0 + H.W, hz0 = H.z0, hz1 = H.z0 + H.D;
    const X0 = W.x0 - B, X1 = W.x1 + B, Z0 = W.z0 - B, Z1 = W.z1 + B;
    const pit = cellarPit(H);
    const rects = rectMinus({ x0: X0, x1: X1, z0: Z0, z1: Z1 }, { x0: hx0, x1: hx1, z0: hz0, z1: hz1 }).flatMap(r => rectMinus(r, pit));
    const pieces = rects.map(({ x0: a, x1: b, z0: c, z1: d }) => {
      const g = new THREE.PlaneGeometry(b - a, d - c); scaleUV(g, (b - a) / (W.x1 - W.x0 + 200), (d - c) / (W.z1 - W.z0 + 200));
      g.rotateX(-Math.PI / 2); g.translate((a + b) / 2, 0, (c + d) / 2); return g;
    });
    const ground = new THREE.Mesh(mergeGeos(pieces), gm); group.add(ground);
    ground.userData = { type: 'floor' }; pickables.push(ground); floorMeshes.push(ground);
  }
  const flat = (w, d, mat, x, z, y = 0.01) => { const m = new THREE.Mesh(new THREE.PlaneGeometry(w, d), mat); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); group.add(m); m.userData = { type: 'floor' }; pickables.push(m); floorMeshes.push(m); return m; };
  const sw = W.x1 - W.x0 + 120;
  flat(sw, H.street.z1 - H.street.z0, lam(0xffffff, { map: TX.asphalt }), (W.x0 + W.x1) / 2, (H.street.z0 + H.street.z1) / 2, 0.02);
  { // centre line dashes
    const dashMat = lam(0x8a7a30);
    for (let x = W.x0 - 50; x < W.x1 + 50; x += 6) flat(2.5, 0.15, dashMat, x, (H.street.z0 + H.street.z1) / 2, 0.03);
  }
  const conc = lam(0xffffff, { map: TX.concrete });
  flat(sw, 2.4, conc, (W.x0 + W.x1) / 2, H.street.z0 - 1.6, 0.03);
  flat(sw, 2.4, conc, (W.x0 + W.x1) / 2, H.street.z1 + 1.6, 0.03);
  flat(1.6, H.path.z1 - H.path.z0 + 2.6, lam(0x4a4644), H.path.x, (H.path.z0 + H.path.z1) / 2 + 1.3, 0.025);
  flat(3.6, H.drive.z1 - H.drive.z0, lam(0x3a3b3d), H.drive.x, (H.drive.z0 + H.drive.z1) / 2, 0.025);

  // ---- fence around the lot (gap at path + driveway) ----
  {
    const L = H.lot, picket = new THREE.BoxGeometry(0.09, 1.0, 0.04);
    const pos = [];
    const gaps = [[H.path.x - 0.9, H.path.x + 0.9], [H.drive.x - 1.9, H.drive.x + 1.9]];
    const run = (ax, az, bx, bz, front) => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.floor(len / 0.16);
      for (let i = 0; i <= n; i++) {
        const x = ax + (bx - ax) * i / n, z = az + (bz - az) * i / n;
        if (front && gaps.some(([g0, g1]) => x > g0 && x < g1)) continue;
        pos.push([x, z, ax === bx]);
      }
    };
    run(L.x0, L.z0, L.x1, L.z0); run(L.x0, L.z1, L.x1, L.z1, true); run(L.x0, L.z0, L.x0, L.z1); run(L.x1, L.z0, L.x1, L.z1);
    const im = new THREE.InstancedMesh(picket, lam(0x6d6a64), pos.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), yq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    pos.forEach(([x, z, side], i) => { m4.compose(new THREE.Vector3(x, 0.5, z), side ? yq : q, new THREE.Vector3(1, 1, 1)); im.setMatrixAt(i, m4); });
    group.add(im);
    // rails
    const railMat = lam(0x5a5752);
    for (const y of [0.3, 0.75]) {
      box(L.x1 - L.x0, 0.06, 0.05, railMat, (L.x0 + L.x1) / 2, y, L.z0 - 0.04);
      box(0.05, 0.06, L.z1 - L.z0, railMat, L.x0 - 0.04, y, (L.z0 + L.z1) / 2);
      box(0.05, 0.06, L.z1 - L.z0, railMat, L.x1 + 0.04, y, (L.z0 + L.z1) / 2);
    }
  }
  // setup boundary glow (only the intruder sees it, only during setup)
  const boundary = new THREE.Group(); group.add(boundary);
  {
    const L = H.caseZone, m = new THREE.MeshBasicMaterial({ color: 0xff3030, transparent: true, opacity: 0.4, fog: false });
    const seg = (w, d, x, z) => {
      const s = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, d), m); s.position.set(x, 0.06, z); boundary.add(s);
      const t = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d), m); t.position.set(x, 1.0, z); boundary.add(t);
    };
    for (const [x, z] of [[L.x0, L.z0], [L.x1, L.z0], [L.x0, L.z1], [L.x1, L.z1]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.1, 0.1), m); p.position.set(x, 0.55, z); boundary.add(p); }
    seg(L.x1 - L.x0, 0.06, (L.x0 + L.x1) / 2, L.z0); seg(L.x1 - L.x0, 0.06, (L.x0 + L.x1) / 2, L.z1);
    seg(0.06, L.z1 - L.z0, L.x0, (L.z0 + L.z1) / 2); seg(0.06, L.z1 - L.z0, L.x1, (L.z0 + L.z1) / 2);
    boundary.visible = false;
  }

  // ---- trees + bushes (instanced) ----
  {
    const trunkG = new THREE.CylinderGeometry(0.15, 0.25, 3, 6), pineG = new THREE.ConeGeometry(1.6, 5, 7), oakG = new THREE.IcosahedronGeometry(2.2, 0);
    const pines = H.trees.filter(t => t.kind === 'pine'), oaks = H.trees.filter(t => t.kind !== 'pine');
    const trunks = new THREE.InstancedMesh(trunkG, lam(0x2a1f17), H.trees.length);
    const pineM = new THREE.InstancedMesh(pineG, lam(0x14261a), pines.length);
    const oakM = new THREE.InstancedMesh(oakG, lam(0x1b2a16, { flatShading: true }), oaks.length);
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3();
    H.trees.forEach((t, i) => { m4.compose(v.set(t.x, 1.5 * t.s, t.z), q, s.set(t.s, t.s, t.s)); trunks.setMatrixAt(i, m4); });
    pines.forEach((t, i) => { m4.compose(v.set(t.x, (3 + 2.5) * t.s, t.z), q, s.set(t.s, t.s, t.s)); pineM.setMatrixAt(i, m4); });
    oaks.forEach((t, i) => { q.setFromAxisAngle(v.set(0, 1, 0), t.x * 3.1); m4.compose(v.set(t.x, 4 * t.s, t.z), q, s.set(t.s, t.s * 0.85, t.s)); oakM.setMatrixAt(i, m4); });
    group.add(trunks, pineM, oakM);
    const bushG = new THREE.IcosahedronGeometry(0.7, 0);
    const bushes = new THREE.InstancedMesh(bushG, lam(0x1a2c18, { flatShading: true }), H.bushes.length);
    H.bushes.forEach((b, i) => { m4.compose(v.set(b.x, 0.45 * b.s, b.z), q.identity(), s.set(b.s, b.s * 0.8, b.s)); bushes.setMatrixAt(i, m4); });
    group.add(bushes);
  }

  // ---- neighbours (dark silhouettes, a few lit windows) ----
  for (const n of H.neighbors) {
    const b = box(n.w, n.h, n.d, lam(0x22252b), n.x, n.h / 2, n.z);
    const roof = new THREE.Mesh(new THREE.ConeGeometry(Math.max(n.w, n.d) * 0.75, 3, 4), lam(0x191a1e));
    roof.position.set(n.x, n.h + 1.5, n.z); roof.rotation.y = Math.PI / 4; group.add(roof);
    const winMat = new THREE.MeshBasicMaterial({ color: n.lit ? 0xffb85a : 0x0d1018 });
    const facing = n.z > H.street.z1 ? -1 : 0;
    for (let i = 0; i < 3; i++) {
      const w = new THREE.Mesh(new THREE.PlaneGeometry(1.1, 1.3), (i === 1 && n.lit) ? winMat : new THREE.MeshBasicMaterial({ color: 0x0d1018 }));
      if (facing) { w.position.set(n.x - n.w / 3 + i * n.w / 3, 2.2, n.z - n.d / 2 - 0.02); w.rotation.y = Math.PI; }
      else { const sx = n.x < 0 ? 1 : -1; w.position.set(n.x + sx * (n.w / 2 + 0.02), 2.2, n.z - n.d / 3 + i * n.d / 3); w.rotation.y = sx * Math.PI / 2; }
      group.add(w);
    }
  }

  // ---- street lamps (no real lights: emissive bulb + light pool on the ground) ----
  const lampBulbs = [];
  for (const [i, l] of H.lamps.entries()) {
    box(0.15, 5.2, 0.15, lam(0x222428), l.x, 2.6, l.z);
    box(0.1, 0.1, 1.3, lam(0x222428), l.x, 5.15, l.z + 0.6);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.18, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffc070 }));
    bulb.position.set(l.x, 5.0, l.z + 1.2); group.add(bulb);
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(11, 11), new THREE.MeshBasicMaterial({ map: TX.glow, color: 0xffa040, transparent: true, opacity: 0.35, blending: THREE.AdditiveBlending, depthWrite: false }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(l.x, 0.05, l.z + 1.2); group.add(pool);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: TX.glow, color: 0xffb060, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.scale.set(3, 3, 1); halo.position.copy(bulb.position); group.add(halo);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(2.6, 5, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xffa040, transparent: true, opacity: 0.045, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    cone.position.set(l.x, 2.5, l.z + 1.2); group.add(cone);
    lampBulbs.push({ bulb, pool, halo, cone, flicker: i === H.flicker });
  }

  // ---- car + mailbox ----
  {
    const c = H.car, g = new THREE.Group(); g.position.set(c.x, 0, c.z); group.add(g);
    box(1.8, 0.7, 4.2, lam(c.color), 0, 0.65, 0, g);
    box(1.6, 0.6, 2.2, lam(c.color), 0, 1.25, -0.2, g);
    box(1.62, 0.45, 2.0, lam(0x0a0d12), 0, 1.27, -0.2, g);
    for (const [x, z] of [[-0.85, 1.3], [0.85, 1.3], [-0.85, -1.3], [0.85, -1.3]]) { const w = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.25, 12), lam(0x0c0c0c)); w.rotation.z = Math.PI / 2; w.position.set(x, 0.35, z); g.add(w); }
    box(0.12, 1.1, 0.12, lam(0x3a2a1a), H.mailbox.x, 0.55, H.mailbox.z);
    box(0.3, 0.3, 0.55, lam(0x20242c), H.mailbox.x, 1.2, H.mailbox.z);
  }

  // ---- the house ----
  const house = new THREE.Group(); group.add(house);
  // static geometry is merged into a handful of meshes (one per material) to keep draw calls low
  const buckets = {};
  const bucket = (key) => buckets[key] || (buckets[key] = []);
  const addBox = (key, sx, sy, sz, x, y, z, uvs = 1) => {
    const g = new THREE.BoxGeometry(sx, sy, sz);
    if (uvs !== 1) scaleUV(g, Math.max(sx, sz) / uvs, sy / uvs);
    g.translate(x, y, z); bucket(key).push(g);
  };
  // bake a temporary group's meshes (with their transforms) into a bucket
  const bake = (obj, key) => {
    obj.updateMatrixWorld(true);
    obj.traverse(m => { if (m.isMesh && !m.isInstancedMesh) { const g = m.geometry.clone(); g.applyMatrix4(m.matrixWorld); bucket(key).push(g); } });
  };
  const addRect = (key, x0, x1, z0, z1, y, down = false, rep = 3) => { // horizontal quad
    if (x1 - x0 < 0.01 || z1 - z0 < 0.01) return;
    const g = new THREE.PlaneGeometry(x1 - x0, z1 - z0);
    scaleUV(g, (x1 - x0) / rep, (z1 - z0) / rep);
    g.rotateX(down ? Math.PI / 2 : -Math.PI / 2); g.translate((x0 + x1) / 2, y, (z0 + z1) / 2); bucket(key).push(g);
  };
  // walls
  for (const w of H.walls) {
    const h = w.y1 - w.y0, y = (w.y0 + w.y1) / 2;
    if (w.ext) {
      const e = H.edges[w.edge];
      const out = e.side === 'N' ? [0, -1] : e.side === 'S' ? [0, 1] : e.side === 'W' ? [-1, 0] : [1, 0];
      const half = WALL_T / 2, ax = e.axis === 'x';
      const sxH = ax ? w.sx : half, szH = ax ? half : w.sz;
      addBox(w.l === 0 ? 'found' : 'siding', sxH, h, szH, w.x + out[0] * half / 2, y, w.z + out[1] * half / 2, w.l === 0 ? 2 : 3);
      addBox(w.l === 0 ? 'bsmt' : 'inner', sxH, h, szH, w.x - out[0] * half / 2, y, w.z - out[1] * half / 2, 2);
    } else addBox(w.l === 0 ? 'bsmt' : 'int', w.sx, h, w.sz, w.x, y, w.z);
  }
  // floors and ceilings, with holes where the ladders go through
  const subtract = rectMinus;
  for (const c of H.cells) {
    const r = { x0: c.x - CELL / 2, x1: c.x + CELL / 2, z0: c.z - CELL / 2, z1: c.z + CELL / 2 };
    let floorRects = [r], ceilRects = [r];
    for (const L of H.ladders) {
      if (L.l + 1 === c.l) floorRects = floorRects.flatMap(q => subtract(q, L.hole));
      if (L.l === c.l) ceilRects = ceilRects.flatMap(q => subtract(q, L.hole));
    }
    for (const h of H.hatches) { // weak floor spots are drawn separately so they can break
      const b = { x0: h.x - h.s / 2, x1: h.x + h.s / 2, z0: h.z - h.s / 2, z1: h.z + h.s / 2 };
      if (h.l === c.l) floorRects = floorRects.flatMap(q => subtract(q, b));
      if (h.l - 1 === c.l) ceilRects = ceilRects.flatMap(q => subtract(q, b));
    }
    const fy = floorY(c.l);
    for (const q of floorRects) addRect('floor_' + c.floor, q.x0, q.x1, q.z0, q.z1, fy + 0.02, false, c.floor === 'tile' ? 1 : c.floor === 'wood' ? 3 : 1.5);
    if (c.l < H.levels - 1) for (const q of ceilRects) addRect(c.l === 0 ? 'ceil0' : 'ceil', q.x0, q.x1, q.z0, q.z1, fy + LEVEL_H - 0.01, true);
  }
  const topY = floorY(H.levels - 1) + LEVEL_H;
  addRect('ceil', H.x0, H.x0 + H.W, H.z0, H.z0 + H.D, topY - 0.01, true);
  // ladder holes get a painted rim upstairs
  for (const L of H.ladders) {
    const y = floorY(L.l + 1) + 0.03, h = L.hole, t = 0.08;
    addBox('rim', h.x1 - h.x0 + t * 2, 0.04, t, (h.x0 + h.x1) / 2, y, h.z0 - t / 2);
    addBox('rim', h.x1 - h.x0 + t * 2, 0.04, t, (h.x0 + h.x1) / 2, y, h.z1 + t / 2);
    addBox('rim', t, 0.04, h.z1 - h.z0, h.x0 - t / 2, y, (h.z0 + h.z1) / 2);
    addBox('rim', t, 0.04, h.z1 - h.z0, h.x1 + t / 2, y, (h.z0 + h.z1) / 2);
  }
  // steps up to the ground-floor doors
  for (const o of H.openings) if (o.l === 1 && o.ext && o.type === 'door') {
    addBox('step', o.axis === 'x' ? 1.8 : 1.2, FOUND, o.axis === 'x' ? 1.2 : 1.8, o.x + o.nx * 0.7, FOUND / 2, o.z + o.nz * 0.7);
    addBox('step', o.axis === 'x' ? 1.8 : 0.5, FOUND / 2, o.axis === 'x' ? 0.5 : 1.8, o.x + o.nx * 1.5, FOUND / 4, o.z + o.nz * 1.5);
  }
  // cellar: a concrete stairwell dug down beside the basement wall
  {
    const { o, w, d, cx, cz, sx, sz } = cellarPit(H);
    const y0 = floorY(0), y1 = 0;
    // walls of the pit (inner faces only matter)
    if (o.axis === 'x') { addBox('found', 0.15, y1 - y0, sz, cx - sx / 2, (y0 + y1) / 2, cz); addBox('found', 0.15, y1 - y0, sz, cx + sx / 2, (y0 + y1) / 2, cz); addBox('found', sx, y1 - y0, 0.15, cx, (y0 + y1) / 2, cz + o.nz * sz / 2); }
    else { addBox('found', sx, y1 - y0, 0.15, cx, (y0 + y1) / 2, cz - sz / 2); addBox('found', sx, y1 - y0, 0.15, cx, (y0 + y1) / 2, cz + sz / 2); addBox('found', 0.15, y1 - y0, sz, cx + o.nx * sx / 2, (y0 + y1) / 2, cz); }
    for (let i = 0; i < 7; i++) { // steps rising away from the door
      const f = (i + 0.5) / 7, px = o.x + o.nx * (0.4 + f * 1.7), pz = o.z + o.nz * (0.4 + f * 1.7), h = (i + 1) * ((y1 - y0) / 7);
      addBox('found', o.axis === 'x' ? w - 0.1 : 0.26, h, o.axis === 'x' ? 0.26 : w - 0.1, px, y0 + h / 2, pz);
    }
    addRect('found', cx - sx / 2, cx + sx / 2, cz - sz / 2, cz + sz / 2, y0 + 0.01, false);
    // low concrete rim around the stairwell (open side faces the house)
    const t = 0.15, rh = 0.3;
    if (o.axis === 'x') {
      addBox('found', t, rh, sz, cx - sx / 2 - t / 2, rh / 2, cz); addBox('found', t, rh, sz, cx + sx / 2 + t / 2, rh / 2, cz);
      addBox('found', sx + 2 * t, rh, t, cx, rh / 2, cz + o.nz * (sz / 2 + t / 2));
    } else {
      addBox('found', sx, rh, t, cx, rh / 2, cz - sz / 2 - t / 2); addBox('found', sx, rh, t, cx, rh / 2, cz + sz / 2 + t / 2);
      addBox('found', t, rh, sz + 2 * t, cx + o.nx * (sx / 2 + t / 2), rh / 2, cz);
    }
  }
  // roof
  house.add(makeRoof(H, topY, lam(0xffffff, { map: TX.shingle, side: THREE.DoubleSide })));
  // interior ladders
  const woodLadder = lam(0x7a5a36);
  for (const L of H.ladders) {
    const y0 = floorY(L.l), y1 = floorY(L.l + 1) + 1.0, len = y1 - y0;
    const g = new THREE.Group(); g.position.set(L.x, y0, L.z); g.rotation.y = Math.atan2(L.dx, L.dz);
    for (const s of [-0.24, 0.24]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.06, len, 0.06), woodLadder); r.position.set(s, len / 2, 0); g.add(r); }
    for (let y = 0.3; y < len - 0.1; y += 0.3) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.04, 0.05), woodLadder); r.position.set(0, y, 0); g.add(r); }
    bake(g, 'ladder');
  }
  // outside climbs: ladders and vine trellises up to upper windows
  for (const C of H.climbs) {
    const o = H.openings[C.op], topY2 = floorY(C.l) + 0.85;
    const g = new THREE.Group();
    if (C.kind === 'ladder') {
      const foot = new THREE.Vector3(C.foot.x, 0, C.foot.z), top = new THREE.Vector3(o.x + o.nx * 0.25, topY2 + 0.5, o.z + o.nz * 0.25);
      const len = foot.distanceTo(top), mid = foot.clone().add(top).multiplyScalar(0.5);
      g.position.copy(mid); g.lookAt(top); // local +z runs up the ladder
      const al = lam(0x9aa0a6);
      const sideX = o.axis === 'x' ? 1 : 0;
      for (const s of [-0.25, 0.25]) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.06, 0.06, len), al); r.position.set(s, 0, 0); g.add(r); }
      for (let t = -len / 2 + 0.3; t < len / 2; t += 0.3) { const r = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.035, 0.035), al); r.position.set(0, 0, t); g.add(r); }
      bake(g, 'alu');
    } else {
      // trellis + leafy vines
      const along = o.axis === 'x' ? [1, 0] : [0, 1], w = 1.6, h = topY2 + 0.3;
      const bx = o.x + o.nx * 0.14, bz = o.z + o.nz * 0.14;
      const tm = lam(0x5a4632);
      for (let k = -2; k <= 2; k++) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.04, h, 0.04), tm); s.position.set(bx + along[0] * k * w / 4, h / 2, bz + along[1] * k * w / 4); g.add(s); }
      for (let y = 0.4; y < h; y += 0.45) { const s = new THREE.Mesh(new THREE.BoxGeometry(o.axis === 'x' ? w : 0.04, 0.04, o.axis === 'x' ? 0.04 : w), tm); s.position.set(bx, y, bz); g.add(s); }
      const leafG = new THREE.IcosahedronGeometry(0.22, 0), n = 70;
      const leaves = new THREE.InstancedMesh(leafG, lam(0x23401f, { flatShading: true }), n);
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3();
      const R = mulberry(C.op * 977 + 13);
      for (let i = 0; i < n; i++) {
        const a = (R() - 0.5) * w * 1.1, y = R() * h, s = 0.6 + R() * 0.9;
        q.setFromAxisAngle(v.set(R(), R(), R()).normalize(), R() * 6);
        m4.compose(v.set(bx + along[0] * a + o.nx * 0.08, y, bz + along[1] * a + o.nz * 0.08), q, sc.set(s, s * 0.7, s)); leaves.setMatrixAt(i, m4);
      }
      bake(g, 'trellis');
      house.add(leaves);
    }
  }
  // weak floor spots: one instanced patch of worn boards each (visible from above and below)
  const hatchMesh = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), lam(0x9a7a56, { map: TX.wood }), Math.max(1, H.hatches.length));
  {
    const m4 = new THREE.Matrix4();
    H.hatches.forEach((h, i) => { const fy = floorY(h.l); m4.makeScale(h.s, 0.06, h.s); m4.setPosition(h.x, fy - 0.005, h.z); hatchMesh.setMatrixAt(i, m4); });
    hatchMesh.count = H.hatches.length;
    hatchMesh.userData = { type: 'hatch' }; house.add(hatchMesh); pickables.push(hatchMesh);
  }
  const brokenHatch = new THREE.Group(); house.add(brokenHatch);

  // porch light by the front door
  const front = H.openings.find(o => o.front);
  const porchBulb = new THREE.Mesh(new THREE.SphereGeometry(0.1, 8, 6), new THREE.MeshBasicMaterial({ color: 0xffd090 }));
  porchBulb.position.set(front.x + (front.axis === 'x' ? 0.9 : 0) + front.nx * 0.2, FOUND + 2.45, front.z + (front.axis === 'z' ? 0.9 : 0) + front.nz * 0.2); house.add(porchBulb);
  const porch = new THREE.PointLight(0xffb060, 6, 9, 1.6); porch.position.copy(porchBulb.position).add(new THREE.Vector3(front.nx * 0.4, -0.2, front.nz * 0.4)); house.add(porch);

  // furniture: built per piece, then baked into one vertex-coloured mesh
  {
    const tmp = new THREE.Group();
    for (const f of H.furniture) { const g = makeFurniture(f); g.position.y = floorY(f.l); tmp.add(g); }
    tmp.updateMatrixWorld(true);
    tmp.traverse(m => {
      if (!m.isMesh) return;
      let g = m.geometry.index ? m.geometry.toNonIndexed() : m.geometry.clone();
      g.applyMatrix4(m.matrixWorld);
      g.deleteAttribute('uv');
      const c = m.material.color, n = g.attributes.position.count, col = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) { col[i * 3] = c.r; col[i * 3 + 1] = c.g; col[i * 3 + 2] = c.b; }
      g.setAttribute('color', new THREE.BufferAttribute(col, 3));
      bucket('furn').push(g);
    });
  }
  const MATS = {
    siding: lam(0xffffff, { map: TX.siding }), inner: lam(0xffffff, { map: TX.wallpaper }), int: lam(0xb7ab94),
    found: lam(0xffffff, { map: TX.concrete }), bsmt: lam(0x6e6c68), rim: lam(0xc8a040), step: lam(0x4a4846),
    floor_wood: lam(0xffffff, { map: TX.wood }), floor_tile: lam(0xffffff, { map: TX.tile }), floor_carpet: lam(0xffffff, { map: TX.carpet }),
    floor_concrete: lam(0xffffff, { map: TX.concrete }), ladder: lam(0x7a5a36), alu: lam(0x9aa0a6), trellis: lam(0x5a4632), ceil: lam(0x8d877c), ceil0: lam(0x4a4846), furn: lam(0xffffff, { vertexColors: true }),
  };
  for (const key in buckets) {
    const m = new THREE.Mesh(mergeGeos(buckets[key]), MATS[key]);
    const t = key.startsWith('floor') ? 'floor' : ['furn', 'step', 'ladder', 'alu', 'trellis'].includes(key) ? 'solid' : key.startsWith('ceil') ? 'ceiling' : 'wall';
    m.userData = { type: t }; house.add(m); pickables.push(m);
    if (t === 'floor') floorMeshes.push(m);
  }

  // room lights: a pool the size of one floor, moved to whichever floor you are on
  const roomLights = [];
  for (let i = 0; i < H.perLevel; i++) {
    const l = new THREE.PointLight(0xffd29a, quality === 'low' ? 9 : 7, 9.5, 1.5);
    house.add(l); roomLights.push({ l, base: l.intensity });
  }
  const fixtureGeos = [];
  for (const c of H.cells) { const g = new THREE.CylinderGeometry(0.3, 0.2, 0.12, 12).toNonIndexed(); g.deleteAttribute('uv'); g.translate(c.x, floorY(c.l) + LEVEL_H - 0.06, c.z); fixtureGeos.push(g); }
  const fixtureMat = new THREE.MeshBasicMaterial({ color: 0xffe0b0 });
  house.add(new THREE.Mesh(mergeGeos(fixtureGeos), fixtureMat));
  let viewLevel = -1;
  const setViewLevel = (lv) => {
    if (lv === viewLevel) return; viewLevel = lv;
    H.cells.filter(c => c.l === lv).forEach((c, i) => roomLights[i].l.position.set(c.x, floorY(lv) + 2.6, c.z));
  };
  setViewLevel(1);

  // ---- doors + windows ----
  const ops = H.openings.map(o => makeOpening(o, house, pickables));

  // ---- fuse box ----
  const fuse = new THREE.Group();
  if (H.fuse) {
    fuse.position.set(H.fuse.x, H.fuse.y, H.fuse.z);
    fuse.rotation.y = Math.atan2(H.fuse.nx, H.fuse.nz);
    const fb = box(0.5, 0.7, 0.14, lam(0x5a5e62), 0, 0, 0, fuse);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 4), new THREE.MeshBasicMaterial({ color: 0x30ff60 }));
    led.position.set(0.15, 0.25, 0.08); fuse.add(led); fuse.userData.led = led;
    box(0.06, 0.12, 0.04, lam(0x111111), -0.12, 0, 0.09, fuse);
    fb.userData = { type: 'fuse' }; pickables.push(fb);
    house.add(fuse);
  }

  // ---- the valuables ----
  const goal = makeGoal(H.goal, TX); goal.position.set(H.goal.x, H.goal.y, H.goal.z); house.add(goal);
  goal.traverse(o => { if (o.isMesh) { o.userData = { type: 'goal' }; pickables.push(o); } });

  // ---- rain ----
  const rain = makeRain(quality === 'low' ? 700 : 1600);
  scene.add(rain.mesh);

  // ---- traps ----
  const traps = new Map();
  const trapGroup = new THREE.Group(); group.add(trapGroup);

  let power = true;
  const api = {
    group, pickables, floorMeshes, ops, traps, goal, fuse, boundary, hemi, moon, setViewLevel,
    setOp(i, s) { updateOpening(ops[i], H.openings[i], s); },
    // smash a weak floor spot: the patch goes, splintered boards ring the hole, debris lands below
    setHatch(i, broken) {
      if (!broken) return;
      const h = H.hatches[i], m4 = new THREE.Matrix4();
      m4.makeScale(0.001, 0.001, 0.001); m4.setPosition(0, -500, 0); hatchMesh.setMatrixAt(i, m4); hatchMesh.instanceMatrix.needsUpdate = true;
      hatchMesh.computeBoundingSphere();
      const wood = lam(0x6a4a2a), fy = floorY(h.l), r = h.s / 2;
      for (let k = 0; k < 10; k++) { // jagged board ends around the rim
        const side = k % 4, along = (Math.random() - 0.5) * h.s;
        const b = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.05, 0.18 + Math.random() * 0.2), wood);
        const ox = side < 2 ? along : (side === 2 ? -r : r), oz = side < 2 ? (side === 0 ? -r : r) : along;
        b.position.set(h.x + ox, fy - 0.02, h.z + oz); b.rotation.set((Math.random() - 0.5) * 0.8, Math.random() * 3, (Math.random() - 0.5) * 0.8);
        brokenHatch.add(b);
      }
      for (let k = 0; k < 7; k++) { // debris on the floor below
        const d = new THREE.Mesh(new THREE.BoxGeometry(0.5 + Math.random() * 0.4, 0.04, 0.12), wood);
        d.position.set(h.x + (Math.random() - 0.5) * 1.4, floorY(h.l - 1) + 0.04, h.z + (Math.random() - 0.5) * 1.4); d.rotation.y = Math.random() * 3; d.rotation.z = (Math.random() - 0.5) * 0.3;
        brokenHatch.add(d);
      }
    },
    addTrap(t, mine) {
      let m = traps.get(t.id);
      if (m) { trapGroup.remove(m.mesh); pickables.splice(pickables.indexOf(m.hit), 1); }
      const mesh = makeTrap(t, mine);
      mesh.position.set(t.x, t.y || 0, t.z); mesh.rotation.y = t.a || 0;
      trapGroup.add(mesh);
      const hit = mesh.userData.hit; hit.userData = { type: 'trap', id: t.id };
      pickables.push(hit);
      traps.set(t.id, { mesh, hit, trap: t });
    },
    removeTrap(id) { const m = traps.get(id); if (!m) return; trapGroup.remove(m.mesh); pickables.splice(pickables.indexOf(m.hit), 1); traps.delete(id); },
    setPower(on) {
      power = on;
      for (const r of roomLights) r.l.intensity = on ? r.base : 0;
      fixtureMat.color.set(on ? 0xffe0b0 : 0x2a2824);
      porch.intensity = on ? 6 : 0; porchBulb.material.color.set(on ? 0xffd090 : 0x222222);
      for (const o of ops) if (o.glass) o.glassMat.emissive.set(on && o.ext ? 0xa86a1c : 0x000000);
      if (fuse.userData.led) fuse.userData.led.material.color.set(on ? 0x30ff60 : 0xff2020);
    },
    lightningFlash: 0,
    update(dt, t, camPos) {
      goal.rotation.y += dt * 0.8; goal.position.y = H.goal.y + Math.sin(t * 2) * 0.04;
      for (const L of lampBulbs) if (L.flicker) {
        const on = Math.sin(t * 13) + Math.sin(t * 7.3) + Math.sin(t * 2.1) > -1.2;
        L.bulb.visible = L.halo.visible = on; L.pool.material.opacity = on ? 0.35 : 0.05; L.cone.visible = on;
      }
      for (const o of ops) animateOpening(o, dt);
      rain.update(dt, camPos, H);
      if (this.lightningFlash > 0) { this.lightningFlash -= dt; hemi.intensity = 1.1 + (this.lightningFlash > 0 ? 5 * Math.random() : 0); }
      else hemi.intensity = 1.1;
    },
    dispose() {
      scene.remove(group); scene.remove(rain.mesh);
      scene.remove(hemi); scene.remove(moon);
      group.traverse(o => { if (o.geometry) o.geometry.dispose(); });
      for (const k in TX) TX[k].dispose();
    },
  };
  api.setPower(true);
  return api;
}

function scaleUV(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
}

function makeRoof(H, topY, mat) {
  const ov = 0.5, x0 = H.x0 - ov, x1 = H.x0 + H.W + ov, z0 = H.z0 - ov, z1 = H.z0 + H.D + ov, y0 = topY, zm = (z0 + z1) / 2, ry = y0 + Math.min(3.2, H.D * 0.22);
  const v = [
    x0, y0, z0, x1, y0, z0, x1, ry, zm, x0, y0, z0, x1, ry, zm, x0, ry, zm,   // back slope
    x0, y0, z1, x0, ry, zm, x1, ry, zm, x0, y0, z1, x1, ry, zm, x1, y0, z1,   // front slope
    x0 + ov, y0, z0 + ov, x0 + ov, y0, z1 - ov, x0 + ov, ry - 0.05, zm,      // gables
    x1 - ov, y0, z0 + ov, x1 - ov, ry - 0.05, zm, x1 - ov, y0, z1 - ov,
  ];
  const uv = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0, 0, 0, 1, 0, .5, 1, 0, 0, .5, 1, 1, 0];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const roof = new THREE.Mesh(g, mat);
  return roof;
}

function makeFurniture(f) {
  const g = new THREE.Group(); g.position.set(f.x, 0, f.z);
  const mat = lam(f.color);
  const add = (sx, sy, sz, x, y, z, m = mat) => { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m); b.position.set(x, y, z); g.add(b); return b; };
  // footprint is already rotated (w along x, d along z); build in that frame
  const w = f.w, d = f.d, h = f.h;
  const along = w >= d; // long axis
  switch (f.kind) {
    case 'sofa': case 'armchair': {
      add(w, h * 0.5, d, 0, h * 0.25, 0);
      const back = new THREE.Vector2(Math.sin(f.rot), Math.cos(f.rot)); // back sits against wall: opposite of facing
      add(along ? w : 0.22, h, along ? 0.22 : d, -back.x * (w / 2 - 0.11) * (along ? 0 : 1), h / 2, -back.y * (d / 2 - 0.11) * (along ? 1 : 0));
      break;
    }
    case 'table': case 'desk': case 'pooltable': {
      add(w, 0.07, d, 0, h - 0.035, 0);
      const lm = lam(0x2a1c10);
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) add(0.07, h - 0.07, 0.07, sx * (w / 2 - 0.08), (h - 0.07) / 2, sz * (d / 2 - 0.08), lm);
      if (f.kind === 'pooltable') add(w - 0.2, 0.02, d - 0.2, 0, h + 0.01, 0, lam(0x1a6a30));
      if (f.kind === 'desk') { const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 0.35, 8), lam(0x887040)); lamp.position.set(w / 4, h + 0.18, 0); g.add(lamp); }
      break;
    }
    case 'bed': {
      add(w, h * 0.6, d, 0, h * 0.3, 0, lam(0x3a2a1e));
      add(w - 0.1, 0.2, d - 0.1, 0, h * 0.6 + 0.1, 0, lam(0xd8d0c0));
      add(w - 0.12, 0.08, (d - 0.1) * 0.6, 0, h * 0.6 + 0.24, 0, mat);
      break;
    }
    case 'tv': add(w, h, d, 0, h / 2, 0); add(w * 0.9, 0.55, 0.05, 0, h + 0.3, 0, lam(0x060608)); break;
    case 'shelf': {
      add(w, h, d, 0, h / 2, 0);
      const cols = [0x6a2a2a, 0x2a4a6a, 0x5a5a2a, 0x3a5a3a];
      for (let i = 0; i < 4; i++) add(along ? w * 0.85 : d * 0.7, 0.25, along ? d * 0.7 : w * 0.85, 0, 0.35 + i * 0.45, 0, lam(cols[i]));
      break;
    }
    case 'plant': {
      add(0.4, 0.4, 0.4, 0, 0.2, 0, lam(0x5a3a2a));
      const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 0), lam(0x2a5a2a, { flatShading: true })); leaf.position.y = 0.85; g.add(leaf);
      break;
    }
    case 'pedestal': {
      add(0.6, h, 0.6, 0, h / 2, 0);
      add(0.7, 0.06, 0.7, 0, h + 0.03, 0, lam(0x8a7a5a));
      break;
    }
    case 'boiler': { const c = new THREE.Mesh(new THREE.CylinderGeometry(Math.min(w, d) / 2, Math.min(w, d) / 2, h, 14), mat); c.position.y = h / 2; g.add(c); add(0.1, 0.8, 0.1, 0, h + 0.4, 0, lam(0x444444)); break; }
    case 'barrel': { const c = new THREE.Mesh(new THREE.CylinderGeometry(w / 2 - 0.02, w / 2, h, 12), mat); c.position.y = h / 2; g.add(c); break; }
    case 'boxes': add(w * 0.8, h * 0.6, d * 0.8, 0, h * 0.3, 0); add(w * 0.6, h * 0.4, d * 0.6, 0.05, h * 0.8, -0.05, lam(0x7a5a34)); break;
    default: add(w, h, d, 0, h / 2, 0);
  }
  return g;
}

function makeGoal(goal, TX) {
  const g = new THREE.Group();
  const gold = new THREE.MeshLambertMaterial({ color: 0xffc040, emissive: 0x6a4500 });
  const gem = new THREE.MeshLambertMaterial({ color: 0x80e0ff, emissive: 0x205060 });
  switch (goal.name) {
    case 'Gold Bars': for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.1, 0.13), gold); b.position.set(i === 2 ? 0 : (i - 0.5) * 0.15, i === 2 ? 0.1 : 0, 0); g.add(b); } break;
    case 'Rare Painting': { const f = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.04), gold); g.add(f); const p = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.32), new THREE.MeshLambertMaterial({ color: 0x3a5a8a, emissive: 0x101a30 })); p.position.z = 0.025; g.add(p); g.position.y = 0.1; break; }
    case 'Antique Watch': { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.04, 20), gold); c.rotation.x = Math.PI / 2; g.add(c); const f = new THREE.Mesh(new THREE.CircleGeometry(0.1, 20), new THREE.MeshLambertMaterial({ color: 0xf8f0e0, emissive: 0x302820 })); f.position.z = 0.021; g.add(f); break; }
    case 'Jeweled Egg': { const e = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), new THREE.MeshLambertMaterial({ color: 0xd04060, emissive: 0x401020 })); e.scale.y = 1.3; g.add(e); const band = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.015, 6, 20), gold); band.rotation.x = Math.PI / 2; g.add(band); break; }
    default: { const n = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.02, 6, 24), gold); n.rotation.x = Math.PI / 2.4; g.add(n); const d = new THREE.Mesh(new THREE.OctahedronGeometry(0.06), gem); d.position.set(0, -0.06, 0.12); g.add(d); }
  }
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: TX.glow, color: 0xffd070, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.scale.set(1.3, 1.3, 1); g.add(glow);
  return g;
}

// ---- openings -----------------------------------------------------------------------------
function makeOpening(o, parent, pickables) {
  const root = new THREE.Group();
  root.position.set(o.x, floorY(o.l), o.z);
  const WIN_BOTTOM = o.y0, WIN_TOP = o.y1; // per-opening sill and head heights
  if (o.axis === 'z') root.rotation.y = -Math.PI / 2; // local +x now runs along world +z
  parent.add(root);
  // local frame: hole spans local x in [-w/2, w/2]; outward normal (world n) is local +z or -z
  const lz = new THREE.Vector3(0, 0, 1).applyAxisAngle(new THREE.Vector3(0, 1, 0), root.rotation.y);
  const outSign = Math.sign(lz.x * o.nx + lz.z * o.nz) || 1; // local z direction that points outward (toward n)
  const S = { root, type: o.type, ext: o.ext, outSign, cur: 0, target: 0, w: o.w, wb: o.y0 };
  const tag = m => { m.userData = { type: 'op', i: o.i }; pickables.push(m); };
  if (o.type === 'door') {
    const hinge = new THREE.Group(); hinge.position.set(-o.w / 2, 0, 0); root.add(hinge);
    const mat = lam(o.cellar ? 0x3a3e36 : o.ext ? 0x4a2c1c : 0x7a6248);
    const panel = new THREE.Mesh(new THREE.BoxGeometry(o.w - 0.02, DOOR_H - 0.02, 0.06), mat);
    panel.position.set(o.w / 2, DOOR_H / 2, 0); hinge.add(panel); tag(panel);
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.045, 8, 6), lam(0xb09040)); knob.position.set(o.w - 0.12, 1.0, 0.06 * outSign); hinge.add(knob);
    const knob2 = knob.clone(); knob2.position.z = -0.06 * outSign; hinge.add(knob2);
    const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.05), lam(0xd0b050)); bolt.position.set(o.w - 0.12, 1.3, -0.05 * outSign); hinge.add(bolt); bolt.visible = false;
    const paint = new THREE.Group(); // paint can perched above the door on the inside
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.22, 10), lam(0x8a8a90)); can.position.y = 0.11; paint.add(can);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 10), lam(0xc02020)); lid.position.y = 0.23; paint.add(lid);
    paint.position.set(o.w * 0.6, DOOR_H + 0.03, -0.1 * outSign); root.add(paint); paint.visible = false;
    Object.assign(S, { hinge, panel, mat, bolt, paint, swing: outSign }); // swings inward (away from outside)
  } else {
    const frameMat = lam(0xd8d4cc);
    const fw = 0.06, h = WIN_TOP - WIN_BOTTOM;
    const parts = [[o.w, fw, 0.12, 0, WIN_BOTTOM], [o.w, fw, 0.12, 0, WIN_TOP], [fw, h, 0.12, -o.w / 2, (WIN_BOTTOM + WIN_TOP) / 2], [fw, h, 0.12, o.w / 2, (WIN_BOTTOM + WIN_TOP) / 2], [o.w, 0.05, 0.1, 0, (WIN_BOTTOM + WIN_TOP) / 2]]
      .map(([sx, sy, sz, x, y]) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, 0));
    const frame = new THREE.Mesh(mergeGeos(parts), frameMat); root.add(frame); tag(frame);
    const glassMat = new THREE.MeshLambertMaterial({ color: 0x8098b0, transparent: true, opacity: 0.38, emissive: 0x000000, depthWrite: false, side: THREE.DoubleSide });
    const lower = new THREE.Mesh(new THREE.PlaneGeometry(o.w - 0.08, h / 2 - 0.04), glassMat);
    lower.position.set(0, WIN_BOTTOM + h / 4, 0.02 * outSign); root.add(lower); tag(lower);
    const upper = new THREE.Mesh(new THREE.PlaneGeometry(o.w - 0.08, h / 2 - 0.04), glassMat);
    upper.position.set(0, WIN_TOP - h / 4, -0.02 * outSign); root.add(upper); tag(upper);
    const shards = new THREE.Group();
    const shardMat = new THREE.MeshBasicMaterial({ color: 0x8098b0, transparent: true, opacity: 0.5, side: THREE.DoubleSide });
    for (let i = 0; i < 9; i++) {
      const s = new THREE.Mesh(new THREE.PlaneGeometry(0.1 + Math.random() * 0.15, 0.08 + Math.random() * 0.12), shardMat);
      s.rotation.x = -Math.PI / 2; s.rotation.z = Math.random() * 6; s.position.set((Math.random() - 0.5) * o.w, 0.03, -outSign * (0.3 + Math.random() * 0.8)); shards.add(s);
      if (o.bw) s.position.y = 0.03; // falls onto the basement floor
    }
    root.add(shards); shards.visible = false;
    // jagged leftovers in the frame when broken
    const jag = new THREE.Group();
    for (let i = 0; i < 5; i++) { const s = new THREE.Mesh(new THREE.PlaneGeometry(0.15, 0.22), shardMat); s.position.set(-o.w / 2 + 0.1 + Math.random() * (o.w - 0.2), WIN_BOTTOM + 0.12, 0); s.rotation.z = Math.random() * 2 - 1; jag.add(s); }
    root.add(jag); jag.visible = false;
    Object.assign(S, { glass: true, glassMat, lower, upper, shards, jag, h });
  }
  // reinforcements (outside face)
  const bars = new THREE.Group();
  {
    const bm = lam(0x3c3f44);
    const y0 = o.type === 'door' ? 0.05 : WIN_BOTTOM, y1 = o.type === 'door' ? DOOR_H : WIN_TOP;
    const parts = [];
    for (let x = -o.w / 2 + 0.1; x <= o.w / 2 - 0.09; x += 0.18) parts.push(new THREE.CylinderGeometry(0.018, 0.018, y1 - y0 + 0.1, 6).translate(x, (y0 + y1) / 2, 0.14 * outSign));
    for (const y of [y0 + 0.08, y1 - 0.08]) parts.push(new THREE.BoxGeometry(o.w + 0.12, 0.05, 0.03).translate(0, y, 0.14 * outSign));
    const b = new THREE.Mesh(mergeGeos(parts), bm); bars.add(b); tag(b);
  }
  root.add(bars); bars.visible = false;
  const planks = new THREE.Group();
  {
    const pm = lam(0x8a6a42);
    const y0 = o.type === 'door' ? 0.4 : WIN_BOTTOM + 0.15, y1 = o.type === 'door' ? 1.9 : WIN_TOP - 0.15;
    const n = o.bw ? 2 : 4;
    for (let i = 0; i < n; i++) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(o.w + 0.35, 0.16, 0.04), pm);
      p.position.set(0, y0 + (y1 - y0) * i / (n - 1), 0.16 * outSign); p.rotation.z = (i % 2 ? 1 : -1) * 0.12; planks.add(p); tag(p);
    }
  }
  root.add(planks); planks.visible = false;
  // highlight overlay for the defender's placement cursor
  const hl = new THREE.Mesh(new THREE.BoxGeometry(o.w + 0.1, (o.type === 'door' ? DOOR_H : WIN_TOP - WIN_BOTTOM) + 0.1, 0.35), new THREE.MeshBasicMaterial({ color: 0x40ff80, transparent: true, opacity: 0.15, depthWrite: false }));
  hl.position.y = o.type === 'door' ? DOOR_H / 2 : (WIN_BOTTOM + WIN_TOP) / 2; root.add(hl); hl.visible = false;
  Object.assign(S, { bars, planks, hl });
  return S;
}

function updateOpening(S, o, s) {
  S.state = s;
  S.bars.visible = s.reinf === 'bars';
  S.planks.visible = s.reinf === 'planks';
  if (S.planks.visible) S.planks.children.forEach((p, k) => { p.visible = k < s.rhp; });
  if (S.type === 'door') {
    S.target = (s.state === 'open' || s.state === 'broken') ? 1.75 : 0;
    S.bolt.visible = !!s.bolt;
    S.paint.visible = !!s.paint;
    S.mat.color.set(s.state === 'broken' ? 0x2a1a10 : o.cellar ? 0x3a3e36 : (o.ext ? 0x4a2c1c : 0x7a6248));
    S.panel.rotation.z = s.state === 'broken' ? 0.06 : 0;
  } else {
    const broken = s.state === 'broken';
    S.lower.visible = S.upper.visible = !broken;
    S.shards.visible = S.jag.visible = broken;
    S.target = s.state === 'open' ? 1 : 0;
  }
}
function animateOpening(S, dt) {
  if (S.target === undefined) return;
  S.cur += (S.target - S.cur) * Math.min(1, dt * 6);
  if (S.type === 'door') S.hinge.rotation.y = S.swing * S.cur;
  else if (S.lower) S.lower.position.y = S.wb + S.h / 4 + S.cur * (S.h / 2 - 0.05);
}

// ---- traps --------------------------------------------------------------------------------
function makeTrap(t, mine) {
  const g = new THREE.Group();
  const metal = lam(0x3a3632), dark = lam(0x2a2420);
  let hit;
  switch (t.kind) {
    case 'bear': {
      const plate = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.03, 10), metal); plate.position.y = 0.02; g.add(plate);
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.3, 0.022, 4, 18), metal);
      if (t.armed) {
        ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03;
        for (let i = 0; i < 12; i++) { const a = i / 12 * Math.PI * 2, tooth = new THREE.Mesh(new THREE.ConeGeometry(0.02, 0.08, 4), metal); tooth.position.set(Math.cos(a) * 0.3, 0.08, Math.sin(a) * 0.3); g.add(tooth); }
      } else { ring.scale.set(1, 0.35, 1); ring.position.y = 0.12; }
      g.add(ring);
      hit = new THREE.Mesh(new THREE.CylinderGeometry(0.35, 0.35, 0.1, 10), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 0.05; g.add(hit);
      break;
    }
    case 'nails': {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.04, 0.4), dark); b.position.y = 0.02; g.add(b);
      if (t.armed) for (let i = 0; i < 12; i++) { const n = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.09, 4), lam(0x8a8a8a)); n.position.set(-0.3 + (i % 6) * 0.12, 0.08, i < 6 ? -0.08 : 0.08); g.add(n); }
      hit = b; break;
    }
    case 'marbles': {
      const cols = [0x3060c0, 0xc03030, 0x30a050, 0xd0c040, 0xa040c0];
      for (let i = 0; i < (t.armed ? 22 : 8); i++) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.025, 6, 4), new THREE.MeshLambertMaterial({ color: cols[i % 5], emissive: cols[i % 5], emissiveIntensity: 0.08 })); const a = Math.random() * 6.28, r = Math.random() * (t.armed ? 0.4 : 1.0); m.position.set(Math.cos(a) * r, 0.025, Math.sin(a) * r); g.add(m); }
      hit = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.06, 10), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 0.03; g.add(hit);
      break;
    }
    case 'tripwire': {
      for (const s of [-0.9, 0.9]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.25, 0.04), dark); p.position.set(s, 0.12, 0); g.add(p); }
      const wire = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.006, 0.006), new THREE.MeshBasicMaterial({ color: 0x777777 }));
      wire.position.y = 0.16; g.add(wire); wire.visible = t.armed;
      const alarm = new THREE.Mesh(new THREE.BoxGeometry(0.12, 0.08, 0.08), lam(0xaa2020)); alarm.position.set(0.9, 0.29, 0); g.add(alarm);
      hit = new THREE.Mesh(new THREE.BoxGeometry(1.9, 0.3, 0.2), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 0.15; g.add(hit);
      break;
    }
  }
  if (t.armed) { // the defender sees their traps ringed green; the intruder spots them ringed red
    const ring = new THREE.Mesh(new THREE.RingGeometry(0.42, 0.48, 24), new THREE.MeshBasicMaterial({ color: mine ? 0x40ff80 : 0xff3030, transparent: true, opacity: mine ? 0.5 : 0.75, depthWrite: false, fog: false }));
    ring.rotation.x = -Math.PI / 2; ring.position.y = 0.03; if (t.kind === 'tripwire') ring.scale.set(2.1, 0.7, 1); g.add(ring);
  }
  g.userData.hit = hit;
  return g;
}

// ghost previews for the defender's placement cursor
export function makeGhost(kind) {
  const g = makeTrap({ kind, armed: true, x: 0, z: 0 }, false);
  g.traverse(o => { if (o.isMesh && o.material.visible !== false) { o.material = o.material.clone(); o.material.transparent = true; o.material.opacity = 0.55; o.material.depthWrite = false; } });
  return g;
}

// ---- rain ---------------------------------------------------------------------------------
function makeRain(n) {
  const pos = new Float32Array(n * 6);
  const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const mesh = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0x8090b0, transparent: true, opacity: 0.35 }));
  mesh.frustumCulled = false;
  const drops = Array.from({ length: n }, () => ({ x: (Math.random() - 0.5) * 40, y: Math.random() * 20, z: (Math.random() - 0.5) * 40, v: 14 + Math.random() * 6 }));
  return {
    mesh,
    update(dt, cam, H) {
      if (!cam) return;
      for (let i = 0; i < n; i++) {
        const d = drops[i];
        d.y -= d.v * dt;
        let wx = cam.x + d.x, wz = cam.z + d.z;
        if (d.y < 0) { d.y = 14 + Math.random() * 6; d.x = (Math.random() - 0.5) * 40; d.z = (Math.random() - 0.5) * 40; wx = cam.x + d.x; wz = cam.z + d.z; }
        const inside = wx > H.x0 - 0.6 && wx < H.x0 + H.W + 0.6 && wz > H.z0 - 0.6 && wz < H.z0 + H.D + 0.6;
        const y = inside ? -50 : d.y;
        pos[i * 6] = wx; pos[i * 6 + 1] = y; pos[i * 6 + 2] = wz;
        pos[i * 6 + 3] = wx + 0.03; pos[i * 6 + 4] = y + 0.45; pos[i * 6 + 5] = wz;
      }
      g.attributes.position.needsUpdate = true;
    },
  };
}
