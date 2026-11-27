// src/game/world.js — 程序化贴图 + 房间构建（墙/地板/门/家具/谜题物件/碰撞体）。
// 场景资产 0 次生图：全部贴图由 Canvas 程序化绘制；房间由 three.js 几何体拼装。
import * as THREE from "three";

/* ---------- 程序化贴图 ---------- */
function canvasTex(w, h, draw) {
  const c = document.createElement("canvas");
  c.width = w; c.height = h;
  draw(c.getContext("2d"), w, h);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  return t;
}

const rngFor = (seed) => { let s = seed >>> 0 || 1; return () => ((s = (s * 1664525 + 1013904223) >>> 0) / 4294967296); };

export const THEMES = {
  foyer:    { wall: [92, 34, 30],  floor: [58, 40, 24],  fog: 0x120a08, light: 0xffd9a0 },
  wing:     { wall: [46, 62, 50],  floor: [52, 44, 30],  fog: 0x0a1210, light: 0xcfe8d8 },
  basement: { wall: [58, 58, 64],  floor: [40, 40, 46],  fog: 0x0a0c10, light: 0x9fb4cc },
  attic:    { wall: [72, 52, 34],  floor: [64, 46, 28],  fog: 0x100c06, light: 0xffc98a },
  yard:     { wall: [40, 46, 58],  floor: [30, 40, 30],  fog: 0x060a12, light: 0xaec6ff }
};

/** 墙纸：竖条纹 + 污渍 + 剥落块 */
export function wallTexture(themeKey) {
  const [r, g, b] = THEMES[themeKey].wall;
  return canvasTex(256, 256, (ctx) => {
    const rnd = rngFor(themeKey.length * 7919 + r);
    ctx.fillStyle = `rgb(${r},${g},${b})`; ctx.fillRect(0, 0, 256, 256);
    for (let x = 0; x < 256; x += 24) { ctx.fillStyle = `rgb(${r * 0.82 | 0},${g * 0.82 | 0},${b * 0.82 | 0})`; ctx.fillRect(x, 0, 10, 256); }
    for (let i = 0; i < 26; i++) { // 污渍
      const gr = rnd() * 40;
      ctx.fillStyle = `rgba(0,0,0,${0.06 + rnd() * 0.14})`;
      ctx.beginPath(); ctx.ellipse(rnd() * 256, rnd() * 256, 6 + rnd() * 26, 8 + rnd() * 30, rnd() * 3, 0, 7); ctx.fill();
      void gr;
    }
    for (let i = 0; i < 7; i++) { // 剥落
      ctx.fillStyle = `rgba(${r * 0.6 | 0},${g * 0.6 | 0},${b * 0.6 | 0},.8)`;
      ctx.fillRect(rnd() * 240, rnd() * 240, 8 + rnd() * 26, 4 + rnd() * 16);
    }
  });
}

/** 地板：木板条 / 石板 */
export function floorTexture(themeKey) {
  const [r, g, b] = THEMES[themeKey].floor;
  return canvasTex(256, 256, (ctx) => {
    const rnd = rngFor(themeKey.length * 104729 + g);
    ctx.fillStyle = `rgb(${r},${g},${b})`; ctx.fillRect(0, 0, 256, 256);
    const plank = themeKey === "basement" ? 64 : 42;
    for (let y = 0; y < 256; y += plank) {
      ctx.fillStyle = `rgb(${r * (0.85 + rnd() * 0.3) | 0},${g * (0.85 + rnd() * 0.3) | 0},${b * (0.85 + rnd() * 0.3) | 0})`;
      ctx.fillRect(0, y, 256, plank - 2);
      ctx.fillStyle = "rgba(0,0,0,.45)"; ctx.fillRect(0, y + plank - 2, 256, 2);
      for (let i = 0; i < 3; i++) { ctx.fillStyle = "rgba(0,0,0,.18)"; ctx.fillRect(rnd() * 256, y + rnd() * plank, 30 + rnd() * 60, 1); }
    }
  });
}

/** 蛛网：半透明放射丝 */
export function webTexture() {
  return canvasTex(128, 128, (ctx) => {
    ctx.clearRect(0, 0, 128, 128);
    ctx.strokeStyle = "rgba(225,225,235,.75)"; ctx.lineWidth = 1.4;
    for (let i = 0; i < 8; i++) { const a = (i / 8) * Math.PI * 2; ctx.beginPath(); ctx.moveTo(64, 64); ctx.lineTo(64 + Math.cos(a) * 90, 64 + Math.sin(a) * 90); ctx.stroke(); }
    for (let rr = 10; rr < 64; rr += 9) {
      ctx.beginPath();
      for (let i = 0; i <= 8; i++) { const a = (i / 8) * Math.PI * 2; const x = 64 + Math.cos(a) * rr, y = 64 + Math.sin(a) * rr; i ? ctx.lineTo(x, y) : ctx.moveTo(x, y); }
      ctx.stroke();
    }
  });
}

/* ---------- 房间构建 ---------- */
const WALL_H = 3.2;

export function buildRoom(scene, level, opts = {}) {
  const [W, D] = level.size;
  const theme = THEMES[level.theme] || THEMES.foyer;
  const group = new THREE.Group();
  const colliders = [];              // {x,z,hw,hd} XZ 轴对齐盒
  const interactables = [];          // {mesh, type, data, active}
  const rnd = rngFor(level.id * 7919);

  const wallMat = new THREE.MeshLambertMaterial({ map: wallTexture(level.theme) });
  const floorMat = new THREE.MeshLambertMaterial({ map: floorTexture(level.theme) });
  const ceilMat = new THREE.MeshLambertMaterial({ color: 0x14100c });
  const propMat = new THREE.MeshLambertMaterial({ color: 0x2a2118 });
  const doorMat = new THREE.MeshLambertMaterial({ color: 0x3a2a1a });

  wallMat.map.repeat.set(W / 4, 1);
  floorMat.map.repeat.set(W / 2, D / 2);

  const addBox = (w, h, d, x, y, z, mat, { collide = false, hw = w / 2, hd = d / 2 } = {}) => {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    group.add(m);
    if (collide) colliders.push({ x, z, hw, hd });
    return m;
  };

  // 地板 / 天花
  const floor = new THREE.Mesh(new THREE.PlaneGeometry(W, D), floorMat);
  floor.rotation.x = -Math.PI / 2; group.add(floor);
  const ceil = new THREE.Mesh(new THREE.PlaneGeometry(W, D), ceilMat);
  ceil.rotation.x = Math.PI / 2; ceil.position.y = WALL_H; group.add(ceil);

  // 四面墙（北墙 = -Z，留门洞在北墙中央；yard 主题用栅栏+夜空）
  const T = 0.4;
  const doorW = 1.8, doorX = 0, doorZ = -D / 2;
  let exit = null;
  if (level.puzzle === "escape") {
    // 终局：露天院子，四周矮墙+远端停着车；出口 = 车
    addBox(W + 2 * T, 1.1, T, 0, 0.55, D / 2 + T / 2, propMat, { collide: true });
    addBox(T, 1.1, D + 2 * T, -W / 2 - T / 2, 0.55, 0, propMat, { collide: true });
    addBox(T, 1.1, D + 2 * T, W / 2 + T / 2, 0.55, 0, propMat, { collide: true });
    addBox(W / 2 - 1.6, 1.1, T, -(W / 4 + 0.8), 0.55, -D / 2 - T / 2, propMat, { collide: true });
    addBox(W / 2 - 1.6, 1.1, T, W / 4 + 0.8, 0.55, -D / 2 - T / 2, propMat, { collide: true });
    // 车（组合几何体）
    const car = new THREE.Group();
    const body = new THREE.Mesh(new THREE.BoxGeometry(2.2, 0.75, 1.1), new THREE.MeshLambertMaterial({ color: 0x7a1d1d }));
    const top = new THREE.Mesh(new THREE.BoxGeometry(1.2, 0.55, 1.0), new THREE.MeshLambertMaterial({ color: 0x2a2f38 }));
    body.position.y = 0.55; top.position.set(-0.2, 1.15, 0);
    car.add(body, top);
    for (const [wx, wz] of [[0.8, 0.55], [-0.8, 0.55], [0.8, -0.55], [-0.8, -0.55]]) {
      const wheel = new THREE.Mesh(new THREE.CylinderGeometry(0.28, 0.28, 0.18, 12), new THREE.MeshLambertMaterial({ color: 0x101010 }));
      wheel.rotation.x = Math.PI / 2; wheel.position.set(wx, 0.28, wz); car.add(wheel);
    }
    car.position.set(-2.5, 0, -D / 2 + 1.4);
    group.add(car);
    colliders.push({ x: -2.5, z: -D / 2 + 1.4, hw: 1.2, hd: 0.7 });
    const exit = { type: "car", mesh: car, data: {}, active: true };
    interactables.push(exit);
  } else {
    addBox(W + 2 * T, WALL_H, T, 0, WALL_H / 2, D / 2 + T / 2, wallMat, { collide: true });
    addBox(T, WALL_H, D, -W / 2 - T / 2, WALL_H / 2, 0, wallMat, { collide: true });
    addBox(T, WALL_H, D, W / 2 + T / 2, WALL_H / 2, 0, wallMat, { collide: true });
    // 北墙两段（中间门洞）
    const side = (W - doorW) / 2;
    addBox(side, WALL_H, T, doorX - doorW / 2 - side / 2, WALL_H / 2, doorZ - T / 2, wallMat, { collide: true });
    addBox(side, WALL_H, T, doorX + doorW / 2 + side / 2, WALL_H / 2, doorZ - T / 2, wallMat, { collide: true });
    addBox(doorW, 0.6, T, doorX, WALL_H - 0.3, doorZ - T / 2, wallMat);   // 门楣（不碰撞）

    // 出口门：可交互；解锁后旋转打开
    const door = addBox(doorW - 0.2, WALL_H - 0.8, 0.14, doorX, (WALL_H - 0.8) / 2, doorZ, doorMat);
    exit = { type: "door", mesh: door, data: { open: false, locked: true }, active: true };
    interactables.push(exit);
    // 门后冷光（逃出去的暗示）
    const glow = new THREE.Mesh(new THREE.PlaneGeometry(doorW - 0.4, WALL_H - 1),
      new THREE.MeshBasicMaterial({ color: 0xbfd8ff, transparent: true, opacity: 0 }));
    glow.position.set(doorX, WALL_H / 2, doorZ - T);
    group.add(glow);
    exit.data.glow = glow;
    // 门道触发器：门开着时玩家穿过即过关
    exit.data.trigger = { x: doorX, z: doorZ - T - 0.4, hw: doorW / 2, hd: 0.5 };
  }

  // 家具/杂物（碰撞体 + 视觉遮挡）
  const props = [];
  const propCount = level.props || 6;
  const spawnX = 0, spawnZ = D / 2 - 1.5;
  for (let i = 0; i < propCount; i++) {
    const pw = 0.7 + rnd() * 1.2, ph = 0.7 + rnd() * 1.1, pd = 0.7 + rnd() * 1.2;
    const px = (rnd() - 0.5) * (W - 3), pz = (rnd() - 0.5) * (D - 3);
    if (Math.hypot(px - doorX, pz - doorZ) < 2.4) continue;           // 别堵门
    // 出生点留站位：按家具半尺寸 + 玩家半径 0.35 + 起步余量算，中心距会让贴脸家具漏网
    if (Math.abs(px - spawnX) < pw / 2 + 1.1 && Math.abs(pz - spawnZ) < pd / 2 + 1.1) continue;
    const shade = 0.75 + rnd() * 0.5;
    const mat = new THREE.MeshLambertMaterial({ color: new THREE.Color(0x2a2118).multiplyScalar(shade) });
    const m = addBox(pw, ph, pd, px, ph / 2, pz, mat, { collide: true });
    props.push(m);
    // 部分家具上盖白布（氛围）
    if (rnd() < 0.4) {
      const cloth = new THREE.Mesh(new THREE.BoxGeometry(pw * 1.06, 0.1, pd * 1.06),
        new THREE.MeshLambertMaterial({ color: 0x8a8a80 }));
      cloth.position.set(px, ph + 0.05, pz); group.add(cloth);
    }
  }

  // 烛台（装饰光 + candles 谜题目标）
  const candles = [];
  const candleCount = level.puzzle === "candles" ? 5 : 3;
  for (let i = 0; i < candleCount; i++) {
    const cx = (rnd() - 0.5) * (W - 4), cz = (rnd() - 0.5) * (D - 4);
    const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.07, 0.9, 8), new THREE.MeshLambertMaterial({ color: 0x35281c }));
    stick.position.set(cx, 0.45, cz); group.add(stick);
    const flame = new THREE.Mesh(new THREE.SphereGeometry(0.07, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffc060 }));
    flame.position.set(cx, 1.0, cz); flame.visible = level.puzzle !== "candles"; group.add(flame);
    const light = new THREE.PointLight(theme.light, level.puzzle === "candles" ? 0 : 0.9, 5.5, 2);
    light.position.set(cx, 1.15, cz); group.add(light);
    candles.push({ stick, flame, light, lit: level.puzzle !== "candles" });
    if (level.puzzle === "candles") interactables.push({ type: "candle", mesh: stick, data: { candle: candles[candles.length - 1] }, active: true });
  }

  // 谜题物件
  const items = {};
  const pedestal = (x, z) => addBox(0.5, 0.9, 0.5, x, 0.45, z, propMat, { collide: true });
  const spotFor = (i) => {
    const a = (i / 6) * Math.PI * 2 + rnd();
    return [Math.cos(a) * (W / 2 - 2.2), Math.sin(a) * (D / 2 - 2.2)];
  };

  const mkItem = (type, x, z, color, geo) => {
    const m = new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color, emissive: color, emissiveIntensity: 0.55 }));
    m.position.set(x, 1.15, z); group.add(m);
    const light = new THREE.PointLight(color, 0.5, 2.6, 2); light.position.set(x, 1.3, z); group.add(light);
    const it = { type, mesh: m, data: { light }, active: true };
    interactables.push(it);
    return it;
  };

  if (["key", "note"].includes(level.puzzle)) {
    const [kx, kz] = spotFor(1);
    if (level.puzzle === "key") items.key = mkItem("key", kx, kz, 0xffd75e, new THREE.TorusGeometry(0.14, 0.05, 8, 14));
    else {
      const [nx, nz] = spotFor(2);
      items.note = mkItem("note", nx, nz, 0xd8d2b8, new THREE.BoxGeometry(0.3, 0.02, 0.4));
      // note 谜题：读完笔记后钥匙才显形（初始隐藏）
      const [kx2, kz2] = spotFor(4);
      items.key = mkItem("key", kx2, kz2, 0xffd75e, new THREE.TorusGeometry(0.14, 0.05, 8, 14));
      items.key.mesh.visible = false; items.key.data.light.visible = false; items.key.active = false;
      items.key.data.hiddenUntilNote = true;
    }
  }
  if (level.puzzle === "webs") {
    const [tx, tz] = spotFor(3);
    items.torch = mkItem("torch", tx, tz, 0xff9a3c, new THREE.CylinderGeometry(0.06, 0.08, 0.7, 8));
    // 蛛网封门：3 层半透明网面
    const webs = new THREE.Group();
    const wmat = new THREE.MeshBasicMaterial({ map: webTexture(), transparent: true, opacity: 0.92, side: THREE.DoubleSide, depthWrite: false });
    for (let i = 0; i < 3; i++) {
      const p = new THREE.Mesh(new THREE.PlaneGeometry(doorW + 0.6, WALL_H - 1), wmat);
      p.position.set(doorX + (rnd() - 0.5) * 0.3, (WALL_H - 1) / 2 + 0.2, doorZ - 0.25 - i * 0.22);
      p.rotation.z = (rnd() - 0.5) * 0.5; webs.add(p);
    }
    group.add(webs);
    const web = { type: "web", mesh: webs, data: {}, active: true };
    interactables.push(web);
    items.web = web;
    // 被网封住的门暂时锁死
    if (exit) exit.data.locked = true;
  }
  if (level.puzzle === "valve") {
    const [vx, vz] = spotFor(5);
    items.valve = mkItem("valve", vx, vz, 0x9a3c3c, new THREE.TorusGeometry(0.18, 0.06, 8, 16));
    // 水闸管：北墙门旁的管道 + 缺阀门的接口
    const pipe = new THREE.Group();
    const pm = new THREE.MeshLambertMaterial({ color: 0x50565e });
    const h1 = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.09, 1.6, 10), pm);
    h1.rotation.z = Math.PI / 2; h1.position.set(doorX + 1.4, 1.5, doorZ + 0.5);
    const stub = new THREE.Mesh(new THREE.CylinderGeometry(0.11, 0.11, 0.3, 10), pm);
    stub.rotation.x = Math.PI / 2; stub.position.set(doorX + 1.4, 1.5, doorZ + 0.62);
    pipe.add(h1, stub); group.add(pipe);
    const pipeIt = { type: "pipe", mesh: stub, data: { hasValve: false }, active: true };
    interactables.push(pipeIt);
    items.pipe = pipeIt;
  }
  if (level.puzzle === "skull") {
    const [sx, sz] = spotFor(1);
    items.skull = mkItem("skull", sx, sz, 0xe8e2d0, new THREE.BoxGeometry(0.24, 0.28, 0.26));
    const [ax, az] = spotFor(6);
    pedestal(ax, az);
    const altarTop = new THREE.Mesh(new THREE.BoxGeometry(0.6, 0.08, 0.6), new THREE.MeshLambertMaterial({ color: 0x1c1c22 }));
    altarTop.position.set(ax, 0.94, az); group.add(altarTop);
    const altar = { type: "altar", mesh: altarTop, data: { hasSkull: false }, active: true };
    interactables.push(altar);
    items.altar = altar;
    // 祭坛烛光
    for (const s of [-1, 1]) {
      const fl = new THREE.Mesh(new THREE.SphereGeometry(0.06, 8, 8), new THREE.MeshBasicMaterial({ color: 0xffb050 }));
      fl.position.set(ax + s * 0.4, 1.05, az); group.add(fl);
      const li = new THREE.PointLight(0xffa040, 0.7, 3.5, 2); li.position.set(ax + s * 0.4, 1.2, az); group.add(li);
    }
  }

  // 墙上铭牌装饰（叙事氛围）
  for (let i = 0; i < 2; i++) {
    const plq = new THREE.Mesh(new THREE.BoxGeometry(0.34, 0.44, 0.04), new THREE.MeshLambertMaterial({ color: 0x8a7440 }));
    plq.position.set(-W / 2 + 1.1 + i * 2.2, 1.5, D / 2 - T);
    group.add(plq);
  }

  scene.add(group);
  return {
    group, colliders, interactables, items, candles, props,
    exit: level.puzzle === "escape" ? null : interactables.find((x) => x.type === "door"),
    car: level.puzzle === "escape" ? interactables[0] : null,
    size: [W, D], theme,
    spawn: new THREE.Vector3(spawnX, GAME_EYE, spawnZ),
    doorPos: new THREE.Vector3(doorX, 0, doorZ)
  };
}

export const GAME_EYE = 1.55;

/** 2D 线段 vs AABB 相交（怪物视线用） */
export function segmentHitsRects(x1, z1, x2, z2, rects) {
  for (const r of rects) {
    // 参数化裁剪（Liang-Barsky 简化）
    const minX = r.x - r.hw, maxX = r.x + r.hw, minZ = r.z - r.hd, maxZ = r.z + r.hd;
    let t0 = 0, t1 = 1;
    const dx = x2 - x1, dz = z2 - z1;
    for (const [p, q] of [[-dx, x1 - minX], [dx, maxX - x1], [-dz, z1 - minZ], [dz, maxZ - z1]]) {
      if (p === 0) { if (q < 0) { t0 = 1; break; } continue; }
      const t = q / p;
      if (p < 0) { if (t > t1) { t0 = 1; break; } if (t > t0) t0 = t; }
      else { if (t < t0) { t0 = 1; break; } if (t < t1) t1 = t; }
    }
    if (t0 <= t1 && t0 < 1 && t0 > 0) return true;
  }
  return false;
}

/** 圆 vs AABB 推出（玩家/怪物碰撞） */
export function pushOut(px, pz, radius, rects) {
  for (const r of rects) {
    const minX = r.x - r.hw - radius, maxX = r.x + r.hw + radius;
    const minZ = r.z - r.hd - radius, maxZ = r.z + r.hd + radius;
    if (px > minX && px < maxX && pz > minZ && pz < maxZ) {
      const dl = px - minX, dr = maxX - px, dn = pz - minZ, df = maxZ - pz;
      const m = Math.min(dl, dr, dn, df);
      if (m === dl) px = minX; else if (m === dr) px = maxX; else if (m === dn) pz = minZ; else pz = maxZ;
    }
  }
  return [px, pz];
}
