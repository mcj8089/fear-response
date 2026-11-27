// src/game/monster.js — stalker：逐帧 PNG billboard 精灵 + 巡逻/追击/攻击状态机。
// 表现层 = FramePlayer 逐帧序列（patrol/chase/attack），禁止骨骼/补间。
import * as THREE from "three";
import { FramePlayer } from "core/animator.js";
import { segmentHitsRects, pushOut } from "game/world.js";
import { GAME } from "config/game.config.js";

export class Stalker {
  constructor(scene, frames, room, spawnPos, cfg) {
    this.room = room;
    this.cfg = cfg;
    this.state = "patrol";
    this.hp = 1;
    this.speed = cfg.patrolSpeed || GAME.play.monsterPatrolSpeed;
    this.chaseSpeed = cfg.chaseSpeed || GAME.play.monsterChaseSpeed;
    this.sight = cfg.sight || GAME.play.monsterSight;
    this.attackCd = 0;
    this.target = new THREE.Vector2(spawnPos.x, spawnPos.z);
    this.pickWaypoint();

    // billboard：PlaneGeometry + 逐帧纹理
    this.geo = new THREE.PlaneGeometry(1.7, 1.7);
    this.mat = new THREE.MeshBasicMaterial({ transparent: true, depthWrite: false, alphaTest: 0.02 });
    this.mesh = new THREE.Mesh(this.geo, this.mat);
    this.mesh.position.set(spawnPos.x, 0.95, spawnPos.z);
    scene.add(this.mesh);
    this.cache = {};

    this.players = {
      patrol: new FramePlayer(frames.stalker_patrol, { fps: 8, loop: true }),
      chase: new FramePlayer(frames.stalker_chase, { fps: 14, loop: true }),
      attack: new FramePlayer(frames.stalker_attack, { fps: 18, loop: false })
    };
    this.anim = "patrol";
  }

  pickWaypoint() {
    const [W, D] = this.room.size;
    const rnd = Math.random;
    for (let i = 0; i < 12; i++) {
      const x = (rnd() - 0.5) * (W - 2.4), z = (rnd() - 0.5) * (D - 2.4);
      const [px, pz] = pushOut(x, z, 0.5, this.room.colliders);
      if (Math.hypot(px - x, pz - z) < 0.1) { this.target.set(x, z); return; }
    }
    this.target.set(0, 0);
  }

  /** 玩家是否可见：距离 + 2D 视线（墙体遮挡） */
  canSee(px, pz) {
    const d = Math.hypot(px - this.mesh.position.x, pz - this.mesh.position.z);
    if (d > this.sight) return false;
    return !segmentHitsRects(this.mesh.position.x, this.mesh.position.z, px, pz, this.room.colliders);
  }

  update(dt, playerPos, camPos, onAttack) {
    const p = this.mesh.position;
    const dist = Math.hypot(playerPos.x - p.x, playerPos.z - p.z);
    this.attackCd = Math.max(0, this.attackCd - dt);

    // 状态机
    if (this.state === "patrol") {
      if (this.canSee(playerPos.x, playerPos.z)) { this.state = "chase"; this.anim = ""; }
    } else if (this.state === "chase") {
      if (!this.canSee(playerPos.x, playerPos.z) && dist > this.sight * 1.5) {
        this.state = "patrol"; this.anim = ""; this.pickWaypoint();
      }
      if (dist < 1.25 && this.attackCd <= 0) { this.state = "attack"; this.anim = ""; }
    } else if (this.state === "attack") {
      const ap = this.players.attack;
      if (ap.done) { this.state = this.canSee(playerPos.x, playerPos.z) ? "chase" : "patrol"; this.anim = ""; this.attackCd = 1.4; }
    }

    // 动画切换（状态变了才切，attack 播完回落由上面处理）
    const wantAnim = this.state === "patrol" ? "patrol" : this.state === "chase" ? "chase" : "attack";
    if (this.anim !== wantAnim) {
      this.anim = wantAnim;
      if (wantAnim === "attack") this.players.attack.done = false;
    }

    // 移动
    if (this.state === "patrol") {
      const dx = this.target.x - p.x, dz = this.target.y - p.z;
      if (Math.hypot(dx, dz) < 0.4) this.pickWaypoint();
      else {
        const l = Math.hypot(dx, dz);
        p.x += (dx / l) * this.speed * dt; p.z += (dz / l) * this.speed * dt;
      }
    } else if (this.state === "chase") {
      const dx = playerPos.x - p.x, dz = playerPos.z - p.z;
      const l = Math.max(0.001, Math.hypot(dx, dz));
      const sp = this.chaseSpeed;
      p.x += (dx / l) * sp * dt; p.z += (dz / l) * sp * dt;
    }

    const [nx, nz] = pushOut(p.x, p.z, 0.45, this.room.colliders);
    p.x = nx; p.z = nz;

    // 命中判定：攻击动画中段 + 距离足够（窗口+方向+距离三重判定，防隔空伤害）
    if (this.state === "attack") {
      const prog = this.players.attack.index / (this.players.attack.frames.length - 1);
      if (prog >= 0.4 && prog <= 0.8 && dist <= 1.7 && this.attackCd <= 0) {
        this.attackCd = 1.4;
        onAttack?.();
      }
    }

    // billboard 朝向相机 + 动画纹理
    this.mesh.quaternion.copy(this._billboardQuat(camPos));
    const player = this.players[this.anim];
    player.advance(dt);
    this.mat.map = player.textureOf(THREE, this.cache);
    this.mat.needsUpdate = true;
  }

  _billboardQuat(camPos) {
    const q = new THREE.Quaternion();
    const dir = new THREE.Vector3(camPos.x - this.mesh.position.x, 0, camPos.z - this.mesh.position.z);
    if (dir.lengthSq() < 0.001) dir.set(0, 0, 1);
    q.setFromRotationMatrix(new THREE.Matrix4().lookAt(new THREE.Vector3(0, 0, 0), dir.negate(), new THREE.Vector3(0, 1, 0)));
    return q;
  }

  dispose(scene) {
    scene.remove(this.mesh);
    this.geo.dispose(); this.mat.dispose();
    if (this.cache.tex) this.cache.tex.dispose();
  }
}
