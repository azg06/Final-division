// 战利品与成长系统：装备品质生成、世界掉落拾取、经验/等级/货币、武器强化。
// 对标 Division 的掉落循环：敌人掉落 → 品质判定 → 拾取 → 装备或强化。
import * as THREE from 'three';
import { WEAPONS, QUALITY_TIERS, LOOT, clamp } from '../config.js';

const TIER_ORDER = ['worn', 'standard', 'specialized', 'superior', 'highend'];
const TIER_COST = { worn: 0.8, standard: 1.0, specialized: 1.35, superior: 1.75, highend: 2.3 };

const NAME_PARTS = {
  rifle: [['MK17-', 'ACR-', 'M4-', 'FAL-'], ['回声', '夜莺', '灰狼', '城防者']],
  smg: [['MPX-', 'VECTOR-', 'P90-', 'UMP-'], ['蝰蛇', '黄蜂', '短吻鳄', '巷战者']],
  lmg: [['M249-', 'M60-', 'PKM-', 'L86-'], ['壁垒', '压路机', '长夜', '要塞']],
  sniper: [['M44-', 'SRS-', 'M82-', 'L96-'], ['守望', '鹰眼', '寂静', '审判']],
  shotgun: [['M870-', 'SPAS-', 'M1014-', 'KSG-'], ['破门', '清算', '巷战', '震慑']],
  marksman: [['M1A-', 'SRS-', 'M44-', 'SVD-'], ['长弓', '寒鸦', '静默', '猎手']],
  pistol: [['P9-', 'M9-', 'X45-', 'PX4-'], ['蝰蛇', '短剑', '执行者', '守夜人']],
};

const BRANDS = ['阿尔法工业', '铁砧军备', '夜鹰战术', 'SHD 实验室', '边境兵工'];
const ATTRIBUTES = [
  { name: '精准校准', apply: (s) => { s.baseSpreadDeg = Math.max(0.05, s.baseSpreadDeg * 0.9); } },
  { name: '稳定枪托', apply: (s) => { s.recoilPitch *= 0.9; s.recoilYaw *= 0.9; } },
  { name: '快速装填', apply: (s) => { s.reloadTime *= 0.92; } },
  { name: '扩容弹匣', apply: (s) => { s.magSize = Math.min(60, s.magSize + 2); } },
];
const TALENTS = [
  { name: '处刑者', desc: '对低生命目标伤害提升' },
  { name: '弱点洞察', desc: '爆头伤害提升', apply: (s) => { s.headshotMult += 0.2; } },
  { name: '迅捷之手', desc: '换弹更快', apply: (s) => { s.reloadTime *= 0.9; } },
  { name: '远程稳定', desc: '距离衰减更低', apply: (s) => { s.damageFalloff *= 0.8; } },
];
const SETS = {
  strike: { label: '突击者套装', desc: '2 件：武器伤害 +10%' },
  guard: { label: '壁垒套装', desc: '2 件：受到伤害 -8%' },
  tech: { label: '战术师套装', desc: '2 件：技能冷却 -12%' },
};

const MODS = [
  { slot: '瞄具', name: '红点', apply: (s) => { s.baseSpreadDeg *= 0.94; } },
  { slot: '瞄具', name: '全息', apply: (s) => { s.baseSpreadDeg *= 0.9; } },
  { slot: '枪口', name: '制退器', apply: (s) => { s.recoilPitch *= 0.85; } },
  { slot: '枪口', name: '消音器', apply: (s) => { s.recoilPitch *= 0.92; } },
  { slot: '下挂', name: '战术握把', apply: (s) => { s.recoilYaw *= 0.85; } },
  { slot: '弹匣', name: '扩容弹匣', apply: (s) => { s.magSize = Math.min(90, s.magSize + 4); } },
  { slot: '枪托', name: '稳定枪托', apply: (s) => { s.bloomPerShot *= 0.9; } },
  { slot: '战术', name: '激光指示', apply: (s) => { s.adsSpreadMult *= 0.9; } },
];

let WEAPON_UID = 1;

export class LootSystem {
  constructor(scene) {
    this.scene = scene;
    this.level = 1;
    this.xp = 0;
    this.credits = 0;
    this.shdPoints = 0;
    this.shd = { damage: 0, skill: 0, toughness: 0 };
    this.armorBonus = 0;
    this.materials = { metal: 0, electronics: 0, fabric: 0, chemicals: 0, parts: 0 };
    this.inventory = [];
    this.equipped = { primary: null, secondary: null };
    this.drops = [];
    this.callbacks = {};
    this.resetRun();
  }

  resetRun() {
    this.level = 1;
    this.xp = 0;
    this.credits = 80;
    this.shdPoints = 0;
    this.shd = { damage: 0, skill: 0, toughness: 0 };
    this.armorBonus = 0;
    this.materials = { metal: 0, electronics: 0, fabric: 0, chemicals: 0, parts: 0 };
    this.inventory = [];
    this.drops.forEach((d) => { this.scene.remove(d.group); });
    this.drops = [];
    const rifle = this.generateWeapon('rifle', 'standard');
    const pistol = this.generateWeapon('pistol', 'worn');
    rifle.name = 'MK17-回声 制式步枪';
    pistol.name = 'P9-短剑 制式手枪';
    this.equipped = { primary: rifle, secondary: pistol };
    this.inventory.push(this.equipped.primary, this.equipped.secondary);
    this._emitState();
  }

  get xpNeeded() { return Math.floor(LOOT.xpBase * Math.pow(this.level, LOOT.xpGrowth)); }

  _emitState() {
    this.callbacks.onState?.({
      level: this.level, xp: this.xp, xpNeeded: this.xpNeeded, credits: this.credits,
      shdPoints: this.shdPoints, shd: this.shd, armorBonus: this.armorBonus,
      materials: this.materials,
      inventory: this.inventory, equipped: this.equipped,
      buildStats: this.buildStats(),
    });
  }

  spendCredits(n) {
    if (this.credits < n) return false;
    this.credits -= n;
    this._emitState();
    return true;
  }

  buyArmor(value) {
    this.armorBonus = Math.min(60, this.armorBonus + value);
    this._emitState();
  }

  // 根据已装备武器计算 Build：套装加成 + SHD 被动
  buildStats() {
    const setCount = { strike: 0, guard: 0, tech: 0 };
    for (const w of [this.equipped.primary, this.equipped.secondary]) {
      if (w?.setName && setCount[w.setName] != null) setCount[w.setName]++;
    }
    return {
      damageMult: 1 + (setCount.strike >= 2 ? 0.1 : setCount.strike >= 1 ? 0.03 : 0) + this.shd.damage * 0.04,
      cooldownMult: Math.max(0.5, 1 - (setCount.tech >= 2 ? 0.12 : setCount.tech >= 1 ? 0.05 : 0) - this.shd.skill * 0.04),
      damageTakenMult: Math.max(0.5, 1 - (setCount.guard >= 2 ? 0.08 : setCount.guard >= 1 ? 0.03 : 0) - this.shd.toughness * 0.03 - this.armorBonus * 0.02),
      setCount,
    };
  }

  _pick(arr) { return arr[Math.floor(Math.random() * arr.length)]; }

  rollQuality(boss = false) {
    const table = boss ? LOOT.bossRolls : LOOT.qualityRolls;
    const total = table.reduce((s, [, w]) => s + w, 0);
    let r = Math.random() * total;
    for (const [q, w] of table) { r -= w; if (r <= 0) return q; }
    return table[table.length - 1][0];
  }

  generateWeapon(archetype, quality) {
    const base = WEAPONS[archetype];
    const tier = QUALITY_TIERS[quality];
    const m = tier.mult;
    const jitter = (v, a = 0.06) => v * (1 + (Math.random() * 2 - 1) * a);
    const [prefixes, suffixes] = NAME_PARTS[archetype];
    const stats = {
      damage: Math.round(base.damage * m.damage * jitter(1)),
      rpm: Math.round(base.rpm * m.rpm * jitter(1, 0.04)),
      magSize: Math.max(6, Math.round(base.magSize * m.mag)),
      reserve: Math.max(24, Math.round(base.reserve * m.reserve)),
      reloadTime: base.reloadTime * m.reload,
      baseSpreadDeg: base.baseSpreadDeg * m.spread * jitter(1, 0.08),
      bloomPerShot: base.bloomPerShot * m.spread,
      bloomMax: base.bloomMax,
      recoilPitch: base.recoilPitch * m.recoil,
      recoilYaw: base.recoilYaw * m.recoil,
      headshotMult: base.headshotMult,
      adsFovMult: base.adsFovMult,
      adsSpreadMult: base.adsSpreadMult,
      damageFalloff: base.damageFalloff,
    };

    // 品牌 + 随机属性 + 天赋 + 套装
    const brand = this._pick(BRANDS);
    const attrs = [];
    const attrCount = quality === 'worn' || quality === 'standard' ? 1 : 2;
    for (let i = 0; i < attrCount; i++) {
      const a = ATTRIBUTES[Math.floor(Math.random() * ATTRIBUTES.length)];
      if (!attrs.includes(a)) { a.apply(stats); attrs.push(a.name); }
    }
    const talent = TALENTS[Math.floor(Math.random() * TALENTS.length)];
    talent.apply?.(stats);
    const setName = Math.random() < 0.38 ? ['strike', 'guard', 'tech'][Math.floor(Math.random() * 3)] : null;

    // 武器配件（品质决定槽位数量，实际影响属性）
    const modCount = quality === 'worn' ? 0 : quality === 'standard' ? 1 : quality === 'specialized' ? 1 : 2;
    const mods = [];
    const usedSlots = new Set();
    for (let i = 0; i < modCount; i++) {
      const mod = MODS[Math.floor(Math.random() * MODS.length)];
      if (usedSlots.has(mod.slot)) continue;
      usedSlots.add(mod.slot);
      mod.apply(stats);
      mods.push(`${mod.slot}·${mod.name}`);
    }

    return {
      uid: WEAPON_UID++,
      archetype,
      quality,
      qualityLabel: tier.label,
      qualityColor: tier.color,
      brand,
      attributes: attrs,
      talent: talent.name,
      talentDesc: talent.desc,
      setName,
      setLabel: setName ? SETS[setName].label : null,
      mods,
      level: this.level,
      upgradeLevel: 0,
      baseDamage: stats.damage,
      name: `${this._pick(prefixes)}${this._pick(suffixes)}${tier.label === '标准' ? '' : '·' + tier.label}`,
      stats,
      viewmodel: archetype === 'pistol' ? 'pistol' : 'rifle',
      auto: base.auto,
    };
  }

  // 敌人死亡掉落
  maybeDropAt(pos, boss = false) {
    if (!boss && Math.random() > LOOT.dropChance) return null;
    return this.spawnDrop(pos, this.rollQuality(boss));
  }

  spawnDrop(pos, quality) {
    const tier = QUALITY_TIERS[quality];
    const color = new THREE.Color(tier.color);
    const group = new THREE.Group();
    const crate = new THREE.Mesh(
      new THREE.BoxGeometry(0.42, 0.28, 0.3),
      new THREE.MeshStandardMaterial({ color: 0x14181d, roughness: 0.6, metalness: 0.5, emissive: color, emissiveIntensity: 1.1 })
    );
    crate.position.y = 0.35;
    crate.rotation.y = Math.random() * Math.PI;
    const lid = new THREE.Mesh(
      new THREE.BoxGeometry(0.44, 0.07, 0.32),
      new THREE.MeshStandardMaterial({ color: 0x0c0f13, roughness: 0.7, metalness: 0.4, emissive: color, emissiveIntensity: 0.35 })
    );
    lid.position.y = 0.52;
    const beacon = new THREE.Sprite(new THREE.SpriteMaterial({
      color: color, transparent: true, opacity: 0.85, depthWrite: false, blending: THREE.AdditiveBlending,
    }));
    beacon.scale.setScalar(1.1);
    beacon.position.y = 1.15;
    // 注意：不给掉落物添加 PointLight —— 前向渲染中新增光源会触发全场景材质着色器重编译，
    // 在 Boss 死亡/任务结算时造成数百毫秒级卡顿甚至假死。
    group.add(crate, lid, beacon);
    group.position.copy(pos).y = 0.02;
    this.scene.add(group);
    const drop = { group, quality, tier, phase: Math.random() * 9 };
    this.drops.push(drop);
    return drop;
  }

  update(dt, time, playerPos) {
    for (let i = this.drops.length - 1; i >= 0; i--) {
      const d = this.drops[i];
      d.phase += dt * 2.4;
      d.group.position.y = 0.02 + Math.sin(d.phase) * 0.07;
      d.group.rotation.y += dt * 1.1;
      const dist = Math.hypot(d.group.position.x - playerPos.x, d.group.position.z - playerPos.z);
      if (dist < 1.75) {
        const instance = this.generateWeapon(this._pickArchetype(), d.quality);
        this._collect(instance, d.group.position);
        this.scene.remove(d.group);
        this.drops.splice(i, 1);
      }
    }
  }

  _pickArchetype() {
    const r = Math.random();
    if (r < 0.22) return 'rifle';
    if (r < 0.4) return 'smg';
    if (r < 0.56) return 'lmg';
    if (r < 0.66) return 'marksman';
    if (r < 0.76) return 'sniper';
    if (r < 0.86) return 'shotgun';
    return 'pistol';
  }

  _collect(instance, pos) {
    this.inventory.push(instance);
    const slot = instance.archetype === 'pistol' ? 'secondary' : 'primary';
    const current = this.equipped[slot];
    const curIdx = TIER_ORDER.indexOf(current?.quality || 'worn');
    const newIdx = TIER_ORDER.indexOf(instance.quality);
    let autoEquip = false;
    if (newIdx > curIdx || (newIdx === curIdx && instance.stats.damage > current.stats.damage)) {
      this.equipped[slot] = instance;
      autoEquip = true;
    }
    this.callbacks.onCollect?.({
      instance, pos, autoEquip, slot,
      equipped: this.equipped, inventory: this.inventory,
    });
    this._emitState();
  }

  equip(slot, uid) {
    const inst = this.inventory.find((w) => w.uid === uid);
    if (!inst) return false;
    if (slot === 'primary' && inst.archetype === 'pistol') return false;
    if (slot === 'secondary' && inst.archetype !== 'pistol') return false;
    this.equipped[slot] = inst;
    this.callbacks.onEquip?.({ slot, instance: inst, equipped: this.equipped });
    this._emitState();
    return true;
  }

  upgrade(uid) {
    const inst = this.inventory.find((w) => w.uid === uid);
    if (!inst) return { ok: false, reason: '未找到武器' };
    const cost = this.upgradeCost(inst);
    if (this.credits < cost) return { ok: false, reason: `资金不足（需 ${cost}）` };
    this.credits -= cost;
    inst.upgradeLevel++;
    inst.stats.damage = Math.round(inst.baseDamage * (1 + inst.upgradeLevel * LOOT.upgradeDamage));
    inst.stats.recoilPitch = Math.max(0.003, inst.stats.recoilPitch * 0.94);
    inst.stats.recoilYaw = Math.max(0.001, inst.stats.recoilYaw * 0.94);
    inst.stats.baseSpreadDeg = Math.max(0.05, inst.stats.baseSpreadDeg * 0.96);
    inst.stats.magSize = Math.min(60, inst.stats.magSize + 1);
    const equipped = this.equipped.primary === inst || this.equipped.secondary === inst;
    this.callbacks.onUpgrade?.({ instance: inst, equipped, cost });
    this._emitState();
    return { ok: true, equipped, cost };
  }

  upgradeCost(inst) {
    const qc = TIER_COST[inst.quality] ?? 1;
    return Math.floor(LOOT.upgradeBaseCost * (inst.upgradeLevel + 1) * qc * Math.pow(1.12, this.level - 1));
  }

  salvage(uid) {
    const idx = this.inventory.findIndex((w) => w.uid === uid);
    if (idx < 0) return { ok: false, reason: '未找到装备' };
    const inst = this.inventory[idx];
    if (this.equipped.primary === inst || this.equipped.secondary === inst) {
      return { ok: false, reason: '无法拆解已装备的武器' };
    }
    const value = Math.floor(30 + 30 * TIER_ORDER.indexOf(inst.quality) + inst.upgradeLevel * 40);
    this.inventory.splice(idx, 1);
    this.credits += value;
    const qIdx = Math.max(0, TIER_ORDER.indexOf(inst.quality));
    this.materials.metal += 1 + qIdx;
    this.materials.parts += qIdx;
    this.materials.electronics += Math.floor(qIdx / 2);
    this.materials.fabric += inst.archetype === 'pistol' ? 1 : 0;
    this.materials.chemicals += Math.floor(qIdx / 3);
    this.callbacks.onSalvage?.({ instance: inst, value });
    this._emitState();
    return { ok: true, value };
  }

  addKillRewards(boss = false) {
    const xp = boss ? LOOT.xpPerBoss : LOOT.xpPerKill;
    const credits = boss ? LOOT.creditsPerBoss : LOOT.creditsPerKill;
    return this.addRewards(xp, credits);
  }

  addMissionRewards() {
    return this.addRewards(LOOT.xpPerMission, LOOT.creditsPerMission);
  }

  addRewards(xp, credits) {
    this.xp += xp;
    this.credits += credits;
    let leveled = 0;
    while (this.xp >= this.xpNeeded) {
      this.xp -= this.xpNeeded;
      this.level++;
      leveled++;
    }
    if (leveled > 0) this.callbacks.onLevelUp?.({ level: this.level, times: leveled });
    this._emitState();
    return { level: this.level, xp: this.xp, xpNeeded: this.xpNeeded, credits: this.credits, leveled };
  }

  statSummary(inst) {
    if (!inst) return '无';
    const s = inst.stats;
    const parts = [
      `${inst.name}`,
      `品牌 ${inst.brand || '未知'} · 品质 ${inst.qualityLabel} · 强化 +${inst.upgradeLevel}`,
      `${inst.attributes?.length ? '属性：' + inst.attributes.join(' / ') : ''}`,
      `${inst.mods?.length ? '配件：' + inst.mods.join(' / ') : '配件：无'}`,
      `天赋：${inst.talent || '无'}（${inst.talentDesc || ''}）`,
      inst.setLabel ? `套装：${inst.setLabel}` : '',
      `伤害 ${s.damage} · 射速 ${s.rpm} RPM · 弹匣 ${s.magSize}`,
      `精度 ${s.baseSpreadDeg.toFixed(2)}° · 换弹 ${s.reloadTime.toFixed(2)}s · 爆头 x${s.headshotMult.toFixed(1)}`,
    ].filter(Boolean);
    return parts.join('\n');
  }

  addShdPoints(n = 1) {
    this.shdPoints += n;
    this.callbacks.onShd?.(this.shdPoints);
    this._emitState();
  }

  spendShd(key) {
    if (this.shdPoints < 1) return { ok: false, reason: 'SHD 点数不足' };
    if (!this.shd[key] && this.shd[key] !== 0) return { ok: false, reason: '未知科技项' };
    if (this.shd[key] >= 3) return { ok: false, reason: '该科技已满级' };
    this.shdPoints--;
    this.shd[key]++;
    this.callbacks.onShd?.(this.shdPoints);
    this._emitState();
    return { ok: true, key, level: this.shd[key] };
  }
}
