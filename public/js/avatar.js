// The other player's body (seen in third person) and your own hands + tool (first person).
import * as THREE from 'three';

const lam = (c, e = {}) => new THREE.MeshLambertMaterial({ color: c, ...e });

export function makeTool(kind) {
  const g = new THREE.Group();
  switch (kind) {
    case 'crowbar': {
      const m = lam(0x7a1414);
      const shaft = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.75, 0.035), m); shaft.position.y = 0.3; g.add(shaft);
      const hook = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.035, 0.14), m); hook.position.set(0, 0.68, 0.06); g.add(hook);
      const claw = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.09, 0.03), lam(0x333333)); claw.position.set(0, -0.08, -0.02); claw.rotation.x = 0.4; g.add(claw);
      break;
    }
    case 'bat': {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.045, 0.02, 0.85, 10), lam(0xb08850)); b.position.y = 0.35; g.add(b);
      const grip = new THREE.Mesh(new THREE.CylinderGeometry(0.022, 0.022, 0.18, 8), lam(0x1a1a1a)); grip.position.y = -0.05; g.add(grip);
      break;
    }
    case 'lockpick': {
      const h = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.1, 0.015), lam(0x222222)); g.add(h);
      const p = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.14, 0.006), lam(0xb0b0b8)); p.position.y = 0.12; g.add(p);
      const p2 = p.clone(); p2.position.x = 0.012; p2.rotation.z = 0.15; g.add(p2);
      break;
    }
    case 'cutters': {
      for (const s of [-1, 1]) {
        const h = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.5, 0.03), lam(0xc02020)); h.position.set(s * 0.03, 0.15, 0); h.rotation.z = -s * 0.06; g.add(h);
        const j = new THREE.Mesh(new THREE.BoxGeometry(0.035, 0.12, 0.03), lam(0x555a60)); j.position.set(s * 0.012, 0.46, 0); g.add(j);
      }
      break;
    }
    case 'decoy': {
      const b = new THREE.Mesh(new THREE.CylinderGeometry(0.035, 0.04, 0.16, 8), lam(0x2a5a2a, { transparent: true, opacity: 0.85 })); b.position.y = 0.05; g.add(b);
      const n = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.02, 0.07, 6), lam(0x2a5a2a)); n.position.y = 0.16; g.add(n);
      break;
    }
    case 'item': {
      const b = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.12, 0.12), lam(0x6a5a40)); g.add(b);
      break;
    }
  }
  return g;
}

// ---- remote player ----
export function makeAvatar(role, name) {
  const g = new THREE.Group();
  const intr = role === 'intruder';
  const shirt = lam(intr ? 0x15161a : 0x7fa6c8); // hoodie vs bathrobe
  const pants = lam(intr ? 0x1c1d22 : 0x7fa6c8);
  const skin = lam(0xc89a7a);
  const legs = [];
  for (const s of [-1, 1]) {
    const hip = new THREE.Group(); hip.position.set(s * 0.12, 0.9, 0); g.add(hip);
    const leg = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.88, 0.2), pants); leg.position.y = -0.44; hip.add(leg);
    const foot = new THREE.Mesh(new THREE.BoxGeometry(0.17, 0.08, 0.28), lam(intr ? 0x0a0a0a : 0xe0dccc)); foot.position.set(0, -0.86, -0.04); hip.add(foot);
    legs.push(hip);
  }
  const torso = new THREE.Mesh(new THREE.BoxGeometry(0.48, 0.62, 0.28), shirt); torso.position.y = 1.22; g.add(torso);
  if (!intr) { const belt = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.06, 0.3), lam(0x5a7fa0)); belt.position.y = 1.0; g.add(belt); const robe = new THREE.Mesh(new THREE.BoxGeometry(0.5, 0.45, 0.3), shirt); robe.position.y = 0.72; g.add(robe); }
  const headG = new THREE.Group(); headG.position.y = 1.68; g.add(headG);
  const head = new THREE.Mesh(new THREE.BoxGeometry(0.26, 0.3, 0.27), intr ? lam(0x101012) : skin); headG.add(head);
  if (intr) {
    const eyes = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.06, 0.02), skin); eyes.position.set(0, 0.03, -0.14); headG.add(eyes);
    for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.01), lam(0xeeeeee)); e.position.set(s * 0.05, 0.03, -0.152); headG.add(e); }
  } else {
    const hair = new THREE.Mesh(new THREE.BoxGeometry(0.28, 0.08, 0.29), lam(0x4a3a2a)); hair.position.y = 0.16; headG.add(hair);
    for (const s of [-1, 1]) { const e = new THREE.Mesh(new THREE.BoxGeometry(0.04, 0.03, 0.01), lam(0x1a1a1a)); e.position.set(s * 0.06, 0.03, -0.14); headG.add(e); }
  }
  const arms = [];
  for (const s of [-1, 1]) {
    const sh = new THREE.Group(); sh.position.set(s * 0.32, 1.48, 0); g.add(sh);
    const arm = new THREE.Mesh(new THREE.BoxGeometry(0.14, 0.62, 0.15), shirt); arm.position.y = -0.3; sh.add(arm);
    const hand = new THREE.Mesh(new THREE.BoxGeometry(0.11, 0.1, 0.11), intr ? lam(0x101012) : skin); hand.position.y = -0.63; sh.add(hand);
    arms.push(sh);
  }
  const toolHolder = new THREE.Group(); toolHolder.position.set(0, -0.64, -0.02); toolHolder.rotation.x = -Math.PI / 2; arms[1].add(toolHolder);
  // flashlight cone (visual) + real spotlight
  const spot = new THREE.SpotLight(0xfff2d0, 0, 22, 0.42, 0.55, 1.6);
  spot.position.set(0.15, 1.45, -0.2); g.add(spot);
  const tgt = new THREE.Object3D(); tgt.position.set(0.15, 1.2, -5); g.add(tgt); spot.target = tgt;
  const beam = new THREE.Mesh(new THREE.ConeGeometry(1.2, 6, 16, 1, true), new THREE.MeshBasicMaterial({ color: 0xfff0c0, transparent: true, opacity: 0.05, depthWrite: false, blending: THREE.AdditiveBlending, side: THREE.DoubleSide }));
  beam.rotation.x = -Math.PI / 2; beam.position.set(0.15, 1.45, -3.2); g.add(beam);
  // name tag
  const c = document.createElement('canvas'); c.width = 256; c.height = 64;
  const x = c.getContext('2d'); x.font = 'bold 30px system-ui, sans-serif'; x.textAlign = 'center';
  x.fillStyle = 'rgba(0,0,0,.5)'; x.fillRect(28, 12, 200, 42); x.fillStyle = intr ? '#ff7070' : '#80c8ff'; x.fillText(name.slice(0, 14), 128, 44);
  const tag = new THREE.Sprite(new THREE.SpriteMaterial({ map: new THREE.CanvasTexture(c), depthTest: false, transparent: true }));
  tag.scale.set(1.2, 0.3, 1); tag.position.y = 2.15; g.add(tag);
  // "revealed" outline: a red silhouette drawn on top of walls
  const ghostMat = new THREE.MeshBasicMaterial({ color: 0xff2020, transparent: true, opacity: 0.45, depthTest: false });
  const ghost = new THREE.Mesh(new THREE.BoxGeometry(0.6, 1.85, 0.35), ghostMat); ghost.position.y = 0.93; ghost.renderOrder = 10; ghost.visible = false; g.add(ghost);

  const hit = new THREE.Mesh(new THREE.BoxGeometry(0.7, 1.9, 0.6), new THREE.MeshBasicMaterial({ visible: false })); hit.position.y = 0.95; g.add(hit);
  hit.userData = { type: 'player' };

  let toolKind = '', walkT = 0, swingT = 0;
  const target = { x: 0, y: 0, z: 0, ry: 0, rx: 0 };
  return {
    group: g, hit, spot, tag,
    setState(s) {
      target.x = s.x; target.z = s.z; target.ry = s.ry; target.rx = s.rx; target.y = s.y || 0;
      if (Math.abs(target.y - g.position.y) > 2.2 || Math.hypot(target.x - g.position.x, target.z - g.position.z) > 4) g.position.set(target.x, target.y, target.z); // climbed or jumped floors
      if (s.tool !== toolKind) {
        toolKind = s.tool; toolHolder.clear();
        const t = makeTool(s.tool === 'bat' || s.tool === 'crowbar' || s.tool === 'lockpick' || s.tool === 'cutters' || s.tool === 'decoy' ? s.tool : 'item');
        toolHolder.add(t);
      }
      spot.intensity = s.flash ? 60 : 0; beam.visible = s.flash;
      this.crouch = s.crouch; this.moving = s.moving; this.stun = s.stun;
    },
    snap(s) { g.position.set(s.x, s.y || 0, s.z); g.rotation.y = s.ry; target.x = s.x; target.y = s.y || 0; target.z = s.z; target.ry = s.ry; },
    swing() { swingT = 0.35; },
    reveal(on) { ghost.visible = on; },
    update(dt) {
      const k = Math.min(1, dt * 12);
      g.position.x += (target.x - g.position.x) * k; g.position.z += (target.z - g.position.z) * k; g.position.y += (target.y - g.position.y) * k;
      let d = target.ry - g.rotation.y; d = Math.atan2(Math.sin(d), Math.cos(d)); g.rotation.y += d * k;
      headG.rotation.x = target.rx * 0.6;
      if (this.moving) walkT += dt * 8; else walkT *= 0.9;
      const sw = Math.sin(walkT) * 0.5;
      legs[0].rotation.x = sw; legs[1].rotation.x = -sw; arms[0].rotation.x = -sw * 0.6;
      if (swingT > 0) { swingT -= dt; const p = 1 - swingT / 0.35; arms[1].rotation.x = -2.2 + p * 3.0; }
      else arms[1].rotation.x = -0.6 + target.rx * 0.5;
      const cr = this.crouch ? 0.35 : 0;
      g.scale.y += ((1 - cr * 0.6) - g.scale.y) * k;
      if (this.stun) { g.rotation.z = Math.min(1.4, g.rotation.z + dt * 4); } else g.rotation.z *= 0.85;
      beam.material.opacity = 0.04 + Math.random() * 0.01;
    },
  };
}

// ---- first-person hands + tool ----
export function makeViewModel(camera) {
  const holder = new THREE.Group(); camera.add(holder);
  holder.position.set(0.28, -0.3, -0.5); holder.scale.setScalar(0.6);
  const hand = new THREE.Mesh(new THREE.BoxGeometry(0.09, 0.09, 0.16), lam(0x1a1a1e)); hand.position.set(0, 0, 0.04); holder.add(hand);
  const toolG = new THREE.Group(); holder.add(toolG);
  // flashlight in the left hand
  const left = new THREE.Group(); left.position.set(-0.3, -0.32, -0.55); left.scale.setScalar(0.75); camera.add(left);
  const torch = new THREE.Mesh(new THREE.CylinderGeometry(0.025, 0.03, 0.2, 10), lam(0x222222)); torch.rotation.x = Math.PI / 2; left.add(torch);
  const lens = new THREE.Mesh(new THREE.CircleGeometry(0.026, 10), new THREE.MeshBasicMaterial({ color: 0x333333 })); lens.position.z = -0.101; lens.rotation.y = Math.PI; left.add(lens);
  let kind = '', swingT = 0, bobT = 0, workT = 0;
  return {
    setTool(k, skin) {
      if (k === kind) return; kind = k; toolG.clear();
      hand.material.color.set(skin);
      const t = makeTool(k); t.rotation.x = -0.75; t.rotation.z = 0.25; t.position.set(0, -0.05, -0.02); toolG.add(t);
    },
    setFlash(on) { lens.material.color.set(on ? 0xfff6d0 : 0x333333); },
    swing() { swingT = 0.3; },
    working(on) { workT = on ? workT : 0; this.isWorking = on; },
    update(dt, moving, sprint) {
      if (moving) bobT += dt * (sprint ? 13 : 8);
      const bx = Math.sin(bobT) * 0.012, by = Math.abs(Math.cos(bobT)) * 0.012;
      holder.position.set(0.28 + bx, -0.3 - by, -0.5);
      left.position.set(-0.3 - bx, -0.32 - by, -0.55);
      if (swingT > 0) {
        swingT -= dt; const p = 1 - swingT / 0.3;
        toolG.rotation.set(-Math.sin(p * Math.PI) * 1.4, Math.sin(p * Math.PI) * 0.5, 0);
        holder.position.x -= Math.sin(p * Math.PI) * 0.15;
      } else if (this.isWorking) {
        workT += dt;
        toolG.rotation.set(-0.5 + Math.sin(workT * 14) * 0.12, 0.2, Math.sin(workT * 9) * 0.1);
        holder.position.z = -0.42;
      } else toolG.rotation.set(0, 0, 0);
    },
  };
}
