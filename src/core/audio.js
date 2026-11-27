// src/core/audio.js — 运行时 WebAudio 合成，零音频文件。
// 旧版是离线 WAV：相位写成 2π·f(t)·t（滑音时频率翻倍且断相）、包络硬切、22.05kHz 下锯齿严重混叠，
// 所以又刺又脏。这里全部改成实时合成：正确的频率斜坡 + 指数包络 + 共享卷积混响 + 总线压缩，
// 每次播放带轻微随机，长时间反复听不会疲劳。
import { GAME } from "config/game.config.js";

const MUTE_KEY = "fe-muted";
const MAX_VOICES = 20;

let ctx = null, master = null, dry = null, conv = null, musicBus = null;
let noiseBuf = null, shaperCurve = null;
let music = null, musicTimers = [];
let voices = 0;
let userMuted = localStorage.getItem(MUTE_KEY) === "1";
let ducked = false;                                   // 广告播放期间的临时静音，与用户偏好分开

/* ---------------- 总线 ---------------- */

function impulse(seconds = 2.4, decay = 2.6) {
  const rate = ctx.sampleRate, len = Math.floor(rate * seconds);
  const buf = ctx.createBuffer(2, len, rate);
  for (let ch = 0; ch < 2; ch++) {
    const d = buf.getChannelData(ch);
    let lp = 0;
    for (let i = 0; i < len; i++) {
      const n = (Math.random() * 2 - 1) * Math.pow(1 - i / len, decay);
      lp += (n - lp) * 0.32;                          // 一阶低通：石墙房间的暗尾巴，不是金属板
      d[i] = lp;
    }
    [0.011, 0.019, 0.033, 0.048].forEach((tm, k) => {  // 早期反射，给出房间尺寸感
      const i = Math.floor(tm * rate) + ch * 41;
      if (i < len) d[i] += (k % 2 ? -1 : 1) * 0.45 / (k + 1);
    });
  }
  return buf;
}

function ensure() {
  if (ctx) return ctx;
  const AC = window.AudioContext || window.webkitAudioContext;
  if (!AC) return null;
  ctx = new AC();

  const comp = ctx.createDynamicsCompressor();
  comp.threshold.value = -16; comp.knee.value = 26; comp.ratio.value = 6;
  comp.attack.value = 0.004; comp.release.value = 0.25;
  comp.connect(ctx.destination);

  master = ctx.createGain();
  master.gain.value = targetGain();
  master.connect(comp);

  dry = ctx.createGain(); dry.connect(master);
  conv = ctx.createConvolver(); conv.buffer = impulse();
  const wet = ctx.createGain(); wet.gain.value = 0.85;
  conv.connect(wet); wet.connect(master);

  musicBus = ctx.createGain(); musicBus.gain.value = 0.0001; musicBus.connect(master);

  noiseBuf = ctx.createBuffer(1, ctx.sampleRate * 2, ctx.sampleRate);
  const nd = noiseBuf.getChannelData(0);
  for (let i = 0; i < nd.length; i++) nd[i] = Math.random() * 2 - 1;

  shaperCurve = new Float32Array(1024);
  for (let i = 0; i < 1024; i++) {
    const x = (i / 1023) * 2 - 1;
    shaperCurve[i] = Math.tanh(x * 2.2) * 0.82;        // 软削波：尖啸有 grit 但不炸
  }
  return ctx;
}

const targetGain = () => (userMuted || ducked ? 0 : GAME.audio.master);

function applyGain(ramp = 0.12) {
  if (!ctx) return;
  master.gain.cancelScheduledValues(ctx.currentTime);
  master.gain.setTargetAtTime(targetGain(), ctx.currentTime, ramp / 3);
}

/* ---------------- 合成小工具 ---------------- */

const rnd = (a, b) => a + Math.random() * (b - a);

function tone(c, nodes, { type = "sine", freq, to, glide, t0, dur, peak, attack = 0.008, hold = 0, dest, detune = 0 }) {
  const o = c.createOscillator();
  o.type = type;
  o.detune.value = detune;
  o.frequency.setValueAtTime(freq, t0);
  if (to) o.frequency.exponentialRampToValueAtTime(Math.max(20, to), t0 + (glide ?? dur));
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + attack);
  if (hold) g.gain.setValueAtTime(Math.max(peak, 0.0002), t0 + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + hold + dur);
  o.connect(g); g.connect(dest);
  o.start(t0); o.stop(t0 + attack + hold + dur + 0.02);
  nodes.push(o, g);
  return { osc: o, gain: g };
}

function hiss(c, nodes, { t0, dur, peak, attack = 0.01, hold = 0, type = "bandpass", freq, to, Q = 1, dest }) {
  const s = c.createBufferSource();
  s.buffer = noiseBuf; s.loop = true;
  s.playbackRate.value = rnd(0.85, 1.15);
  const f = c.createBiquadFilter();
  f.type = type; f.Q.value = Q;
  f.frequency.setValueAtTime(freq, t0);
  if (to) f.frequency.exponentialRampToValueAtTime(Math.max(30, to), t0 + dur);
  const g = c.createGain();
  g.gain.setValueAtTime(0.0001, t0);
  g.gain.exponentialRampToValueAtTime(Math.max(peak, 0.0002), t0 + attack);
  if (hold) g.gain.setValueAtTime(Math.max(peak, 0.0002), t0 + attack + hold);
  g.gain.exponentialRampToValueAtTime(0.0001, t0 + attack + hold + dur);
  s.connect(f); f.connect(g); g.connect(dest);
  s.start(t0, rnd(0, 1)); s.stop(t0 + attack + hold + dur + 0.02);
  nodes.push(s, f, g);
  return { src: s, filter: f, gain: g };
}

/** 低频调制器：接到任意 AudioParam 上做颤动/呼吸 */
function lfo(c, nodes, { t0, dur, freq, depth, param, base }) {
  const o = c.createOscillator(); o.frequency.value = freq;
  const g = c.createGain(); g.gain.value = depth;
  if (base != null) param.value = base;
  o.connect(g); g.connect(param);
  o.start(t0); o.stop(t0 + dur);
  nodes.push(o, g);
}

/* ---------------- 音色 ---------------- */
// 每个 build 返回时长（秒）。out 已接好干声与混响发送。

const VOICES = {
  // UI / 锁门：木质轻叩，短而不刺
  sfx_click(c, t0, out, nodes) {
    tone(c, nodes, { type: "sine", freq: rnd(1120, 1240), to: 620, glide: 0.05, t0, dur: 0.07, peak: 0.20, attack: 0.003, dest: out });
    hiss(c, nodes, { t0, dur: 0.03, peak: 0.09, attack: 0.001, freq: 2600, Q: 1.1, dest: out });
    return 0.14;
  },

  // 拾取：暖铃，三个非整数泛音 + 槌击瞬态
  sfx_pickup(c, t0, out, nodes) {
    const base = rnd(760, 820);
    [[1, 0.26, 0.55], [2.004, 0.14, 0.34], [2.99, 0.07, 0.22]].forEach(([mul, peak, dur], i) => {
      tone(c, nodes, { type: "sine", freq: base * mul, t0: t0 + i * 0.006, dur, peak, attack: 0.006, dest: out, detune: rnd(-6, 6) });
    });
    hiss(c, nodes, { t0, dur: 0.035, peak: 0.06, attack: 0.001, type: "highpass", freq: 3200, dest: out });
    return 0.75;
  },

  // 开门：木轴吱呀（带卡顿颤动）+ 门闩落位
  sfx_door(c, t0, out, nodes) {
    const lp = c.createBiquadFilter(); lp.type = "bandpass"; lp.Q.value = 6;
    lp.frequency.setValueAtTime(430, t0);
    lp.frequency.linearRampToValueAtTime(1150, t0 + 0.62);
    lp.connect(out); nodes.push(lp);
    const creak = tone(c, nodes, { type: "sawtooth", freq: 76, to: 134, glide: 0.66, t0, dur: 0.6, peak: 0.16, attack: 0.09, hold: 0.16, dest: lp });
    lfo(c, nodes, { t0, dur: 0.9, freq: 6.5, depth: 9, param: creak.osc.frequency });
    lfo(c, nodes, { t0, dur: 0.9, freq: 13, depth: 0.07, param: creak.gain.gain, base: 0.13 });
    const tl = t0 + 0.7;
    tone(c, nodes, { type: "sine", freq: 190, to: 68, glide: 0.1, t0: tl, dur: 0.16, peak: 0.30, attack: 0.002, dest: out });
    hiss(c, nodes, { t0: tl, dur: 0.1, peak: 0.14, attack: 0.001, type: "lowpass", freq: 1100, dest: out });
    return 1.1;
  },

  // 火炬：风声扫频 + 噼啪 + 低频轰
  sfx_burn(c, t0, out, nodes) {
    const body = hiss(c, nodes, { t0, dur: 1.05, peak: 0.26, attack: 0.09, hold: 0.16, freq: 260, to: 1750, Q: 0.9, dest: out });
    body.filter.frequency.exponentialRampToValueAtTime(430, t0 + 1.25);
    tone(c, nodes, { type: "sine", freq: 92, to: 48, glide: 0.4, t0, dur: 0.5, peak: 0.16, attack: 0.03, dest: out });
    for (let i = 0; i < 7; i++) {
      hiss(c, nodes, { t0: t0 + rnd(0.08, 1.0), dur: 0.035, peak: rnd(0.03, 0.09), attack: 0.001, type: "highpass", freq: rnd(1800, 4200), dest: out });
    }
    return 1.4;
  },

  // 恶灵尖啸：失谐锯齿簇 + 软削波 + 共振峰下滑 + 气声
  sfx_scream(c, t0, out, nodes) {
    const sh = c.createWaveShaper(); sh.curve = shaperCurve; sh.oversample = "2x";
    const bp = c.createBiquadFilter(); bp.type = "bandpass"; bp.Q.value = 2.6;
    bp.frequency.setValueAtTime(880, t0);
    bp.frequency.exponentialRampToValueAtTime(1750, t0 + 0.12);
    bp.frequency.exponentialRampToValueAtTime(620, t0 + 0.85);
    const amp = c.createGain();
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(0.34, t0 + 0.02);
    amp.gain.setValueAtTime(0.34, t0 + 0.2);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + 0.92);
    sh.connect(bp); bp.connect(amp); amp.connect(out);
    nodes.push(sh, bp, amp);
    lfo(c, nodes, { t0, dur: 0.95, freq: 17, depth: 0.09, param: amp.gain });
    const base = rnd(495, 545);
    [-16, 0, 15].forEach((det) => {
      const o = c.createOscillator(); o.type = "sawtooth"; o.detune.value = det;
      o.frequency.setValueAtTime(base, t0);
      o.frequency.exponentialRampToValueAtTime(base * 1.75, t0 + 0.1);
      o.frequency.exponentialRampToValueAtTime(base * 0.45, t0 + 0.88);
      o.connect(sh); o.start(t0); o.stop(t0 + 0.95);
      nodes.push(o);
    });
    hiss(c, nodes, { t0, dur: 0.8, peak: 0.10, attack: 0.03, type: "highpass", freq: 1400, to: 2600, dest: out });
    return 1.0;
  },

  // 过关：C 大调抬升，柔和垫音
  sfx_win(c, t0, out, nodes) {
    const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 3200; lp.connect(out); nodes.push(lp);
    [392, 523.25, 659.25, 783.99].forEach((f, i) => {
      const t = t0 + i * 0.11;
      tone(c, nodes, { type: "triangle", freq: f, t0: t, dur: i === 3 ? 1.1 : 0.6, peak: 0.17, attack: 0.02, dest: lp, detune: rnd(-4, 4) });
      tone(c, nodes, { type: "sine", freq: f * 2, t0: t, dur: 0.35, peak: 0.05, attack: 0.01, dest: lp });
    });
    return 1.7;
  },

  // 失败：低频坠落 + 小二度拍频，压抑不刺耳
  sfx_lose(c, t0, out, nodes) {
    tone(c, nodes, { type: "sine", freq: 96, to: 36, glide: 1.0, t0, dur: 1.4, peak: 0.34, attack: 0.012, dest: out });
    const lp = c.createBiquadFilter(); lp.type = "lowpass";
    lp.frequency.setValueAtTime(760, t0);
    lp.frequency.exponentialRampToValueAtTime(190, t0 + 1.6);
    lp.connect(out); nodes.push(lp);
    [110, 116.6].forEach((f) => tone(c, nodes, { type: "sawtooth", freq: f, to: f * 0.72, glide: 1.5, t0: t0 + 0.05, dur: 1.5, peak: 0.11, attack: 0.22, dest: lp }));
    hiss(c, nodes, { t0, dur: 1.2, peak: 0.07, attack: 0.5, type: "lowpass", freq: 520, to: 180, dest: out });
    return 1.9;
  },

  // 低血量心跳：两下闷响，代替原来的点击音
  heartbeat(c, t0, out, nodes) {
    const lp = c.createBiquadFilter(); lp.type = "lowpass"; lp.frequency.value = 220; lp.connect(out); nodes.push(lp);
    tone(c, nodes, { type: "sine", freq: 64, to: 34, glide: 0.09, t0, dur: 0.13, peak: 0.5, attack: 0.006, dest: lp });
    tone(c, nodes, { type: "sine", freq: 56, to: 30, glide: 0.08, t0: t0 + 0.23, dur: 0.12, peak: 0.32, attack: 0.006, dest: lp });
    return 0.45;
  }
};

const SEND = { sfx_click: 0.12, sfx_pickup: 0.34, sfx_door: 0.42, sfx_burn: 0.3, sfx_scream: 0.55, sfx_win: 0.5, sfx_lose: 0.6, heartbeat: 0.1 };

export function sfx(name, { volume = 1 } = {}) {
  const build = VOICES[name];
  if (!build || userMuted || ducked || voices >= MAX_VOICES) return;
  const c = ensure();
  if (!c) return;
  if (c.state === "suspended") c.resume();

  const out = c.createGain(); out.gain.value = volume; out.connect(dry);
  const send = c.createGain(); send.gain.value = SEND[name] ?? 0.25;
  out.connect(send); send.connect(conv);
  const nodes = [out, send];
  const t0 = c.currentTime + 0.002;
  const dur = build(c, t0, out, nodes);
  voices++;
  setTimeout(() => {
    voices--;
    nodes.forEach((n) => { try { n.disconnect(); } catch { /* 已断开 */ } });
  }, dur * 1000 + 150);
}

/* ---------------- 环境音床（连续合成，无循环接缝） ---------------- */

export function musicStart(name = "bgm", { volume = 0.5 } = {}) {
  if (userMuted) return;                         // 静音时连图都不建，解除静音时再搭
  const c = ensure();
  if (!c) return;
  if (c.state === "suspended") c.resume();
  if (music) {                                   // 已在响就只调音量，避免每关重启环境音
    musicBus.gain.setTargetAtTime(volume, c.currentTime, 0.4);
    return;
  }
  const nodes = [];
  const t0 = c.currentTime;
  const bed = c.createGain(); bed.gain.value = 1; bed.connect(musicBus);
  const send = c.createGain(); send.gain.value = 0.5; bed.connect(send); send.connect(conv);
  nodes.push(bed, send);

  // 低频 drone：两个失谐根音产生缓慢拍频
  const droneLp = c.createBiquadFilter(); droneLp.type = "lowpass"; droneLp.frequency.value = 240; droneLp.Q.value = 3;
  droneLp.connect(bed); nodes.push(droneLp);
  [[55, 0.30], [55.37, 0.24], [82.5, 0.13]].forEach(([f, g]) => {
    const o = c.createOscillator(); o.type = f > 80 ? "triangle" : "sine"; o.frequency.value = f;
    const gain = c.createGain(); gain.gain.value = g;
    o.connect(gain); gain.connect(droneLp); o.start(t0);
    nodes.push(o, gain);
  });
  const breathe = c.createOscillator(); breathe.frequency.value = 0.045;
  const breatheAmt = c.createGain(); breatheAmt.gain.value = 95;
  breathe.connect(breatheAmt); breatheAmt.connect(droneLp.frequency); breathe.start(t0);
  nodes.push(breathe, breatheAmt);

  // 高处垫音：缓慢明暗
  const padLp = c.createBiquadFilter(); padLp.type = "lowpass"; padLp.frequency.value = 620; padLp.Q.value = 2;
  const padGain = c.createGain(); padGain.gain.value = 0.05;
  padLp.connect(padGain); padGain.connect(bed); nodes.push(padLp, padGain);
  [110, 164.81].forEach((f, i) => {
    const o = c.createOscillator(); o.type = "sawtooth"; o.frequency.value = f; o.detune.value = i ? 7 : -7;
    o.connect(padLp); o.start(t0); nodes.push(o);
  });
  const padLfo = c.createOscillator(); padLfo.frequency.value = 0.07;
  const padAmt = c.createGain(); padAmt.gain.value = 0.032;
  padLfo.connect(padAmt); padAmt.connect(padGain.gain); padLfo.start(t0);
  nodes.push(padLfo, padAmt);

  // 风：带通噪声，缓慢游走
  const wind = c.createBufferSource(); wind.buffer = noiseBuf; wind.loop = true; wind.playbackRate.value = 0.7;
  const windBp = c.createBiquadFilter(); windBp.type = "bandpass"; windBp.frequency.value = 520; windBp.Q.value = 0.8;
  const windGain = c.createGain(); windGain.gain.value = 0.05;
  wind.connect(windBp); windBp.connect(windGain); windGain.connect(bed); wind.start(t0);
  nodes.push(wind, windBp, windGain);
  const windLfo = c.createOscillator(); windLfo.frequency.value = 0.085;
  const windAmt = c.createGain(); windAmt.gain.value = 260;
  windLfo.connect(windAmt); windAmt.connect(windBp.frequency); windLfo.start(t0);
  nodes.push(windLfo, windAmt);

  musicBus.gain.cancelScheduledValues(t0);
  musicBus.gain.setValueAtTime(0.0001, t0);
  musicBus.gain.setTargetAtTime(volume, t0, 1.2);
  music = { nodes, volume };

  // 远处的钟与吱呀：不定时，让安静变得不安
  const schedule = () => {
    const wait = rnd(9000, 19000);
    const id = setTimeout(() => {
      if (!music) return;
      distant(c, bed);
      schedule();
    }, wait);
    musicTimers.push(id);
  };
  schedule();
}

function distant(c, dest) {
  const nodes = [];
  const t0 = c.currentTime + 0.01;
  if (Math.random() < 0.55) {
    const f = [220, 293.66, 329.63][Math.floor(Math.random() * 3)];
    tone(c, nodes, { type: "sine", freq: f, t0, dur: 2.6, peak: 0.055, attack: 0.05, dest });
    tone(c, nodes, { type: "sine", freq: f * 2.76, t0, dur: 1.4, peak: 0.02, attack: 0.03, dest });
  } else {
    const lp = c.createBiquadFilter(); lp.type = "bandpass"; lp.frequency.value = rnd(500, 900); lp.Q.value = 7;
    lp.connect(dest); nodes.push(lp);
    const v = tone(c, nodes, { type: "sawtooth", freq: rnd(70, 100), to: rnd(120, 160), glide: 1.2, t0, dur: 1.3, peak: 0.05, attack: 0.35, dest: lp });
    lfo(c, nodes, { t0, dur: 1.7, freq: 5.5, depth: 7, param: v.osc.frequency });
  }
  setTimeout(() => nodes.forEach((n) => { try { n.disconnect(); } catch { /* 已断开 */ } }), 3600);
}

export function musicStop() {
  musicTimers.forEach(clearTimeout);
  musicTimers = [];
  if (!music || !ctx) { music = null; return; }
  const { nodes } = music;
  music = null;
  const t = ctx.currentTime;
  musicBus.gain.cancelScheduledValues(t);
  musicBus.gain.setTargetAtTime(0.0001, t, 0.25);
  setTimeout(() => {
    nodes.forEach((n) => { try { n.stop?.(); } catch { /* 已停止 */ } try { n.disconnect(); } catch { /* 已断开 */ } });
  }, 1200);
}

/* ---------------- 静音 ---------------- */

export const isMuted = () => userMuted;

export function setMuted(on) {
  userMuted = !!on;
  localStorage.setItem(MUTE_KEY, userMuted ? "1" : "0");
  if (userMuted) musicStop();
  applyGain();
  return userMuted;
}

export function toggleMute() {
  const on = setMuted(!userMuted);
  if (!on) musicStart("bgm", { volume: 0.3 });
  return on;
}

/** 广告播放期间临时静音，不改用户的静音偏好 */
export function muteAll() { ducked = true; applyGain(); }
export function unmuteAll() { ducked = false; applyGain(); }

export function resumeContext() {
  const c = ensure();
  if (c && c.state === "suspended") c.resume();
}