// 剧情战役：唤醒 → 指挥中心报到 → 分区清剿三大帮派 → 终末旅据点决战 → 自由巡逻。
// 对标 Division 的流程结构：ISAC 简报、分区任务、派系配色、Boss 战、任务结算与掉落。
import * as THREE from 'three';

export const FACTIONS = {
  ashen: { name: '灰烬帮', armorColor: 0x6b4a2a, clothColor: 0x2a2016, helmetColor: 0x4a3520, visorColor: 0xff9a3c, damageMult: 1.0, armorMult: 0.9, speedMult: 1.0 },
  viper: { name: '毒蛇帮', armorColor: 0x2f5d3a, clothColor: 0x14261a, helmetColor: 0x28452f, visorColor: 0x8aff6a, damageMult: 1.15, armorMult: 0.8, speedMult: 1.08 },
  ironweb: { name: '铁网帮', armorColor: 0x3a5068, clothColor: 0x141d27, helmetColor: 0x2c3c4d, visorColor: 0x6fb6ff, damageMult: 0.9, armorMult: 1.3, speedMult: 0.9 },
  endwalkers: { name: '终末旅', armorColor: 0x5a2430, clothColor: 0x1c0d12, helmetColor: 0x411a24, visorColor: 0xff3d2a, damageMult: 1.35, armorMult: 1.15, speedMult: 1.1 },
};

const MISSIONS = [
  {
    type: 'travel', title: '第一节 · 唤醒', faction: null, target: 0,
    objective: { x: 0, z: 0 }, arriveDist: 9,
    briefTitle: 'ISAC 系统已激活',
    briefBody: '特工，欢迎回到纽约。\n你的安全屋已失效，通讯网络被帮派控制。\n首要指令：前往中央指挥中心（地图青色菱形标记）报到，领取装备与任务简报。',
    doneTitle: '已抵达指挥中心',
    doneBody: '指挥官：城市被三大帮派割据——东区灰烬帮、西区毒蛇帮、北区铁网帮。\nISAC 将引导你逐一清剿。完成每个区域后返回军械库（ESC）领取奖励并强化装备。',
  },
  {
    type: 'combat', title: '第二节 · 东区清剿', faction: 'ashen', target: 10, center: { x: 55, z: -55 }, radius: 62, hpMult: 1.0, bossName: '「火夫」奥尔登',
    briefTitle: '任务简报 · 灰烬帮',
    briefBody: '灰烬帮控制东区废墟，以焚烧与劫掠为生。\n目标：肃清该区域全部武装分子，包括其头目「火夫」奥尔登。\n提示：敌人会掉落武器补给箱，拾取可替换当前装备。',
    doneTitle: '东区已肃清',
    doneBody: 'ISAC：东区威胁等级降至安全。\n你可以在军械库强化武器，或继续前往西区清剿毒蛇帮。',
  },
  {
    type: 'combat', title: '第三节 · 西区清剿', faction: 'viper', target: 12, center: { x: -55, z: -55 }, radius: 62, hpMult: 1.1, bossName: '「毒牙」瑞克',
    briefTitle: '任务简报 · 毒蛇帮',
    briefBody: '毒蛇帮盘踞西区地下通道，擅长伏击与快速突击。\n目标：清除 12 名武装分子，猎杀头目「毒牙」瑞克。\n注意：他们移动更快、火力更猛。',
    doneTitle: '西区已肃清',
    doneBody: 'ISAC：毒蛇帮指挥链已切断。\n北区铁网帮拥有重甲单位，建议先强化主武器伤害。',
  },
  {
    type: 'combat', title: '第四节 · 北区清剿', faction: 'ironweb', target: 14, center: { x: 0, z: 55 }, radius: 66, hpMult: 1.2, bossName: '「铁壁」莫罗',
    briefTitle: '任务简报 · 铁网帮',
    briefBody: '铁网帮是前私人军事承包商，装备重型护甲与制式武器。\n目标：清除 14 名重装武装分子，击毙指挥官「铁壁」莫罗。\n护甲很厚——精确步枪与爆头会非常有效。',
    doneTitle: '北区已肃清',
    doneBody: 'ISAC：三大帮派已瓦解，但检测到「终末旅」正在东北市政中心集结。\n这是最后一战，准备你的最佳装备。',
  },
  {
    type: 'combat', title: '终局 · 终末旅据点', faction: 'endwalkers', target: 6, center: { x: 55, z: 55 }, radius: 60, hpMult: 1.5, bossName: '「信标」',
    briefTitle: '最终指令 · 终末旅',
    briefBody: '终末旅由叛变特工组成，装备高阶武器并接受过专业训练。\n目标：突入东北市政中心，消灭全部精英与首领「信标」。\n城市能否回归秩序，在此一战。',
    doneTitle: '城市已净化',
    doneBody: 'ISAC：终末旅指挥系统已离线。特工，你完成了所有任务——纽约再次听到了你的信号。\n自由巡逻模式已解锁，无限波次将不断考验你的装备。',
  },
];

export class CampaignManager {
  constructor(scene, city, player, enemies, loot, hud, audio, callbacks = {}) {
    this.scene = scene;
    this.city = city;
    this.player = player;
    this.enemies = enemies;
    this.loot = loot;
    this.hud = hud;
    this.audio = audio;
    this.callbacks = callbacks;
    this.missionIndex = -1;
    this.stage = 'idle';
    this.kills = 0;
    this.pendingNext = 0;
    this.bossSpawned = false;
    this.bossEnemy = null;
    this.spawnTimer = 0;
    this.activeMission = null;
    this.activeFaction = null;
    this.objectivePos = null;
    this.time = 0;
    this._buildCommandCenter();
    this._buildBeacon();
  }

  // ---------------- 指挥中心视觉 ----------------
  _buildCommandCenter() {
    const g = new THREE.Group();
    const mat = new THREE.MeshStandardMaterial({ color: 0x1a222c, roughness: 0.7, metalness: 0.5 });
    const glowMat = new THREE.MeshStandardMaterial({ color: 0x0a1418, emissive: 0x37c8e8, emissiveIntensity: 1.6, roughness: 0.5 });
    const ring = new THREE.Mesh(new THREE.RingGeometry(4.2, 5.4, 48), glowMat);
    ring.rotation.x = -Math.PI / 2;
    ring.position.y = 0.03;
    g.add(ring);
    const roof = new THREE.Mesh(new THREE.BoxGeometry(7.2, 0.16, 7.2), mat);
    roof.position.y = 2.7;
    roof.castShadow = true;
    g.add(roof);
    for (const [x, z] of [[-3.1, -3.1], [3.1, -3.1], [-3.1, 3.1], [3.1, 3.1]]) {
      const post = new THREE.Mesh(new THREE.CylinderGeometry(0.09, 0.12, 2.7, 8), mat);
      post.position.set(x, 1.35, z);
      post.castShadow = true;
      g.add(post);
    }
    const console = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.1, 0.9), mat);
    console.position.set(0, 0.55, 1.4);
    console.castShadow = true;
    g.add(console);
    const screen = new THREE.Mesh(new THREE.BoxGeometry(2.0, 0.8, 0.06), glowMat);
    screen.position.set(0, 1.15, 0.92);
    g.add(screen);
    const flagPole = new THREE.Mesh(new THREE.CylinderGeometry(0.04, 0.05, 4.4, 6), mat);
    flagPole.position.set(0, 2.2, 3.8);
    g.add(flagPole);
    const flag = new THREE.Mesh(new THREE.BoxGeometry(0.9, 0.55, 0.02), new THREE.MeshStandardMaterial({
      color: 0x0d151c, emissive: 0x37c8e8, emissiveIntensity: 0.9,
    }));
    flag.position.set(0.46, 4.05, 3.8);
    g.add(flag);
    const light = new THREE.PointLight(0x55d8f0, 14, 22, 1.8);
    light.position.set(0, 2.4, 0);
    g.add(light);
    g.position.set(0, 0, 0);
    this.scene.add(g);
    this.ccGroup = g;
    // 指挥中心占据路口中央，加入碰撞
    this.city.colliders.push({ minX: -3.4, maxX: 3.4, minZ: -3.4, maxZ: 3.4, height: 3.0 });
  }

  _buildBeacon() {
    const g = new THREE.Group();
    const pillar = new THREE.Mesh(
      new THREE.CylinderGeometry(0.12, 0.42, 11, 8, 1, true),
      new THREE.MeshBasicMaterial({ color: 0x7fc8e8, transparent: true, opacity: 0.34, blending: THREE.AdditiveBlending, depthWrite: false, side: THREE.DoubleSide })
    );
    pillar.position.y = 5.5;
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({
      color: 0x7fc8e8, transparent: true, opacity: 0.7, blending: THREE.AdditiveBlending, depthWrite: false,
    }));
    glow.scale.setScalar(2.2);
    glow.position.y = 8;
    const light = new THREE.PointLight(0x7fc8e8, 16, 30, 1.7);
    light.position.y = 6;
    g.add(pillar, glow, light);
    g.visible = false;
    this.scene.add(g);
    this.beaconGroup = g;
  }

  setBeacon(pos, visible = true, color = 0x7fc8e8) {
    if (pos) this.beaconGroup.position.set(pos.x, 0, pos.z);
    this.beaconGroup.visible = visible;
    this.beaconGroup.children.forEach((c) => {
      if (c.material?.color) c.material.color.setHex(color);
    });
  }

  // ---------------- 流程控制 ----------------
  reset() {
    this.enemies.mode = 'campaign';
    this.enemies.clear();
    this.missionIndex = -1;
    this.stage = 'idle';
    this.kills = 0;
    this.pendingNext = 0;
    this.bossSpawned = false;
    this.bossEnemy = null;
    this.spawnTimer = 0;
    this.hud.hideBoss();
    this.hud.setMissionBrief('尚未部署');
    this.startMission(0);
  }

  startMission(index) {
    const mission = MISSIONS[index];
    if (!mission) return;
    this.missionIndex = index;
    this.activeMission = mission;
    this.activeFaction = mission.faction ? FACTIONS[mission.faction] : null;
    this.kills = 0;
    this.bossSpawned = false;
    this.bossEnemy = null;
    this.pendingNext = 0;
    this.stage = mission.type;
    this.objectivePos = new THREE.Vector3(mission.objective?.x ?? mission.center.x, 0, mission.objective?.z ?? mission.center.z);
    this.setBeacon(this.objectivePos, true, mission.type === 'travel' ? 0x7fc8e8 : 0xff9a5c);
    this.hud.showBriefing(mission.briefTitle, mission.briefBody);
    this.hud.setMissionBrief(`${mission.title}${this.activeFaction ? ' · 目标：' + this.activeFaction.name : ''}`);
    this._updateObjective();
    if (mission.type === 'combat') this._ensureSquad(true);
  }

  _updateObjective() {
    const m = this.activeMission;
    if (!m) return;
    if (m.type === 'travel') {
      const d = Math.hypot(this.objectivePos.x - this.player.pos.x, this.objectivePos.z - this.player.pos.z);
      this.hud.setObjective('前往指挥中心报到', `沿青色标记行进 · 距离 <b>${Math.ceil(d)}m</b>`);
    } else {
      const alive = this.enemies.aliveCount;
      const remaining = Math.max(0, m.target - this.kills);
      this.hud.setObjective(m.title, `肃清 <b>${this.activeFaction.name}</b> · 进度 <b>${this.kills}/${m.target}</b> · 剩余威胁 <b>${alive}</b>`);
    }
  }

  _completeMission() {
    const m = this.activeMission;
    this.stage = 'complete';
    this.enemies.clear();
    this.bossEnemy = null;
    this.hud.hideBoss();
    this.hud.showBriefing(m.doneTitle, m.doneBody);
    this.loot.addMissionRewards();
    // 任务结算：在玩家附近投放一件保底品质武器
    const dropPos = new THREE.Vector3(this.player.pos.x + 4, 0, this.player.pos.z + 4);
    this.loot.spawnDrop(dropPos, this.loot.rollQuality(this.missionIndex === 0));
    if (this.missionIndex >= MISSIONS.length - 1) {
      this.pendingNext = -1;
      this.objectivePos = null;
      this.setBeacon(null, false);
      this.callbacks.onCampaignComplete?.(MISSIONS.length);
      this.hud.setMissionBrief('剧情完成 · 自由巡逻已解锁');
    } else {
      this.pendingNext = this.time + 2.8;
    }
  }

  onEnemyKilled(enemy) {
    if (this.stage !== 'combat' || !this.activeMission) return;
    if (enemy.eventId) return; // 动态事件/据点敌人不计入主线
    // 掉落：普通敌人概率掉落，Boss 保底高品质
    if (enemy.isBoss) {
      this.loot.spawnDrop(new THREE.Vector3(enemy.pos.x, 0, enemy.pos.z), this.loot.rollQuality(true));
      this.hud.hideBoss();
      this.bossEnemy = null;
    } else {
      this.loot.maybeDropAt(new THREE.Vector3(enemy.pos.x, 0, enemy.pos.z), false);
    }
    this.kills++;
    this._updateObjective();
    if (this.kills >= this.activeMission.target) {
      this._completeMission();
    }
  }

  onPlayerRespawn() {
    if (this.stage !== 'combat' || !this.activeMission) return;
    this.enemies.clear();
    this.bossEnemy = null;
    this.bossSpawned = false;
    this.hud.hideBoss();
    this._updateObjective();
    this._ensureSquad(true);
  }

  _ensureSquad(force = false) {
    if (this.stage !== 'combat' || !this.activeMission) return;
    const m = this.activeMission;
    const remaining = m.target - this.kills;
    if (remaining <= 0) return;
    const alive = this.enemies.aliveCount;
    const desired = Math.min(3, remaining);
    if (force || alive < desired) {
      const count = Math.min(2, remaining);
      this.enemies.spawnSquad(new THREE.Vector3(m.center.x, 0, m.center.z), {
        radius: m.radius, count, faction: this.activeFaction, hpMult: m.hpMult,
      });
    }
    // Boss 出场：剩余目标 ≤ 2 时刷出，且 Boss 只出现一次
    if (!this.bossSpawned && remaining <= 2) {
      this.bossSpawned = true;
      this.enemies.spawnSquad(new THREE.Vector3(m.center.x, 0, m.center.z), {
        radius: 30, count: 1, faction: this.activeFaction, boss: true, hpMult: m.hpMult,
      });
      this.bossEnemy = this.enemies.enemies.find((e) => e.isBoss) || null;
      if (this.bossEnemy) {
        this.hud.showBoss(`${this.activeFaction.name}头目 · ${this.activeMission.bossName || '未知目标'}`, 1);
      }
    }
  }

  update(dt) {
    this.time += dt;
    if (this.stage === 'travel') {
      this._updateObjective();
      const d = Math.hypot(this.objectivePos.x - this.player.pos.x, this.objectivePos.z - this.player.pos.z);
      if (d < (this.activeMission.arriveDist || 8)) this._completeMission();
    } else if (this.stage === 'combat') {
      this.spawnTimer -= dt;
      if (this.spawnTimer <= 0) { this.spawnTimer = 0.6; this._ensureSquad(); }
      this._updateObjective();
      // Boss 血条
      if (this.bossEnemy && this.bossEnemy.alive) {
        this.hud.updateBoss(this.bossEnemy.hp / this.bossEnemy.maxHp);
      }
    }

    // 任务衔接
    if (this.pendingNext > 0 && this.time >= this.pendingNext) {
      this.pendingNext = 0;
      this.startMission(this.missionIndex + 1);
    }

    // 信标脉冲
    const pulse = 1 + Math.sin(this.time * 2.6) * 0.12;
    this.beaconGroup.scale.setScalar(pulse);
  }
}
