// src/core/animator.js — 逐帧动画唯一封装（原生 Canvas / three.js billboard 路径）。
// 规则：所有角色/光效表现必须由「每帧一张完整独立透明 PNG」序列驱动，
//       循环动作 ≥ 4 帧、一次性动作 ≥ 3 帧，低于下限直接抛错，防止退化成两张图切换。
// 用法：const imgs = await loadFrameSet(manifest) → new FramePlayer(imgs, { fps, loop })

import { assetURL, AssetError } from "core/assets.js";

export const MIN_FRAMES = { loop: 4, once: 3 };

export const frameFile = (char, action, i) => `${char}_${action}_${String(i + 1).padStart(2, "0")}.png`;

const loadImg = (src) => new Promise((res, rej) => {
  const im = new Image();
  im.onload = () => res(im);
  im.onerror = () => rej(new Error(`frame load failed: ${src}`));
  im.src = src;
});

/** 按 frame-manifest.json 预载全部帧，返回 { "char_action": [Image...] , "fx_fire": [...] } */
export async function loadFrameSet(manifest, onProgress) {
  const dir = manifest.dir || "assets/images/frames/";
  const jobs = [];
  // 逐张收集失败：Promise.all 会在第一张 404 时丢掉其余结果，报错只剩一个文件名，
  // 排查时看不出是「少一张」还是「整批路径都不对」。
  const add = (key, files) => {
    files.forEach((f) => {
      const rel = dir + f;
      jobs.push(
        loadImg(assetURL(rel))
          .then((im) => ({ key, im, rel }))
          .catch(() => ({ key, rel, failed: true }))
          .finally(() => { if (onProgress) onProgress(); })
      );
    });
  };
  for (const [char, def] of Object.entries(manifest.characters || {})) {
    if (def.reuseOf) continue;
    for (const [action, a] of Object.entries(def.actions || {})) {
      const n = a.frames || 0;
      const kind = a.type === "once" ? "once" : "loop";
      if (n < MIN_FRAMES[kind]) throw new Error(`[animator] ${char}.${action} 只有 ${n} 帧，低于 ${kind} 下限`);
      add(`${char}_${action}`, Array.from({ length: n }, (_, i) => frameFile(char, action, i)));
    }
  }
  for (const [fx, a] of Object.entries(manifest.fx || {})) {
    const n = a.frames || 0;
    if (n < MIN_FRAMES.once) throw new Error(`[animator] fx.${fx} 只有 ${n} 帧，低于下限`);
    add(`fx_${fx}`, Array.from({ length: n }, (_, i) => `fx/${fx}_${String(i + 1).padStart(2, "0")}.png`));
  }
  const results = await Promise.all(jobs);
  const missing = results.filter((r) => r.failed).map((r) => r.rel);
  if (missing.length) throw new AssetError(missing);
  const set = {};
  for (const { key, im } of results) (set[key] = set[key] || []).push(im);
  return set;
}

/**
 * 帧序列播放器：requestAnimationFrame 驱动，帧率固定，支持 loop / once（播完停尾帧）。
 * draw(ctx, w, h) 供 2D 覆盖层使用；textureOf() 供 three.js billboard 使用。
 */
export class FramePlayer {
  constructor(frames, { fps = 12, loop = true, yoyo = false, onDone = null } = {}) {
    if (!frames || frames.length < (loop ? MIN_FRAMES.loop : MIN_FRAMES.once)) {
      throw new Error(`[animator] 帧序列不足 ${frames?.length} 帧`);
    }
    this.frames = frames;
    this.fps = fps;
    this.loop = loop;
    this.yoyo = yoyo;
    this.onDone = onDone;
    this.t = 0; this.index = 0; this.dir = 1; this.playing = true; this.done = false;
  }
  advance(dt) {
    if (!this.playing || this.done) return;
    this.t += dt;
    const step = 1 / this.fps;
    while (this.t >= step) {
      this.t -= step;
      if (this.yoyo && (this.index + this.dir >= this.frames.length || this.index + this.dir < 0)) this.dir *= -1;
      else this.index += this.dir;
      if (!this.yoyo && this.index >= this.frames.length) {
        if (this.loop) this.index = 0;
        else { this.index = this.frames.length - 1; this.done = true; this.playing = false; this.onDone?.(); break; }
      }
    }
  }
  current() { return this.frames[Math.min(this.index, this.frames.length - 1)]; }
  textureOf(THREE, cache) {
    const im = this.current();
    if (!cache.map || cache.map.image !== im) {
      if (cache.tex) cache.tex.dispose();
      cache.tex = new THREE.CanvasTexture(im);
      cache.tex.colorSpace = THREE.SRGBColorSpace;
      cache.tex.minFilter = THREE.LinearFilter;
      cache.map = { image: im, tex: cache.tex };
    }
    return cache.tex;
  }
  draw(ctx, x, y, w, h) { ctx.drawImage(this.current(), x, y, w, h); }
}

/** 全帧播放进度聚合：总文件数已知时用；本作直接用 loadFrameSet 的计数包装 */
export function progressCounter(total, cb) {
  let done = 0;
  return () => { done++; cb(Math.min(1, done / total)); };
}
