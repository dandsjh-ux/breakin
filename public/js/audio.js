// Sound: every effect is synthesised with WebAudio (no sound files), plus rain/wind ambience,
// a police siren that grows louder, and the narrator (recorded clips, else speech synthesis).
import { LINES } from './narration.js';

let ctx = null, master, sfxBus, ambBus, noiseBuf;
const listener = { x: 0, z: 0, yaw: 0 };
let amb = null;

export function initAudio() {
  if (ctx) { if (ctx.state === 'suspended') ctx.resume(); return; }
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return;
  ctx = new AC();
  master = ctx.createGain(); master.gain.value = 0.9; master.connect(ctx.destination);
  sfxBus = ctx.createGain(); sfxBus.gain.value = SFX_LEVEL; sfxBus.connect(master);
  ambBus = ctx.createGain(); ambBus.gain.value = AMB_LEVEL; ambBus.connect(master);
  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const d = noiseBuf.getChannelData(0);
  for (let i = 0; i < d.length; i++) d[i] = Math.random() * 2 - 1;
  startAmbience();
}
export function setVolume(v) { if (master) master.gain.value = v; }

// ducking: while the narrator talks, effects and ambience drop well back so every word is heard
const SFX_LEVEL = 0.8, AMB_LEVEL = 0.5;
let ducked = false;
function duck(on) {
  ducked = on;
  if (!ctx) return;
  const t = ctx.currentTime;
  sfxBus.gain.cancelScheduledValues(t); ambBus.gain.cancelScheduledValues(t);
  sfxBus.gain.setTargetAtTime(on ? SFX_LEVEL * 0.3 : SFX_LEVEL, t, on ? 0.06 : 0.35);
  ambBus.gain.setTargetAtTime(on ? AMB_LEVEL * 0.18 : AMB_LEVEL, t, on ? 0.08 : 0.5);
}
export function setListener(x, z, yaw) { listener.x = x; listener.z = z; listener.yaw = yaw; }

// route a sound through distance attenuation + stereo pan relative to the listener
function out(pos, vol = 1, range = 30) {
  const g = ctx.createGain();
  let gain = vol, pan = 0;
  if (pos) {
    const dx = pos.x - listener.x, dz = pos.z - listener.z, d = Math.hypot(dx, dz);
    gain = vol * Math.max(0, 1 - d / range) ** 1.6;
    // listener faces -z rotated by yaw: right vector = (cos yaw, -sin yaw)
    const rx = Math.cos(listener.yaw), rz = -Math.sin(listener.yaw);
    pan = d > 0.5 ? Math.max(-1, Math.min(1, (dx * rx + dz * rz) / d)) : 0;
  }
  g.gain.value = gain;
  if (ctx.createStereoPanner) { const p = ctx.createStereoPanner(); p.pan.value = pan * 0.8; g.connect(p); p.connect(sfxBus); }
  else g.connect(sfxBus);
  return gain > 0.003 ? g : null;
}
function noise(dest, t0, dur, { type = 'bandpass', f = 1000, q = 1, f2, vol = 1, attack = 0.002 } = {}) {
  const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
  const flt = ctx.createBiquadFilter(); flt.type = type; flt.frequency.setValueAtTime(f, t0); flt.Q.value = q;
  if (f2) flt.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + attack); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  s.connect(flt); flt.connect(g); g.connect(dest);
  s.start(t0, Math.random()); s.stop(t0 + dur + 0.05);
}
function tone(dest, t0, dur, { type = 'sine', f = 440, f2, vol = 0.5, attack = 0.003 } = {}) {
  const o = ctx.createOscillator(); o.type = type; o.frequency.setValueAtTime(f, t0);
  if (f2) o.frequency.exponentialRampToValueAtTime(f2, t0 + dur);
  const g = ctx.createGain(); g.gain.setValueAtTime(0, t0); g.gain.linearRampToValueAtTime(vol, t0 + attack); g.gain.exponentialRampToValueAtTime(0.001, t0 + dur);
  o.connect(g); g.connect(dest); o.start(t0); o.stop(t0 + dur + 0.05);
}

const SFX = {
  step(d, t, o) { noise(d, t, 0.09, { type: 'lowpass', f: o.soft ? 380 : 650, vol: o.soft ? 0.25 : 0.5 }); },
  swing(d, t) { noise(d, t, 0.22, { f: 500, f2: 2200, q: 2, vol: 0.5, attack: 0.05 }); },
  thud(d, t) { tone(d, t, 0.18, { f: 120, f2: 50, vol: 0.9 }); noise(d, t, 0.12, { type: 'lowpass', f: 900, vol: 0.6 }); },
  glass(d, t) {
    noise(d, t, 0.5, { type: 'highpass', f: 3000, vol: 0.9 });
    for (let i = 0; i < 9; i++) tone(d, t + Math.random() * 0.35, 0.25, { f: 2500 + Math.random() * 4000, vol: 0.12 });
  },
  wood(d, t) { tone(d, t, 0.25, { f: 160, f2: 70, vol: 0.9 }); noise(d, t, 0.18, { f: 700, q: 1.5, vol: 0.7 }); },
  crack(d, t) { noise(d, t, 0.35, { f: 1200, q: 0.8, vol: 0.9 }); tone(d, t, 0.3, { f: 200, f2: 60, vol: 0.6 }); },
  metal(d, t) { for (const f of [523, 1187, 1789, 2633]) tone(d, t, 0.7, { f, vol: 0.12, type: 'triangle' }); noise(d, t, 0.05, { type: 'highpass', f: 4000, vol: 0.5 }); },
  snap(d, t) { noise(d, t, 0.06, { type: 'highpass', f: 2000, vol: 1 }); for (const f of [310, 870, 1460]) tone(d, t, 0.5, { f, vol: 0.18, type: 'square' }); },
  creak(d, t) {
    const o = ctx.createOscillator(); o.type = 'sawtooth'; o.frequency.setValueAtTime(70, t); o.frequency.linearRampToValueAtTime(110 + Math.random() * 40, t + 0.6);
    const f = ctx.createBiquadFilter(); f.type = 'bandpass'; f.frequency.value = 900; f.Q.value = 8;
    const g = ctx.createGain(); g.gain.setValueAtTime(0, t); g.gain.linearRampToValueAtTime(0.35, t + 0.1); g.gain.linearRampToValueAtTime(0, t + 0.65);
    o.connect(f); f.connect(g); g.connect(d); o.start(t); o.stop(t + 0.7);
  },
  click(d, t) { noise(d, t, 0.025, { type: 'highpass', f: 5000, vol: 0.6 }); },
  lock(d, t) { noise(d, t, 0.04, { type: 'highpass', f: 3000, vol: 0.8 }); tone(d, t + 0.05, 0.08, { f: 900, vol: 0.2, type: 'square' }); },
  pry(d, t) { // grinding metal on wood
    noise(d, t, 0.6, { f: 400, f2: 900, q: 6, vol: 0.7, attack: 0.08 });
    tone(d, t, 0.6, { f: 90, f2: 140, vol: 0.25, type: 'sawtooth' });
  },
  cut(d, t) { tone(d, t, 0.12, { f: 1800, f2: 600, vol: 0.4, type: 'square' }); noise(d, t, 0.08, { type: 'highpass', f: 2500, vol: 0.6 }); },
  splash(d, t) { noise(d, t, 0.5, { type: 'lowpass', f: 1400, f2: 300, vol: 0.9 }); tone(d, t, 0.2, { f: 300, f2: 90, vol: 0.5 }); },
  marbles(d, t) { for (let i = 0; i < 16; i++) tone(d, t + Math.random() * 0.8, 0.08, { f: 1800 + Math.random() * 2500, vol: 0.18 }); },
  alarm(d, t) { for (let i = 0; i < 6; i++) tone(d, t + i * 0.25, 0.2, { f: i % 2 ? 1100 : 1400, vol: 0.35, type: 'square' }); },
  powerDown(d, t) { tone(d, t, 1.2, { f: 220, f2: 30, vol: 0.5, type: 'sawtooth' }); noise(d, t, 0.15, { type: 'highpass', f: 3000, vol: 0.7 }); },
  powerUp(d, t) { tone(d, t, 0.8, { f: 40, f2: 120, vol: 0.4, type: 'sawtooth' }); },
  hurt(d, t) { tone(d, t, 0.25, { f: 180, f2: 90, vol: 0.7, type: 'triangle' }); noise(d, t, 0.15, { type: 'lowpass', f: 600, vol: 0.6 }); },
  pickup(d, t) { [660, 880, 1320].forEach((f, i) => tone(d, t + i * 0.08, 0.35, { f, vol: 0.3, type: 'triangle' })); },
  place(d, t) { tone(d, t, 0.1, { f: 180, f2: 120, vol: 0.5 }); noise(d, t, 0.06, { type: 'lowpass', f: 1500, vol: 0.4 }); },
  deny(d, t) { tone(d, t, 0.15, { f: 160, vol: 0.3, type: 'square' }); },
  beep(d, t) { tone(d, t, 0.12, { f: 880, vol: 0.25 }); },
  door(d, t) { SFX.creak(d, t); },
  thunder(d, t) { noise(d, t, 3.5, { type: 'lowpass', f: 160, f2: 40, vol: 1, attack: 0.3 }); noise(d, t, 0.5, { type: 'lowpass', f: 600, vol: 0.5, attack: 0.02 }); },
  heartbeat(d, t) { tone(d, t, 0.12, { f: 60, vol: 0.8 }); tone(d, t + 0.18, 0.12, { f: 55, vol: 0.6 }); },
  win(d, t) { [392, 523, 659, 784].forEach((f, i) => tone(d, t + i * 0.14, 0.6, { f, vol: 0.25, type: 'triangle' })); },
  lose(d, t) { [392, 330, 262, 196].forEach((f, i) => tone(d, t + i * 0.2, 0.7, { f, vol: 0.25, type: 'triangle' })); },
};

export function sfx(name, pos, vol = 1, range = 30) {
  if (!ctx || !SFX[name]) return;
  const d = out(pos, vol, range);
  if (d) SFX[name](d, ctx.currentTime + 0.01, {});
}
export function step(pos, soft, vol = 1) {
  if (!ctx) return;
  const d = out(pos, vol, 18);
  if (d) SFX.step(d, ctx.currentTime + 0.01, { soft });
}

// ---- ambience: rain, wind, crickets, siren --------------------------------------------
function startAmbience() {
  const t = ctx.currentTime;
  const mk = (type, f, q, vol) => {
    const s = ctx.createBufferSource(); s.buffer = noiseBuf; s.loop = true;
    const fl = ctx.createBiquadFilter(); fl.type = type; fl.frequency.value = f; fl.Q.value = q;
    const g = ctx.createGain(); g.gain.value = vol;
    s.connect(fl); fl.connect(g); g.connect(ambBus); s.start(t);
    return { g, fl };
  };
  const rain = mk('highpass', 1800, 0.5, 0.22);
  const rainLow = mk('lowpass', 500, 0.5, 0.12);
  const wind = mk('lowpass', 300, 1, 0.25);
  const lfo = ctx.createOscillator(); lfo.frequency.value = 0.07;
  const lg = ctx.createGain(); lg.gain.value = 180; lfo.connect(lg); lg.connect(wind.fl.frequency); lfo.start(t);
  // siren: two detuned saws swept by an LFO
  const sirenG = ctx.createGain(); sirenG.gain.value = 0; sirenG.connect(ambBus);
  const so = ctx.createOscillator(); so.type = 'sawtooth'; so.frequency.value = 700;
  const sl = ctx.createOscillator(); sl.frequency.value = 0.45;
  const slg = ctx.createGain(); slg.gain.value = 260; sl.connect(slg); slg.connect(so.frequency);
  const sf = ctx.createBiquadFilter(); sf.type = 'lowpass'; sf.frequency.value = 1600;
  so.connect(sf); sf.connect(sirenG); so.start(t); sl.start(t);
  amb = { rain, rainLow, wind, sirenG, indoor: 0, cricketT: 0 };
}
// indoor: 0..1 (muffles rain), siren: 0..1, low: true when hurt (heartbeat)
let hbT = 0;
export function updateAmbience(dt, { indoor = 0, siren = 0, low = false }) {
  if (!ctx || !amb) return;
  amb.indoor += (indoor - amb.indoor) * Math.min(1, dt * 3);
  amb.rain.g.gain.value = 0.22 * (1 - amb.indoor * 0.75);
  amb.rain.fl.frequency.value = 1800 - amb.indoor * 1200;
  amb.rainLow.g.gain.value = 0.12 * (1 - amb.indoor * 0.4);
  amb.wind.g.gain.value = 0.25 * (1 - amb.indoor * 0.7);
  amb.sirenG.gain.value += (siren * 0.16 - amb.sirenG.gain.value) * Math.min(1, dt * 2);
  amb.cricketT -= dt;
  if (amb.cricketT <= 0) {
    amb.cricketT = 0.6 + Math.random() * 2.5;
    const d = out(null, 0.05 * (1 - amb.indoor));
    if (d) for (let i = 0; i < 3; i++) tone(d, ctx.currentTime + i * 0.06, 0.04, { f: 4200 + Math.random() * 300, vol: 0.5 });
  }
  if (low) { hbT -= dt; if (hbT <= 0) { hbT = 0.9; sfx('heartbeat', null, 0.6); } }
}

// ---- narrator ---------------------------------------------------------------------------
const clips = new Set(window.BI_CLIPS || []);
let current = null, queue = [], subtitleEl = null, subTimer = 0;
const recent = {};
let voice = null;
function pickVoice() {
  if (!window.speechSynthesis) return null;
  const vs = speechSynthesis.getVoices();
  return vs.find(v => /en-US/i.test(v.lang) && /Guy|David|Mark|Male|Christopher|Eric|Andrew|Brian/i.test(v.name))
    || vs.find(v => /en-US/i.test(v.lang)) || vs.find(v => /^en/i.test(v.lang)) || null;
}
if (window.speechSynthesis) { speechSynthesis.onvoiceschanged = () => { voice = pickVoice(); }; voice = pickVoice(); }

export function setSubtitleEl(el) { subtitleEl = el; }
export let narrationOn = true;
export function setNarration(on) { narrationOn = on; if (!on) stopNarration(); }

export function say(id, { priority = 1, cooldown = 8 } = {}) {
  if (!narrationOn || !LINES[id]) return;
  const now = performance.now() / 1000;
  if (recent[id] && now - recent[id] < cooldown) return;
  recent[id] = now;
  if (current && priority > current.priority) { stopNarration(); }
  if (current) { if (queue.length < 3) queue.push({ id, priority }); return; }
  play({ id, priority });
}
function stopNarration() {
  if (current && current.audio) { current.audio.pause(); }
  if (window.speechSynthesis) speechSynthesis.cancel();
  current = null; queue = []; duck(false);
}
function done() { current = null; const n = queue.shift(); if (n) play(n); else duck(false); }
function play(item) {
  current = item;
  duck(true);
  const text = LINES[item.id];
  if (subtitleEl) { subtitleEl.textContent = text; subtitleEl.classList.add('show'); clearTimeout(subTimer); subTimer = setTimeout(() => subtitleEl.classList.remove('show'), 1500 + text.length * 70); }
  if (clips.has(item.id)) {
    const a = new Audio(`audio/${item.id}.mp3`);
    a.volume = master ? Math.min(1, master.gain.value * 1.1) : 1; item.audio = a;
    a.onended = done; a.onerror = () => { item.audio = null; speak(item, text); };
    a.play().catch(() => speak(item, text));
  } else speak(item, text);
}
function speak(item, text) {
  if (!window.speechSynthesis) { setTimeout(() => { if (current === item) done(); }, 1200 + text.length * 55); return; }
  const u = new SpeechSynthesisUtterance(text);
  if (!voice) voice = pickVoice();
  if (voice) u.voice = voice;
  u.lang = 'en-US'; u.rate = 0.98; u.pitch = 0.8;
  u.onend = () => { if (current === item) done(); };
  u.onerror = () => { if (current === item) done(); };
  speechSynthesis.speak(u);
  setTimeout(() => { if (current === item) done(); }, 2500 + text.length * 90); // safety net
}
