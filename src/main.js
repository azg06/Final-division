// ECHO // 断线之城 — 主循环与模块编排。
// 渲染 → 玩法更新 → 后期合成；管理游戏状态、命中链、动态灯池与 A/B 盲测。
import * as THREE from 'three';
import { QUALITY_PRESETS, PROFILES, PALETTE, WORLD, clamp } from './config.js';
import { Input } from './core/Input.js';
import { AudioEngine } from './core/AudioEngine.js';
import { CityGenerator } from './world/CityGenerator.js';
import { SkyEnvironment } from './world/SkyEnvironment.js';
import { WeatherSystem } from './world/WeatherSystem.js';
import { EffectsManager } from './fx/EffectsManager.js';
import { PostFX } from './fx/PostFX.js';
import { PlayerController } from './player/PlayerController.js';
import { WeaponSystem } from './player/WeaponSystem.js';
import { EnemyManager } from './ai/EnemyManager.js';
import { HUD } from './ui/HUD.js';
import { LootSystem } from './campaign/LootSystem.js';
import { CampaignManager } from './campaign/CampaignManager.js';
import { SkillSystem } from './openworld/SkillSystem.js';
import { OpenWorldManager } from './openworld/OpenWorldManager.js';

const SPAWN = new THREE.Vector3(0, 0, 104);

class Game {
  constructor() {
    this.state = 'menu'; // menu | playing | paused | dead | cine | map | backpack | shop
    const params = new URLSearchParams(location.search);
    this.cineMode = params.has('cine');
    this.qualityKey = QUALITY_PRESETS[params.get('quality')] ? params.get('quality') : (localStorage.getItem('echo_quality') || 'high');
    this.profileKey = PROFILES[params.get('profile')] ? params.get('profile') : 'A';
    this.blindActive = false;
    this.baseFov = Number(localStorage.getItem('echo_fov') || 75);
    this.volume = Number(localStorage.getItem('echo_vol') || 0.8);
    this.stats = { kills: 0, shots: 0, hits: 0, wave: 1 };
    this.time = 0;
    this._lampTimer = 0;
    this._uiTimer = 0;
    this._mapTimer = 0;
    this._targetTimer = 0;
    this._interactTimer = 0;
    this._pulseCd = 0;
    this._perfAcc = 0;
    this._perfN = 0;
    this._debugOn = false;
    this._fpsAcc = 0;
    this._fpsN = 0;

    this._initRenderer();
    this._initWorld();
    this._initPost();
    this._initGameplay();
    this._initHUD();
    this._bindEvents();
    this._applyProfile();
    this._applyQuality();

    // 全场景着色器预热：避免第一次切枪/遇敌/掉落时触发材质编译卡顿
    try {
      this.renderer.compile(this.scene, this.camera);
    } catch (err) {
      console.warn('[warmup] 着色器预热失败（可忽略）:', err);
    }

    this.clock = new THREE.Clock();
    // 调试句柄（浏览器控制台可检查对象/射线，也供自动化探针定位画面元素）
    window.__echo = this;
    window.__THREE = THREE;
    if (this.cineMode) {
      this.state = 'cine';
      this.hud.hideMenus();
    }
    this.renderer.setAnimationLoop(() => this._loop());
  }

  _initRenderer() {
    this.renderer = new THREE.WebGLRenderer({
      antialias: false,
      powerPreference: 'high-performance',
      stencil: false,
    });
    this.renderer.shadowMap.enabled = true;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.setPixelRatio(this.quality.pixelRatio || 1);
    this.renderer.setSize(window.innerWidth, window.innerHeight);
    document.getElementById('game-root').appendChild(this.renderer.domElement);

    this.scene = new THREE.Scene();
    this.scene.fog = new THREE.FogExp2(PALETTE.fogColor, 0.018);
    this.camera = new THREE.PerspectiveCamera(this.baseFov, window.innerWidth / window.innerHeight, 0.08, 700);
    this.camera.rotation.order = 'YXZ';
    this.scene.add(this.camera);
  }

  _initWorld() {
    this.city = new CityGenerator(this.scene);
    this.sky = new SkyEnvironment(this.scene);
    this.weather = new WeatherSystem(this.scene, this.quality);
    this.weather.setMode(localStorage.getItem('echo_weather') || 'snow');
    this.effects = new EffectsManager(this.scene, this.quality);

    // 动态路灯灯池：仅点亮玩家附近最近的 N 盏真实点光源
    this.lampLights = [];
    for (let i = 0; i < 4; i++) {
      const l = new THREE.PointLight(0xffa85c, 0, 24, 1.9);
      l.position.set(0, -50, 0);
      this.scene.add(l);
      this.lampLights.push(l);
    }
  }

  _initPost() {
    this.postfx = new PostFX(this.renderer, this.scene, this.camera, this.qualityKey, this.profileKey);
  }

  _initGameplay() {
    this.input = new Input();
    this.audio = new AudioEngine();
    this.audio.setVolume(this.volume);
    this.player = new PlayerController(this.camera, this.input, this.city.colliders, this.audio, WORLD.half, SPAWN);
    this.loot = new LootSystem(this.scene);
    this.enemies = new EnemyManager(this.scene, this.city, this.player, this.effects, this.audio);
    this.weapon = new WeaponSystem(this.camera, this.input, this.audio, this.effects);
    this.weapon.setLoadout(this.loot.equipped);

    this.player._onDamage = ({ hp, dmg }) => {
      this.hud?.setHealth(hp, this.player.maxHealth);
      if (dmg > 0) this.hud?.damageFlash(dmg);
    };
    this.player._onDeath = () => this._handleDeath();

    this.weapon.callbacks.onHUD = (s) => this.hud?.setAmmo(s);
    this.weapon.callbacks.onKick = (p, y) => this.player.addKick(p, y);
    this.weapon.callbacks.onShots = () => { this.stats.shots++; };
    this.weapon.callbacks.onFireResolve = (payload) => this._resolveFire(payload);

    this.enemies.callbacks.onWave = (wave, count) => {
      this.stats.wave = wave;
      this.hud?.setWave(wave, count);
      this.hud?.killfeed(`第 ${wave} 波敌对特工已部署`, false);
    };
    this.enemies.callbacks.onWaveCleared = (wave) => {
      this.hud?.killfeed(`第 ${wave} 波肃清 · 增援倒计时`, false);
    };
    this.enemies.callbacks.onKill = (enemy, headshot) => {
      this.stats.kills++;
      this.hud?.setKills(this.stats.kills);
      const label = `${enemy.faction?.name || '敌对特工'}${enemy.special?.label ? '·' + enemy.special.label : ''}`;
      this.hud?.killfeed(headshot ? `爆头击杀 · ${label}` : `确认击杀 · ${label}`, headshot);
      this.loot.addKillRewards(!!enemy.isBoss);
      this.openWorld?.registerKill(enemy);
      // 事件/据点敌人先由开放世界处理，否则计入主线任务进度
      const handled = this.openWorld?.onEnemyKilled(enemy);
      if (!handled) this.campaign?.onEnemyKilled(enemy);
    };
  }

  _initHUD() {
    this.hud = new HUD();
    this.campaign = new CampaignManager(this.scene, this.city, this.player, this.enemies, this.loot, this.hud, this.audio, {
      onCampaignComplete: () => {
        this.enemies.mode = 'endless';
        this.enemies.clear();
        this.enemies.wave = 0;
        this.enemies.startWave(Math.max(1, Math.floor(this.loot.level / 2) + 1));
      },
    });
    this.skills = new SkillSystem(this.scene, this.player, this.enemies, this.effects, this.audio, this.hud);
    this.openWorld = new OpenWorldManager(this.scene, this.city, this.player, this.enemies, this.loot, this.hud, this.audio, {
      canSpawnEvents: () => this.campaign.missionIndex >= 1 && this.campaign.stage !== 'travel' && this.state === 'playing',
      onStrongholdCaptured: (sh) => {
        this.hud.killfeed(`区域状态更新 · ${sh.name} 已由友军接管`, false);
      },
      onRestock: (safe) => {
        this.weapon.refillAmmo();
        this.player.hp = this.player.maxHealth;
        this.player._onDamage?.({ hp: this.player.hp, dmg: 0 });
      },
      onFastTravel: (safe) => {
        this.hud.killfeed(`快速旅行 · ${safe.name}`, false);
      },
    });

    this.hud.setHealth(this.player.maxHealth, this.player.maxHealth);
    this.hud.setWave(0, 0);
    this.hud.setKills(0);
    this.hud.setAmmo({ ammo: 30, reserve: 120, weapon: 'MK17-回声 制式步枪', fireMode: 'AUTO', reloading: false, qualityLabel: '标准', qualityColor: '#8fd48a' });

    // ---- 成长 / 掉落回调 ----
    this.loot.callbacks.onState = (state) => {
      this.hud.setProgress(state);
      this.hud.setArmor(30 + (state.level - 1) * 8 + (state.armorBonus || 0), 100);
      this.hud.setShdInfo(state.shdPoints, state.shd);
      this.player.damageTakenMult = state.buildStats.damageTakenMult;
      this.hud.renderInventory(state.inventory, state.equipped, this._selectedWeaponUid);
      this._updateInvDetail();
    };
    this.loot.callbacks.onCollect = ({ instance, autoEquip, slot }) => {
      const sub = `${instance.qualityLabel} · ${slot === 'primary' ? '主武器' : '副武器'} · 伤害 ${instance.stats.damage}`;
      this.hud.lootToast(autoEquip ? `已装备 ${instance.name}` : `获得 ${instance.name}`, sub + (autoEquip ? ' · 自动装备' : ' · 已存入军械库'));
      if (autoEquip) {
        this.weapon.refreshEquipped(this.loot.equipped);
        this.hud.killfeed(`装备升级：${instance.name}`, false);
      }
    };
    this.loot.callbacks.onEquip = () => this.weapon.refreshEquipped(this.loot.equipped);
    this.loot.callbacks.onLevelUp = ({ level }) => {
      this.player.setMaxHealth(100 + (level - 1) * 5, true);
      this.hud.setHealth(this.player.hp, this.player.maxHealth);
      this.hud.killfeed(`特工等级提升至 ${level} · 生命上限提升`, false);
      this.hud.showBriefing('特工等级提升', `你已升至 ${level} 级。生命上限提升至 ${this.player.maxHealth}。\n升级会让武器强化费用略微上涨，但高阶装备仍然值得投资。`, 5000);
    };
    this.loot.callbacks.onUpgrade = ({ instance, equipped, cost }) => {
      if (equipped) this.weapon.refreshEquipped(this.loot.equipped);
      this.hud.setUpgradeResult(`强化成功 · ${instance.name} → +${instance.upgradeLevel}（-${cost} 资金）`, true);
      this._updateInvDetail();
      this.hud.renderInventory(this.loot.inventory, this.loot.equipped, this._selectedWeaponUid);
    };

    // ---- 菜单回调 ----
    this.hud._onStart = () => this._beginRun(true);
    this.hud._onResume = () => {
      this.hud.hideMenus();
      this.hud.closeShop();
      this.input.requestPointerLock();
      setTimeout(() => {
        if (!this.input.pointerLocked && ['paused', 'menu', 'backpack', 'shop'].includes(this.state)) {
          this.state = 'playing';
          this.hud.showHud();
        }
      }, 350);
    };
    this.hud._onRespawn = () => this._beginRun(false);
    this.hud._onInvSelect = (uid) => {
      this._selectedWeaponUid = uid;
      this.hud.renderInventory(this.loot.inventory, this.loot.equipped, uid);
      this._updateInvDetail();
    };
    this.hud._onUpgrade = () => {
      const uid = this._selectedWeaponUid || this.loot.equipped.primary.uid;
      const r = this.loot.upgrade(uid);
      if (!r.ok) this.hud.setUpgradeResult(r.reason, false);
    };
    this.hud._onSalvage = () => this._salvageSelected();
    this.hud._onCloseMap = () => this._closeMap();
    this.hud._onEquipSlot = (slot) => {
      const uid = this._selectedWeaponUid;
      if (!uid) { this.hud.setUpgradeResult('请先在背包中选择一件武器', false); return; }
      const ok = this.loot.equip(slot, uid);
      this.hud.setUpgradeResult(ok ? `已设为${slot === 'primary' ? '主武器' : '副武器'}` : '该武器不能装备到此槽位（手枪只能作副武器）', ok);
      this.hud.renderInventory(this.loot.inventory, this.loot.equipped, this._selectedWeaponUid);
    };
    this.hud._onShopBuy = (id) => this._buyShopItem(id);
    this.hud._onShopClose = () => this._closeShop();
    this.hud._onShd = (key) => {
      const r = this.loot.spendShd(key);
      this.hud.setUpgradeResult(r.ok
        ? `SHD 科技已升级 · ${key === 'damage' ? '火力' : key === 'skill' ? '技能冷却' : '韧性'} Lv${r.level}`
        : r.reason, r.ok);
    };
    this.hud._onFastTravel = (id) => {
      if (this.openWorld.fastTravel(id)) this._closeMap();
    };
    this.hud._onFov = (v) => {
      this.baseFov = v;
      localStorage.setItem('echo_fov', String(v));
    };
    this.hud._onVolume = (v) => { this.volume = v; this.audio.setVolume(v); localStorage.setItem('echo_vol', String(v)); };
    this.hud._onQuality = (k) => {
      this.qualityKey = k;
      localStorage.setItem('echo_quality', k);
      this._applyQuality();
    };
    this.hud._onWeather = (m) => {
      this.weather.setMode(m);
      localStorage.setItem('echo_weather', m);
    };
    this.hud._onBlindStart = () => {
      this.blindActive = true;
      this.hud.setBlindStatus('盲测进行中：游戏内按 [ / ] 切换');
      this.hud.setBlindReveal('方案名已隐藏。请在游戏内来回切换对比后，提交你的结论。');
      this.hud.setBlindBadge(true, this.profileKey);
      this.hud.setProfileInfo('盲测进行中 —— 方案身份已隐藏。');
      this._applyProfile();
    };
    this.hud._onPick = (letter) => {
      if (!this.blindActive) return;
      this.blindActive = false;
      localStorage.setItem('echo_blind_pick', letter);
      this.hud.setBlindBadge(false);
      this.hud.setBlindStatus('盲测已完成');
      this.hud.setBlindReveal(`你的选择：方案 ${letter} → ${PROFILES[letter].name}。${letter === 'A' ? '你更偏好电影级戏剧化画面。' : '你更偏好干净通透的竞技画面。'}`);
      this.hud.setProfileInfo(this._profileInfoText());
    };

    this.hud.el('fov-range').value = this.baseFov;
    this.hud.el('fov-val').textContent = this.baseFov;
    this.hud.el('vol-range').value = Math.round(this.volume * 100);
    this.hud.el('vol-val').textContent = Math.round(this.volume * 100);
    document.querySelectorAll('[data-quality]').forEach((b) => b.classList.toggle('active', b.dataset.quality === this.qualityKey));
    document.querySelectorAll('[data-weather]').forEach((b) => b.classList.toggle('active', b.dataset.weather === this.weather.mode));
    this.hud.setProfileInfo(this._profileInfoText());
    this._selectedWeaponUid = this.loot.equipped.primary.uid;
    this.loot._emitState();
    this.hud.showStart();
  }

  _updateInvDetail() {
    const inst = this.loot.inventory.find((w) => w.uid === this._selectedWeaponUid)
      || this.loot.equipped.primary;
    if (!inst) { this.hud.setInvDetail('选择一件武器查看详情。'); this.hud.setCompare('—', '—'); return; }
    const cost = this.loot.upgradeCost(inst);
    this.hud.setInvDetail(`${this.loot.statSummary(inst)}\n强化费用 ${cost} 资金 · 当前资金 ${this.loot.credits}`);

    // 左右对比：当前装备 vs 所选装备
    const slot = inst.archetype === 'pistol' ? 'secondary' : 'primary';
    const cur = this.loot.equipped[slot];
    this.hud.setCompare(this._compareBox(cur, inst), this._compareBox(inst, cur));
  }

  _compareBox(inst, other) {
    if (!inst) return '<span class="stat-line">无</span>';
    const s = inst.stats;
    const o = other?.stats;
    const line = (label, val, invert = false) => {
      if (!o) return `<div class="stat-line"><span>${label}</span><b>${val}</b></div>`;
      const delta = val - o[label === '伤害' ? 'damage' : label === '射速' ? 'rpm' : label === '弹匣' ? 'magSize' : 'reloadTime'];
      const better = invert ? delta < 0 : delta > 0;
      return `<div class="stat-line"><span>${label}</span><b class="${better ? 'up' : (delta === 0 ? '' : 'down')}">${val}</b></div>`;
    };
    return `${line('伤害', s.damage)}${line('射速', s.rpm)}${line('弹匣', s.magSize)}${line('换弹', `${s.reloadTime.toFixed(2)}s`, true)}`;
  }

  _salvageSelected() {
    const uid = this._selectedWeaponUid;
    if (!uid) { this.hud.setUpgradeResult('请先选择要拆解的武器', false); return; }
    const r = this.loot.salvage(uid);
    if (r.ok) {
      this._selectedWeaponUid = this.loot.equipped.primary.uid;
      this.hud.setUpgradeResult(`已拆解 · 返还 ${r.value} 资金`, true);
      this.hud.renderInventory(this.loot.inventory, this.loot.equipped, this._selectedWeaponUid);
      this._updateInvDetail();
    } else {
      this.hud.setUpgradeResult(r.reason, false);
    }
  }

  _profileInfoText() {
    return `方案 A「${PROFILES.A.name}」：${PROFILES.A.desc} ｜ 方案 B「${PROFILES.B.name}」：${PROFILES.B.desc}`;
  }

  get quality() { return QUALITY_PRESETS[this.qualityKey]; }

  _applyProfile() {
    const p = PROFILES[this.profileKey];
    this.scene.fog.density = p.fogDensity;
    if (this.postfx) {
      this.postfx.applyProfile(p);
      this.postfx.bloom.strength = p.bloomStrength * this.quality.bloomStrength;
      this.postfx.bloom.threshold = p.bloomThreshold;
    }
    this.sky?.applyProfile(p, this.quality);
    this.weather?.setDensity(p.weatherDensity * this.quality.weatherFactor);
    this.city?.setEmissiveIntensity(p.emissiveBoost);
  }

  _applyQuality() {
    const q = this.quality;
    const pr = Math.min(window.devicePixelRatio || 1, q.pixelRatio);
    this.renderer.setPixelRatio(pr);
    this.postfx?.setQuality(this.qualityKey);
    this.postfx?.setSize(window.innerWidth, window.innerHeight, pr);
    if (this.sky) {
      this.sky.setShadowMapSize(q.shadowMapSize);
      this.sky.moon.shadow.camera.left = -q.shadowCamera;
      this.sky.moon.shadow.camera.right = q.shadowCamera;
      this.sky.moon.shadow.camera.top = q.shadowCamera;
      this.sky.moon.shadow.camera.bottom = -q.shadowCamera;
    }
    this.weather?.setQuality(q);
    this.effects?.setQuality(q);
    this._applyProfile();
  }

  _bindEvents() {
    window.addEventListener('resize', () => {
      this.camera.aspect = window.innerWidth / window.innerHeight;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(window.innerWidth, window.innerHeight);
      this.postfx.setSize(window.innerWidth, window.innerHeight, this.renderer.getPixelRatio());
    });

    document.addEventListener('pointerlockchange', () => {
      const locked = this.input.pointerLocked;
      if (locked) {
        if (this.state === 'menu' || this.state === 'dead') this._startSession();
        else if (this.state === 'paused') { this.state = 'playing'; this.hud.hideMenus(); this.hud.showHud(); }
        else if (this.state === 'map') { this.hud.closeMap(); this.state = 'playing'; this.hud.showHud(); }
        else if (this.state === 'backpack') { this.hud.hideMenus(); this.state = 'playing'; this.hud.showHud(); }
        else if (this.state === 'shop') { this.hud.closeShop(); this.state = 'playing'; this.hud.showHud(); }
      } else {
        if (this.state === 'playing') {
          this.state = 'paused';
          this.hud.showPause();
          this.hud.setProfileInfo(this.blindActive ? '盲测进行中 —— 方案身份已隐藏。' : this._profileInfoText());
        }
        // map / backpack / shop 状态保持当前界面，不切换到暂停菜单
      }
    });

    window.addEventListener('keydown', (e) => {
      if (e.code !== 'F3') return;
      this._debugOn = !this._debugOn;
      if (!this._debugOn) { this._fpsAcc = 0; this._fpsN = 0; this.hud.setDebug(''); }
    });
  }

  _beginRun(fresh = true) {
    this.audio.ensure();
    this.hud.hideMenus();
    this.hud.showHud();
    this.stats = { kills: 0, shots: 0, hits: 0, wave: 1 };
    this.player.reset(SPAWN);

    if (fresh) {
      this.loot.resetRun();
      this.weapon.setLoadout(this.loot.equipped);
      this.enemies.mode = 'campaign';
      this.enemies.clear();
      this.campaign.reset();
      this.openWorld?.spawnInteriorLoot();
    } else {
      // 阵亡重部署：保留等级、装备与剧情进度
      this.weapon.setLoadout(this.loot.equipped);
      this.enemies.clear();
      this.campaign.onPlayerRespawn();
    }

    this.hud.setHealth(this.player.hp, this.player.maxHealth);
    this.hud.setKills(0);
    this.hud.hideBoss();
    this.hud.setWave(this.enemies.wave, this.enemies.aliveCount);
    this.loot._emitState();
    this.state = 'menu'; // 等待 pointerlock 回调进入 playing
    this.input.requestPointerLock();
    setTimeout(() => {
      if (!this.input.pointerLocked && this.state === 'menu') {
        this.state = 'playing';
        this.hud.showHud();
      }
    }, 400);
  }

  _startSession() {
    this.state = 'playing';
    this.hud.hideMenus();
    this.hud.showHud();
  }

  _openMap() {
    if (this.state !== 'playing') return;
    this.state = 'map';
    const extra = this.openWorld.getMapInfo();
    this.hud.openMap({
      playerPos: this.player.pos, yaw: this.player.yaw,
      blips: this.enemies.getBlips(), objective: this.campaign.objectivePos,
      strongholds: extra.strongholds, safehouses: extra.safehouses,
    });
    document.exitPointerLock?.();
  }

  _closeMap() {
    if (this.state !== 'map') return;
    this.hud.closeMap();
    this.state = 'playing';
    this.hud.showHud();
    this.input.requestPointerLock();
  }

  _openBackpack() {
    if (this.state !== 'playing') return;
    this.state = 'backpack';
    this._selectedWeaponUid = this.loot.equipped.primary.uid;
    this.hud.renderInventory(this.loot.inventory, this.loot.equipped, this._selectedWeaponUid);
    this._updateInvDetail();
    this.hud.showPause();
    document.exitPointerLock?.();
  }

  _closeBackpack() {
    if (this.state !== 'backpack') return;
    this.hud.hideMenus();
    this.state = 'playing';
    this.hud.showHud();
    this.input.requestPointerLock();
  }

  _openShop() {
    if (this.state !== 'playing') return;
    const loc = this.openWorld.shopNear(this.player.pos);
    if (!loc) return;
    this.state = 'shop';
    this._shopLocation = loc;
    this.hud.openShop(loc.name, this._shopItems(), this.loot.credits, this.loot.shdPoints);
    document.exitPointerLock?.();
  }

  _closeShop() {
    if (this.state !== 'shop') return;
    this.hud.closeShop();
    this.state = 'playing';
    this.hud.showHud();
    this.input.requestPointerLock();
  }

  _shopItems() {
    const stronghold = this._shopLocation?.kind === 'stronghold';
    const lv = this.loot.shd;
    const shdItem = (id, label, desc) => ({
      id, name: label, desc: `${desc} · 消耗 1 SHD 点 · 当前 Lv${lv[id.replace('shd-', '')]}`, cost: 1, currency: 'shd', color: 'var(--amber)',
    });
    return [
      { id: 'armor', name: '战术护甲板', desc: '护甲 +12 · 受伤减免提升', cost: 320, color: 'var(--cyan)' },
      { id: 'medkit', name: '战地医疗包', desc: '立即完全恢复生命', cost: 120, color: 'var(--green)' },
      { id: 'ammo', name: '弹药补给箱', desc: '补满主/副武器弹药', cost: 80, color: 'var(--amber)' },
      { id: 'weapon', name: '军需武器箱', desc: `获得一件 ${stronghold ? '优品以上' : '特化以上'} 随机武器`, cost: stronghold ? 650 : 520, color: '#c78dff' },
      shdItem('shd-damage', 'SHD 火力校准', '武器伤害 +4%（永久）'),
      shdItem('shd-skill', 'SHD 冷却协议', '技能冷却 -4%（永久）'),
      shdItem('shd-toughness', 'SHD 韧性强化', '受到伤害 -3%（永久）'),
      ...(stronghold ? [{ id: 'shd', name: 'SHD 校准器', desc: 'SHD 科技点 +1', cost: 900, color: 'var(--amber)' }] : []),
    ];
  }

  _buyShopItem(id) {
    const item = this._shopItems().find((i) => i.id === id);
    if (!item) return;
    if (item.currency === 'shd') {
      const key = id.replace('shd-', '');
      const r = this.loot.spendShd(key);
      this.hud.setShopResult(r.ok
        ? `SHD 终端已升级 · ${key === 'damage' ? '火力' : key === 'skill' ? '技能冷却' : '韧性'} Lv${r.level}`
        : r.reason, r.ok);
      this.hud.renderShop(this._shopItems());
      this.hud.shopCredits.textContent = this.loot.credits;
      this.hud.shopShd.textContent = this.loot.shdPoints;
      return;
    }
    switch (id) {
      case 'armor': {
        if (!this.loot.spendCredits(item.cost)) { this.hud.setShopResult('资金不足', false); return; }
        this.loot.buyArmor(12);
        this.hud.setShopResult('护甲板已安装 · 护甲评级提升', true);
        break;
      }
      case 'medkit': {
        if (!this.loot.spendCredits(item.cost)) { this.hud.setShopResult('资金不足', false); return; }
        this.player.hp = this.player.maxHealth;
        this.player._onDamage?.({ hp: this.player.hp, dmg: 0 });
        this.hud.setShopResult('生命体征已完全恢复', true);
        break;
      }
      case 'ammo': {
        if (!this.loot.spendCredits(item.cost)) { this.hud.setShopResult('资金不足', false); return; }
        this.weapon.refillAmmo();
        this.hud.setShopResult('弹药已补满', true);
        break;
      }
      case 'weapon': {
        if (!this.loot.spendCredits(item.cost)) { this.hud.setShopResult('资金不足', false); return; }
        const quality = this.loot.rollQuality(true);
        const inst = this.loot.generateWeapon(this.loot._pickArchetype(), quality);
        this.loot._collect(inst, this.player.pos);
        this.hud.setShopResult(`获得 ${inst.name}（${inst.qualityLabel}）`, true);
        break;
      }
      case 'shd': {
        if (!this.loot.spendCredits(item.cost)) { this.hud.setShopResult('资金不足', false); return; }
        this.loot.addShdPoints(1);
        this.hud.setShopResult('SHD 科技点 +1', true);
        break;
      }
    }
    this.hud.renderShop(this._shopItems());
    this.hud.shopCredits.textContent = this.loot.credits;
    this.hud.shopShd.textContent = this.loot.shdPoints;
  }

  _handleDeath() {
    this.state = 'dead';
    const acc = this.stats.shots > 0 ? this.stats.hits / this.stats.shots : 0;
    this.hud.showDeath({ wave: this.stats.wave, kills: this.stats.kills, accuracy: acc });
    this.hud.hideHud();
    this.hud.hideBoss();
    this.hud.hideEnemyCard();
    this.hud.hideInteract();
    document.exitPointerLock?.();
  }

  // 子弹命中链：敌人 > 世界；返回结果供枪械系统生成曳光/后坐表现。
  _resolveFire({ origin, dir, def }) {
    try {
      this.enemies.alertAt(this.player.pos, 26);
      if (!origin || !dir || !Number.isFinite(dir.x)) {
        console.error('[combat] 射线参数异常:', { origin, dir, def: def?.id });
        return { hit: false, point: null };
      }
      const ray = new THREE.Raycaster(origin, dir, 0.02, 260);
      const enemyHit = this.enemies.raycast(ray, 260);
      const worldHit = this.city.raycast(ray, 260);

      if (enemyHit && (!worldHit || enemyHit.distance < worldHit.distance)) {
        const build = this.loot.buildStats();
        const effectiveDef = { ...def, damage: def.damage * build.damageMult };
        const { killed, headshot } = this.enemies.applyHit(enemyHit, effectiveDef);
        this.stats.hits++;
        this.hud.hitmarker(headshot);
        if (!killed) this.effects.spawnSparks(enemyHit.point, enemyHit.normal, new THREE.Color(0xffb35c), 5, 2.4, 0.6);
        return { hit: true, point: enemyHit.point, enemy: true, headshot };
      }

      if (worldHit) {
        this.effects.impact(worldHit.point, worldHit.normal, 18, 18, 22, 0.5);
        this.effects.spawnSparks(worldHit.point, worldHit.normal, new THREE.Color(0xd8c6a8), 8, 4.2, 0.9);
        this.effects.spawnDust(worldHit.point, 4);
        return { hit: true, point: worldHit.point, enemy: false };
      }
      return { hit: false, point: null };
    } catch (err) {
      console.error('[combat] 命中解析异常（已隔离，不影响主循环）:', err);
      return { hit: false, point: null };
    }
  }

  // 瞄准敌人时渐进显示情报卡（只显示准星正中的目标）
  _updateTargetCard() {
    const ray = new THREE.Raycaster();
    ray.setFromCamera(new THREE.Vector2(0, 0), this.camera);
    const hit = this.enemies.raycast(ray, 80);
    if (hit && hit.enemy.alive) {
      const e = hit.enemy;
      const armorRatio = e.faction ? clamp((e.faction.armorMult - 0.8) * 2, 0, 1) : 0.2;
      this.hud.showEnemyCard({
        name: `${e.faction?.name || '敌对特工'}${e.special?.label ? ' · ' + e.special.label : ''}${e.isBoss ? ' · 头目' : ''} · Lv${Math.max(1, Math.round(e.hpMult))}`,
        elite: e.isBoss || e.hpMult > 1.2,
        distance: hit.distance,
        hpRatio: e.hp / e.maxHp,
        armorRatio,
      });
    } else {
      this.hud.hideEnemyCard();
    }
  }

  _updateInteractPrompt() {
    const shop = this.openWorld.shopNear(this.player.pos);
    if (shop) {
      this.hud.showInteract(`军需商店 · 按 <b>F</b> 购买装备护具`);
      return;
    }
    const safe = this.openWorld.safehouseNear(this.player.pos);
    if (safe) {
      this.hud.showInteract(`安全屋 · 按 <b>E</b> 补给（弹药 / 生命）`);
      return;
    }
    const staff = this.openWorld.nearestStaff(this.player.pos);
    if (staff) {
      this.hud.showInteract(`安全屋人员 · 按 <b>M</b> 打开战术地图快速旅行`);
      return;
    }
    let nearest = null;
    let best = 3.2;
    for (const d of this.loot.drops) {
      const dist = Math.hypot(d.group.position.x - this.player.pos.x, d.group.position.z - this.player.pos.z);
      if (dist < best) { best = dist; nearest = d; }
    }
    if (nearest) {
      this.hud.showInteract(`补给箱 · 自动拾取中 · 品质 <b>${nearest.tier.label}</b>`);
    } else {
      this.hud.hideInteract();
    }
  }

  _updateLampPool() {    const player = this.player.pos;
    const lamps = this.city.lampPositions;
    const used = [];
    for (let k = 0; k < this.quality.lampLights; k++) {
      let best = -1, bestD = 1e9;
      for (let i = 0; i < lamps.length; i++) {
        if (used.includes(i)) continue;
        const d = lamps[i].distanceToSquared(player);
        if (d < bestD) { bestD = d; best = i; }
      }
      if (best >= 0) {
        used.push(best);
        const l = this.lampLights[k];
        l.position.set(lamps[best].x, 5.1, lamps[best].z);
        l.intensity = clamp(70 * (1 - Math.sqrt(bestD) / 34), 5, 70);
        l.color.setHex(this.profileKey === 'A' ? 0xffa85c : 0xffc080);
      }
    }
    for (let k = used.length; k < this.lampLights.length; k++) this.lampLights[k].intensity = 0;
  }

  _updateMenuCamera() {
    if (this.cineMode) {
      // 街头推轨：沿 z=0 主干道贴近地面往返，模拟 Division 式街道视角
      const cycle = this.time * 7;
      const span = 200;
      const phase = cycle % span;
      const dir = Math.floor(cycle / span) % 2 === 0 ? 1 : -1;
      const x = dir === 1 ? phase - 100 : 100 - phase;
      this.camera.position.set(x, 1.75 + Math.sin(this.time * 0.35) * 0.12, 0);
      this.camera.lookAt(x + dir * 6, 1.55, 0);
      return;
    }
    const t = this.time * 0.06;
    this.camera.position.set(Math.sin(t) * 34, 14 + Math.sin(t * 0.7) * 3, 96 + Math.cos(t) * 18);
    this.camera.lookAt(0, 12, 0);
  }

  _loop() {
    try {
      this._tick();
    } catch (err) {
      const now = performance.now();
      if (!this._lastLoopError || now - this._lastLoopError > 1500) {
        this._lastLoopError = now;
        console.error('[loop] 帧异常已隔离，继续渲染:', err);
      }
    }
  }

  _tick() {
    const dt = Math.min(this.clock.getDelta(), 0.05);
    const input = this.input;

    // 全局环境更新（菜单/暂停也保持氛围）
    this.time += dt;
    this.sky.update(this.time);
    this.city.update(this.camera, dt);

    if (this.state === 'playing' || this.state === 'dead') {
      this.weather.update(dt, this.time, this.player.pos);
      this.effects.update(dt, this.time);

      if (this.state === 'playing') {
        const weapon = this.weapon;
        const wantAim = weapon.aiming;
        this.player.update(dt, this.time, true, wantAim);
        this.camera.updateMatrixWorld();

        const state = {
          speed2D: this.player.speed2D,
          sprinting: this.player.sprinting,
          crouching: this.player.crouching,
          grounded: this.player.grounded,
          bobX: this.player.bobX,
          bobY: this.player.bobY,
        };
        weapon.update(dt, state);
        this.enemies.update(dt);
        this.campaign.update(dt);
        this.loot.update(dt, this.time, this.player.pos);
        this.skills.update(dt, this.time, this.loot.buildStats().cooldownMult);
        this.openWorld.update(dt);

        this.camera.fov = this.baseFov * weapon.adsFovMult;
        this.camera.updateProjectionMatrix();

        this.hud.setHealth(this.player.hp, this.player.maxHealth);
        this.hud.setWave(this.enemies.wave, this.enemies.aliveCount);
        this.hud.setStance(this.player.sprinting, this.player.crouching);
        this.hud.setCrosshair(weapon.getSpreadPx(), false, weapon.aiming && weapon.aimAmount > 0.5);
        this.hud.setStatus(this.player.hp <= 30 ? '⚠ 生命体征危急' : (this.player.crouching ? '潜行姿态' : ''));
        this._uiTimer -= dt;
        if (this._uiTimer <= 0) {
          this._uiTimer = 0.08;
          const obj = this.campaign.objectivePos;
          const bearing = obj ? Math.atan2(obj.x - this.player.pos.x, obj.z - this.player.pos.z) : null;
          const dist = obj ? Math.hypot(obj.x - this.player.pos.x, obj.z - this.player.pos.z) : null;
          this.hud.updateCompass(this.player.yaw, bearing, dist);
          this.hud.updateMinimap(this.player.pos, this.player.yaw, this.enemies.getBlips(), obj);
        }
        this.audio.heartbeat(this.player.hp < 30);

        // 技能系统（Q 脉冲 / G 炮塔 / C 急救）
        this._pulseCd -= dt;
        this.hud.setSkillPulse({ ready: this._pulseCd <= 0, cdLeft: Math.max(0, this._pulseCd) });
        if (input.wasPressed('KeyQ') && this._pulseCd <= 0) {
          this._pulseCd = 12 * this.loot.buildStats().cooldownMult;
          const marked = this.enemies.pulseMark(60, 6);
          this.audio.reload(0);
          this.hud.killfeed(`战术脉冲 · 标记 ${marked} 个信号`, false);
        }
        if (input.wasPressed('KeyG')) this.skills.triggerTurret();
        if (input.wasPressed('KeyC')) this.skills.triggerMedkit();
        if (input.wasPressed('KeyE')) {
          const safe = this.openWorld.safehouseNear(this.player.pos);
          if (safe) this.openWorld.restock(safe);
        }

        // 瞄准敌人的渐进情报卡
        this._targetTimer -= dt;
        if (this._targetTimer <= 0) { this._targetTimer = 0.12; this._updateTargetCard(); }

        // 交互提示
        this._interactTimer -= dt;
        if (this._interactTimer <= 0) { this._interactTimer = 0.2; this._updateInteractPrompt(); }

        // 全屏地图
        if (input.wasPressed('KeyM')) this._openMap();

        // I 背包 · F 商店/手电
        if (input.wasPressed('KeyI')) this._openBackpack();
        if (input.wasPressed('KeyF')) {
          if (this.openWorld.shopNear(this.player.pos)) this._openShop();
          else this.weapon.toggleFlashlight();
        }

        this._lampTimer -= dt;
        if (this._lampTimer <= 0) { this._lampTimer = 0.22; this._updateLampPool(); }

        // 盲测切换
        if (this.blindActive && input.wasPressed('BracketLeft')) {
          this.profileKey = 'A'; this._applyProfile(); this.hud.setBlindBadge(true, 'A');
        }
        if (this.blindActive && input.wasPressed('BracketRight')) {
          this.profileKey = 'B'; this._applyProfile(); this.hud.setBlindBadge(true, 'B');
        }

        if (input.wasPressed('Escape') && !input.pointerLocked) {
          this.state = 'paused';
          this.hud.showPause();
        }
      }
      input.endFrame();
    } else if (this.state === 'map') {
      // 地图打开：场景冻结但继续渲染，地图数据低频刷新；再次按 M 或 Esc 关闭
      if (input.wasPressed('KeyM') || input.wasPressed('Escape')) {
        this._closeMap();
      }
      this.weather.update(dt * 0.15, this.time, this.player.pos);
      this.effects.update(dt, this.time);
      this._mapTimer -= dt;
      if (this._mapTimer <= 0) {
        this._mapTimer = 0.25;
        const extra = this.openWorld.getMapInfo();
        this.hud.updateMap({
          playerPos: this.player.pos, yaw: this.player.yaw,
          blips: this.enemies.getBlips(), objective: this.campaign.objectivePos,
          strongholds: extra.strongholds, safehouses: extra.safehouses,
        });
      }
      input.endFrame();
    } else if (this.state === 'backpack') {
      this.weather.update(dt * 0.15, this.time, this.player.pos);
      this.effects.update(dt, this.time);
      if (input.wasPressed('KeyI') || input.wasPressed('Escape')) this._closeBackpack();
      input.endFrame();
    } else if (this.state === 'shop') {
      this.weather.update(dt * 0.15, this.time, this.player.pos);
      this.effects.update(dt, this.time);
      if (input.wasPressed('KeyF') || input.wasPressed('Escape')) this._closeShop();
      input.endFrame();
    } else {
      // 菜单 / 影院模式：缓慢环绕运镜
      this._updateMenuCamera();
      this.weather.update(this.cineMode ? dt : dt * 0.35, this.time, new THREE.Vector3(0, 0, 104));
      this.effects.update(dt, this.time);
      input.endFrame();
    }

    this.postfx.render(dt);
    this._adaptivePerf(dt);

    // 性能面板
    if (this._debugOn) {
      this._fpsAcc += 1 / Math.max(dt, 1e-4);
      this._fpsN++;
      if (this._fpsN >= 30) {
        const info = this.renderer.info;
        this.hud.setDebug(
          `FPS ${Math.round(this._fpsAcc / this._fpsN)} · DrawCalls ${info.render.calls} · Tris ${Math.round(info.render.triangles / 1000)}k\n` +
          `状态 ${this.state} · 方案 ${this.profileKey} · 敌人 ${this.enemies.aliveCount} · 粒子 ${this.weather.count}`
        );
        this._fpsAcc = 0; this._fpsN = 0;
      }
    }
  }

  // 自适应画质：持续高帧耗时自动降级（先关 SSAO，再降分辨率），一次性生效，不来回抖动。
  _adaptivePerf(dt) {
    if (this.state !== 'playing' || dt > 0.12) return; // 忽略着色器首次编译等孤立尖峰
    this._perfAcc += dt;
    this._perfN++;
    if (this._perfN < 90) return;
    const avg = this._perfAcc / this._perfN;
    this._perfAcc = 0;
    this._perfN = 0;
    if (avg > 0.030 && this.postfx.ssao.enabled) {
      this.postfx.ssao.enabled = false;
      this.hud?.killfeed('性能保护：已自动关闭 SSAO 环境光遮蔽', false);
      console.info('[perf] SSAO disabled, avg frame', Math.round(avg * 1000), 'ms');
    } else if (avg > 0.048) {
      const pr = this.renderer.getPixelRatio();
      if (pr > 0.75) {
        this.renderer.setPixelRatio(0.75);
        this.postfx.setSize(window.innerWidth, window.innerHeight, 0.75);
        this.hud?.killfeed('性能保护：渲染分辨率已降至 75%', false);
        console.info('[perf] pixel ratio reduced, avg frame', Math.round(avg * 1000), 'ms');
      }
    }
  }
}

new Game();
