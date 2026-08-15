// 敌人 AI：程序化人形模型 + 状态机（巡逻/索敌/追击/交火/转掩体/死亡）。
// 感知 = 视线（AABB/实例几何精确射线）+ 听觉（玩家噪音）+ 受击仇恨。
import * as THREE from 'three';
import { ENEMY, WORLD, clamp, damp, randRange } from '../config.js';
import { resolveCircleAABB, clampToWorld } from '../core/Collision.js';

const PART = {
  head: 'head', body: 'body', limb: 'limb',
};

// 特殊敌人原型：据点/随机事件/Boss 战复用
const SPECIALS = {
  heavy: { label: '重装', hp: 2.2, scale: 1.45, damage: 1.15, speed: 0.68, fire: 1.6, range: 28 },
  sniper: { label: '狙击', hp: 1.0, scale: 1.15, damage: 1.6, speed: 0.85, fire: 2.4, range: 60 },
  medic: { label: '医疗', hp: 1.1, scale: 1.12, damage: 0.85, speed: 1.0, fire: 1.2, range: 26, heal: true },
  pyro: { label: '火焰', hp: 1.2, scale: 1.18, damage: 1.3, speed: 1.15, fire: 1.0, range: 18 },
};

export class EnemyManager {
  constructor(scene, world, player, effects, audio, callbacks = {}) {
    this.scene = scene;
    this.world = world;
    this.player = player;
    this.effects = effects;
    this.audio = audio;
    this.callbacks = callbacks;
    this.enemies = [];
    this.wave = 0;
    this.pendingWave = false;
    this.waveTimer = 0;
    this.time = 0;
    this.mode = 'endless'; // 'endless' | 'campaign'
  }

  get aliveCount() {
    let n = 0;
    for (const e of this.enemies) if (e.alive) n++;
    return n;
  }

  startWave(wave) {
    this.wave = wave;
    this.pendingWave = false;
    const count = Math.min(ENEMY.waveBase + (wave - 1) * ENEMY.waveGrowth, 16);
    for (let i = 0; i < count; i++) this._spawnEnemy();
    this.callbacks.onWave?.(wave, count);
  }

  clear() {
    for (const e of this.enemies) this.scene.remove(e.group);
    this.enemies = [];
    this.pendingWave = false;
    this.waveTimer = 0;
  }

  reset(wave = 1) {
    this.clear();
    this.wave = 0;
    this.startWave(wave);
  }

  // ---------- 出生 ----------
  _pickSpawnPoint() {
    const pts = this.world.waypoints.filter((p) => {
      const d = Math.hypot(p.x - this.player.pos.x, p.z - this.player.pos.z);
      return d > 34 && d < 85;
    });
    const pool = pts.length ? pts : this.world.waypoints;
    const p = pool[Math.floor(Math.random() * pool.length)];
    return new THREE.Vector3(p.x + randRange(-4, 4), 0, p.z + randRange(-4, 4));
  }

  // 战役定向刷兵：在 center 附近的街道点上生成一支小队（可含 Boss）。
  spawnSquad(center, opts = {}) {
    const radius = opts.radius ?? 34;
    const count = opts.count ?? 5;
    const faction = opts.faction || null;
    const boss = opts.boss || false;
    const hpMult = opts.hpMult || 1;
    const pts = this.world.waypoints
      .filter((p) => Math.hypot(p.x - center.x, p.z - center.z) < radius)
      .sort(() => Math.random() - 0.5);
    for (let i = 0; i < count; i++) {
      const p = pts[i % Math.max(1, pts.length)] || center;
      const pos = new THREE.Vector3(p.x + randRange(-5, 5), 0, p.z + randRange(-5, 5));
      const e = new Enemy(this, pos, {
        faction,
        boss: boss && i === 0,
        hpMult: boss && i === 0 ? hpMult * 4 : hpMult,
        scale: boss && i === 0 ? 1.42 : 1.15,
        special: opts.special,
        eventId: opts.eventId || null,
      });
      this.scene.add(e.group);
      this.enemies.push(e);
    }
    return this.enemies.length;
  }

  _spawnEnemy() {
    const pos = this._pickSpawnPoint();
    const e = new Enemy(this, pos, {});
    this.scene.add(e.group);
    this.enemies.push(e);
  }

  // ---------- 玩家武器射线 ----------
  raycast(ray, maxDist) {
    let best = null;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      // 仅与实体 Mesh 求交：避免 Three 的 Sprite.raycast 要求 Raycaster.camera，
      // 否则子弹命中敌人时直接 TypeError 并卡死渲染循环。
      const hits = ray.intersectObjects(e.hitMeshes, false);
      if (!hits.length) continue;
      const h = hits[0];
      if (h.distance > maxDist) continue;
      if (!best || h.distance < best.distance) {
        let normal = new THREE.Vector3(0, 1, 0);
        if (h.face) normal.copy(h.face.normal).transformDirection(h.object.matrixWorld).normalize();
        best = { enemy: e, distance: h.distance, point: h.point.clone(), normal, headshot: h.object.userData.part === PART.head };
      }
    }
    return best;
  }

  applyHit(hit, def) {
    const e = hit.enemy;
    // 18m 内满伤害，之后按每米 damageFalloff 温和衰减（下限 40%）
    const falloff = Math.max(0.4, 1 - Math.max(0, hit.distance - 18) * (def.damageFalloff || 0.006));
    const dmg = def.damage * (hit.headshot ? def.headshotMult : 1) * falloff;
    e.takeDamage(dmg, hit.headshot, hit.point, hit.normal);
    return { killed: !e.alive, headshot: hit.headshot };
  }

  // 战术脉冲：将半径内敌人短暂标记在雷达/地图上
  pulseMark(radius = 60, duration = 6) {
    let n = 0;
    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.pos.x - this.player.pos.x, e.pos.z - this.player.pos.z);
      if (d <= radius) { e.markedUntil = this.time + duration; n++; }
    }
    return n;
  }

  // 枪声惊动附近敌人
  alertAt(pos, radius) {    for (const e of this.enemies) {
      if (!e.alive) continue;
      const d = Math.hypot(e.pos.x - pos.x, e.pos.z - pos.z);
      if (d < radius) {
        e.awareness = Math.max(e.awareness, 0.55 + (1 - d / radius) * 0.45);
        e.lastKnown.copy(pos);
        if (e.state === 'patrol') e._setState('chase');
      }
    }
  }

  // 小地图数据
  getBlips() {
    return this.enemies.filter((e) => e.alive).map((e) => ({
      x: e.pos.x, z: e.pos.z,
      revealed: e.awareness > 0.25 || e.hp < e.maxHp || e.markedUntil > this.time,
      attacking: e.state === 'attack' || e.state === 'cover',
    }));
  }

  update(dt) {
    this.time += dt;
    for (const e of this.enemies) e.update(dt, this.time);

    // 敌人间简单排斥
    for (let i = 0; i < this.enemies.length; i++) {
      for (let j = i + 1; j < this.enemies.length; j++) {
        const a = this.enemies[i], b = this.enemies[j];
        if (!a.alive || !b.alive) continue;
        const dx = b.pos.x - a.pos.x, dz = b.pos.z - a.pos.z;
        const d2 = dx * dx + dz * dz;
        if (d2 < 1.1 * 1.1 && d2 > 1e-6) {
          const d = Math.sqrt(d2);
          const push = (1.1 - d) * 0.5;
          a.pos.x -= dx / d * push; a.pos.z -= dz / d * push;
          b.pos.x += dx / d * push; b.pos.z += dz / d * push;
        }
      }
    }

    // 波次推进（战役模式下由 CampaignManager 负责刷兵）
    if (this.mode === 'endless') {
      if (!this.pendingWave && this.enemies.length === 0 && this.wave > 0) {
        this.pendingWave = true;
        this.waveTimer = ENEMY.waveDelay;
        this.callbacks.onWaveCleared?.(this.wave);
      }
      if (this.pendingWave) {
        this.waveTimer -= dt;
        if (this.waveTimer <= 0) this.startWave(this.wave + 1);
      }
    }
  }
}

// ============================================================
class Enemy {
  constructor(manager, pos, opts = {}) {
    this.manager = manager;
    this.pos = pos.clone();
    this.faction = opts.faction || null;
    this.isBoss = !!opts.boss;
    this.special = SPECIALS[opts.special] || null;
    this.eventId = opts.eventId || null;
    this.hpMult = opts.hpMult || 1;
    const sp = this.special;
    this.yaw = Math.random() * Math.PI * 2;
    this.hp = ENEMY.maxHealth * this.hpMult * (sp?.hp || 1);
    this.maxHp = this.hp;
    this.attackRange = sp?.range || ENEMY.attackRange;
    this.healTimer = 0;
    this.alive = true;
    this.state = 'patrol';
    this.awareness = 0;
    this.lastKnown = pos.clone();
    this.waypoint = manager.world.waypoints[Math.floor(Math.random() * manager.world.waypoints.length)] || pos.clone();
    this.hitMeshes = [];
    this.stateTime = 0;
    this.fireTimer = randRange(0.6, 1.8);
    this.burstLeft = 0;
    this.strafeDir = Math.random() > 0.5 ? 1 : -1;
    this.strafeTimer = 0;
    this.phase = Math.random() * Math.PI * 2;
    this.speedNorm = 0;
    this.flash = 0;
    this.deathT = 0;
    this.coverSpot = null;
    this.coverTimer = 0;
    this.losTimer = 0;
    this.canSee = false;
    this.lostSightTime = 0;
    this.markedUntil = 0; // 战术脉冲标记时间
    this._build();
    this._buildHealthBar();
    // 普通敌人整体放大 15%，更易辨识与命中；Boss/特殊敌人使用独立体型参数
    this.group.scale.setScalar(opts.scale || this.special?.scale || 1.15);
    if (this.isBoss) {
      this.hpSprite.scale.set(1.1, 0.15, 1);
      this.hpSprite.position.y = 2.4;
    }
  }

  speedMult() { return (this.faction?.speedMult || 1) * (this.special?.speed || 1); }

  _build() {
    this.group = new THREE.Group();
    this.group.position.copy(this.pos);

    const armorColor = this.faction?.armorColor ?? 0x2c3542;
    const clothColor = this.faction?.clothColor ?? 0x171d24;
    const helmetColor = this.faction?.helmetColor ?? 0x1c232d;
    const visorColor = this.faction?.visorColor ?? 0xff5a2a;
    this.armorMat = new THREE.MeshStandardMaterial({ color: armorColor, roughness: 0.52, metalness: 0.55 });
    this.clothMat = new THREE.MeshStandardMaterial({ color: clothColor, roughness: 0.9, metalness: 0.05 });
    this.helmetMat = new THREE.MeshStandardMaterial({ color: helmetColor, roughness: 0.6, metalness: 0.45, emissive: 0x0a1410, emissiveIntensity: 0.5 });
    this.mats = [this.armorMat, this.clothMat, this.helmetMat];

    const box = (w, h, d, mat, x, y, z, name = '') => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
      m.position.set(x, y, z);
      m.castShadow = true;
      if (name) m.name = name;
      this.group.add(m);
      this.hitMeshes.push(m); // 只把 Mesh 纳入弹道求交，血条 Sprite 永远不参与
      return m;
    };
    const pivot = (x, y, z) => {
      const g = new THREE.Group();
      g.position.set(x, y, z);
      this.group.add(g);
      return g;
    };

    // 躯干与装甲
    this.torso = box(0.46, 0.5, 0.25, this.clothMat, 0, 1.22, 0, 'torso');
    box(0.5, 0.26, 0.29, this.armorMat, 0, 1.42, -0.015, 'chest');
    box(0.42, 0.2, 0.23, this.clothMat, 0, 0.95, 0, 'pelvis');
    // 头
    const head = box(0.24, 0.24, 0.25, this.helmetMat, 0, 1.61, 0, 'head');
    head.userData.part = PART.head;
    this.head = head;
    box(0.27, 0.09, 0.28, this.helmetMat, 0, 1.7, 0, 'helmet');
    const visor = box(0.2, 0.05, 0.02, new THREE.MeshStandardMaterial({ color: 0x05070a, emissive: visorColor, emissiveIntensity: 1.6 }), 0, 1.6, -0.128, 'visor');
    visor.userData.part = PART.head;

    // 四肢（枢轴在上端）
    this.thighL = pivot(-0.11, 0.94, 0);
    box(0.15, 0.42, 0.17, this.armorMat, 0, -0.21, 0, 'thighL').userData.part = PART.limb;
    this.thighR = pivot(0.11, 0.94, 0);
    box(0.15, 0.42, 0.17, this.armorMat, 0, -0.21, 0, 'thighR').userData.part = PART.limb;
    this.shinL = pivot(0, -0.42, 0); this.thighL.add(this.shinL);
    box(0.13, 0.42, 0.15, this.clothMat, 0, -0.19, 0, 'shinL').userData.part = PART.limb;
    this.shinR = pivot(0, -0.42, 0); this.thighR.add(this.shinR);
    box(0.13, 0.42, 0.15, this.clothMat, 0, -0.19, 0, 'shinR').userData.part = PART.limb;

    this.armL = pivot(-0.26, 1.4, 0);
    box(0.12, 0.34, 0.14, this.armorMat, 0, -0.17, 0, 'armL').userData.part = PART.limb;
    this.armR = pivot(0.26, 1.4, 0);
    box(0.12, 0.34, 0.14, this.armorMat, 0, -0.17, 0, 'armR').userData.part = PART.limb;
    this.foreL = pivot(0, -0.34, 0); this.armL.add(this.foreL);
    box(0.1, 0.32, 0.12, this.clothMat, 0, -0.15, 0, 'foreL').userData.part = PART.limb;
    this.foreR = pivot(0, -0.34, 0); this.armR.add(this.foreR);
    box(0.1, 0.32, 0.12, this.clothMat, 0, -0.15, 0, 'foreR').userData.part = PART.limb;

    // 武器（枪管沿 +Z），挂载在右前臂末端
    this.weapon = pivot(0, 1.24, 0.16);
    const gunMat = new THREE.MeshStandardMaterial({ color: 0x11151a, roughness: 0.4, metalness: 0.85 });
    const gun = box(0.055, 0.075, 0.52, gunMat, 0, 0, 0.16, 'gun');
    gun.userData.part = PART.body;
    box(0.04, 0.13, 0.08, gunMat, 0, -0.09, 0.03, 'mag');
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0, 0.46);
    this.weapon.add(muzzle);
    this.muzzle = muzzle;
    this.armR.add(this.weapon);
    this.weapon.position.set(0.06, -0.44, 0.1); // 相对肩部的手部位置
  }

  _buildHealthBar() {
    const c = document.createElement('canvas');
    c.width = 64; c.height = 8;
    this.hpCanvas = c;
    this.hpCtx = c.getContext('2d');
    const tex = new THREE.CanvasTexture(c);
    this.hpSprite = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, transparent: true, depthTest: true }));
    this.hpSprite.scale.set(0.85, 0.11, 1);
    this.hpSprite.position.set(0, 2.08, 0);
    this.hpSprite.visible = false;
    this.group.add(this.hpSprite);
    this._updateHpBar();
  }

  _updateHpBar() {
    const x = this.hpCtx;
    x.clearRect(0, 0, 64, 8);
    x.fillStyle = 'rgba(4,6,10,0.75)';
    x.fillRect(0, 0, 64, 8);
    const pct = clamp(this.hp / this.maxHp, 0, 1);
    x.fillStyle = pct > 0.35 ? '#ffb35c' : '#ff4d3d';
    x.fillRect(1, 1, 62 * pct, 6);
    this.hpSprite.material.map.needsUpdate = true;
  }

  _setState(s) {
    if (this.state === s) return;
    this.state = s;
    this.stateTime = 0;
    if (s === 'attack') { this.strafeDir = Math.random() > 0.5 ? 1 : -1; this.strafeTimer = randRange(0.8, 1.6); }
    if (s === 'cover') { this.coverTimer = randRange(1.4, 3.2); }
  }

  takeDamage(dmg, headshot, point, normal) {
    if (!this.alive) return;
    const armorFactor = this.faction?.armorMult ?? 1;
    const effective = headshot ? dmg : dmg * (1 - ENEMY.armorDamageReduction * armorFactor);
    this.hp -= effective;
    this.flash = 0.13;
    this.awareness = 1;
    this.lastKnown.copy(this.manager.player.pos);
    this.armorMat.emissive.setHex(0xff2a1a);
    this.armorMat.emissiveIntensity = 2.2;
    this.helmetMat.emissive.setHex(headshot ? 0xff2a1a : 0x0a1410);
    this.helmetMat.emissiveIntensity = headshot ? 2.2 : 0.5;
    this._updateHpBar();
    this.hpSprite.visible = true;

    const p = this.manager.player.pos;
    this.manager.effects.spawnSparks(point, normal, new THREE.Color(0xff5a4d), headshot ? 12 : 7, 3.6, 0.8);
    this.manager.audio.hitMarker(headshot);

    if (this.state === 'patrol') this._setState('chase');
    if (this.hp <= 0) this._die(headshot, point, normal);
  }

  _die(headshot, point, normal) {
    this.alive = false;
    this.state = 'dead';
    this.deathT = 0;
    this.hpSprite.visible = false;
    this.manager.audio.kill(Math.random());
    this.manager.effects.impact(point, normal, 40, 8, 10, 0.4);
    this.manager.effects.spawnDust(point, 6);
    this.manager.callbacks.onKill?.(this, headshot);
    this._fallDir = new THREE.Vector3().subVectors(this.manager.player.pos, this.pos).setY(0).normalize();
    this._fallYaw = Math.atan2(this._fallDir.x, this._fallDir.z);
  }

  _updatePerception(dt) {
    const p = this.manager.player;
    this.dist = Math.hypot(p.pos.x - this.pos.x, p.pos.z - this.pos.z);

    this.losTimer -= dt;
    if (this.losTimer <= 0) {
      this.losTimer = 0.22;
      const eye = new THREE.Vector3(this.pos.x, this.pos.y + 1.55, this.pos.z);
      const target = p.eyePos;
      this.canSee = this.dist < this.attackRange + 20 && !this.manager.world.lineBlocked(eye, target);
    }

    const viewDist = ENEMY.viewDistance * (p.crouching ? 0.55 : 1);
    if (this.canSee && this.dist < viewDist) {
      this.awareness = Math.min(1, this.awareness + dt * 2.1);
      this.lastKnown.set(p.pos.x, 0, p.pos.z);
      this.lostSightTime = 0;
    } else {
      this.lostSightTime += dt;
    }

    const noise = p.noiseLevel();
    if (noise > 0.05 && this.dist < ENEMY.hearingDistance) {
      const h = (1 - this.dist / ENEMY.hearingDistance) * noise;
      if (h > 0.25) {
        this.awareness = Math.min(1, this.awareness + dt * h * 1.25);
        if (h > 0.6) this.lastKnown.set(p.pos.x, 0, p.pos.z);
      }
    }

    if (this.awareness > 0.55 && (this.state === 'patrol')) this._setState('chase');
    if (this.awareness < 0.45 && this.lostSightTime > 6 && (this.state === 'chase')) {
      this.awareness = 0.35;
      this._setState('patrol');
    }
  }

  _moveToward(target, speed, dt) {
    const dx = target.x - this.pos.x, dz = target.z - this.pos.z;
    const d = Math.hypot(dx, dz);
    if (d > 0.15) {
      const nx = dx / d, nz = dz / d;
      this.pos.x += nx * speed * dt;
      this.pos.z += nz * speed * dt;
      this.speedNorm = Math.min(1, speed / ENEMY.chaseSpeed);
      const targetYaw = Math.atan2(dx, dz);
      let dy = targetYaw - this.yaw;
      while (dy > Math.PI) dy -= Math.PI * 2;
      while (dy < -Math.PI) dy += Math.PI * 2;
      this.yaw += dy * (1 - Math.exp(-9 * dt));
    } else {
      this.speedNorm = 0;
    }
    resolveCircleAABB(this.pos, 0.42, this.manager.world.colliders);
    clampToWorld(this.pos, WORLD.half);
  }

  _tryShoot(dt) {
    if (this.burstLeft <= 0) {
      // 等待开火间隙
      if (this.fireTimer > 0) { this.fireTimer -= dt; return; }
      this.burstLeft = ENEMY.burstMin + Math.floor(Math.random() * (ENEMY.burstMax - ENEMY.burstMin + 1));
      this.fireTimer = 0.09;
    } else {
      this.fireTimer -= dt;
      if (this.fireTimer > 0) return;
    }
    if (!this.canSee || this.dist > this.attackRange) return;

    this.burstLeft--;
    const burstGap = this.special?.fire ? 0.09 * this.special.fire : 0.09;
    const cooldown = randRange(ENEMY.fireCooldownMin, ENEMY.fireCooldownMax) * (this.special?.fire || 1);
    this.fireTimer = this.burstLeft > 0 ? burstGap : cooldown;
    const p = this.manager.player;
    const muzzle = this.muzzle.getWorldPosition(new THREE.Vector3());
    const target = p.eyePos.clone();
    target.x += (Math.random() - 0.5) * (0.6 + this.dist * 0.055);
    target.y += (Math.random() - 0.5) * (0.5 + this.dist * 0.04);
    target.z += (Math.random() - 0.5) * (0.6 + this.dist * 0.055);
    this.manager.effects.tracer(muzzle, target, 0xff7a4d, 0.016);
    this.manager.effects.flash(muzzle, 0.7, 0xff8a4d);
    this.manager.audio.shot('rifle', this.dist);

    const moving = p.speed2D > 2.5;
    const hitChance = clamp(0.28 - this.dist * 0.005 + (moving ? 0.1 : 0) - (p.crouching ? 0.08 : 0), 0.04, 0.42);
    if (Math.random() < hitChance) {
      const dmg = randRange(ENEMY.bulletDamageMin, ENEMY.bulletDamageMax)
        * (this.faction?.damageMult ?? 1)
        * (this.special?.damage || 1);
      const toPlayer = new THREE.Vector3().subVectors(p.pos, this.pos).normalize();
      p.takeDamage(dmg, toPlayer);
    } else {
      this.manager.audio.whiz(this.dist);
    }
  }

  _updateAnim(dt) {
    const walk = this.state === 'chase' || this.state === 'patrol' || this.state === 'cover';
    const swing = Math.sin(this.phase) * this.speedNorm * 0.62;
    if (walk) {
      this.phase += dt * (5.5 + this.speedNorm * 6.5);
      this.thighL.rotation.x = swing;
      this.thighR.rotation.x = -swing;
      this.shinL.rotation.x = 0.18 + Math.max(0, swing) * 0.8;
      this.shinR.rotation.x = 0.18 + Math.max(0, -swing) * 0.8;
      this.armL.rotation.x = -swing * 0.7;
      this.armR.rotation.x = swing * 0.7;
      this.foreL.rotation.x = 0.3;
      this.foreR.rotation.x = 0.3;
      this.weapon.rotation.x = 0.15;
    }
    if (this.state === 'attack' || this.state === 'cover') {
      // 举枪瞄准（敌人武器沿 +Z，lookAt 使 +Z 指向玩家）
      this.armL.rotation.x = damp(this.armL.rotation.x, -1.35, 12, dt);
      this.armR.rotation.x = damp(this.armR.rotation.x, -1.45, 12, dt);
      this.foreL.rotation.x = damp(this.foreL.rotation.x, -0.45, 12, dt);
      this.foreR.rotation.x = damp(this.foreR.rotation.x, -0.5, 12, dt);
      this.weapon.lookAt(this.manager.player.eyePos);
    }
    this.group.rotation.y = this.yaw;

    // 受击红光衰减
    if (this.flash > 0) {
      this.flash -= dt;
      const v = clamp(this.flash / 0.13, 0, 1);
      this.armorMat.emissiveIntensity = 2.2 * v;
      this.helmetMat.emissiveIntensity = this.hp < this.maxHp ? 0.5 + 1.7 * v : 0.5;
    }
  }

  update(dt, time) {
    if (!this.alive) {
      this.deathT += dt;
      if (this.deathT < 0.85) {
        this.group.rotation.order = 'YXZ';
        this.group.rotation.y = this._fallYaw;
        this.group.rotation.x = damp(this.group.rotation.x, -Math.PI / 2 * 0.92, 4.2, dt);
      }
      if (this.deathT > 3.2) {
        this.group.position.y = -this.deathT * 0.12;
      }
      if (this.deathT > 9) {
        const a = clamp(1 - (this.deathT - 9) / 2.2, 0, 1);
        for (const m of this.mats) { m.transparent = a < 1; m.opacity = a; }
        this.head.material.transparent = a < 1; this.head.material.opacity = a;
      }
      if (this.deathT > 11.2) {
        this.manager.scene.remove(this.group);
        this.manager.enemies = this.manager.enemies.filter((x) => x !== this);
      }
      return;
    }

    this._updatePerception(dt);

    const p = this.manager.player;
    switch (this.state) {
      case 'patrol': {
        const d = Math.hypot(this.waypoint.x - this.pos.x, this.waypoint.z - this.pos.z);
        if (d < 1.4 || this.stateTime > 16) {
          this.waypoint = this.manager.world.waypoints[Math.floor(Math.random() * this.manager.world.waypoints.length)];
          this.stateTime = 0; // 同状态切换不经过 _setState，手动重置计时
        }
        this._moveToward(this.waypoint, ENEMY.walkSpeed * this.speedMult(), dt);
        break;
      }
      case 'chase': {
        this._moveToward(this.lastKnown, ENEMY.chaseSpeed * this.speedMult(), dt);
        if (this.canSee && this.dist < this.attackRange) this._setState('attack');
        if (this.lostSightTime > 4 && Math.hypot(this.lastKnown.x - this.pos.x, this.lastKnown.z - this.pos.z) < 2) {
          this.stateTime += dt;
          if (this.stateTime > 2.5) this._setState('patrol');
        }
        break;
      }
      case 'attack': {
        // 找掩体（残血且交战超过 2 秒）
        if (this.hp < 45 && this.stateTime > 2 && !this.coverSpot && Math.random() < dt * 0.35) {
          this.coverSpot = this._findCover();
          if (this.coverSpot) this._setState('cover');
          break;
        }
        // 保持距离横移
        this.strafeTimer -= dt;
        if (this.strafeTimer <= 0) {
          this.strafeDir *= -1;
          this.strafeTimer = randRange(0.8, 1.6);
        }
        const toPlayer = new THREE.Vector3(p.pos.x - this.pos.x, 0, p.pos.z - this.pos.z).normalize();
        const strafe = new THREE.Vector3(-toPlayer.z, 0, toPlayer.x).multiplyScalar(this.strafeDir);
        const moveTarget = new THREE.Vector3(
          this.pos.x + strafe.x * 8 + (this.dist > 15 ? toPlayer.x * 6 : -toPlayer.x * 6),
          0,
          this.pos.z + strafe.z * 8 + (this.dist > 15 ? toPlayer.z * 6 : -toPlayer.z * 6)
        );
        this._moveToward(moveTarget, ENEMY.strafeSpeed * this.speedMult(), dt);
        this._tryShoot(dt);
        if (!this.canSee && this.lostSightTime > 1.1) this._setState('chase');
        break;
      }
      case 'cover': {
        if (!this.coverSpot) { this._setState('attack'); break; }
        const d = Math.hypot(this.coverSpot.x - this.pos.x, this.coverSpot.z - this.pos.z);
        if (d > 1.2) this._moveToward(this.coverSpot, ENEMY.chaseSpeed * 0.9 * this.speedMult(), dt);
        else {
          this.coverTimer -= dt;
          this.speedNorm = 0;
          if (this.canSee && this.dist < this.attackRange) this._tryShoot(dt);
          if (this.coverTimer <= 0) {
            this.coverSpot = null;
            this._setState('chase');
          }
        }
        break;
      }
    }
    this.stateTime += dt;

    // 医疗兵：周期性治疗附近友军
    if (this.special?.heal) {
      this.healTimer -= dt;
      if (this.healTimer <= 0) {
        this.healTimer = 4.5;
        for (const ally of this.manager.enemies) {
          if (!ally.alive || ally === this) continue;
          const d = Math.hypot(ally.pos.x - this.pos.x, ally.pos.z - this.pos.z);
          if (d < 9 && ally.hp < ally.maxHp) {
            ally.hp = Math.min(ally.maxHp, ally.hp + 14);
            ally._updateHpBar?.();
          }
        }
      }
    }

    this._updateAnim(dt);
    this.group.position.set(this.pos.x, this.pos.y, this.pos.z);
  }

  _findCover() {
    let best = null, bestD = 8;
    const p = this.manager.player.pos;
    for (const c of this.manager.world.coverSpots) {
      const d = Math.hypot(c.x - this.pos.x, c.z - this.pos.z);
      const toPlayer = Math.hypot(c.x - p.x, c.z - p.z);
      if (d < bestD && toPlayer > 7) { bestD = d; best = c; }
    }
    return best;
  }
}
