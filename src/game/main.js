// src/game/engine.js — three.js 引擎主体：渲染循环 / 第一人称控制 / 关卡状态机 / 谜题判定。
import * as THREE from "three";
import { GAME } from "config/game.config.js";
import { LEVELS, LEVEL_COUNT } from "config/levels.js";
import { loadFrameSet, FramePlayer } from "core/animator.js";
import { UI } from "ui/ui.js";
import { buildRoom, pushOut, GAME_EYE } from "game/world.js";
import { Stalker } from "game/monster.js";
import { createInput } from "game/input.js";
import { sfx, musicStart, musicStop, muteAll, unmuteAll } from "core/audio.js";
import { runStart, levelCleared, runFail, bindGamePause } from "core/ads.js";
import { loadJSON } from "core/assets.js";

export class Game {
  constructor(container, { manifest, GAME: cfg }) {
    this.manifest = manifest;
    this.GAME = cfg;
    this.state = "loading";                     // loading | menu | playing | paused | reading | dead | won
    this.levelIndex = 0;
    this.hp = GAME.play.maxHp;
    this.items = new Set();                     // key | torch | valve | skull
    this.inventoryOrder = [];
    this.input = createInput();
    window.__feInput = this.input;              // 触屏 UI 摇杆/交互按钮访问

    // three.js 基础
    this.renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: "high-performance" });
    this.renderer.setPixelRatio(Math.min(devicePixelRatio, 1.75));
    this.renderer.setSize(innerWidth, innerHeight);
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    this.camera = new THREE.PerspectiveCamera(72, innerWidth / innerHeight, 0.08, 90);
    this.scene = new THREE.Scene();
    this.clock = new THREE.Clock();

    addEventListener("resize", () => this._resize());
    this._resize();

    // 指针锁期间 HUD 点不到，静音必须有键盘出口
    addEventListener("keydown", (e) => {
      if (e.code === "KeyM" && !e.repeat && !(e.target instanceof HTMLInputElement)) UI.toggleSound();
    });

    // 迷你加载事件总线：load.on("progress") 绑定真实资源进度（开屏进度条数据源）
    this.load = {
      _fns: {},
      on(evt, fn) { (this._fns[evt] = this._fns[evt] || []).push(fn); },
      emit(evt, val) { (this._fns[evt] || []).forEach((f) => f(val)); }
    };
    this.load.on("progress", (r) => UI.bootProgress(r));

    // 状态
    this.yaw = 0;                               // 面向 -Z（房门方向）
    this.pitch = 0;
    this.playerPos = new THREE.Vector3(0, GAME_EYE, 4);
    this.invuln = 0;
    this.timeLeft = 0;
    this.flickerT = 0;
    this.heartbeatT = 0;
    this.walkBob = 0;
    this.room = null;
    this.stalker = null;
    this.torchLight = null;
    this.ambient = null;

    this._bootLoad();
  }

  async _bootLoad() {
    UI.bootProgress(0);
    try {
      if (!this.manifest) this.manifest = await loadJSON(this.GAME.frames.manifest);
      const frameCount = Object.values(this.manifest.characters || {}).reduce(
        (n, c) => n + Object.values(c.actions || {}).reduce((m, a) => m + (a.frames || 0), 0), 0)
        + Object.values(this.manifest.fx || {}).reduce((n, a) => n + (a.frames || 0), 0);
      let done = 0;
      const tick = () => { done++; this.load.emit("progress", Math.min(0.98, done / frameCount)); };
      this.frames = await loadFrameSet(this.manifest, tick);
      UI.bootProgress(1, "boot.ready");
      this.state = "menu";
      musicStart("bgm", { volume: 0.3 });
      this._bindUI();
      UI.viewmodelSet(this.frames.viewmodel_sway);
      UI.menu({ level: this.savedLevel(), best: this.bestRoom() });
      UI.bootDone();
      this._loop();
    } catch (err) {
      console.error("[boot]", err);
      UI.bootError(err, () => this._bootLoad());   // 加载失败必须可重试，不能留一块永远转圈的开屏
    }
  }

  /* ---------- 存档 ---------- */
  savedLevel() { return Math.min(LEVEL_COUNT, parseInt(localStorage.getItem("fe-progress") || "1", 10) || 1); }
  bestRoom() { return parseInt(localStorage.getItem("fe-best") || "0", 10) || 0; }
  _saveProgress() {
    localStorage.setItem("fe-progress", String(Math.min(LEVEL_COUNT, this.levelIndex + 1)));
    localStorage.setItem("fe-best", String(Math.max(this.bestRoom(), this.levelIndex)));
  }

  /* ---------- UI 接线 ---------- */
  _bindUI() {
    UI.init({
      start: () => this.startLevel(this.savedLevel()),
      restartLevel: () => this.startLevel(this.levelIndex),
      next: () => this.startLevel(Math.min(LEVEL_COUNT, this.levelIndex + 1)),
      pause: () => this.pause(),
      resume: () => this.resume(),
      home: () => this.toMenu(),
      revive: () => { this.hp = GAME.play.maxHp; this.invuln = 2.5; this.state = "playing"; UI.hud(this._snap()); this._lockLook(); },
      reward: ({ kind }) => { if (kind === "extraRetry") this._saveProgress(); },
      touch: () => {}
    });
    this.input.onEscape(() => { if (this.state === "playing") this.pause(); else if (this.state === "paused") this.resume(); });
    bindGamePause(() => this._softPause(), () => this._softResume(), muteAll, unmuteAll);
  }

  _softPause() { if (this.state === "playing") { this.state = "paused"; this.input.exitPointerLock(); } }
  _softResume() { if (this.state === "paused") { this.state = "playing"; this._lockLook(); } }

  /* ---------- 关卡生命周期 ---------- */
  startLevel(i) {
    this.levelIndex = Math.max(1, Math.min(LEVEL_COUNT, i));
    const level = LEVELS[this.levelIndex - 1];
    this.level = level;

    // 清场
    if (this.room) { this.scene.remove(this.room.group); this.stalker?.dispose(this.scene); }
    this.stalker = null;
    this.items.clear(); this.inventoryOrder = [];
    this.hp = GAME.play.maxHp;
    this.invuln = 1.2;
    this.timeLeft = level.timeLimit;
    this.exitOpen = false;
    this.carryingSkull = false;

    const theme = level.theme;
    this.scene.fog = new THREE.FogExp2(theme === "yard" ? 0x060a12 : 0x0a0806, theme === "yard" ? 0.02 : 0.055);
    this.scene.background = new THREE.Color(theme === "yard" ? 0x060a12 : 0x0a0806);

    this.room = buildRoom(this.scene, level, {});
    this.playerPos.copy(this.room.spawn);
    this.yaw = 0; this.pitch = 0;               // 面向 -Z（房门方向）

    // 全局光：微弱环境光 + 手电（跟随玩家）
    if (this.ambient) this.scene.remove(this.ambient);
    this.ambient = new THREE.AmbientLight(0x8890a8, (1 - level.darkness) * 0.7 + 0.30);
    this.scene.add(this.ambient);
    if (this.torchLight) this.scene.remove(this.torchLight);
    this.torchLight = new THREE.PointLight(0xffc890, 1.15, 8.5, 1.6);
    this.scene.add(this.torchLight);

    // 怪物
    if (level.monster) {
      this.stalker = new Stalker(this.scene, this.frames, this.room, this._monsterSpawn(), level.monster);
      UI.banner("warn.monster");
    }

    this.state = "playing";
    UI.reset();
    UI.hud(this._snap());
    UI.objective(this._objectiveKey());
    UI.touchControls();
    UI.closeGuide();
    UI.guide(false, "fe-guide-done");
    this._lockLook();
    runStart({ level: this.levelIndex });
    sfx("sfx_door", { volume: 0.5 });
    musicStart("bgm", { volume: 0.3 });
    this._saveProgress();
  }

  _monsterSpawn() {
    const [W, D] = this.room.size;
    return new THREE.Vector3((Math.random() - 0.5) * (W - 3), 0, -D / 2 + 2.5);
  }

  _objectiveKey() {
    return { key: "objective.findKey", note: "objective.readNote", candles: "objective.lightCandles",
      webs: "objective.burnWebs", valve: "objective.valve", skull: "objective.skull",
      escape: "objective.escape" }[this.level.puzzle] || "objective.findKey";
  }

  pause() {
    if (this.state !== "playing") return;
    this.state = "paused";
    this.input.exitPointerLock();
    UI.closeGuide();
    UI.pause();
  }
  resume() {
    if (this.state !== "paused") return;
    this.state = "playing";
    this._lockLook();
  }
  toMenu() {
    this.state = "menu";
    this.input.exitPointerLock();
    if (this.room) { this.scene.remove(this.room.group); this.stalker?.dispose(this.scene); this.room = null; }
    UI.reset();
    UI.menu({ level: this.savedLevel(), best: this.bestRoom() });
  }
  _lockLook() {
    if (!this.input.isTouch()) this.input.requestPointerLock(this.renderer.domElement);
  }

  /* ---------- 交互 ---------- */
  _interactTarget() {
    let best = null, bestScore = Infinity;
    for (const it of this.room.interactables) {
      if (!it.active) continue;
      const wp = new THREE.Vector3();
      it.mesh.getWorldPosition(wp);
      const d = wp.distanceTo(this.playerPos);
      if (d > GAME.play.interactRange + (it.type === "car" ? 1.4 : 0)) continue;
      const dir = wp.clone().sub(this.playerPos).normalize();
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion);
      const dot = dir.dot(fwd);
      if (dot < 0.35) continue;
      const score = d * (2 - dot);
      if (score < bestScore) { bestScore = score; best = it; }
    }
    return best;
  }

  _promptKeyFor(it) {
    const p = this.level.puzzle;
    if (it.type === "door") return it.data.locked ? (this.items.has("key") ? "prompt.openDoor" : "prompt.locked") : (it.data.open ? null : "prompt.openDoor");
    if (it.type === "car") return "prompt.exitCar";
    if (it.type === "key" || it.type === "torch" || it.type === "valve" || it.type === "skull") return "prompt.pickUp";
    if (it.type === "note") return "prompt.read";
    if (it.type === "web") return this.items.has("torch") ? "prompt.burn" : "prompt.needItem";
    if (it.type === "pipe") return this.items.has("valve") ? (it.data.hasValve ? "prompt.turnValve" : "prompt.useValve") : "prompt.needItem";
    if (it.type === "altar") return this.carryingSkull ? "prompt.placeSkull" : "prompt.needItem";
    if (it.type === "candle") return it.data.candle.lit ? null : "prompt.light";
    void p;
    return null;
  }

  _doInteract(it) {
    const p = this.level.puzzle;
    if (it.type === "key" || it.type === "torch" || it.type === "valve") {
      this._gainItem(it.type);
      it.active = false; it.mesh.visible = false; it.data.light.visible = false;
      sfx("sfx_pickup");
      return;
    }
    if (it.type === "skull") {
      this._gainItem("skull"); this.carryingSkull = true;
      it.active = false; it.mesh.visible = false; it.data.light.visible = false;
      sfx("sfx_pickup");
      return;
    }
    if (it.type === "note") {
      it.active = false;
      const key = this.room.items.key;
      if (key?.data.hiddenUntilNote) { key.mesh.visible = true; key.data.light.visible = true; key.active = true; key.data.hiddenUntilNote = false; }
      sfx("sfx_pickup", { volume: 0.5 });
      // 读笔记时暂停世界（怪物/计时停），关掉恢复
      this.state = "reading";
      this.input.exitPointerLock();
      UI.note(this._noteText(), () => { if (this.state === "reading") { this.state = "playing"; this._lockLook(); } });
      return;
    }
    if (it.type === "candle") {
      it.data.candle.lit = true;
      it.data.candle.flame.visible = true;
      it.data.candle.light.intensity = 0.9;
      it.active = false;
      sfx("sfx_burn", { volume: 0.5 });
      this._checkPuzzleDone();
      return;
    }
    if (it.type === "web") {
      if (!this.items.has("torch")) return;
      this.room.group.remove(it.mesh);
      it.active = false;
      this._burnFx();
      sfx("sfx_burn");
      this._checkPuzzleDone();
      return;
    }
    if (it.type === "pipe") {
      if (!this.items.has("valve") || it.data.hasValve) return;
      it.data.hasValve = true;
      this._consumeItem("valve");
      sfx("sfx_pickup", { volume: 0.6 });
      setTimeout(() => { sfx("sfx_door", { volume: 0.7 }); this._checkPuzzleDone(); }, 500);
      return;
    }
    if (it.type === "altar") {
      if (!this.carryingSkull) return;
      it.data.hasSkull = true;
      this.carryingSkull = false;
      this._consumeItem("skull");
      const skullMesh = new THREE.Mesh(new THREE.BoxGeometry(0.24, 0.28, 0.26), new THREE.MeshLambertMaterial({ color: 0xe8e2d0 }));
      skullMesh.position.set(it.mesh.position.x, it.mesh.position.y + 0.16, it.mesh.position.z);
      this.room.group.add(skullMesh);
      sfx("sfx_win", { volume: 0.4 });
      this._checkPuzzleDone();
      return;
    }
    if (it.type === "door") {
      if (it.data.open) return;
      if (it.data.locked) {
        if (this.items.has("key")) { this._consumeItem("key"); it.data.locked = false; }
        else { sfx("sfx_click", { volume: 0.4 }); return; }
      }
      if (!this.exitOpen && p !== "key" && p !== "note") return;   // 谜题未完成：门打不开
      it.data.open = true;
      it.data.glow.material.opacity = 0.55;
      this._doorAnim(it.mesh);
      sfx("sfx_door");
      this.exitOpen = true;
      UI.objective("objective.done");
      return;
    }
    if (it.type === "car") this._winLevel(true);
  }

  _doorAnim(mesh) {
    const start = performance.now();
    const pivotX = mesh.position.x - 0.8;
    const zBase = mesh.position.z;
    const anim = () => {
      const k = Math.min(1, (performance.now() - start) / 700);
      mesh.rotation.y = -k * Math.PI * 0.62;
      mesh.position.x = pivotX + Math.cos(mesh.rotation.y) * 0.8;
      mesh.position.z = zBase + Math.sin(mesh.rotation.y) * 0.8;
      if (k < 1) requestAnimationFrame(anim);
    };
    anim();
  }

  _burnFx() {
    const geo = new THREE.PlaneGeometry(1.8, 1.8);
    const mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false });
    const m = new THREE.Mesh(geo, mat);
    m.position.set(this.room.doorPos.x, 1.5, this.room.doorPos.z - 0.3);
    this.scene.add(m);
    const player = new FramePlayer(this.frames.fx_fire, { fps: 12, loop: true });
    const cache = {};
    const start = performance.now();
    const tick = () => {
      if (performance.now() - start > 2100 || !this.room) { this.scene.remove(m); geo.dispose(); mat.dispose(); return; }
      player.advance(1 / 60);
      mat.map = player.textureOf(THREE, cache);
      mat.needsUpdate = true;
      requestAnimationFrame(tick);
    };
    tick();
    const li = new THREE.PointLight(0xff9040, 1.6, 6, 2);
    li.position.copy(m.position); this.scene.add(li);
    setTimeout(() => this.scene.remove(li), 2100);
  }

  _checkPuzzleDone() {
    const p = this.level.puzzle;
    let done = false;
    if (p === "candles") done = this.room.candles.every((c) => c.lit);
    else if (p === "webs") done = !this.room.items.web.active;
    else if (p === "valve") done = this.room.items.pipe.data.hasValve;
    else if (p === "skull") done = this.room.items.altar.data.hasSkull;
    if (done) {
      this.exitOpen = true;
      const door = this.room.exit;
      if (door) { door.data.locked = false; door.data.glow.material.opacity = 0.5; }
      UI.objective("objective.done");
      sfx("sfx_click", { volume: 0.6 });
    }
  }

  _gainItem(kind) {
    this.items.add(kind);
    this.inventoryOrder.push(kind);
    UI.hud(this._snap());
    UI.viewmodelShow(this.items.has("torch"));
  }
  _consumeItem(kind) {
    this.items.delete(kind);
    const i = this.inventoryOrder.indexOf(kind);
    if (i >= 0) this.inventoryOrder.splice(i, 1);
    UI.hud(this._snap());
    UI.viewmodelShow(this.items.has("torch"));
  }

  _noteText() {
    const L = this.level.id;
    const notes = {
      en: [
        "\"The music room key hides behind the portrait. — C.\"",
        "\"Cheryl keeps singing at night. The walls remember every note.\"",
        "\"We sealed the basement. Do NOT open it after midnight.\"",
        "\"The candles must all burn, or it wakes up.\"",
        "\"The webs came back thicker every morning. Fire is the only answer.\"",
        "\"The water gate valve rusted shut. Henry took the valve to the study.\"",
        "\"It is not Cheryl anymore. Put the skull back on the altar. Please.\""
      ],
      zh: [
        "「琴房的钥匙藏在画像后面。——C」",
        "「谢丽尔半夜还在唱歌，墙壁记得每一个音符。」",
        "「我们封了地下室。午夜之后千万不要打开。」",
        "「蜡烛必须全部点着，否则它会醒来。」",
        "「蛛网每天早上都更厚。只有火能解决。」",
        "「水闸的阀门锈死了。亨利把阀门拿去了书房。」",
        "「那已经不是谢丽尔了。把骷髅放回祭坛。拜托。」"
      ]
    };
    const lang = document.documentElement.lang === "zh" ? "zh" : "en";
    return notes[lang][(L - 1) % notes[lang].length];
  }

  /* ---------- 结算 ---------- */
  _winLevel() {
    if (this.state !== "playing") return;
    this.state = "won";
    this.input.exitPointerLock();
    levelCleared({ level: this.levelIndex });
    sfx("sfx_win");
    this._saveProgress();
    if (this.levelIndex >= LEVEL_COUNT) UI.winFinal({});
    else UI.clear({ level: this.levelIndex, isMilestone: this.level.milestone });
  }

  _failLevel() {
    if (this.state !== "playing") return;
    this.state = "dead";
    this.input.exitPointerLock();
    musicStop();
    runFail({ level: this.levelIndex });
    sfx("sfx_lose");
    setTimeout(() => UI.fail({ level: this.levelIndex }), 600);
  }

  onMonsterHit() {
    if (this.invuln > 0 || this.state !== "playing") return;
    this.hp = Math.max(0, this.hp - GAME.play.hitDamage);
    this.invuln = GAME.play.invulnAfterHit;
    sfx("sfx_scream", { volume: 0.9 });
    UI.jumpscare(this.frames.fx_jumpscare);
    UI.hud(this._snap());
    if (this.hp <= 0) this._failLevel();
  }

  /* ---------- 主循环 ---------- */
  _loop() {
    requestAnimationFrame(() => this._loop());
    const dt = Math.min(0.05, this.clock.getDelta());

    if (this.state === "playing") {
      this._tickPlayer(dt);
      this.stalker?.update(dt, this.playerPos, this.camera.position, () => this.onMonsterHit());
      this._tickLights();
      this._tickTimer(dt);
      this._tickPrompt();
    } else if (this.room) {
      this.room.candles?.forEach((c) => { if (c.lit) c.light.intensity = 0.85 + Math.sin(performance.now() / 260) * 0.12; });
    }

    if (this.torchLight) {
      this.torchLight.position.copy(this.playerPos);
      const fwd = new THREE.Vector3(0, 0, -1).applyQuaternion(this.camera.quaternion).multiplyScalar(2.2);
      this.torchLight.position.add(fwd);
      this.torchLight.intensity = (this.items.has("torch") ? 1.5 : 1.0) * (0.92 + Math.sin(performance.now() / 90) * 0.06);
    }

    this.renderer.render(this.scene, this.camera);
  }

  _tickPlayer(dt) {
    const s = this.input.sample();
    this.yaw += s.yaw; this.pitch += s.pitch;
    this.pitch = Math.max(-1.25, Math.min(1.25, this.pitch));

    const speed = (this.hp < GAME.play.heartbeartBelowHp ? GAME.play.sprintSpeed : GAME.play.moveSpeed) * (this.carryingSkull ? 0.78 : 1);
    // yaw=0 面向 -Z；前进向量 f，右向 r
    const fx = -Math.sin(this.yaw), fz = -Math.cos(this.yaw);
    const rx = Math.cos(this.yaw), rz = -Math.sin(this.yaw);
    const dx = (fx * -s.mz + rx * s.mx) * speed * dt;
    const dz = (fz * -s.mz + rz * s.mx) * speed * dt;
    let nx = this.playerPos.x + dx, nz = this.playerPos.z + dz;
    [nx, nz] = pushOut(nx, nz, 0.35, this.room.colliders);
    // 房间边界；门开着时允许从门洞穿出
    const [W, D] = this.room.size;
    nx = Math.max(-W / 2 + 0.5, Math.min(W / 2 - 0.5, nx));
    const zMin = (this.exitOpen && Math.abs(nx) < 1.0) ? -D / 2 - 1.6 : -D / 2 + 0.5;
    nz = Math.max(zMin, Math.min(D / 2 - 0.5, nz));
    this.playerPos.x = nx; this.playerPos.z = nz;

    // 走路视点摇晃
    const moving = Math.hypot(dx, dz) > 0.001;
    this.walkBob += dt * (moving ? 9 : 0);
    const bobY = moving ? Math.sin(this.walkBob) * 0.035 : 0;

    // 穿门过关检测
    if (this.exitOpen && this.room.exit?.data.trigger) {
      const tg = this.room.exit.data.trigger;
      if (Math.abs(this.playerPos.x - tg.x) < tg.hw && Math.abs(this.playerPos.z - tg.z) < tg.hd) { this._winLevel(); return; }
    }

    this.invuln = Math.max(0, this.invuln - dt);

    if (s.interact) {
      const it = this._interactTarget();
      if (it) this._doInteract(it);
    }

    this.camera.position.set(this.playerPos.x, GAME_EYE + bobY, this.playerPos.z);
    this.camera.quaternion.setFromEuler(new THREE.Euler(this.pitch, this.yaw, 0, "YXZ"));

    if (this.hp < GAME.play.heartbeartBelowHp) {
      this.heartbeatT += dt;
      const period = 0.55 + (this.hp / GAME.play.heartbeartBelowHp) * 0.5;   // 神智越低，心跳越急
      if (this.heartbeatT > period) { this.heartbeatT = 0; sfx("heartbeat", { volume: 0.55 }); }
    }
  }

  _tickLights() {
    this.flickerT -= 1 / 60;
    if (this.flickerT <= 0) {
      this.flickerT = 2.5 + Math.random() * 6;
      const amb = this.ambient;
      const base = amb.intensity;
      [[0, 0.25], [90, base], [180, 0.1], [300, base]].forEach(([ms, v]) =>
        setTimeout(() => { amb.intensity = v; }, ms));
    }
    this.room.candles?.forEach((c) => { if (c.lit) c.light.intensity = 0.85 + Math.sin(performance.now() / 260 + c.light.position.x) * 0.12; });
  }

  _tickTimer(dt) {
    this.timeLeft -= dt;
    if (Math.floor(this.timeLeft) % 2 === 0) UI.hudTime(Math.max(0, Math.ceil(this.timeLeft)));
    if (this.timeLeft <= 0) this._failLevel();
  }

  _tickPrompt() {
    const it = this._interactTarget();
    const key = it ? this._promptKeyFor(it) : null;
    UI.prompt(key, this.input.isTouch() ? "●" : "E");
  }

  _snap() {
    return {
      level: this.levelIndex,
      hp: Math.round(this.hp),
      time: Math.max(0, Math.ceil(this.timeLeft)),
      items: this.inventoryOrder.slice()
    };
  }

  _resize() {
    this.renderer.setSize(innerWidth, innerHeight);
    this.camera.aspect = innerWidth / innerHeight;
    this.camera.updateProjectionMatrix();
  }
}
