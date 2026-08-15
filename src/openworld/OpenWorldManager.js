// 开放世界系统：平民 NPC / 动态事件（巡逻·救援·运输）/ 城市据点 / 安全屋 / 收藏品。
// 全部复用现有 EnemyManager、LootSystem、HUD 与碰撞体系。
import * as THREE from 'three';
import { FACTIONS } from '../campaign/CampaignManager.js';
import { resolveCircleAABB, clampToWorld } from '../core/Collision.js';
import { WORLD } from '../config.js';

const FACTION_KEYS = Object.keys(FACTIONS);
const SPECIAL_LABEL = { heavy: '重装兵', sniper: '狙击手', medic: '医疗兵', pyro: '火焰兵' };

// 城市据点定义（复用派系与特殊敌人）
const STRONGHOLD_DEFS = [
  { id: 'police', name: '中央警察局', pos: { x: 26, z: -78 }, faction: 'ashen', special: 'heavy', level: 2 },
  { id: 'hospital', name: '圣约瑟医院', pos: { x: -78, z: -26 }, faction: 'viper', special: 'medic', level: 2 },
  { id: 'warehouse', name: '滨水仓库', pos: { x: -26, z: 78 }, faction: 'ironweb', special: 'sniper', level: 3 },
  { id: 'subway', name: '中央地铁站', pos: { x: 78, z: 26 }, faction: 'endwalkers', special: 'pyro', level: 3 },
  { id: 'factory', name: '铸造厂', pos: { x: 78, z: -78 }, faction: 'ironweb', special: 'heavy', level: 4 },
  { id: 'tower', name: '北区电讯塔', pos: { x: -78, z: 78 }, faction: 'endwalkers', special: 'sniper', level: 4 },
];

const SAFEHOUSE_DEFS = [
  { id: 'command', name: '指挥中心安全屋', pos: { x: 0, z: 0 }, unlocked: true },
  { id: 'hospital_sh', name: '医院安全屋', pos: { x: -70, z: -18 }, unlockBy: 'hospital' },
  { id: 'police_sh', name: '警局安全屋', pos: { x: 18, z: -70 }, unlockBy: 'police' },
];

const COLLECTIBLE_SPOTS = [
  { x: 52, z: -26, type: 'shd' }, { x: -52, z: 26, type: 'shd' },
  { x: 26, z: 52, type: 'intel' }, { x: -26, z: -52, type: 'intel' },
  { x: 78, z: 0, type: 'shd' }, { x: 0, z: -78, type: 'shd' },
  { x: -78, z: 0, type: 'intel' }, { x: 0, z: 78, type: 'intel' },
  { x: 104, z: 52, type: 'shd' }, { x: -104, z: -52, type: 'shd' },
  { x: 52, z: 104, type: 'intel' }, { x: -52, z: -104, type: 'intel' },
  { x: 140, z: 0, type: 'shd' }, { x: -140, z: 26, type: 'shd' },
  { x: 26, z: -140, type: 'intel' }, { x: 140, z: 130, type: 'shd' },
];

// 城区控制度：每区有独立等级、势力与控制状态
const DISTRICTS = [
  { id: 'downtown', name: '市中心', x: 0, z: 0, radius: 46, level: 1 },
  { id: 'commercial', name: '商业区', x: 52, z: -52, radius: 52, level: 2 },
  { id: 'residential', name: '住宅区', x: -78, z: -26, radius: 52, level: 3 },
  { id: 'oldtown', name: '老城区', x: -26, z: 78, radius: 52, level: 4 },
  { id: 'industrial', name: '工业区', x: 78, z: -78, radius: 52, level: 5 },
  { id: 'financial', name: '金融区', x: -78, z: 78, radius: 52, level: 6 },
  { id: 'port', name: '港口区', x: 130, z: 26, radius: 56, level: 7 },
  { id: 'suburbs', name: '北郊', x: 26, z: 130, radius: 56, level: 8 },
];

export class OpenWorldManager {
  constructor(scene, city, player, enemies, loot, hud, audio, callbacks = {}) {
    this.scene = scene;
    this.city = city;
    this.player = player;
    this.enemies = enemies;
    this.loot = loot;
    this.hud = hud;
    this.audio = audio;
    this.callbacks = callbacks;
    this.time = 0;
    this.events = [];
    this.eventTimer = 35;
    this.eventSeq = 1;

    this.strongholds = STRONGHOLD_DEFS.map((d) => ({
      ...d,
      captured: false,
      active: false,
      enemiesLeft: 0,
      bossKilled: false,
      marker: null,
    }));
    this.districts = DISTRICTS.map((d) => ({ ...d, control: 100 }));
    this.safehouses = SAFEHOUSE_DEFS.map((s) => ({ ...s }));
    this.collectibles = [];
    this.civilians = [];
    this.hvt = null;
    this.hvtTimer = 70;

    this._buildMarkers();
    this._buildCollectibles();
    this._buildCivilians();

    // 可进入建筑内部投放探索战利品
    for (const spot of this.city.interiorLootSpots || []) {
      this.loot.spawnDrop(new THREE.Vector3(spot.x, 0, spot.z), this.loot.rollQuality(Math.random() < 0.25));
    }
  }

  // ---------------- 世界状态 ----------------
  isCaptured(id) { return this.strongholds.find((s) => s.id === id)?.captured || false; }

  // 每次新开局重新投放室内探索战利品（resetRun 会清空旧掉落）
  spawnInteriorLoot() {
    for (const spot of this.city.interiorLootSpots || []) {
      this.loot.spawnDrop(new THREE.Vector3(spot.x, 0, spot.z), this.loot.rollQuality(Math.random() < 0.25));
    }
  }
  getMapInfo() {
    return {
      strongholds: this.strongholds.map((s) => ({ id: s.id, name: s.name, x: s.pos.x, z: s.pos.z, captured: s.captured, active: s.active })),
      safehouses: this.safehouses.filter((s) => s.unlocked),
      districts: this.districts,
      hvt: this.hvt?.active ? { x: this.hvt.x, z: this.hvt.z, name: this.hvt.name } : null,
      collectibles: this.collectibles.length,
    };
  }

  districtAt(x, z) {
    let best = null, bd = 1e9;
    for (const d of this.districts) {
      const dist = Math.hypot(d.x - x, d.z - z);
      if (dist <= d.radius && dist < bd) { bd = dist; best = d; }
    }
    return best;
  }

  registerKill(enemy) {
    const d = this.districtAt(enemy.pos.x, enemy.pos.z);
    if (d) this._reduceControl(d.id, enemy.isBoss ? 3 : 0.6);
  }

  _reduceControl(id, amount) {
    const d = this.districts.find((x) => x.id === id);
    if (!d) return;
    const before = d.control;
    d.control = Math.max(0, d.control - amount);
    for (const threshold of [80, 60, 40, 20, 0]) {
      if (before > threshold && d.control <= threshold) {
        this.hud.killfeed(`${d.name} 敌对控制度 ${Math.ceil(d.control)}%`, false);
        if (threshold === 0 && !d.recovered) {
          d.recovered = true;
          this._spawnDistrictAllies(d);
          this.hud.showBriefing('区域已恢复', `${d.name} 已被友军控制。\n附近敌对活动显著减少，巡逻队已进驻。`, 5000);
        }
      }
    }
  }

  _spawnDistrictAllies(d) {
    // 区域控制度归零后出现友军巡逻（视觉/世界状态反馈）
    for (let i = 0; i < 3; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.24), new THREE.MeshStandardMaterial({ color: 0x2c4a5e, roughness: 0.8 }));
      body.position.y = 1.1;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial({ color: 0xc8a684 }));
      head.position.y = 1.55;
      g.add(body, head);
      g.position.set(d.x + (Math.random() * 16 - 8), 0, d.z + (Math.random() * 16 - 8));
      this.scene.add(g);
      this.civilians.push({ group: g, legL: null, legR: null, speed: 1.2, target: this._randomNear(g.position, 26), merchant: false, ally: true });
    }
  }

  // ---------------- 据点标记 ----------------
  _makeMarker(color) {
    const g = new THREE.Group();
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.34, 9, 8, 1, true),
      new THREE.MeshBasicMaterial({ color, transparent: true, opacity: 0.3, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    );
    pillar.position.y = 4.5;
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ color, transparent: true, opacity: 0.55, blending: THREE.AdditiveBlending, depthWrite: false }));
    glow.scale.setScalar(2);
    glow.position.y = 7;
    g.add(pillar, glow);
    g.position.set(0, -100, 0);
    this.scene.add(g);
    return g;
  }

  _buildMarkers() {
    for (const s of this.strongholds) {
      s.marker = this._makeMarker(0xff5d4d);
      s.marker.position.set(s.pos.x, 0, s.pos.z);
    }
  }

  // ---------------- 收藏品 ----------------
  _buildCollectibles() {
    for (const spot of COLLECTIBLE_SPOTS) {
      const color = spot.type === 'shd' ? 0xffb35c : 0x7fc8e8;
      const g = new THREE.Group();
      const box = new THREE.Mesh(
        new THREE.BoxGeometry(0.34, 0.22, 0.26),
        new THREE.MeshStandardMaterial({ color: 0x0d1218, roughness: 0.5, metalness: 0.6, emissive: color, emissiveIntensity: 0.9 })
      );
      box.position.y = 0.45;
      const glow = new THREE.Sprite(new THREE.SpriteMaterial({ color, transparent: true, opacity: 0.6, blending: THREE.AdditiveBlending, depthWrite: false }));
      glow.scale.setScalar(0.8);
      glow.position.y = 1.1;
      g.add(box, glow);
      g.position.set(spot.x + (Math.random() * 6 - 3), 0.05, spot.z + (Math.random() * 6 - 3));
      this.scene.add(g);
      this.collectibles.push({ group: g, type: spot.type, phase: Math.random() * 9 });
    }
  }

  updateCollectibles(dt, playerPos) {
    for (let i = this.collectibles.length - 1; i >= 0; i--) {
      const c = this.collectibles[i];
      c.phase += dt * 2;
      c.group.rotation.y += dt * 0.8;
      c.group.position.y = 0.05 + Math.sin(c.phase) * 0.05;
      const d = Math.hypot(c.group.position.x - playerPos.x, c.group.position.z - playerPos.z);
      if (d < 1.7) {
        const label = c.type === 'shd' ? 'SHD 科技箱' : '情报 · 手机录音';
        this.loot.addShdPoints(c.type === 'shd' ? 1 : 0);
        this.loot.addRewards(c.type === 'shd' ? 120 : 60, c.type === 'shd' ? 0 : 120);
        this.hud.lootToast(`发现 ${label}`, c.type === 'shd' ? 'SHD 科技点 +1 · 可用于终端科技升级' : '城市情报 +1 · 资金 +120');
        this.scene.remove(c.group);
        this.collectibles.splice(i, 1);
      }
    }
  }

  // ---------------- 平民 NPC ----------------
  _buildCivilians() {
    const bodyGeo = new THREE.BoxGeometry(0.4, 0.52, 0.22);
    const headGeo = new THREE.BoxGeometry(0.2, 0.2, 0.2);
    const legGeo = new THREE.BoxGeometry(0.13, 0.46, 0.14);
    const colors = [0x4a443d, 0x2e3a44, 0x4a3b33, 0x33414a, 0x51543e, 0x3d3a50];
    for (let i = 0; i < 16; i++) {
      const mat = new THREE.MeshStandardMaterial({ color: colors[i % colors.length], roughness: 0.9 });
      const g = new THREE.Group();
      const body = new THREE.Mesh(bodyGeo, mat);
      body.position.y = 1.15;
      const head = new THREE.Mesh(headGeo, new THREE.MeshStandardMaterial({ color: 0xb99b7d, roughness: 0.9 }));
      head.position.y = 1.58;
      const legL = new THREE.Mesh(legGeo, new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.9 }));
      legL.position.set(-0.1, 0.55, 0);
      const legR = new THREE.Mesh(legGeo, new THREE.MeshStandardMaterial({ color: 0x1a1d22, roughness: 0.9 }));
      legR.position.set(0.1, 0.55, 0);
      g.add(body, head, legL, legR);
      const wp = this.city.waypoints[Math.floor(Math.random() * this.city.waypoints.length)];
      g.position.set(wp.x + (Math.random() * 8 - 4), 0, wp.z + (Math.random() * 8 - 4));
      this.scene.add(g);
      this.civilians.push({
        group: g, legL, legR, speed: 1.1 + Math.random() * 0.7,
        target: this._randomNear(g.position, 30), merchant: false, ally: false,
      });
    }
    // 安全屋商人/医生/工程师
    for (const s of this.safehouses.filter((x) => x.unlocked)) this._spawnStaff(s, 2);
  }

  _spawnStaff(safehouse, count) {
    const uniform = new THREE.MeshStandardMaterial({ color: 0x2c4a5e, roughness: 0.8 });
    for (let i = 0; i < count; i++) {
      const g = new THREE.Group();
      const body = new THREE.Mesh(new THREE.BoxGeometry(0.42, 0.5, 0.24), uniform);
      body.position.y = 1.1;
      const head = new THREE.Mesh(new THREE.BoxGeometry(0.2, 0.2, 0.2), new THREE.MeshStandardMaterial({ color: 0xc8a684 }));
      head.position.y = 1.55;
      g.add(body, head);
      g.position.set(safehouse.pos.x + (Math.random() * 3 - 1.5), 0, safehouse.pos.z + (Math.random() * 3 - 1.5));
      this.scene.add(g);
      this.civilians.push({ group: g, legL: null, legR: null, speed: 0, target: g.position.clone(), merchant: true, safehouseId: safehouse.id });
    }
  }

  _randomNear(pos, radius) {
    for (let i = 0; i < 8; i++) {
      const p = new THREE.Vector3(pos.x + (Math.random() * 2 - 1) * radius, 0, pos.z + (Math.random() * 2 - 1) * radius);
      if (Math.abs(p.x) < WORLD.half - 2 && Math.abs(p.z) < WORLD.half - 2) return p;
    }
    return pos.clone();
  }

  updateCivilians(dt) {
    for (const c of this.civilians) {
      if (c.merchant) continue;
      const dx = c.target.x - c.group.position.x;
      const dz = c.target.z - c.group.position.z;
      const d = Math.hypot(dx, dz);
      if (d < 0.8) { c.target = this._randomNear(c.group.position, 30); continue; }
      const nx = dx / d, nz = dz / d;
      c.group.position.x += nx * c.speed * dt;
      c.group.position.z += nz * c.speed * dt;
      c.group.rotation.y = Math.atan2(dx, dz);
      resolveCircleAABB(c.group.position, 0.35, this.city.colliders);
      clampToWorld(c.group.position, WORLD.half);
      if (c.legL) { c.legL.rotation.x = Math.sin(this.time * 6 + c.group.id) * 0.3; c.legR.rotation.x = -c.legL.rotation.x; }
    }
  }

  nearestStaff(playerPos) {
    let best = null, bd = 3.4;
    for (const c of this.civilians) {
      if (!c.merchant) continue;
      const d = Math.hypot(c.group.position.x - playerPos.x, c.group.position.z - playerPos.z);
      if (d < bd) { bd = d; best = c; }
    }
    return best;
  }

  // ---------------- 动态事件 ----------------
  update(dt) {
    this.time += dt;
    this.updateCivilians(dt);
    this.updateCollectibles(dt, this.player.pos);

    // 仅在完成报到后启用动态事件，避免干扰主线
    const canEvent = this.callbacks.canSpawnEvents?.() ?? false;
    if (canEvent) {
      this.eventTimer -= dt;
      if (this.eventTimer <= 0) {
        this.eventTimer = 45 + Math.random() * 40;
        if (this.events.length < 2) this._spawnEvent();
      }
      // 高价值目标（HVT）
      this.hvtTimer -= dt;
      if (this.hvtTimer <= 0 && !this.hvt?.active) {
        this.hvtTimer = 120 + Math.random() * 90;
        this._spawnHvt();
      }
    }
    this._updateEvents(dt);
    this._updateStrongholds(dt);
    this._updateHvt();
  }

  _spawnHvt() {
    const center = this._eventSpot();
    const faction = FACTIONS[FACTION_KEYS[Math.floor(Math.random() * FACTION_KEYS.length)]];
    const specials = ['heavy', 'sniper', 'medic', 'pyro'];
    const special = specials[Math.floor(Math.random() * specials.length)];
    const id = `hvt:${this.eventSeq++}`;
    const level = this.districtAt(center.x, center.z)?.level || 3;
    this.enemies.spawnSquad(center, { radius: 8, count: 1, faction, boss: true, hpMult: 1.5 + level * 0.15, special, eventId: id });
    this.hvt = {
      id, active: true, name: `${faction.name} HVT · ${SPECIAL_LABEL[special] || '精英'}`, x: center.x, z: center.z,
      special,
    };
    this.hud.killfeed(`高价值目标出现 · ${this.hvt.name}`, false);
  }

  _updateHvt() {
    const h = this.hvt;
    if (!h?.active) return;
    const e = this.enemies.enemies.find((x) => String(x.eventId) === h.id && x.alive);
    if (!e) { this.hvt.active = false; return; }
    h.x = e.pos.x; h.z = e.pos.z;
  }

  _eventSpot() {
    const pts = this.city.waypoints.filter((p) => {
      const d = Math.hypot(p.x - this.player.pos.x, p.z - this.player.pos.z);
      return d > 45 && d < 110;
    });
    const p = pts.length ? pts[Math.floor(Math.random() * pts.length)] : this.city.waypoints[0];
    return new THREE.Vector3(p.x + (Math.random() * 8 - 4), 0, p.z + (Math.random() * 8 - 4));
  }

  _spawnEvent() {
    const type = ['patrol', 'rescue', 'convoy', 'ambush', 'airdrop'][Math.floor(Math.random() * 5)];
    const faction = FACTIONS[FACTION_KEYS[Math.floor(Math.random() * FACTION_KEYS.length)]];
    let center = this._eventSpot();
    if (type === 'ambush') {
      // 伏击：在玩家附近街道生成，但不贴脸
      const a = Math.random() * Math.PI * 2;
      center = new THREE.Vector3(this.player.pos.x + Math.cos(a) * 26, 0, this.player.pos.z + Math.sin(a) * 26);
      resolveCircleAABB(center, 0.5, this.city.colliders);
    }
    const id = `evt:${this.eventSeq++}`;
    const count = type === 'convoy' || type === 'ambush' ? 4 : 3;
    this.enemies.spawnSquad(center, { radius: 12, count, faction, eventId: id, special: type === 'convoy' ? 'heavy' : (type === 'ambush' ? 'pyro' : null) });
    const names = { patrol: '敌对巡逻队', rescue: '平民遇袭', convoy: '敌军物资运输', ambush: '敌方伏击', airdrop: '敌方空投争夺' };
    this.events.push({
      id, type, name: names[type], faction, center, enemiesLeft: count, done: false, timer: type === 'ambush' ? 60 : 110,
      reward: { patrol: [160, 160], rescue: [220, 260], convoy: [280, 380], ambush: [240, 300], airdrop: [300, 420] }[type],
    });
    this.hud.killfeed(`动态事件 · ${names[type]} · ${faction.name}`, false);
  }

  _updateEvents(dt) {
    for (let i = this.events.length - 1; i >= 0; i--) {
      const ev = this.events[i];
      ev.timer -= dt;
      if (ev.done) { this.events.splice(i, 1); continue; }
      if (ev.timer <= 0) {
        // 事件超时：清场
        for (const e of this.enemies.enemies) if (e.eventId === ev.id && e.alive) e.takeDamage(99999, false, e.pos, new THREE.Vector3(0, 1, 0));
        this.events.splice(i, 1);
      }
    }
  }

  onEnemyKilled(enemy) {
    if (!enemy.eventId) return false;
    const id = enemy.eventId;
    if (String(id).startsWith('hvt:')) {
      if (this.hvt?.active) {
        this.hvt.active = false;
        this.loot.addRewards(420, 520);
        this.loot.addShdPoints(1);
        this.loot.spawnDrop(new THREE.Vector3(enemy.pos.x, 0, enemy.pos.z), 'highend');
        this.hud.showBriefing('高价值目标已消灭', `${this.hvt.name}\nXP +420 · 资金 +520 · SHD +1 · 高阶装备已掉落。`, 5000);
      }
      return true;
    }
    if (String(id).startsWith('evt:')) {
      const ev = this.events.find((x) => x.id === id);
      if (ev && !ev.done) {
        ev.enemiesLeft--;
        this.hud.killfeed(`${ev.name} · 剩余 ${Math.max(0, ev.enemiesLeft)}`, false);
        if (ev.enemiesLeft <= 0) {
          ev.done = true;
          const [xp, credits] = ev.reward;
          this.loot.addRewards(xp, credits);
          const quality = this.loot.rollQuality(ev.type === 'convoy');
          this.loot.spawnDrop(new THREE.Vector3(enemy.pos.x, 0, enemy.pos.z), quality);
          this.hud.showBriefing('动态事件完成', `${ev.name} 已解决。\nXP +${xp} · 资金 +${credits} · 补给箱已投放。`, 5000);
        }
      }
      return true;
    }
    if (String(id).startsWith('sh:')) {
      const sh = this.strongholds.find((x) => x.id === id.slice(3));
      if (sh?.active) {
        sh.enemiesLeft = Math.max(0, sh.enemiesLeft - 1);
        if (enemy.isBoss) sh.bossKilled = true;
        if (sh.enemiesLeft <= 0 && sh.bossKilled) this._captureStronghold(sh);
      }
      return true;
    }
    return false;
  }

  // ---------------- 据点 ----------------
  _updateStrongholds(dt) {
    for (const sh of this.strongholds) {
      if (sh.captured) continue;
      const d = Math.hypot(sh.pos.x - this.player.pos.x, sh.pos.z - this.player.pos.z);
      if (!sh.active && d < 26 && this.callbacks.canSpawnEvents?.()) {
        sh.active = true;
        const faction = FACTIONS[sh.faction];
        this.enemies.spawnSquad(new THREE.Vector3(sh.pos.x, 0, sh.pos.z), { radius: 14, count: 3, faction, eventId: `sh:${sh.id}` });
        this.enemies.spawnSquad(new THREE.Vector3(sh.pos.x, 0, sh.pos.z), { radius: 8, count: 1, faction, boss: true, hpMult: 1 + sh.level * 0.2, special: sh.special, eventId: `sh:${sh.id}` });
        sh.enemiesLeft = 4;
        sh.bossKilled = false;
        this.hud.showBriefing('发现敌方据点', `${sh.name}已被 ${faction.name} 控制。\n肃清全部守军并消灭头目以夺回该区域。`, 6000);
      }
    }
  }

  _captureStronghold(sh) {
    sh.captured = true;
    sh.active = false;
    const d = this.districtAt(sh.pos.x, sh.pos.z);
    if (d) this._reduceControl(d.id, 25);
    if (sh.marker) {
      sh.marker.children.forEach((c) => { if (c.material?.color) c.material.color.setHex(0x7fc8e8); });
    }
    // 解锁对应安全屋 + 投放奖励
    const safe = this.safehouses.find((s) => s.unlockBy === sh.id);
    if (safe) {
      safe.unlocked = true;
      this._spawnStaff(safe, 2);
      this.hud.showBriefing('安全屋已解锁', `${safe.name} 已重新投入使用。\n可在该处补给，并可从战术地图快速旅行。`, 6000);
    }
    const quality = this.loot.rollQuality(true);
    this.loot.spawnDrop(new THREE.Vector3(sh.pos.x + 3, 0, sh.pos.z + 3), quality);
    this.loot.addRewards(420 + sh.level * 60, 520 + sh.level * 80);
    this.loot.addShdPoints(1);
    this.hud.killfeed(`据点已夺回 · ${sh.name} · SHD +1`, false);
    this.callbacks.onStrongholdCaptured?.(sh);
  }

  // ---------------- 安全屋 / 商店 ----------------
  safehouseNear(playerPos) {
    for (const s of this.safehouses) {
      if (!s.unlocked) continue;
      const d = Math.hypot(s.pos.x - playerPos.x, s.pos.z - playerPos.z);
      if (d < 6) return s;
    }
    return null;
  }

  // 商店：指挥中心安全屋 + 已夺回据点
  shopNear(playerPos) {
    const safe = this.safehouseNear(playerPos);
    if (safe) return { kind: 'safehouse', id: safe.id, name: `${safe.name} · 军需商` };
    for (const sh of this.strongholds) {
      if (!sh.captured) continue;
      const d = Math.hypot(sh.pos.x - playerPos.x, sh.pos.z - playerPos.z);
      if (d < 8) return { kind: 'stronghold', id: sh.id, name: `${sh.name} · 据点补给站` };
    }
    return null;
  }

  restock(safehouse) {
    const safe = this.safehouses.find((s) => s.id === safehouse.id);
    if (!safe?.unlocked) return false;
    this.callbacks.onRestock?.(safe);
    this.hud.showBriefing('安全屋补给', `${safe.name}：弹药已补满，生命体征已稳定。`, 4000);
    return true;
  }

  fastTravel(id) {
    const safe = this.safehouses.find((s) => s.id === id);
    if (!safe?.unlocked) return false;
    this.player.pos.set(safe.pos.x, 0, safe.pos.z);
    this.player.vel.set(0, 0, 0);
    this.callbacks.onFastTravel?.(safe);
    return true;
  }
}
