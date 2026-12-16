// Builds the neighbourhood at blue hour and the house (from shared/house.js data) in three.js,
// and keeps the moving parts (doors, windows, barricades, traps, power, rain) in sync.
// High quality: physically based materials with bump maps, moon shadows and sky reflections.
// Low quality (tablets): the same scene with cheaper materials and no shadows.
import * as THREE from 'three';
import { CELL, WALL_T, DOOR_H, ARCH_H, LEVEL_H, FOUND, floorY, STAIR_STEPS, STAIR_W, stairPt } from '../shared/house.js';

let HIGH = true;     // set per build from the quality setting
let ENV = null;      // sky reflection map (high quality only)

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
// a box stretched between two points (rails, stringers, rafters)
const _m4 = new THREE.Matrix4(), _up = new THREE.Vector3(0, 1, 0), _side = new THREE.Vector3(1, 0, 0);
function beamGeo(a, b, sx, sy) {
  const A = new THREE.Vector3(a.x, a.y, a.z), B = new THREE.Vector3(b.x, b.y, b.z);
  const len = A.distanceTo(B), g = new THREE.BoxGeometry(sx, sy, len);
  const dir = B.clone().sub(A).normalize();
  _m4.lookAt(A, B, Math.abs(dir.y) > 0.95 ? _side : _up);
  g.applyMatrix4(_m4);
  g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);
  return g;
}

// ---- materials ------------------------------------------------------------------------------
function lam(color, o = {}) {
  const { roughness = 0.85, metalness = 0, env = false, ...rest } = o;
  if (HIGH) return new THREE.MeshStandardMaterial({ color, roughness, metalness, ...(env && ENV ? { envMap: ENV } : {}), ...rest });
  return new THREE.MeshLambertMaterial({ color, ...rest });
}

// ---- procedural canvas textures ---------------------------------------------------------
function canvasTex(w, h, draw, rep = [1, 1], srgb = true) {
  const c = document.createElement('canvas'); c.width = w; c.height = h;
  draw(c.getContext('2d'), w, h);
  const t = new THREE.CanvasTexture(c);
  t.wrapS = t.wrapT = THREE.RepeatWrapping; t.repeat.set(rep[0], rep[1]);
  if (srgb) t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = HIGH ? 8 : 2;
  return t;
}
const rnd = (a, b) => a + Math.random() * (b - a);
const pickR = a => a[Math.floor(Math.random() * a.length)];
const speckle = (g, w, h, n, cols, size = 2) => { for (let i = 0; i < n; i++) { g.fillStyle = cols[Math.floor(Math.random() * cols.length)]; g.fillRect(Math.random() * w, Math.random() * h, size, size); } };
// soft blobs that wrap around the edges so the texture tiles without seams
function blobs(g, w, h, n, cols, r0, r1) {
  for (let i = 0; i < n; i++) {
    const x = Math.random() * w, y = Math.random() * h, r = rnd(r0, r1), col = pickR(cols);
    for (const dx of [-w, 0, w]) for (const dy of [-h, 0, h]) {
      const cx = x + dx, cy = y + dy;
      if (cx + r < 0 || cx - r > w || cy + r < 0 || cy - r > h) continue;
      const gr = g.createRadialGradient(cx, cy, 0, cx, cy, r); gr.addColorStop(0, col); gr.addColorStop(1, 'rgba(0,0,0,0)');
      g.fillStyle = gr; g.fillRect(cx - r, cy - r, r * 2, r * 2);
    }
  }
}
function makeTextures() {
  const S = HIGH ? 512 : 256, k = S / 512;
  return {
    grass: canvasTex(S, S, (g, w, h) => {
      g.fillStyle = '#3e5729'; g.fillRect(0, 0, w, h);
      blobs(g, w, h, 70, ['rgba(96,118,52,.28)', 'rgba(32,46,20,.28)', 'rgba(84,92,40,.22)', 'rgba(60,88,40,.25)'], 30 * k, 110 * k);
      const cols = ['#2c421d', '#466330', '#557a37', '#38541f', '#61843f', '#2a3a18', '#6f8a4a'];
      g.lineWidth = Math.max(1, 1.1 * k);
      for (let i = 0; i < 16000 * k * k; i++) {
        const x = Math.random() * w, y = Math.random() * h, len = rnd(3, 9) * k, a = rnd(-0.5, 0.5);
        g.strokeStyle = cols[Math.floor(Math.random() * cols.length)];
        g.beginPath(); g.moveTo(x, y); g.lineTo(x + Math.sin(a) * len, y - Math.cos(a) * len); g.stroke();
      }
    }, [70, 70]),
    // near-white clapboard; the paint colour comes from the material so every house can differ
    siding: canvasTex(S, S, (g, w, h) => {
      const b = S / 16;
      for (let i = 0; i < 16; i++) {
        const y = i * b, gr = g.createLinearGradient(0, y, 0, y + b);
        gr.addColorStop(0, '#fbfbf9'); gr.addColorStop(0.85, '#e4e4e0'); gr.addColorStop(1, '#c9c9c4');
        g.fillStyle = gr; g.fillRect(0, y, w, b);
        g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, y + b - 3 * k, w, 3 * k);
        g.fillStyle = 'rgba(255,255,255,.8)'; g.fillRect(0, y, w, 1.5 * k);
      }
      for (let i = 0; i < 900 * k; i++) { g.fillStyle = `rgba(0,0,0,${rnd(0.02, 0.06)})`; g.fillRect(Math.random() * w, Math.random() * h, rnd(10, 60) * k, 1); }
    }),
    brick: canvasTex(S, S, (g, w, h) => {
      g.fillStyle = '#b3aa9c'; g.fillRect(0, 0, w, h);
      const bw = S / 8, bh = S / 22, reds = [[138, 60, 44], [122, 52, 38], [150, 69, 47], [110, 47, 36], [160, 78, 54], [125, 58, 46], [98, 44, 34]];
      for (let r = 0; r < 22; r++) {
        const off = (r % 2) * bw / 2;
        for (let c = -1; c < 9; c++) {
          const [R, G, B] = pickR(reds), j = rnd(0.85, 1.12);
          g.fillStyle = `rgb(${R * j | 0},${G * j | 0},${B * j | 0})`;
          g.fillRect(c * bw + off + 2 * k, r * bh + 2 * k, bw - 4 * k, bh - 4 * k);
        }
      }
      speckle(g, w, h, 9000 * k, ['rgba(0,0,0,.12)', 'rgba(255,230,210,.07)'], 2 * k);
    }),
    shingle: canvasTex(S, S, (g, w, h) => {
      g.fillStyle = '#2e2c2a'; g.fillRect(0, 0, w, h);
      const rh = S / 16, tab = S / 8;
      for (let r = 0; r < 16; r++) {
        const off = (r % 2) * tab / 2;
        for (let c = -1; c < 9; c++) {
          const v = rnd(52, 84); g.fillStyle = `rgb(${v | 0},${v * 0.96 | 0},${v * 0.92 | 0})`;
          g.fillRect(c * tab + off + 1.5 * k, r * rh, tab - 3 * k, rh - 2 * k);
        }
        g.fillStyle = 'rgba(0,0,0,.55)'; g.fillRect(0, r * rh + rh - 3 * k, w, 3 * k);
      }
      speckle(g, w, h, 16000 * k, ['rgba(255,255,255,.06)', 'rgba(0,0,0,.18)'], 1.5 * k);
    }),
    wood: canvasTex(S, S, (g, w, h) => {
      const ph = S / 8;
      for (let r = 0; r < 8; r++) {
        let x = -rnd(0, S * 0.5);
        while (x < w) {
          const len = rnd(S * 0.45, S * 0.95), v = rnd(122, 168);
          g.fillStyle = `rgb(${v | 0},${v * 0.67 | 0},${v * 0.41 | 0})`; g.fillRect(x, r * ph, len, ph);
          g.strokeStyle = 'rgba(70,35,12,.16)'; g.lineWidth = 1;
          for (let q = 0; q < 9; q++) { const yy = r * ph + rnd(3, ph - 3), amp = rnd(0.5, 2.5); g.beginPath(); for (let xx = x; xx < x + len; xx += 8) g.lineTo(xx, yy + Math.sin(xx * 0.02 + q) * amp); g.stroke(); }
          g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(x, r * ph, 2 * k, ph);
          x += len;
        }
        g.fillStyle = 'rgba(0,0,0,.45)'; g.fillRect(0, r * ph, w, 2 * k);
      }
      g.fillStyle = 'rgba(0,0,0,.4)'; g.fillRect(0, 0, 2 * k, h);
    }, [2, 2]),
    deck: canvasTex(S, S, (g, w, h) => {
      const ph = S / 6;
      for (let r = 0; r < 6; r++) {
        const v = rnd(105, 140); g.fillStyle = `rgb(${v * 0.92 | 0},${v * 0.8 | 0},${v * 0.64 | 0})`; g.fillRect(0, r * ph, w, ph);
        g.strokeStyle = 'rgba(40,25,10,.18)'; for (let q = 0; q < 10; q++) { const yy = r * ph + rnd(3, ph - 3); g.beginPath(); g.moveTo(0, yy); g.bezierCurveTo(w * 0.3, yy + rnd(-3, 3), w * 0.6, yy + rnd(-3, 3), w, yy); g.stroke(); }
        g.fillStyle = 'rgba(0,0,0,.6)'; g.fillRect(0, r * ph + ph - 4 * k, w, 4 * k);
      }
      speckle(g, w, h, 3000 * k, ['rgba(255,255,255,.05)', 'rgba(0,0,0,.08)'], 2 * k);
    }),
    tile: canvasTex(S, S, (g, w, h) => {
      g.fillStyle = '#8e8a82'; g.fillRect(0, 0, w, h);
      const n = 4, t = S / n;
      for (let i = 0; i < n; i++) for (let j = 0; j < n; j++) {
        const v = rnd(205, 225), gr = g.createLinearGradient(i * t, j * t, i * t + t, j * t + t);
        gr.addColorStop(0, `rgb(${v},${v - 4},${v - 12})`); gr.addColorStop(1, `rgb(${v - 14},${v - 18},${v - 26})`);
        g.fillStyle = gr; g.fillRect(i * t + 3 * k, j * t + 3 * k, t - 6 * k, t - 6 * k);
      }
    }, [6, 6]),
    carpet: canvasTex(S / 2, S / 2, (g, w, h) => { g.fillStyle = '#6c5a60'; g.fillRect(0, 0, w, h); speckle(g, w, h, 9000 * k, ['#76646a', '#5f4f55', '#68575d', '#7c6a70'], 1.5); }, [4, 4]),
    asphalt: canvasTex(S, S, (g, w, h) => {
      g.fillStyle = '#3d3f42'; g.fillRect(0, 0, w, h);
      blobs(g, w, h, 30, ['rgba(0,0,0,.18)', 'rgba(120,120,120,.08)'], 20 * k, 80 * k);
      speckle(g, w, h, 22000 * k, ['#47494d', '#323437', '#55575b', '#2a2b2e'], 2 * k);
    }, [30, 3]),
    concrete: canvasTex(S, S, (g, w, h) => {
      g.fillStyle = '#8f8e8a'; g.fillRect(0, 0, w, h);
      blobs(g, w, h, 40, ['rgba(0,0,0,.08)', 'rgba(255,255,255,.06)', 'rgba(60,50,30,.07)'], 20 * k, 90 * k);
      speckle(g, w, h, 9000 * k, ['rgba(0,0,0,.12)', 'rgba(255,255,255,.08)'], 2 * k);
    }, [1, 6]),
    slab: canvasTex(S, S, (g, w, h) => { // sidewalk / path slabs with joints
      g.fillStyle = '#9a9994'; g.fillRect(0, 0, w, h);
      blobs(g, w, h, 30, ['rgba(0,0,0,.07)', 'rgba(255,255,255,.06)'], 20 * k, 70 * k);
      speckle(g, w, h, 7000 * k, ['rgba(0,0,0,.1)', 'rgba(255,255,255,.07)'], 2 * k);
      g.fillStyle = 'rgba(30,30,30,.55)'; g.fillRect(0, 0, w, 3 * k); g.fillRect(0, 0, 3 * k, h);
    }),
    wallpaper: canvasTex(S / 2, S / 2, (g, w, h) => {
      g.fillStyle = '#e6dcc8'; g.fillRect(0, 0, w, h);
      g.fillStyle = 'rgba(150,118,80,.09)'; for (let x = 0; x < w; x += 32 * k) g.fillRect(x, 0, 14 * k, h);
      g.fillStyle = 'rgba(150,118,80,.12)'; for (let x = 7 * k; x < w; x += 32 * k) for (let y = 8 * k; y < h; y += 32 * k) { g.beginPath(); g.arc(x, y, 2.2 * k, 0, 7); g.fill(); }
    }),
    plaster: canvasTex(S / 2, S / 2, (g, w, h) => { g.fillStyle = '#ece6da'; g.fillRect(0, 0, w, h); blobs(g, w, h, 20, ['rgba(0,0,0,.035)', 'rgba(255,255,255,.05)'], 10 * k, 50 * k); }),
    glow: canvasTex(128, 128, (g, w, h) => { const r = g.createRadialGradient(64, 64, 0, 64, 64, 64); r.addColorStop(0, 'rgba(255,255,255,1)'); r.addColorStop(0.35, 'rgba(255,255,255,.35)'); r.addColorStop(1, 'rgba(255,255,255,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); }),
    moon: canvasTex(128, 128, (g, w, h) => { const r = g.createRadialGradient(64, 64, 20, 64, 64, 64); r.addColorStop(0, 'rgba(240,244,255,1)'); r.addColorStop(0.45, 'rgba(215,224,255,.95)'); r.addColorStop(0.5, 'rgba(170,190,255,.25)'); r.addColorStop(1, 'rgba(120,140,255,0)'); g.fillStyle = r; g.fillRect(0, 0, w, h); g.fillStyle = 'rgba(150,160,190,.35)'; g.beginPath(); g.arc(54, 56, 8, 0, 7); g.arc(76, 74, 6, 0, 7); g.fill(); }),
  };
}

// ---- sky: a gradient dome at blue hour, with the last of the sunset low on one side ---------
const SKY = { top: 0x0f1d3c, mid: 0x2d4673, horizon: 0x7d8cab, glow: 0xd79a6a, ground: 0x2a2f2c };
function makeSky(radius) {
  const glowDir = new THREE.Vector3(0.75, 0.0, 0.65).normalize();
  const mat = new THREE.ShaderMaterial({
    side: THREE.BackSide, depthWrite: false, fog: false,
    uniforms: {
      top: { value: new THREE.Color(SKY.top) }, mid: { value: new THREE.Color(SKY.mid) }, horizon: { value: new THREE.Color(SKY.horizon) },
      glow: { value: new THREE.Color(SKY.glow) }, ground: { value: new THREE.Color(SKY.ground) }, glowDir: { value: glowDir },
    },
    vertexShader: 'varying vec3 vDir; void main(){ vDir = normalize(position); gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0); }',
    fragmentShader: `uniform vec3 top, mid, horizon, glow, ground, glowDir; varying vec3 vDir;
      void main(){
        float h = vDir.y;
        vec3 c = mix(horizon, mid, smoothstep(0.0, 0.28, h));
        c = mix(c, top, smoothstep(0.28, 0.95, h));
        float g = pow(max(dot(normalize(vec3(vDir.x, 0.0, vDir.z)), glowDir), 0.0), 5.0) * (1.0 - smoothstep(-0.02, 0.32, h));
        c += glow * g * 0.55;
        c = mix(c, ground, smoothstep(0.0, -0.08, h));
        gl_FragColor = vec4(c, 1.0);
        #include <colorspace_fragment>
      }`,
  });
  const m = new THREE.Mesh(new THREE.SphereGeometry(radius, 32, 16), mat);
  m.frustumCulled = false; m.renderOrder = -10;
  return { mesh: m, glowDir };
}

export function buildWorld(scene, H, { quality = 'high', role = 'intruder', renderer = null } = {}) {
  HIGH = quality !== 'low';
  const prevBg = scene.background;
  // sky reflections for glass, metal and the car
  ENV = null;
  if (HIGH && renderer) {
    const envScene = new THREE.Scene(); envScene.add(makeSky(50).mesh);
    const pm = new THREE.PMREMGenerator(renderer); ENV = pm.fromScene(envScene, 0.03).texture; pm.dispose();
    envScene.traverse(o => { if (o.geometry) o.geometry.dispose(); if (o.material) o.material.dispose(); });
  }
  const TX = makeTextures();
  const PR = mulberry((H.seed ^ 0x9e3779b9) >>> 0); // per-house look (paint, shutters, door)
  const look = {
    siding: [0xc9d0d6, 0xb6c6d6, 0xdcd0b4, 0xa9b89c, 0xcdbba6, 0xe4e2dc, 0x9fb0bd][Math.floor(PR() * 7)],
    shutters: PR() < 0.6 ? [0x24392c, 0x1c1f24, 0x233250, 0x4a2427][Math.floor(PR() * 4)] : null,
    door: [0x7a2620, 0x22385a, 0x2a4a33, 0x1b1b1e, 0x6a4428][Math.floor(PR() * 5)],
  };
  const group = new THREE.Group(); scene.add(group);
  const pickables = [];       // everything the crosshair can hit (incl. occluders)
  const floorMeshes = [];
  const box = (sx, sy, sz, mat, x, y, z, parent = group) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), mat);
    m.position.set(x, y, z); parent.add(m); return m;
  };
  const shade = (o, cast = true, recv = true) => { if (HIGH) { o.castShadow = cast; o.receiveShadow = recv; } return o; };

  // ---- sky, fog, light ----
  const sky = makeSky(320); group.add(sky.mesh);
  scene.background = new THREE.Color(SKY.horizon);
  scene.fog = new THREE.FogExp2(0x66789a, 0.0105);
  const OUT = { hemi: 1.45, fill: 0.4, moon: 1.75 }, IN = { hemi: 0.3, fill: 0.04, moon: HIGH ? 1.75 : 0.25 };
  const hemi = new THREE.HemisphereLight(0xaec3ea, 0x3d3b2e, OUT.hemi); scene.add(hemi);
  const moon = new THREE.DirectionalLight(0xc8d6ff, OUT.moon);
  moon.position.set(-26, 42, -20); moon.target.position.set(0, 0, 0); scene.add(moon, moon.target);
  if (HIGH) {
    moon.castShadow = true;
    const r = Math.max(H.W, H.D) / 2 + 16;
    Object.assign(moon.shadow.camera, { left: -r, right: r, top: r, bottom: -r, near: 5, far: 120 });
    moon.shadow.mapSize.set(2048, 2048); moon.shadow.bias = -0.0004; moon.shadow.normalBias = 0.035;
    moon.shadow.camera.updateProjectionMatrix();
  }
  const fill = new THREE.DirectionalLight(0xffc49a, OUT.fill); // warm afterglow from the low sky
  fill.position.copy(sky.glowDir).multiplyScalar(40).setY(6); scene.add(fill);
  const moonSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: TX.moon, fog: false, depthWrite: false }));
  moonSprite.scale.set(14, 14, 1); moonSprite.position.set(-95, 85, -110); group.add(moonSprite);
  { // a few early stars high up
    const n = 260, p = new Float32Array(n * 3);
    for (let i = 0; i < n; i++) { const a = Math.random() * Math.PI * 2, e = 0.55 + Math.random() * 0.95, r = 300; p[i * 3] = Math.cos(a) * Math.cos(e) * r; p[i * 3 + 1] = Math.sin(e) * r; p[i * 3 + 2] = Math.sin(a) * Math.cos(e) * r; }
    const g = new THREE.BufferGeometry(); g.setAttribute('position', new THREE.BufferAttribute(p, 3));
    const stars = new THREE.Points(g, new THREE.PointsMaterial({ color: 0xc8d0f0, size: 0.9, fog: false, sizeAttenuation: true, transparent: true, opacity: 0.55 }));
    stars.frustumCulled = false; sky.mesh.add(stars);
  }

  // ---- ground, street, paths ----
  const W = H.world;
  { // lawn with a hole where the house (and its basement) stands
    const gm = lam(0xffffff, { map: TX.grass, roughness: 1 }), B = 120, hx0 = H.x0, hx1 = H.x0 + H.W, hz0 = H.z0, hz1 = H.z0 + H.D;
    const X0 = W.x0 - B, X1 = W.x1 + B, Z0 = W.z0 - B, Z1 = W.z1 + B;
    const pit = cellarPit(H);
    const rects = rectMinus({ x0: X0, x1: X1, z0: Z0, z1: Z1 }, { x0: hx0, x1: hx1, z0: hz0, z1: hz1 }).flatMap(r => rectMinus(r, pit));
    const pieces = rects.map(({ x0: a, x1: b, z0: c, z1: d }) => {
      const g = new THREE.PlaneGeometry(b - a, d - c); scaleUV(g, (b - a) / (W.x1 - W.x0 + 200), (d - c) / (W.z1 - W.z0 + 200));
      g.rotateX(-Math.PI / 2); g.translate((a + b) / 2, 0, (c + d) / 2); return g;
    });
    const ground = shade(new THREE.Mesh(mergeGeos(pieces), gm), false, true); group.add(ground);
    ground.userData = { type: 'floor' }; pickables.push(ground); floorMeshes.push(ground);
  }
  const flat = (w, d, mat, x, z, y = 0.01, uv = null) => {
    const g = new THREE.PlaneGeometry(w, d); if (uv) scaleUV(g, w / uv, d / uv);
    const m = shade(new THREE.Mesh(g, mat), false, true); m.rotation.x = -Math.PI / 2; m.position.set(x, y, z); group.add(m);
    m.userData = { type: 'floor' }; pickables.push(m); floorMeshes.push(m); return m;
  };
  const sw = W.x1 - W.x0 + 120, midX = (W.x0 + W.x1) / 2;
  flat(sw, H.street.z1 - H.street.z0, lam(0xffffff, { map: TX.asphalt, roughness: 0.95 }), midX, (H.street.z0 + H.street.z1) / 2, 0.02);
  { // lane markings
    const dashMat = lam(0xd8c27a, { roughness: 0.7 });
    for (let x = W.x0 - 50; x < W.x1 + 50; x += 6) flat(2.5, 0.14, dashMat, x, (H.street.z0 + H.street.z1) / 2, 0.03);
  }
  const slabMat = lam(0xffffff, { map: TX.slab, roughness: 0.9 });
  flat(sw, 2.0, slabMat, midX, H.street.z0 - 1.4, 0.06, 1.6);
  flat(sw, 2.0, slabMat, midX, H.street.z1 + 1.4, 0.06, 1.6);
  { // curbs
    const cm = lam(0xa7a59f, { roughness: 0.9 });
    for (const z of [H.street.z0 - 0.2, H.street.z1 + 0.2]) shade(box(sw, 0.14, 0.2, cm, midX, 0.07, z), false, true);
  }
  flat(1.4, H.path.z1 - H.path.z0 + 2.6, slabMat, H.path.x, (H.path.z0 + H.path.z1) / 2 + 1.3, 0.04, 1.4);
  flat(3.4, H.drive.z1 - H.drive.z0, lam(0xffffff, { map: TX.concrete, roughness: 0.9 }), H.drive.x, (H.drive.z0 + H.drive.z1) / 2, 0.035, 3.4);

  // ---- white picket fence around the lot (gap at path + driveway) ----
  {
    const L = H.lot;
    const picket = mergeGeos([new THREE.BoxGeometry(0.08, 0.95, 0.025).translate(0, 0.475, 0), new THREE.ConeGeometry(0.057, 0.1, 4).rotateY(Math.PI / 4).scale(1, 1, 0.45).translate(0, 1.0, 0)]);
    const pos = [];
    const gaps = [[H.path.x - 0.9, H.path.x + 0.9], [H.drive.x - 1.9, H.drive.x + 1.9]];
    const run = (ax, az, bx, bz, front) => {
      const len = Math.hypot(bx - ax, bz - az), n = Math.floor(len / 0.15);
      for (let i = 0; i <= n; i++) {
        const x = ax + (bx - ax) * i / n, z = az + (bz - az) * i / n;
        if (front && gaps.some(([g0, g1]) => x > g0 && x < g1)) continue;
        pos.push([x, z, ax === bx]);
      }
    };
    run(L.x0, L.z0, L.x1, L.z0); run(L.x0, L.z1, L.x1, L.z1, true); run(L.x0, L.z0, L.x0, L.z1); run(L.x1, L.z0, L.x1, L.z1);
    const fm = lam(0xe8e4da, { roughness: 0.7 });
    const im = shade(new THREE.InstancedMesh(picket, fm, pos.length));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), yq = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), Math.PI / 2);
    pos.forEach(([x, z, side], i) => { m4.compose(new THREE.Vector3(x, 0, z), side ? yq : q, new THREE.Vector3(1, 1, 1)); im.setMatrixAt(i, m4); });
    group.add(im);
    for (const y of [0.25, 0.75]) {
      const segs = [[L.x0, L.z0 - 0.03, L.x1, L.z0 - 0.03], [L.x0 - 0.03, L.z0, L.x0 - 0.03, L.z1], [L.x1 + 0.03, L.z0, L.x1 + 0.03, L.z1]];
      const fx = [L.x0, ...gaps.flat().sort((a, b) => a - b), L.x1];
      for (let i = 0; i < fx.length; i += 2) segs.push([fx[i], L.z1 + 0.03, fx[i + 1], L.z1 + 0.03]);
      for (const [ax, az, bx, bz] of segs) if (Math.hypot(bx - ax, bz - az) > 0.1) group.add(shade(new THREE.Mesh(beamGeo({ x: ax, y, z: az }, { x: bx, y, z: bz }, 0.06, 0.07), fm)));
    }
  }
  // setup boundary glow (only the intruder sees it, only during setup)
  const boundary = new THREE.Group(); group.add(boundary);
  {
    const L = H.caseZone, m = new THREE.MeshBasicMaterial({ color: 0xff3030, transparent: true, opacity: 0.45, fog: false });
    const seg = (w, d, x, z) => {
      const s = new THREE.Mesh(new THREE.BoxGeometry(w, 0.03, d), m); s.position.set(x, 0.06, z); boundary.add(s);
      const t = new THREE.Mesh(new THREE.BoxGeometry(w, 0.08, d), m); t.position.set(x, 1.0, z); boundary.add(t);
    };
    for (const [x, z] of [[L.x0, L.z0], [L.x1, L.z0], [L.x0, L.z1], [L.x1, L.z1]]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.1, 1.1, 0.1), m); p.position.set(x, 0.55, z); boundary.add(p); }
    seg(L.x1 - L.x0, 0.06, (L.x0 + L.x1) / 2, L.z0); seg(L.x1 - L.x0, 0.06, (L.x0 + L.x1) / 2, L.z1);
    seg(0.06, L.z1 - L.z0, L.x0, (L.z0 + L.z1) / 2); seg(0.06, L.z1 - L.z0, L.x1, (L.z0 + L.z1) / 2);
    boundary.visible = false;
  }

  // ---- trees + bushes (instanced, with colour variation) ----
  {
    const R = mulberry(H.seed + 17);
    const trunkG = new THREE.CylinderGeometry(0.13, 0.28, 3.2, 8).translate(0, 1.6, 0);
    const oakParts = [];
    for (let i = 0; i < 6; i++) { const a = i / 6 * Math.PI * 2, r = i ? 1.3 : 0; oakParts.push(new THREE.IcosahedronGeometry(i ? 1.45 : 1.9, 1).translate(Math.cos(a) * r, 4.1 + (i ? (i % 2 ? 0.5 : -0.3) : 0.6), Math.sin(a) * r)); }
    const oakG = mergeGeos(oakParts);
    const pineG = mergeGeos([new THREE.ConeGeometry(1.9, 2.8, 9).translate(0, 2.6, 0), new THREE.ConeGeometry(1.5, 2.4, 9).translate(0, 4.0, 0), new THREE.ConeGeometry(1.05, 2.1, 9).translate(0, 5.3, 0), new THREE.ConeGeometry(0.6, 1.5, 8).translate(0, 6.4, 0)]);
    const pines = H.trees.filter(t => t.kind === 'pine'), oaks = H.trees.filter(t => t.kind !== 'pine');
    const trunks = shade(new THREE.InstancedMesh(trunkG, lam(0x4a3a2c, { roughness: 1 }), H.trees.length));
    const pineM = shade(new THREE.InstancedMesh(pineG, lam(0xffffff, { roughness: 0.95, flatShading: true }), Math.max(1, pines.length)));
    const oakM = shade(new THREE.InstancedMesh(oakG, lam(0xffffff, { roughness: 0.95, flatShading: true }), Math.max(1, oaks.length)));
    const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), s = new THREE.Vector3(), col = new THREE.Color();
    H.trees.forEach((t, i) => { m4.compose(v.set(t.x, 0, t.z), q.identity(), s.set(t.s, t.s, t.s)); trunks.setMatrixAt(i, m4); });
    pines.forEach((t, i) => { q.setFromAxisAngle(v.set(0, 1, 0), R() * 6); m4.compose(v.set(t.x, 0, t.z), q, s.set(t.s, t.s * (0.9 + R() * 0.3), t.s)); pineM.setMatrixAt(i, m4); pineM.setColorAt(i, col.setHSL(0.36 + R() * 0.05, 0.35 + R() * 0.15, 0.13 + R() * 0.06)); });
    oaks.forEach((t, i) => { q.setFromAxisAngle(v.set(0, 1, 0), R() * 6); m4.compose(v.set(t.x, 0, t.z), q, s.set(t.s, t.s * (0.8 + R() * 0.3), t.s)); oakM.setMatrixAt(i, m4); oakM.setColorAt(i, col.setHSL(0.22 + R() * 0.08, 0.35 + R() * 0.2, 0.17 + R() * 0.08)); });
    pineM.count = pines.length; oakM.count = oaks.length;
    group.add(trunks, pineM, oakM);
    const bushG = new THREE.IcosahedronGeometry(0.7, 1);
    const bushes = shade(new THREE.InstancedMesh(bushG, lam(0xffffff, { roughness: 0.95, flatShading: true }), Math.max(1, H.bushes.length)));
    H.bushes.forEach((b, i) => { m4.compose(v.set(b.x, 0.45 * b.s, b.z), q.identity(), s.set(b.s, b.s * 0.8, b.s)); bushes.setMatrixAt(i, m4); bushes.setColorAt(i, col.setHSL(0.27 + R() * 0.07, 0.4, 0.16 + R() * 0.07)); });
    bushes.count = H.bushes.length;
    group.add(bushes);
    // mulch beds under the bushes
    const mulch = lam(0x3a2a1e, { roughness: 1 });
    for (const b of H.bushes) { const m = new THREE.Mesh(new THREE.CircleGeometry(0.95 * b.s, 12), mulch); m.rotation.x = -Math.PI / 2; m.position.set(b.x, 0.015, b.z); shade(m, false, true); group.add(m); }
  }

  // ---- neighbours: painted houses with gable roofs and a few lit windows ----
  {
    const R = mulberry(H.seed + 91);
    for (const n of H.neighbors) {
      const g = new THREE.Group(); g.position.set(n.x, 0, n.z); group.add(g);
      const paint = [0xb9c2c8, 0xd3c6a8, 0xa7b59b, 0xc9b4a0, 0xdedbd2, 0x9fb1c2][Math.floor(R() * 6)];
      const wm = lam(paint, { map: sideTex(TX.siding, n.w, n.h), bumpMap: sideTex(TX.siding, n.w, n.h), bumpScale: 0.6 });
      const body = shade(new THREE.Mesh(new THREE.BoxGeometry(n.w, n.h, n.d), wm)); body.position.y = n.h / 2; g.add(body);
      const roofG = gableGeo(n.w + 0.8, n.d + 0.8, Math.min(3.2, n.d * 0.35));
      const roof = shade(new THREE.Mesh(roofG, lam(0xffffff, { map: TX.shingle, bumpMap: TX.shingle, bumpScale: 0.8, side: THREE.DoubleSide }))); roof.position.y = n.h; g.add(roof);
      const facing = n.z > H.street.z1 ? -1 : 0;
      const sx = n.x < 0 ? 1 : -1;
      for (let i = 0; i < 4; i++) for (const yy of [1.5, n.h - 1.4]) {
        const lit = n.lit && R() < 0.45;
        const glass = new THREE.MeshStandardMaterial({ color: lit ? 0x3a2a10 : 0x0c1018, emissive: lit ? 0xffb860 : 0x000000, emissiveIntensity: lit ? 1.4 : 0, roughness: 0.1, ...(ENV ? { envMap: ENV } : {}) });
        const w = new THREE.Group();
        w.add(new THREE.Mesh(new THREE.PlaneGeometry(1.0, 1.3), HIGH ? glass : new THREE.MeshBasicMaterial({ color: lit ? 0xffb860 : 0x0c1018 })));
        const fr = new THREE.Mesh(mergeGeos([new THREE.BoxGeometry(1.2, 0.08, 0.06).translate(0, 0.69, 0), new THREE.BoxGeometry(1.25, 0.08, 0.12).translate(0, -0.69, 0.02), new THREE.BoxGeometry(0.08, 1.4, 0.06).translate(-0.6, 0, 0), new THREE.BoxGeometry(0.08, 1.4, 0.06).translate(0.6, 0, 0), new THREE.BoxGeometry(0.04, 1.3, 0.04)]), lam(0xf0ede6));
        w.add(fr);
        const u = -n.w / 2 + (i + 0.5) * n.w / 4, uz = -n.d / 2 + (i + 0.5) * n.d / 4;
        if (facing) { w.position.set(u, yy, -n.d / 2 - 0.02); w.rotation.y = Math.PI; } else { w.position.set(sx * (n.w / 2 + 0.02), yy, uz); w.rotation.y = sx * Math.PI / 2; }
        g.add(w);
      }
    }
  }

  // ---- street lamps: pole, arm, lamp head; light pools on the pavement ----
  const lampBulbs = [];
  const poleMat = lam(0x2c3034, { roughness: 0.5, metalness: 0.6, env: true });
  for (const [i, l] of H.lamps.entries()) {
    const pole = shade(new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.1, 5.4, 10), poleMat)); pole.position.set(l.x, 2.7, l.z); group.add(pole);
    group.add(shade(new THREE.Mesh(beamGeo({ x: l.x, y: 5.3, z: l.z }, { x: l.x, y: 5.15, z: l.z + 1.25 }, 0.07, 0.07), poleMat)));
    const head = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.3, 0.22, 12), poleMat); head.position.set(l.x, 5.08, l.z + 1.25); group.add(head);
    const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.15, 10, 6), new THREE.MeshBasicMaterial({ color: 0xffd08a })); bulb.position.set(l.x, 4.95, l.z + 1.25); group.add(bulb);
    const pool = new THREE.Mesh(new THREE.PlaneGeometry(12, 12), new THREE.MeshBasicMaterial({ map: TX.glow, color: 0xffa850, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false }));
    pool.rotation.x = -Math.PI / 2; pool.position.set(l.x, 0.08, l.z + 1.25); group.add(pool);
    const halo = new THREE.Sprite(new THREE.SpriteMaterial({ map: TX.glow, color: 0xffc070, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    halo.scale.set(2.6, 2.6, 1); halo.position.copy(bulb.position); group.add(halo);
    const cone = new THREE.Mesh(new THREE.ConeGeometry(2.6, 5, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xffa850, transparent: true, opacity: 0.035, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide }));
    cone.position.set(l.x, 2.5, l.z + 1.25); group.add(cone);
    lampBulbs.push({ bulb, pool, halo, cone, flicker: i === H.flicker });
  }

  // ---- car + mailbox ----
  {
    const c = H.car, g = new THREE.Group(); g.position.set(c.x, 0, c.z); group.add(g);
    const paint = lam(c.color, { roughness: 0.3, metalness: 0.5, env: true });
    // side profile extruded across the width: bonnet, windscreen, roof, rear window, boot
    const prof = new THREE.Shape();
    [[-2.15, 0.32], [-2.2, 0.72], [-1.95, 0.88], [-1.0, 0.95], [-0.55, 1.42], [0.75, 1.45], [1.35, 1.0], [2.1, 0.95], [2.18, 0.7], [2.1, 0.32]].forEach(([x, y], i) => i ? prof.lineTo(x, y) : prof.moveTo(x, y));
    const bodyG = new THREE.ExtrudeGeometry(prof, { depth: 1.76, bevelEnabled: true, bevelSize: 0.04, bevelThickness: 0.04, bevelSegments: 2 });
    bodyG.translate(0, 0, -0.88); bodyG.rotateY(Math.PI / 2);
    g.add(shade(new THREE.Mesh(bodyG, paint)));
    const glassM = lam(0x0e141c, { roughness: 0.05, metalness: 0.2, env: true });
    const win = new THREE.Shape(); [[-1.015, 0.985], [-0.575, 1.415], [0.765, 1.43], [1.365, 1.012]].forEach(([x, y], i) => i ? win.lineTo(x, y) : win.moveTo(x, y));
    const winG = new THREE.ExtrudeGeometry(win, { depth: 1.87, bevelEnabled: false }); winG.translate(0, 0, -0.935); winG.rotateY(Math.PI / 2);
    g.add(new THREE.Mesh(winG, glassM));
    const tyre = lam(0x111111, { roughness: 0.9 }), rim = lam(0xb8bcc2, { roughness: 0.3, metalness: 0.8, env: true });
    for (const [x, z] of [[-0.86, 1.35], [0.86, 1.35], [-0.86, -1.35], [0.86, -1.35]]) {
      const w = new THREE.Mesh(new THREE.CylinderGeometry(0.34, 0.34, 0.24, 16), tyre); w.rotation.z = Math.PI / 2; w.position.set(x, 0.34, z); g.add(shade(w));
      const r = new THREE.Mesh(new THREE.CylinderGeometry(0.2, 0.2, 0.25, 12), rim); r.rotation.z = Math.PI / 2; r.position.set(x * 1.01, 0.34, z); g.add(r);
    }
    for (const s of [-1, 1]) {
      const hl = new THREE.Mesh(new THREE.BoxGeometry(0.32, 0.12, 0.05), new THREE.MeshStandardMaterial({ color: 0xeeeeee, emissive: 0x222222 })); hl.position.set(s * 0.6, 0.78, 2.19); g.add(hl);
      const tl = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.12, 0.05), new THREE.MeshStandardMaterial({ color: 0x5a0a0a, emissive: 0x300000 })); tl.position.set(s * 0.6, 0.8, -2.2); g.add(tl);
    }
    const mb = lam(0x2a2e36, { roughness: 0.5, metalness: 0.4 });
    shade(box(0.1, 1.05, 0.1, lam(0x5a4632), H.mailbox.x, 0.52, H.mailbox.z));
    const mbox = new THREE.Mesh(new THREE.CylinderGeometry(0.16, 0.16, 0.48, 14, 1, false, 0, Math.PI), mb); mbox.rotation.z = Math.PI / 2; mbox.rotation.y = Math.PI / 2; mbox.position.set(H.mailbox.x, 1.12, H.mailbox.z); group.add(mbox);
    shade(box(0.32, 0.16, 0.48, mb, H.mailbox.x, 1.06, H.mailbox.z));
    box(0.03, 0.14, 0.12, lam(0xb02020), H.mailbox.x + 0.17, 1.2, H.mailbox.z - 0.1);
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
  const addBeam = (key, a, b, sx, sy) => bucket(key).push(beamGeo(a, b, sx, sy));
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
  const T = WALL_T;
  // walls (exterior: siding outside / brick on the foundation, wallpaper inside; interior: paint)
  for (const w of H.walls) {
    const h = w.y1 - w.y0, y = (w.y0 + w.y1) / 2;
    if (w.ext) {
      const e = H.edges[w.edge];
      const out = e.side === 'N' ? [0, -1] : e.side === 'S' ? [0, 1] : e.side === 'W' ? [-1, 0] : [1, 0];
      const half = T / 2, ax = e.axis === 'x';
      const sxH = ax ? w.sx : half, szH = ax ? half : w.sz;
      addBox(w.l === 0 ? 'brick' : 'siding', sxH, h, szH, w.x + out[0] * half / 2, y, w.z + out[1] * half / 2, w.l === 0 ? 2 : 3);
      addBox(w.l === 0 ? 'bsmt' : 'inner', sxH, h, szH, w.x - out[0] * half / 2, y, w.z - out[1] * half / 2, 2);
      // baseboard along the inside face
      if (w.l >= 1 && Math.abs(w.y0 - floorY(w.l)) < 0.01) addBox('trim', ax ? w.sx : 0.025, 0.11, ax ? 0.025 : w.sz, w.x - out[0] * (half + 0.012), w.y0 + 0.055, w.z - out[1] * (half + 0.012));
    } else {
      addBox(w.l === 0 ? 'bsmt' : 'int', w.sx, h, w.sz, w.x, y, w.z, 2);
      if (w.l >= 1 && Math.abs(w.y0 - floorY(w.l)) < 0.01) addBox('trim', w.sx + (w.sx > w.sz ? 0 : 0.03), 0.11, w.sz + (w.sz > w.sx ? 0 : 0.03), w.x, w.y0 + 0.055, w.z);
    }
  }
  // floors and ceilings, with openings where the staircases go up
  for (const c of H.cells) {
    const r = { x0: c.x - CELL / 2, x1: c.x + CELL / 2, z0: c.z - CELL / 2, z1: c.z + CELL / 2 };
    let floorRects = [r], ceilRects = [r];
    for (const L of H.stairs) {
      const hole = { x0: L.x0, x1: L.x1, z0: L.z0, z1: L.z1 };
      if (L.l + 1 === c.l) floorRects = floorRects.flatMap(q => rectMinus(q, hole));
      if (L.l === c.l) ceilRects = ceilRects.flatMap(q => rectMinus(q, hole));
    }
    for (const h of H.hatches) { // weak floor spots are drawn separately so they can break
      const b = { x0: h.x - h.s / 2, x1: h.x + h.s / 2, z0: h.z - h.s / 2, z1: h.z + h.s / 2 };
      if (h.l === c.l) floorRects = floorRects.flatMap(q => rectMinus(q, b));
      if (h.l - 1 === c.l) ceilRects = ceilRects.flatMap(q => rectMinus(q, b));
    }
    const fy = floorY(c.l);
    for (const q of floorRects) addRect('floor_' + c.floor, q.x0, q.x1, q.z0, q.z1, fy + 0.02, false, c.floor === 'tile' ? 1 : c.floor === 'wood' ? 3 : 1.5);
    if (c.l < H.levels - 1) for (const q of ceilRects) addRect(c.l === 0 ? 'ceil0' : 'ceil', q.x0, q.x1, q.z0, q.z1, fy + LEVEL_H - 0.01, true, 2);
  }
  const topY = floorY(H.levels - 1) + LEVEL_H;
  addRect('ceil', H.x0, H.x0 + H.W, H.z0, H.z0 + H.D, topY - 0.01, true, 2);

  // ---- staircases: white-painted body with oak treads, a banister on the open side, a wall rail,
  // and a balustrade round the stairwell upstairs
  for (const L of H.stairs) {
    const y0 = floorY(L.l), N = STAIR_STEPS, rise = L.rise / N, run = Math.abs(L.s1 - L.s0) / N;
    const P = (t, q, y) => { const p = stairPt(L, t, q); return { x: p.x, y, z: p.z }; };
    const along = L.ax === 'x';
    for (let i = 0; i < N; i++) {
      const top = (i + 1) * rise, c = stairPt(L, (i + 0.5) / N, 0.5);
      addBox('stairbody', along ? run : STAIR_W, top, along ? STAIR_W : run, c.x, y0 + top / 2, c.z);
      addBox('tread', (along ? run + 0.03 : STAIR_W + 0.02), 0.035, (along ? STAIR_W + 0.02 : run + 0.03), c.x, y0 + top + 0.012, c.z);
    }
    // the slab edge round the stairwell upstairs (so the floor has a visible thickness)
    const fy1 = floorY(L.l + 1);
    addBeam('trim', P(0, -0.01, fy1 - 0.13), P(0, 1.02, fy1 - 0.13), 0.06, 0.28);
    addBeam('trim', P(0, 1.02, fy1 - 0.13), P(1, 1.02, fy1 - 0.13), 0.06, 0.28);
    // banister on the open side: newel posts, balusters and a handrail following the pitch
    const qR = 0.965, hr = 0.9;
    addBeam('rail', P(0.02, qR, y0), P(0.02, qR, y0 + 1.05), 0.09, 0.09);
    for (let i = 0; i < N; i++) {
      const t = (i + 0.5) / N, ty = y0 + (i + 1) * rise;
      addBeam('trim', P(t, qR, ty), P(t, qR, y0 + t * L.rise + hr), 0.03, 0.03);
    }
    addBeam('rail', P(0.02, qR, y0 + hr + 0.08), P(1, qR, y0 + L.rise + hr), 0.06, 0.05);
    // wall-side handrail on brackets
    addBeam('rail', P(0.08, 0.05, y0 + 0.08 + hr * 0.95), P(0.98, 0.05, y0 + L.rise + hr * 0.95), 0.05, 0.05);
    for (const t of [0.15, 0.5, 0.85]) addBeam('rail', P(t, 0.0, y0 + t * L.rise + hr * 0.95 - 0.02), P(t, 0.05, y0 + t * L.rise + hr * 0.95 - 0.02), 0.02, 0.02);
    // balustrade round the stairwell on the floor above: along the open side and the low end
    const qB = 1.03, bh = 0.95;
    addBeam('rail', P(0, qB, fy1), P(0, qB, fy1 + bh + 0.08), 0.09, 0.09);
    addBeam('rail', P(1, qB, fy1), P(1, qB, fy1 + bh + 0.08), 0.09, 0.09);
    addBeam('rail', P(0, qB, fy1 + bh), P(1, qB, fy1 + bh), 0.065, 0.05);
    addBeam('rail', P(0, -0.02, fy1 + bh), P(0, qB, fy1 + bh), 0.065, 0.05);
    for (let t = 0.06; t < 0.98; t += 0.1) addBeam('trim', P(t, qB, fy1), P(t, qB, fy1 + bh), 0.03, 0.03);
    for (let q = 0.08; q < 1.0; q += 0.11) addBeam('trim', P(0, q, fy1), P(0, q, fy1 + bh), 0.03, 0.03);
  }

  // ---- exterior trim: corner boards, window casings and sills, shutters, door casings ----
  const fuseEdge = H.fuse ? H.edges.find(e => e.l === 1 && e.ext && Math.abs((e.axis === 'x' ? e.z : e.x) - (e.axis === 'x' ? H.fuse.z - H.fuse.nz * (T / 2 + 0.08) : H.fuse.x - H.fuse.nx * (T / 2 + 0.08))) < 0.05 && Math.abs((e.axis === 'x' ? e.x - H.fuse.x : e.z - H.fuse.z)) < CELL / 2) : null;
  {
    const cb = 0.16;
    for (const [x, z] of [[H.x0, H.z0], [H.x0 + H.W, H.z0], [H.x0, H.z0 + H.D], [H.x0 + H.W, H.z0 + H.D]]) {
      const sx = x === H.x0 ? -1 : 1, sz = z === H.z0 ? -1 : 1;
      addBox('trim', cb, topY - FOUND + 0.05, cb, x + sx * (T / 2 + cb / 2 - 0.06), (FOUND + topY) / 2, z + sz * (T / 2 + cb / 2 - 0.06));
    }
    // a water-table board where the siding meets the brick
    for (const [x0, z0, x1, z1] of [[H.x0, H.z0, H.x0 + H.W, H.z0], [H.x0, H.z0 + H.D, H.x0 + H.W, H.z0 + H.D], [H.x0, H.z0, H.x0, H.z0 + H.D], [H.x0 + H.W, H.z0, H.x0 + H.W, H.z0 + H.D]]) {
      const ax = z0 === z1, n = ax ? (z0 === H.z0 ? -1 : 1) : (x0 === H.x0 ? -1 : 1);
      addBox('trim', ax ? H.W + 0.3 : 0.05, 0.14, ax ? 0.05 : H.D + 0.3, ax ? (x0 + x1) / 2 : x0 + n * (T / 2 + 0.02), FOUND + 0.07, ax ? z0 + n * (T / 2 + 0.02) : (z0 + z1) / 2);
    }
    for (const o of H.openings) {
      if (!o.ext) continue;
      const fy = floorY(o.l), ax = o.axis === 'x';
      const at = (u, d, y) => ({ x: o.x + (ax ? u : 0) + o.nx * d, y, z: o.z + (ax ? 0 : u) + o.nz * d });
      const face = T / 2 + 0.025, cw = 0.11, key = o.bw ? 'found' : 'trim';
      const y0 = fy + o.y0, y1 = fy + o.y1, hw = o.w / 2;
      const post = (u) => { const p = at(u, face, (y0 + y1) / 2 + (o.type === 'door' ? 0.04 : 0)); addBox(key, ax ? cw : 0.05, (y1 - y0) + (o.type === 'door' ? 0.08 : 0.16), ax ? 0.05 : cw, p.x, p.y, p.z); };
      post(-hw - cw / 2); post(hw + cw / 2);
      { const p = at(0, face, y1 + 0.08); addBox(key, ax ? o.w + cw * 2 + 0.06 : 0.07, 0.15, ax ? 0.07 : o.w + cw * 2 + 0.06, p.x, p.y, p.z); }
      if (o.type === 'window') {
        const p = at(0, T / 2 + 0.06, y0 - 0.03); addBox(key, ax ? o.w + 0.3 : 0.14, 0.06, ax ? 0.14 : o.w + 0.3, p.x, p.y, p.z);
        // shutters beside upstairs and ground-floor windows (not where vines grow or by the fuse box)
        if (look.shutters && o.l >= 1 && o.climb == null && !(fuseEdge && H.edges[o.edge] === fuseEdge)) for (const s of [-1, 1]) {
          const sp = at(s * (hw + cw + 0.27), T / 2 + 0.04, (y0 + y1) / 2);
          addBox('shutter', ax ? 0.46 : 0.04, y1 - y0 + 0.08, ax ? 0.04 : 0.46, sp.x, sp.y, sp.z);
          for (let k = 0; k < 9; k++) { const lp = at(s * (hw + cw + 0.27), T / 2 + 0.065, y0 + 0.12 + k * (y1 - y0 - 0.2) / 8); addBox('shutter', ax ? 0.38 : 0.02, 0.025, ax ? 0.02 : 0.38, lp.x, lp.y, lp.z); }
        }
      }
    }
    // interior door frames
    for (const e of H.edges) {
      if (e.ext || !e.hole || e.hole.type === 'window') continue;
      const fy = floorY(e.l), ax = e.axis === 'x', hw = e.hole.w / 2, ht = e.hole.type === 'arch' ? ARCH_H : DOOR_H;
      const cx = ax ? e.x + e.hole.off : e.x, cz = ax ? e.z : e.z + e.hole.off, d = T + 0.05;
      for (const s of [-1, 1]) addBox(e.l === 0 ? 'bsmt' : 'trim', ax ? 0.09 : d, ht, ax ? d : 0.09, cx + (ax ? s * (hw + 0.03) : 0), fy + ht / 2, cz + (ax ? 0 : s * (hw + 0.03)));
      addBox(e.l === 0 ? 'bsmt' : 'trim', ax ? e.hole.w + 0.24 : d, 0.1, ax ? d : e.hole.w + 0.24, cx, fy + ht + 0.05, cz);
    }
  }
  // steps up to the ground-floor doors
  for (const o of H.openings) if (o.l === 1 && o.ext && o.type === 'door') {
    addBox('step', o.axis === 'x' ? 1.8 : 1.2, FOUND, o.axis === 'x' ? 1.2 : 1.8, o.x + o.nx * 0.7, FOUND / 2, o.z + o.nz * 0.7);
    addBox('step', o.axis === 'x' ? 1.8 : 0.5, FOUND / 2, o.axis === 'x' ? 0.5 : 1.8, o.x + o.nx * 1.5, FOUND / 4, o.z + o.nz * 1.5);
  }
  // front porch: a small roof on two columns over the front door
  const front = H.openings.find(o => o.front);
  {
    const o = front, ax = o.axis === 'x', at = (u, d) => ({ x: o.x + (ax ? u : 0) + o.nx * d, z: o.z + (ax ? 0 : u) + o.nz * d });
    const ry = FOUND + DOOR_H + 0.5, depth = 1.55, wid = 2.3;
    const c = at(0, T / 2 + depth / 2);
    addBox('porchroof', ax ? wid : depth, 0.12, ax ? depth : wid, c.x, ry, c.z);
    addBox('trim', ax ? wid + 0.04 : 0.05, 0.22, ax ? 0.05 : wid + 0.04, at(0, T / 2 + depth).x, ry - 0.08, at(0, T / 2 + depth).z);
    for (const s of [-1, 1]) {
      const p = at(s * (wid / 2 - 0.15), T / 2 + depth - 0.15);
      const col = new THREE.CylinderGeometry(0.08, 0.09, ry - FOUND, 12); col.translate(p.x, (ry + FOUND) / 2, p.z); bucket('trim').push(col);
    }
  }
  // cellar: a concrete stairwell dug down beside the basement wall
  {
    const { o, w, d, cx, cz, sx, sz } = cellarPit(H);
    const y0 = floorY(0), y1 = 0;
    if (o.axis === 'x') { addBox('found', 0.15, y1 - y0, sz, cx - sx / 2, (y0 + y1) / 2, cz); addBox('found', 0.15, y1 - y0, sz, cx + sx / 2, (y0 + y1) / 2, cz); addBox('found', sx, y1 - y0, 0.15, cx, (y0 + y1) / 2, cz + o.nz * sz / 2); }
    else { addBox('found', sx, y1 - y0, 0.15, cx, (y0 + y1) / 2, cz - sz / 2); addBox('found', sx, y1 - y0, 0.15, cx, (y0 + y1) / 2, cz + sz / 2); addBox('found', 0.15, y1 - y0, sz, cx + o.nx * sx / 2, (y0 + y1) / 2, cz); }
    for (let i = 0; i < 7; i++) { // steps rising away from the door
      const f = (i + 0.5) / 7, px = o.x + o.nx * (0.4 + f * 1.7), pz = o.z + o.nz * (0.4 + f * 1.7), h = (i + 1) * ((y1 - y0) / 7);
      addBox('found', o.axis === 'x' ? w - 0.1 : 0.26, h, o.axis === 'x' ? 0.26 : w - 0.1, px, y0 + h / 2, pz);
    }
    addRect('found', cx - sx / 2, cx + sx / 2, cz - sz / 2, cz + sz / 2, y0 + 0.01, false);
    const t = 0.15, rh = 0.3;
    if (o.axis === 'x') {
      addBox('found', t, rh, sz, cx - sx / 2 - t / 2, rh / 2, cz); addBox('found', t, rh, sz, cx + sx / 2 + t / 2, rh / 2, cz);
      addBox('found', sx + 2 * t, rh, t, cx, rh / 2, cz + o.nz * (sz / 2 + t / 2));
    } else {
      addBox('found', sx, rh, t, cx, rh / 2, cz - sz / 2 - t / 2); addBox('found', sx, rh, t, cx, rh / 2, cz + sz / 2 + t / 2);
      addBox('found', t, rh, sz + 2 * t, cx + o.nx * (sx / 2 + t / 2), rh / 2, cz);
    }
  }
  // roof, with fascia, rake boards, gutters, downspouts and a brick chimney
  const roofInfo = roofGeo(H, topY);
  {
    const sh = TX.shingle.clone(); sh.needsUpdate = true; sh.repeat.set(H.W / 2.2, roofInfo.slope / 2.2);
    const roof = shade(new THREE.Mesh(roofInfo.geo, lam(0xffffff, { map: sh, bumpMap: sh, bumpScale: 0.9, side: THREE.DoubleSide, roughness: 0.9 })));
    house.add(roof);
    const gable = new THREE.Mesh(roofInfo.gables, lam(look.siding, { map: sideTex(TX.siding, H.D, 3), bumpMap: sideTex(TX.siding, H.D, 3), bumpScale: 0.6, side: THREE.DoubleSide }));
    house.add(shade(gable));
    const { x0, x1, z0, z1, y0, ry, zm } = roofInfo;
    for (const z of [z0, z1]) {
      addBox('trim', x1 - x0, 0.22, 0.05, (x0 + x1) / 2, y0 - 0.08, z);
      const gy = y0 - 0.12, gz = z + (z === z0 ? -0.07 : 0.07);
      addBox('gutter', x1 - x0, 0.1, 0.12, (x0 + x1) / 2, gy, gz);
      for (const x of [x0 + 0.15, x1 - 0.15]) addBox('gutter', 0.08, gy, 0.08, x, gy / 2, gz);
    }
    for (const x of [x0, x1]) for (const z of [z0, z1]) addBeam('trim', { x, y: y0 - 0.02, z }, { x, y: ry + 0.02, z: zm }, 0.06, 0.24);
    addBeam('trim', { x: x0, y: ry + 0.04, z: zm }, { x: x1, y: ry + 0.04, z: zm }, 0.22, 0.08);
    const chx = H.x0 + H.W * (PR() < 0.5 ? 0.22 : 0.78), chz = zm + (PR() < 0.5 ? -1 : 1) * 0.9;
    addBox('chimney', 0.9, ry - topY + 1.3, 0.75, chx, topY + (ry - topY + 1.3) / 2, chz, 1.2);
    addBox('found', 1.05, 0.12, 0.9, chx, ry + 1.36, chz);
  }

  // ---- outside climbs: deck stairs to a landing, or vine trellises ----
  for (const C of H.climbs) {
    const o = H.openings[C.op], ax = o.axis === 'x';
    const at = (d, u, y) => ({ x: o.x + o.nx * d + (ax ? u : 0), y, z: o.z + o.nz * d + (ax ? 0 : u) });
    if (C.kind === 'stairs') {
      const { d0, d1, hw } = C.land, rise = C.rise, { run, w, steps } = C.flight;
      // landing deck on joists, posts down to the lawn
      const lc = at((d0 + d1) / 2, 0, rise - 0.06);
      addBox('deck', ax ? hw * 2 : d1 - d0, 0.07, ax ? d1 - d0 : hw * 2, lc.x, lc.y, lc.z, 1.4);
      const jc = at((d0 + d1) / 2, 0, rise - 0.2);
      addBox('deckframe', ax ? hw * 2 : d1 - d0 - 0.04, 0.22, ax ? d1 - d0 - 0.04 : hw * 2, jc.x, jc.y, jc.z);
      for (const s of [-1, 1]) {
        const p = at(d1 - 0.08, s * (hw - 0.06), 0);
        addBox('deckframe', 0.12, rise - 0.1, 0.12, p.x, (rise - 0.1) / 2, p.z);
        addBeam('deckframe', at(d1 - 0.1, s * (hw - 0.06), rise - 0.9), at(d1 - 0.75, s * (hw - 0.06), rise - 0.25), 0.07, 0.09); // knee brace
      }
      // open treads between two stringers
      const tr = run / steps;
      for (let j = 0; j < steps - 1; j++) {
        const y = rise * (steps - 1 - j) / steps, p = at(d1 + (j + 0.5) * tr, 0, y - 0.02);
        addBox('deck', ax ? w : tr + 0.02, 0.045, ax ? tr + 0.02 : w, p.x, p.y, p.z, 1.4);
      }
      for (const s of [-1, 1]) {
        addBeam('deckframe', at(d1 - 0.02, s * (w / 2 + 0.03), rise - 0.15), at(d1 + run + 0.05, s * (w / 2 + 0.03), -0.1), 0.05, 0.28);
        // handrails with posts
        const nP = 5;
        for (let k = 0; k <= nP; k++) { const f = k / nP, y = rise * (1 - f); addBeam('deckframe', at(d1 + f * (run - 0.3), s * (w / 2 + 0.06), Math.max(0, y - 0.1)), at(d1 + f * (run - 0.3), s * (w / 2 + 0.06), y + 0.95), 0.07, 0.07); }
        addBeam('deck', at(d1, s * (w / 2 + 0.06), rise + 0.92), at(d1 + run - 0.3, s * (w / 2 + 0.06), 0.92 + rise * 0.3 / run), 0.07, 0.05);
        for (let k = 1; k < 14; k++) { const f = k / 14, y = rise * (1 - f * (run - 0.3) / run); addBeam('deckframe', at(d1 + f * (run - 0.3), s * (w / 2 + 0.06), y), at(d1 + f * (run - 0.3), s * (w / 2 + 0.06), y + 0.9), 0.025, 0.025); }
      }
      // landing railing: both ends and the outer edge either side of the flight
      const rails = [[at(d0, -hw, rise), at(d1, -hw, rise)], [at(d0, hw, rise), at(d1, hw, rise)], [at(d1, -hw, rise), at(d1, -w / 2 - 0.06, rise)], [at(d1, hw, rise), at(d1, w / 2 + 0.06, rise)]];
      for (const [a, b] of rails) {
        addBeam('deck', { ...a, y: rise + 0.95 }, { ...b, y: rise + 0.95 }, 0.07, 0.05);
        const len = Math.hypot(b.x - a.x, b.z - a.z), n = Math.max(1, Math.round(len / 0.12));
        for (let k = 0; k <= n; k++) { const f = k / n, x = a.x + (b.x - a.x) * f, z = a.z + (b.z - a.z) * f; addBeam('deckframe', { x, y: rise, z }, { x, y: rise + 0.95, z }, 0.03, 0.03); }
      }
    } else {
      // trellis + leafy vines
      const along = ax ? [1, 0] : [0, 1], w = 1.6, h = floorY(C.l) + 0.85 + 0.3;
      const bx = o.x + o.nx * 0.14, bz = o.z + o.nz * 0.14;
      const g = new THREE.Group(), tm = lam(0x6a5438);
      for (let k = -2; k <= 2; k++) { const s = new THREE.Mesh(new THREE.BoxGeometry(0.04, h, 0.04), tm); s.position.set(bx + along[0] * k * w / 4, h / 2, bz + along[1] * k * w / 4); g.add(s); }
      for (let y = 0.4; y < h; y += 0.45) { const s = new THREE.Mesh(new THREE.BoxGeometry(ax ? w : 0.04, 0.04, ax ? 0.04 : w), tm); s.position.set(bx, y, bz); g.add(s); }
      const leafG = new THREE.IcosahedronGeometry(0.22, 0), n = 110;
      const leaves = shade(new THREE.InstancedMesh(leafG, lam(0xffffff, { flatShading: true, roughness: 0.9 }), n));
      const m4 = new THREE.Matrix4(), q = new THREE.Quaternion(), v = new THREE.Vector3(), sc = new THREE.Vector3(), col = new THREE.Color();
      const R = mulberry(C.op * 977 + 13);
      for (let i = 0; i < n; i++) {
        const a = (R() - 0.5) * w * 1.15, y = Math.pow(R(), 0.8) * h, s = 0.6 + R() * 0.9;
        q.setFromAxisAngle(v.set(R(), R(), R()).normalize(), R() * 6);
        m4.compose(v.set(bx + along[0] * a + o.nx * 0.08, y, bz + along[1] * a + o.nz * 0.08), q, sc.set(s, s * 0.7, s)); leaves.setMatrixAt(i, m4);
        leaves.setColorAt(i, col.setHSL(0.26 + R() * 0.08, 0.45, 0.15 + R() * 0.1));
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
    hatchMesh.userData = { type: 'hatch' }; house.add(shade(hatchMesh, false, true)); pickables.push(hatchMesh);
  }
  const brokenHatch = new THREE.Group(); house.add(brokenHatch);

  // porch light by the front door
  const porchBulb = new THREE.Mesh(new THREE.SphereGeometry(0.09, 10, 6), new THREE.MeshBasicMaterial({ color: 0xffd090 }));
  porchBulb.position.set(front.x + (front.axis === 'x' ? 0.85 : 0) + front.nx * 0.22, FOUND + 2.2, front.z + (front.axis === 'z' ? 0.85 : 0) + front.nz * 0.22); house.add(porchBulb);
  const lantern = new THREE.Mesh(new THREE.BoxGeometry(0.18, 0.3, 0.18), new THREE.MeshStandardMaterial({ color: 0x1a1a1a, roughness: 0.6, transparent: true, opacity: 0.55 }));
  lantern.position.copy(porchBulb.position); house.add(lantern);
  const porch = new THREE.PointLight(0xffb868, 7, 10, 1.6); porch.position.copy(porchBulb.position).add(new THREE.Vector3(front.nx * 0.4, -0.2, front.nz * 0.4)); house.add(porch);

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
    siding: lam(look.siding, { map: TX.siding, bumpMap: TX.siding, bumpScale: 0.7, roughness: 0.75 }),
    brick: lam(0xffffff, { map: TX.brick, bumpMap: TX.brick, bumpScale: 0.9, roughness: 0.95 }),
    inner: lam(0xffffff, { map: TX.wallpaper, roughness: 0.9 }), int: lam(0xffffff, { map: TX.plaster, roughness: 0.92 }),
    found: lam(0xffffff, { map: TX.concrete, bumpMap: TX.concrete, bumpScale: 0.3, roughness: 0.95 }), bsmt: lam(0x8a8884, { map: TX.concrete, roughness: 0.95 }),
    step: lam(0xffffff, { map: TX.concrete, roughness: 0.9 }),
    trim: lam(0xf2efe8, { roughness: 0.55 }), shutter: lam(look.shutters || 0x222222, { roughness: 0.6 }),
    rail: lam(0x5a3a22, { roughness: 0.45 }), stairbody: lam(0xf0ece4, { roughness: 0.6 }), tread: lam(0xc08a58, { map: TX.wood, roughness: 0.5 }),
    deck: lam(0xffffff, { map: TX.deck, bumpMap: TX.deck, bumpScale: 0.6, roughness: 0.85 }), deckframe: lam(0x8a7458, { roughness: 0.9 }),
    porchroof: lam(0x3a3634, { roughness: 0.85 }), gutter: lam(0xe6e4de, { roughness: 0.4, metalness: 0.3, env: true }),
    chimney: lam(0xffffff, { map: TX.brick, bumpMap: TX.brick, bumpScale: 0.9, roughness: 0.95 }),
    floor_wood: lam(0xffffff, { map: TX.wood, bumpMap: TX.wood, bumpScale: 0.25, roughness: 0.45 }), floor_tile: lam(0xffffff, { map: TX.tile, bumpMap: TX.tile, bumpScale: 0.3, roughness: 0.35 }),
    floor_carpet: lam(0xffffff, { map: TX.carpet, roughness: 1 }), floor_concrete: lam(0xffffff, { map: TX.concrete, roughness: 0.95 }),
    trellis: lam(0x6a5438), ceil: lam(0xf4f1ea, { roughness: 0.95 }), ceil0: lam(0x6e6c68, { roughness: 1 }), furn: lam(0xffffff, { vertexColors: true, roughness: 0.75 }),
  };
  for (const key in buckets) {
    const m = new THREE.Mesh(mergeGeos(buckets[key]), MATS[key] || MATS.trim);
    const t = key.startsWith('floor') ? 'floor' : ['furn', 'step', 'stairbody', 'tread', 'rail', 'deck', 'deckframe', 'trellis', 'gutter', 'porchroof', 'chimney'].includes(key) ? 'solid' : key.startsWith('ceil') ? 'ceiling' : 'wall';
    m.userData = { type: t }; house.add(shade(m)); pickables.push(m);
    if (t === 'floor') floorMeshes.push(m);
  }

  // room lights: a pool the size of one floor, moved to whichever floor you are on
  const roomLights = [];
  for (let i = 0; i < H.perLevel; i++) {
    const l = new THREE.PointLight(0xffd6a0, quality === 'low' ? 9 : 8, 9.5, 1.5);
    house.add(l); roomLights.push({ l, base: l.intensity });
  }
  const fixtureGeos = [];
  for (const c of H.cells) { const g = new THREE.CylinderGeometry(0.3, 0.2, 0.12, 12).toNonIndexed(); g.deleteAttribute('uv'); g.translate(c.x, floorY(c.l) + LEVEL_H - 0.06, c.z); fixtureGeos.push(g); }
  const fixtureMat = new THREE.MeshBasicMaterial({ color: 0xffe6c0 });
  house.add(new THREE.Mesh(mergeGeos(fixtureGeos), fixtureMat));
  let viewLevel = -1;
  const setViewLevel = (lv) => {
    if (lv === viewLevel) return; viewLevel = lv;
    H.cells.filter(c => c.l === lv).forEach((c, i) => roomLights[i].l.position.set(c.x, floorY(lv) + 2.6, c.z));
  };
  setViewLevel(1);

  // ---- doors + windows ----
  const ops = H.openings.map(o => makeOpening(o, house, pickables, look));
  if (HIGH) for (const S of ops) S.root.traverse(m => { if (m.isMesh && !m.material.transparent) { m.castShadow = true; m.receiveShadow = true; } });

  // ---- fuse box ----
  const fuse = new THREE.Group();
  if (H.fuse) {
    fuse.position.set(H.fuse.x, H.fuse.y, H.fuse.z);
    fuse.rotation.y = Math.atan2(H.fuse.nx, H.fuse.nz);
    const fb = box(0.5, 0.7, 0.14, lam(0x8a8e92, { roughness: 0.5, metalness: 0.5, env: true }), 0, 0, 0, fuse);
    const led = new THREE.Mesh(new THREE.SphereGeometry(0.035, 6, 4), new THREE.MeshBasicMaterial({ color: 0x30ff60 }));
    led.position.set(0.15, 0.25, 0.08); fuse.add(led); fuse.userData.led = led;
    box(0.06, 0.12, 0.04, lam(0x111111), -0.12, 0, 0.09, fuse);
    box(0.04, 0.9, 0.04, lam(0x555555), 0.2, -0.75, -0.02, fuse); // conduit
    fb.userData = { type: 'fuse' }; pickables.push(fb);
    house.add(fuse);
  }

  // ---- the valuables ----
  const goal = makeGoal(H.goal, TX); goal.position.set(H.goal.x, H.goal.y, H.goal.z); house.add(goal);
  goal.traverse(o => { if (o.isMesh) { o.userData = { type: 'goal' }; pickables.push(o); } });

  // ---- rain ----
  const rain = makeRain(quality === 'low' ? 600 : 1300);
  scene.add(rain.mesh);

  // ---- traps ----
  const traps = new Map();
  const trapGroup = new THREE.Group(); group.add(trapGroup);

  let indoorK = 0;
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
      for (const r of roomLights) r.l.intensity = on ? r.base : 0;
      fixtureMat.color.set(on ? 0xffe6c0 : 0x2a2824);
      porch.intensity = on ? 7 : 0; porchBulb.material.color.set(on ? 0xffd090 : 0x222222);
      for (const o of ops) if (o.glass) { o.glassMat.emissive.set(on && o.ext ? 0xb07020 : 0x000000); if (o.glassMat.emissiveIntensity !== undefined) o.glassMat.emissiveIntensity = on && o.ext ? 0.9 : 0; }
      if (fuse.userData.led) fuse.userData.led.material.color.set(on ? 0x30ff60 : 0xff2020);
    },
    lightningFlash: 0,
    update(dt, t, camPos, indoor = 0) {
      sky.mesh.position.copy(camPos);
      goal.rotation.y += dt * 0.8; goal.position.y = H.goal.y + Math.sin(t * 2) * 0.04;
      for (const L of lampBulbs) if (L.flicker) {
        const on = Math.sin(t * 13) + Math.sin(t * 7.3) + Math.sin(t * 2.1) > -1.2;
        L.bulb.visible = L.halo.visible = on; L.pool.material.opacity = on ? 0.3 : 0.05; L.cone.visible = on;
      }
      for (const o of ops) animateOpening(o, dt);
      rain.update(dt, camPos, H);
      // inside, the open sky stops lighting everything evenly
      indoorK += ((indoor ? 1 : 0) - indoorK) * Math.min(1, dt * 3);
      const k = indoorK, hb = OUT.hemi + (IN.hemi - OUT.hemi) * k;
      fill.intensity = OUT.fill + (IN.fill - OUT.fill) * k; moon.intensity = OUT.moon + (IN.moon - OUT.moon) * k;
      if (this.lightningFlash > 0) { this.lightningFlash -= dt; hemi.intensity = hb + (this.lightningFlash > 0 ? 4 * Math.random() : 0); }
      else hemi.intensity = hb;
    },
    dispose() {
      scene.remove(group); scene.remove(rain.mesh);
      scene.remove(hemi); scene.remove(moon); scene.remove(moon.target); scene.remove(fill);
      group.traverse(o => {
        if (o.geometry) o.geometry.dispose();
        for (const m of [].concat(o.material || [])) { for (const k of ['map', 'bumpMap']) if (m[k] && !Object.values(TX).includes(m[k])) m[k].dispose(); m.dispose(); }
      });
      for (const k in TX) TX[k].dispose();
      if (ENV) { ENV.dispose(); ENV = null; }
      scene.background = prevBg;
    },
  };
  api.setPower(true);
  return api;
}

function scaleUV(geo, su, sv) {
  const uv = geo.attributes.uv;
  for (let i = 0; i < uv.count; i++) uv.setXY(i, uv.getX(i) * su, uv.getY(i) * sv);
}
// a clone of a wall texture repeated for a wall of the given size (3 m per tile)
function sideTex(tex, w, h) { const t = tex.clone(); t.needsUpdate = true; t.repeat.set(w / 3, h / 3); return t; }

// a gable roof (ridge along x) centred on the origin, standing on y = 0
function gableGeo(w, d, h) {
  const x0 = -w / 2, x1 = w / 2, z0 = -d / 2, z1 = d / 2;
  const v = [x0, 0, z0, x1, 0, z0, x1, h, 0, x0, 0, z0, x1, h, 0, x0, h, 0, x0, 0, z1, x0, h, 0, x1, h, 0, x0, 0, z1, x1, h, 0, x1, 0, z1,
    x0 + 0.4, 0, z0 + 0.4, x0 + 0.4, 0, z1 - 0.4, x0 + 0.4, h - 0.1, 0, x1 - 0.4, 0, z0 + 0.4, x1 - 0.4, h - 0.1, 0, x1 - 0.4, 0, z1 - 0.4];
  const sl = Math.hypot(h, d / 2) / 2.2, ru = w / 2.2;
  const uv = [0, 0, ru, 0, ru, sl, 0, 0, ru, sl, 0, sl, 0, 0, 0, sl, ru, sl, 0, 0, ru, sl, ru, 0, 0, 0, 1, 0, .5, 1, 0, 0, .5, 1, 1, 0];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  return g;
}
// the house roof: two slopes (shingles) and the two gable triangles (siding), separately
function roofGeo(H, topY) {
  const ov = 0.5, x0 = H.x0 - ov, x1 = H.x0 + H.W + ov, z0 = H.z0 - ov, z1 = H.z0 + H.D + ov, y0 = topY, zm = (z0 + z1) / 2, ry = y0 + Math.min(3.2, H.D * 0.22);
  const v = [x0, y0, z0, x1, y0, z0, x1, ry, zm, x0, y0, z0, x1, ry, zm, x0, ry, zm, x0, y0, z1, x0, ry, zm, x1, ry, zm, x0, y0, z1, x1, ry, zm, x1, y0, z1];
  const uv = [0, 0, 1, 0, 1, 1, 0, 0, 1, 1, 0, 1, 0, 0, 0, 1, 1, 1, 0, 0, 1, 1, 1, 0];
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(v, 3));
  g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  g.computeVertexNormals();
  const gx0 = H.x0 - WALL_T / 2 - 0.004, gx1 = H.x0 + H.W + WALL_T / 2 + 0.004, gz0 = H.z0 - WALL_T / 2, gz1 = H.z0 + H.D + WALL_T / 2;
  const gv = [gx0, y0, gz0, gx0, y0, gz1, gx0, ry - 0.05, zm, gx1, y0, gz0, gx1, ry - 0.05, zm, gx1, y0, gz1];
  const gs = H.D / 3, gh = (ry - y0) / 3;
  const guv = [0, 0, gs, 0, gs / 2, gh, gs, 0, gs / 2, gh, 0, 0];
  const gg = new THREE.BufferGeometry();
  gg.setAttribute('position', new THREE.Float32BufferAttribute(gv, 3));
  gg.setAttribute('uv', new THREE.Float32BufferAttribute(guv, 2));
  gg.computeVertexNormals();
  return { geo: g, gables: gg, slope: Math.hypot(ry - y0, zm - z0), x0, x1, z0, z1, y0, ry, zm };
}

function makeFurniture(f) {
  const g = new THREE.Group(); g.position.set(f.x, 0, f.z);
  const mat = lam(f.color);
  const add = (sx, sy, sz, x, y, z, m = mat) => { const b = new THREE.Mesh(new THREE.BoxGeometry(sx, sy, sz), m); b.position.set(x, y, z); g.add(b); return b; };
  // footprint is already rotated (w along x, d along z); build in that frame
  const w = f.w, d = f.d, h = f.h;
  const along = w >= d; // long axis
  const back = new THREE.Vector2(Math.sin(f.rot), Math.cos(f.rot)); // facing direction (back sits against wall)
  switch (f.kind) {
    case 'sofa': case 'armchair': {
      add(w, h * 0.32, d, 0, h * 0.2, 0);
      const bx = -back.x * (w / 2 - 0.11) * (along ? 0 : 1), bz = -back.y * (d / 2 - 0.11) * (along ? 1 : 0);
      add(along ? w : 0.22, h, along ? 0.22 : d, bx, h / 2, bz);
      // seat cushions and arms
      const cm = lam(new THREE.Color(f.color).multiplyScalar(1.15).getHex());
      add(along ? w - 0.3 : d * 0 + w - 0.28, 0.14, along ? d - 0.3 : d - 0.3, back.x * 0.06 * (along ? 0 : 1), h * 0.36 + 0.07, back.y * 0.06 * (along ? 1 : 0), cm);
      for (const s of [-1, 1]) add(along ? 0.15 : w, h * 0.62, along ? d : 0.15, along ? s * (w / 2 - 0.075) : 0, h * 0.31, along ? 0 : s * (d / 2 - 0.075));
      break;
    }
    case 'table': case 'desk': case 'pooltable': {
      add(w, 0.07, d, 0, h - 0.035, 0);
      const lm = lam(0x2a1c10);
      for (const [sx, sz] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) add(0.07, h - 0.07, 0.07, sx * (w / 2 - 0.08), (h - 0.07) / 2, sz * (d / 2 - 0.08), lm);
      if (f.kind === 'pooltable') { add(w - 0.2, 0.02, d - 0.2, 0, h + 0.01, 0, lam(0x1a6a30)); add(w, 0.18, d, 0, h - 0.12, 0); }
      if (f.kind === 'desk') { const lamp = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.12, 0.35, 8), lam(0x887040)); lamp.position.set(w / 4, h + 0.18, 0); g.add(lamp); add(0.4, 0.02, 0.3, -w / 6, h + 0.01, 0, lam(0xeeeeee)); }
      break;
    }
    case 'bed': {
      add(w, h * 0.6, d, 0, h * 0.3, 0, lam(0x3a2a1e));
      add(w - 0.1, 0.2, d - 0.1, 0, h * 0.6 + 0.1, 0, lam(0xe6e0d4));
      add(w - 0.12, 0.08, (d - 0.1) * 0.6, 0, h * 0.6 + 0.24, 0, mat);
      // headboard at the wall end and pillows
      const hb = lam(0x3a2a1e);
      if (along) add(0.08, h + 0.5, d, -back.x * (w / 2 - 0.04) || (w / 2 - 0.04), (h + 0.5) / 2, 0, hb);
      else add(w, h + 0.5, 0.08, 0, (h + 0.5) / 2, -back.y * (d / 2 - 0.04) || (d / 2 - 0.04), hb);
      break;
    }
    case 'tv': add(w, h, d, 0, h / 2, 0); add(w * 0.9, 0.55, 0.05, 0, h + 0.3, 0, lam(0x060608, { roughness: 0.2 })); break;
    case 'shelf': {
      add(w, h, d, 0, h / 2, 0);
      const cols = [0x6a2a2a, 0x2a4a6a, 0x5a5a2a, 0x3a5a3a, 0x7a5a3a];
      for (let i = 0; i < 4; i++) add(along ? w * 0.85 : d * 0.7, 0.25, along ? d * 0.7 : w * 0.85, 0, 0.35 + i * 0.45, 0, lam(cols[(i + (f.x * 7 | 0)) % 5]));
      break;
    }
    case 'plant': {
      add(0.4, 0.4, 0.4, 0, 0.2, 0, lam(0x8a5a3a));
      const leaf = new THREE.Mesh(new THREE.IcosahedronGeometry(0.45, 1), lam(0x2a5a2a, { flatShading: true })); leaf.position.y = 0.85; g.add(leaf);
      break;
    }
    case 'pedestal': {
      add(0.6, h, 0.6, 0, h / 2, 0);
      add(0.7, 0.06, 0.7, 0, h + 0.03, 0, lam(0x8a7a5a));
      add(0.7, 0.08, 0.7, 0, 0.04, 0, lam(0x8a7a5a));
      break;
    }
    case 'fridge': add(w, h, d, 0, h / 2, 0); add(0.03, 0.5, 0.03, w * 0.35, h * 0.7, 0, lam(0x888888)); break;
    case 'counter': add(w, h - 0.05, d, 0, (h - 0.05) / 2, 0, lam(0x6a4a30)); add(w + 0.03, 0.05, d + 0.03, 0, h - 0.025, 0, mat); break;
    case 'boiler': { const c = new THREE.Mesh(new THREE.CylinderGeometry(Math.min(w, d) / 2, Math.min(w, d) / 2, h, 14), mat); c.position.y = h / 2; g.add(c); add(0.1, 0.8, 0.1, 0, h + 0.4, 0, lam(0x444444)); break; }
    case 'barrel': { const c = new THREE.Mesh(new THREE.CylinderGeometry(w / 2 - 0.02, w / 2, h, 12), mat); c.position.y = h / 2; g.add(c); break; }
    case 'boxes': add(w * 0.8, h * 0.6, d * 0.8, 0, h * 0.3, 0); add(w * 0.6, h * 0.4, d * 0.6, 0.05, h * 0.8, -0.05, lam(0x7a5a34)); break;
    default: add(w, h, d, 0, h / 2, 0);
  }
  return g;
}

function makeGoal(goal, TX) {
  const g = new THREE.Group();
  const gold = HIGH ? new THREE.MeshStandardMaterial({ color: 0xffc040, metalness: 1, roughness: 0.25, emissive: 0x3a2200, ...(ENV ? { envMap: ENV, envMapIntensity: 1.6 } : {}) }) : new THREE.MeshLambertMaterial({ color: 0xffc040, emissive: 0x6a4500 });
  const gem = HIGH ? new THREE.MeshStandardMaterial({ color: 0x80e0ff, metalness: 0.1, roughness: 0.05, emissive: 0x103040, ...(ENV ? { envMap: ENV } : {}) }) : new THREE.MeshLambertMaterial({ color: 0x80e0ff, emissive: 0x205060 });
  switch (goal.name) {
    case 'Gold Bars': for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.1, 0.13), gold); b.position.set(i === 2 ? 0 : (i - 0.5) * 0.15, i === 2 ? 0.1 : 0, 0); g.add(b); } break;
    case 'Rare Painting': { const f = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.4, 0.04), gold); g.add(f); const p = new THREE.Mesh(new THREE.PlaneGeometry(0.42, 0.32), new THREE.MeshLambertMaterial({ color: 0x3a5a8a, emissive: 0x101a30 })); p.position.z = 0.025; g.add(p); g.position.y = 0.1; break; }
    case 'Antique Watch': { const c = new THREE.Mesh(new THREE.CylinderGeometry(0.12, 0.12, 0.04, 20), gold); c.rotation.x = Math.PI / 2; g.add(c); const f = new THREE.Mesh(new THREE.CircleGeometry(0.1, 20), new THREE.MeshLambertMaterial({ color: 0xf8f0e0, emissive: 0x302820 })); f.position.z = 0.021; g.add(f); break; }
    case 'Jeweled Egg': { const e = new THREE.Mesh(new THREE.SphereGeometry(0.12, 16, 12), HIGH ? new THREE.MeshStandardMaterial({ color: 0xd04060, roughness: 0.2, metalness: 0.3, emissive: 0x200810, ...(ENV ? { envMap: ENV } : {}) }) : new THREE.MeshLambertMaterial({ color: 0xd04060, emissive: 0x401020 })); e.scale.y = 1.3; g.add(e); const band = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.015, 6, 20), gold); band.rotation.x = Math.PI / 2; g.add(band); break; }
    default: { const n = new THREE.Mesh(new THREE.TorusGeometry(0.14, 0.02, 6, 24), gold); n.rotation.x = Math.PI / 2.4; g.add(n); const d = new THREE.Mesh(new THREE.OctahedronGeometry(0.06), gem); d.position.set(0, -0.06, 0.12); g.add(d); }
  }
  const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: TX.glow, color: 0xffd070, transparent: true, opacity: 0.5, blending: THREE.AdditiveBlending, depthWrite: false }));
  glow.scale.set(1.3, 1.3, 1); g.add(glow);
  return g;
}

// ---- openings -----------------------------------------------------------------------------
function makeOpening(o, parent, pickables, look) {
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
    const base = o.cellar ? 0x4a5046 : o.ext ? look.door : 0xe8e2d6;
    const mat = lam(base, { roughness: o.ext ? 0.45 : 0.6 });
    const panel = new THREE.Mesh(new THREE.BoxGeometry(o.w - 0.02, DOOR_H - 0.02, 0.05), mat);
    panel.position.set(o.w / 2, DOOR_H / 2, 0); hinge.add(panel); tag(panel);
    // raised panels on both faces
    const pm = mat;
    for (const zf of [1, -1]) for (const [px, py, pw, ph] of [[0.27, 1.58, 0.36, 0.78], [0.73, 1.58, 0.36, 0.78], [0.27, 0.55, 0.36, 0.8], [0.73, 0.55, 0.36, 0.8]]) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(pw * (o.w - 0.02), ph, 0.018), pm); p.position.set(px * (o.w - 0.02) + 0.01, py, zf * 0.032); hinge.add(p);
    }
    const brass = lam(0xc8a048, { roughness: 0.3, metalness: 0.9, env: true });
    const knob = new THREE.Mesh(new THREE.SphereGeometry(0.04, 10, 8), brass); knob.position.set(o.w - 0.12, 1.0, 0.06 * outSign); hinge.add(knob);
    const knob2 = knob.clone(); knob2.position.z = -0.06 * outSign; hinge.add(knob2);
    const bolt = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.05), brass); bolt.position.set(o.w - 0.12, 1.3, -0.05 * outSign); hinge.add(bolt); bolt.visible = false;
    const paint = new THREE.Group(); // paint can perched above the door on the inside
    const can = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.22, 12), lam(0x9a9aa0, { metalness: 0.7, roughness: 0.4, env: true })); can.position.y = 0.11; paint.add(can);
    const lid = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.02, 12), lam(0xc02020)); lid.position.y = 0.23; paint.add(lid);
    paint.position.set(o.w * 0.6, DOOR_H + 0.03, -0.1 * outSign); root.add(paint); paint.visible = false;
    Object.assign(S, { hinge, panel, mat, bolt, paint, swing: outSign, base }); // swings inward (away from outside)
  } else {
    const frameMat = lam(0xf2efe8, { roughness: 0.5 });
    const fw = 0.06, h = WIN_TOP - WIN_BOTTOM;
    const parts = [[o.w, fw, 0.12, 0, WIN_BOTTOM], [o.w, fw, 0.12, 0, WIN_TOP], [fw, h, 0.12, -o.w / 2, (WIN_BOTTOM + WIN_TOP) / 2], [fw, h, 0.12, o.w / 2, (WIN_BOTTOM + WIN_TOP) / 2], [o.w, 0.05, 0.1, 0, (WIN_BOTTOM + WIN_TOP) / 2]]
      .map(([sx, sy, sz, x, y]) => new THREE.BoxGeometry(sx, sy, sz).translate(x, y, 0));
    // glazing bars: a cross in each sash
    if (!o.bw) for (const yy of [WIN_BOTTOM + h * 0.25, WIN_TOP - h * 0.25]) { parts.push(new THREE.BoxGeometry(o.w, 0.025, 0.03).translate(0, yy, 0)); }
    parts.push(new THREE.BoxGeometry(0.025, h, 0.03).translate(0, (WIN_BOTTOM + WIN_TOP) / 2, 0));
    const frame = new THREE.Mesh(mergeGeos(parts), frameMat); root.add(frame); tag(frame);
    const glassMat = HIGH
      ? new THREE.MeshStandardMaterial({ color: 0x9ab0c4, transparent: true, opacity: 0.32, roughness: 0.04, metalness: 0.1, emissive: 0x000000, emissiveIntensity: 0, depthWrite: false, side: THREE.DoubleSide, ...(ENV ? { envMap: ENV, envMapIntensity: 1.3 } : {}) })
      : new THREE.MeshLambertMaterial({ color: 0x8098b0, transparent: true, opacity: 0.38, emissive: 0x000000, depthWrite: false, side: THREE.DoubleSide });
    const lower = new THREE.Mesh(new THREE.PlaneGeometry(o.w - 0.08, h / 2 - 0.04), glassMat);
    lower.position.set(0, WIN_BOTTOM + h / 4, 0.02 * outSign); root.add(lower); tag(lower);
    const upper = new THREE.Mesh(new THREE.PlaneGeometry(o.w - 0.08, h / 2 - 0.04), glassMat);
    upper.position.set(0, WIN_TOP - h / 4, -0.02 * outSign); root.add(upper); tag(upper);
    const shards = new THREE.Group();
    const shardMat = new THREE.MeshBasicMaterial({ color: 0x9ab0c4, transparent: true, opacity: 0.5, side: THREE.DoubleSide });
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
    const bm = lam(0x3c3f44, { roughness: 0.5, metalness: 0.7, env: true });
    const y0 = o.type === 'door' ? 0.05 : WIN_BOTTOM, y1 = o.type === 'door' ? DOOR_H : WIN_TOP;
    const parts = [];
    for (let x = -o.w / 2 + 0.1; x <= o.w / 2 - 0.09; x += 0.18) parts.push(new THREE.CylinderGeometry(0.018, 0.018, y1 - y0 + 0.1, 6).translate(x, (y0 + y1) / 2, 0.16 * outSign));
    for (const y of [y0 + 0.08, y1 - 0.08]) parts.push(new THREE.BoxGeometry(o.w + 0.12, 0.05, 0.03).translate(0, y, 0.16 * outSign));
    const b = new THREE.Mesh(mergeGeos(parts), bm); bars.add(b); tag(b);
  }
  root.add(bars); bars.visible = false;
  const planks = new THREE.Group();
  {
    const pm = lam(0x9a7a50, { roughness: 0.9 });
    const y0 = o.type === 'door' ? 0.4 : WIN_BOTTOM + 0.15, y1 = o.type === 'door' ? 1.9 : WIN_TOP - 0.15;
    const n = o.bw ? 2 : 4;
    for (let i = 0; i < n; i++) {
      const p = new THREE.Mesh(new THREE.BoxGeometry(o.w + 0.35, 0.16, 0.04), pm);
      p.position.set(0, y0 + (y1 - y0) * i / (n - 1), 0.18 * outSign); p.rotation.z = (i % 2 ? 1 : -1) * 0.12; planks.add(p); tag(p);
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
    S.mat.color.set(s.state === 'broken' ? 0x2a1a10 : S.base);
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
  const metal = lam(0x4a4640, { roughness: 0.45, metalness: 0.8, env: true }), dark = lam(0x2a2420);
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
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.7, 0.04, 0.4), lam(0x6a5030)); b.position.y = 0.02; g.add(b);
      if (t.armed) for (let i = 0; i < 12; i++) { const n = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.09, 4), lam(0xa0a0a0, { metalness: 0.8, roughness: 0.4, env: true })); n.position.set(-0.3 + (i % 6) * 0.12, 0.08, i < 6 ? -0.08 : 0.08); g.add(n); }
      hit = b; break;
    }
    case 'marbles': {
      const cols = [0x3060c0, 0xc03030, 0x30a050, 0xd0c040, 0xa040c0];
      for (let i = 0; i < (t.armed ? 22 : 8); i++) { const m = new THREE.Mesh(new THREE.SphereGeometry(0.025, 8, 6), lam(cols[i % 5], { roughness: 0.1, emissive: cols[i % 5], emissiveIntensity: 0.08, env: true })); const a = Math.random() * 6.28, r = Math.random() * (t.armed ? 0.4 : 1.0); m.position.set(Math.cos(a) * r, 0.025, Math.sin(a) * r); g.add(m); }
      hit = new THREE.Mesh(new THREE.CylinderGeometry(0.45, 0.45, 0.06, 10), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 0.03; g.add(hit);
      break;
    }
    case 'tripwire': {
      for (const s of [-0.9, 0.9]) { const p = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.25, 0.04), dark); p.position.set(s, 0.12, 0); g.add(p); }
      const wire = new THREE.Mesh(new THREE.BoxGeometry(1.8, 0.006, 0.006), new THREE.MeshBasicMaterial({ color: 0x999999 }));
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
  const mesh = new THREE.LineSegments(g, new THREE.LineBasicMaterial({ color: 0xa8b4cc, transparent: true, opacity: 0.22 }));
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
