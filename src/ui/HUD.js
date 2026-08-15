// ISAC 战术界面控制层 v2。
// 兼容既有调用 API，并新增：全屏地图、渐进式敌人情报、技能冷却、交互提示、装备对比/拆解。
import { WORLD, clamp } from '../config.js';

export class HUD {
  constructor() {
    this.el = (id) => document.getElementById(id);
    this.hud = this.el('hud');
    this.startScreen = this.el('start-screen');
    this.pauseScreen = this.el('pause-screen');
    this.deathScreen = this.el('death-screen');

    this.hpBar = this.el('hp-bar');
    this.hpText = this.el('hp-text');
    this.armorBar = this.el('armor-bar');
    this.armorText = this.el('armor-text');
    this.xpFill = this.el('xp-fill');
    this.xpText = this.el('xp-text');
    this.levelNum = this.el('level-num');
    this.creditsNum = this.el('credits-num');
    this.statusChip = this.el('status-chip');
    this.waveNum = this.el('wave-num');
    this.threatNum = this.el('threat-num');
    this.killNum = this.el('kill-num');
    this.hostilesLeft = this.el('hostiles-left');

    this.taskTracker = this.el('task-tracker');
    this.objectiveTitle = this.el('objective-title');
    this.objectiveSub = this.el('objective-sub');

    this.ammoCur = this.el('ammo-cur');
    this.ammoRes = this.el('ammo-res');
    this.weaponName = this.el('weapon-name');
    this.fireMode = this.el('fire-mode');
    this.stance = this.el('stance');
    this.nadeCount = this.el('nade-count');

    this.skillPulse = this.el('skill-pulse');
    this.skillPulseCd = this.skillPulse.querySelector('.cd-num');
    this.skillTurret = this.el('skill-turret');
    this.skillTurretCd = this.skillTurret.querySelector('.cd-num');
    this.skillMedkit = this.el('skill-medkit');
    this.skillMedkitCd = this.skillMedkit.querySelector('.cd-num');

    this.compassCanvas = this.el('compass');
    this.compassCtx = this.compassCanvas.getContext('2d');
    this.azimuthEl = this.el('azimuth');
    this.distanceEl = this.el('distance-readout');
    this.minimap = this.el('minimap');
    this.miniCtx = this.minimap.getContext('2d');

    this.crosshair = this.el('crosshair');
    this.hitmarkerEl = this.el('hitmarker');
    this.enemyCard = this.el('enemy-card');
    this.enemyName = this.el('enemy-name');
    this.enemyElite = this.el('enemy-elite');
    this.enemyDist = this.el('enemy-dist');
    this.enemyHpFill = this.el('enemy-hp-fill');
    this.enemyArmorFill = this.el('enemy-armor-fill');
    this.interactPrompt = this.el('interact-prompt');

    this.damageOverlay = this.el('damage-overlay');
    this.lowhpOverlay = this.el('lowhp-overlay');
    this.killfeedEl = this.el('killfeed');
    this.briefing = this.el('briefing');
    this.briefingTitle = this.el('briefing-title');
    this.briefingBody = this.el('briefing-body');
    this.lootToastEl = this.el('loot-toast');
    this.lootName = this.el('loot-name');
    this.lootSub = this.el('loot-sub');
    this.bossBar = this.el('boss-bar');
    this.bossName = this.el('boss-name');
    this.bossFill = this.el('boss-fill');
    this.missionBrief = this.el('mission-brief');
    this.invList = this.el('inv-list');
    this.invDetail = this.el('inv-detail');
    this.compareCur = this.el('compare-cur');
    this.compareSel = this.el('compare-sel');
    this.upgradeResult = this.el('upgrade-result');
    this.shdPoints = this.el('shd-points');
    this.shdLevels = this.el('shd-levels');
    this.profileBadge = this.el('profile-badge');
    this.blindCur = this.el('blind-cur');
    this.blindReveal = this.el('blind-reveal');
    this.blindBadge = this.el('blind-badge');
    this.profileInfo = this.el('profile-info');
    this.debugPanel = this.el('debug-panel');

    this.mapScreen = this.el('map-screen');
    this.mapCanvas = this.el('map-canvas');
    this.mapCtx = this.mapCanvas.getContext('2d');
    this.shopScreen = this.el('shop-screen');
    this.shopTitle = this.el('shop-title');
    this.shopCredits = this.el('shop-credits');
    this.shopShd = this.el('shop-shd');
    this.shopList = this.el('shop-list');
    this.shopResult = this.el('shop-result');
    this.mapData = null;
    this.mapView = { panX: 0, panZ: 0, zoom: 1 };
    this._mapDragging = false;
    this._dragX = 0; this._dragY = 0;

    this._buildBars();
    this._bindMap();
    this._bind();
  }

  _buildBars() {
    this.hpSegs = [];
    this.armorSegs = [];
    for (let i = 0; i < 8; i++) {
      const s = document.createElement('i');
      s.className = 'seg';
      this.hpBar.appendChild(s);
      this.hpSegs.push(s);
      const a = document.createElement('i');
      a.className = 'seg';
      this.armorBar.appendChild(a);
      this.armorSegs.push(a);
    }
  }

  _bind() {
    this.el('btn-start').addEventListener('click', () => this._onStart?.());
    this.el('btn-resume').addEventListener('click', () => this._onResume?.());
    this.el('btn-respawn').addEventListener('click', () => this._onRespawn?.());
    this.el('map-close').addEventListener('click', () => this._onCloseMap?.());
    this.el('fov-range').addEventListener('input', (e) => {
      this.el('fov-val').textContent = e.target.value;
      this._onFov?.(Number(e.target.value));
    });
    this.el('vol-range').addEventListener('input', (e) => {
      this.el('vol-val').textContent = e.target.value;
      this._onVolume?.(Number(e.target.value) / 100);
    });
    document.querySelectorAll('[data-quality]').forEach((b) => b.addEventListener('click', () => {
      document.querySelectorAll('[data-quality]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      this._onQuality?.(b.dataset.quality);
    }));
    document.querySelectorAll('[data-weather]').forEach((b) => b.addEventListener('click', () => {
      document.querySelectorAll('[data-weather]').forEach((x) => x.classList.remove('active'));
      b.classList.add('active');
      this._onWeather?.(b.dataset.weather);
    }));
    this.el('btn-blind-start').addEventListener('click', () => this._onBlindStart?.());
    this.el('btn-pick-a').addEventListener('click', () => this._onPick?.('A'));
    this.el('btn-pick-b').addEventListener('click', () => this._onPick?.('B'));
    this.el('btn-upgrade').addEventListener('click', () => this._onUpgrade?.());
    this.el('btn-salvage').addEventListener('click', () => this._onSalvage?.());
    this.el('btn-equip-primary').addEventListener('click', () => this._onEquipSlot?.('primary'));
    this.el('btn-equip-secondary').addEventListener('click', () => this._onEquipSlot?.('secondary'));
    this.el('btn-shop-close').addEventListener('click', () => this._onShopClose?.());
    document.querySelectorAll('[data-shd]').forEach((b) => b.addEventListener('click', () => this._onShd?.(b.dataset.shd)));
    this.invList.addEventListener('click', (e) => {
      const btn = e.target.closest?.('.inv-item');
      if (btn) this._onInvSelect?.(Number(btn.dataset.uid));
    });
    this.el('inv-filters').addEventListener('click', (e) => {
      const btn = e.target.closest?.('.filter-btn');
      if (!btn) return;
      this.el('inv-filters').querySelectorAll('.filter-btn').forEach((x) => x.classList.remove('active'));
      btn.classList.add('active');
      this._invFilter = btn.dataset.filter;
      if (this._lastInventory) this.renderInventory(this._lastInventory, this._lastEquipped, this._selectedUid);
    });
  }

  _bindMap() {
    const c = this.mapCanvas;
    c.addEventListener('pointerdown', (e) => {
      this._mapDragging = true;
      this._mapMoved = false;
      this._dragX = e.clientX; this._dragY = e.clientY;
      c.classList.add('drag');
      c.setPointerCapture?.(e.pointerId);
    });
    c.addEventListener('pointermove', (e) => {
      if (!this._mapDragging) return;
      const dx = (e.clientX - this._dragX) / this.mapView.zoom;
      const dy = (e.clientY - this._dragY) / this.mapView.zoom;
      this._dragX = e.clientX; this._dragY = e.clientY;
      this.mapView.panX += dx;
      this.mapView.panZ += dy; // 地图内容跟随拖拽方向（与光标一致）
      this._mapMoved = true;
      this._renderMap();
    });
    c.addEventListener('pointerup', (e) => {
      this._mapDragging = false;
      c.classList.remove('drag');
      if (this._mapMoved) return;
      // 点击快速旅行：命中已解锁安全屋即回调
      const data = this.mapData;
      if (!data) return;
      const rect = c.getBoundingClientRect();
      const scale = 2.6 * this.mapView.zoom * (this.mapCanvas.width / 1000);
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const wx = (px - this.mapCanvas.width / 2) / scale - this.mapView.panX + data.playerPos.x;
      const wz = -(py - this.mapCanvas.height / 2) / scale + this.mapView.panZ + data.playerPos.z;
      for (const s of data.safehouses || []) {
        if (Math.hypot(s.x - wx, s.z - wz) < 14) { this._onFastTravel?.(s.id); break; }
      }
    });
    c.addEventListener('wheel', (e) => {
      e.preventDefault();
      const z = clamp(this.mapView.zoom * (e.deltaY < 0 ? 1.15 : 0.87), 0.5, 3.2);
      this.mapView.zoom = z;
      this._renderMap();
    }, { passive: false });
  }

  // ---------------- 状态 ----------------
  showHud() { this.hud.classList.remove('hidden'); }
  hideHud() { this.hud.classList.add('hidden'); }
  showStart() { this.startScreen.classList.remove('hidden'); this.pauseScreen.classList.add('hidden'); this.deathScreen.classList.add('hidden'); }
  showPause() { this.pauseScreen.classList.remove('hidden'); }
  showDeath(stats) {
    this.deathScreen.classList.remove('hidden');
    this.el('stat-wave').textContent = stats.wave;
    this.el('stat-kills').textContent = stats.kills;
    this.el('stat-acc').textContent = `${Math.round(stats.accuracy * 100)}%`;
  }
  hideMenus() { this.startScreen.classList.add('hidden'); this.pauseScreen.classList.add('hidden'); this.deathScreen.classList.add('hidden'); }

  // ---------------- 数值 ----------------
  _setSegs(segs, pct) {
    const on = Math.round(clamp(pct, 0, 1) * segs.length);
    for (let i = 0; i < segs.length; i++) {
      segs[i].classList.toggle('on', i < on);
      segs[i].classList.toggle('low', pct <= 0.3 && i < on);
    }
  }

  setHealth(hp, max = 100) {
    const now = performance.now();
    if (this._lastHpTime && now - this._lastHpTime < 90 && hp < max) return;
    this._lastHpTime = now;
    const pct = clamp(hp / max, 0, 1);
    this._setSegs(this.hpSegs, pct);
    this.hpText.textContent = Math.ceil(hp);
    this.lowhpOverlay.style.opacity = pct <= 0.3 ? 1 : 0;
  }

  setArmor(value, max = 100) {
    const key = `${Math.round(value)}:${max}`;
    if (key === this._armorKey) return;
    this._armorKey = key;
    this._setSegs(this.armorSegs, value / Math.max(1, max));
    this.armorText.textContent = Math.round(value);
  }

  setStatus(text) { this.statusChip.textContent = text || ''; }

  setWave(n, hostiles) {
    const text = n > 0 ? String(n).padStart(2, '0') : '--';
    const key = `${text}:${hostiles}`;
    if (key === this._waveKey) return;
    this._waveKey = key;
    this.waveNum.textContent = text;
    this.hostilesLeft.textContent = hostiles;
    this.threatNum.textContent = hostiles;
    this.hostilesLeft.classList.toggle('warn', hostiles > 4);
  }

  setKills(n) { this.killNum.textContent = n; }

  setProgress(p) {
    this.levelNum.textContent = p.level;
    this.creditsNum.textContent = p.credits;
    this.xpText.textContent = `${Math.floor(p.xp)} / ${p.xpNeeded}`;
    this.xpFill.style.transform = `scaleX(${clamp(p.xp / Math.max(1, p.xpNeeded), 0, 1)})`;
  }

  setObjective(title, sub) {
    let changed = false;
    if (title && title !== this._objTitle) { this._objTitle = title; this.objectiveTitle.textContent = title; changed = true; }
    if (sub != null && sub !== this._objSub) { this._objSub = sub; this.objectiveSub.innerHTML = sub; changed = true; }
    if (changed) {
      this.taskTracker.classList.remove('flash');
      void this.taskTracker.offsetWidth;
      this.taskTracker.classList.add('flash');
    }
  }

  showBriefing(title, body, duration = 8500) {
    this.briefingTitle.textContent = title;
    this.briefingBody.textContent = body;
    this.briefing.classList.remove('hidden');
    clearTimeout(this._briefTimer);
    this._briefTimer = setTimeout(() => this.briefing.classList.add('hidden'), duration);
  }

  lootToast(name, sub) {
    this.lootName.textContent = name;
    this.lootName.style.color = '#ffd9a0';
    this.lootSub.textContent = sub;
    this.lootToastEl.classList.add('show');
    clearTimeout(this._lootTimer);
    this._lootTimer = setTimeout(() => this.lootToastEl.classList.remove('show'), 3600);
  }

  showBoss(name, ratio) {
    this.bossName.textContent = name;
    this.bossFill.style.transform = `scaleX(${clamp(ratio, 0, 1)})`;
    this.bossBar.classList.remove('hidden');
  }
  updateBoss(ratio) { this.bossFill.style.transform = `scaleX(${clamp(ratio, 0, 1)})`; }
  hideBoss() { this.bossBar.classList.add('hidden'); }

  setMissionBrief(text) { this.missionBrief.textContent = text; }

  // ---------------- 装备终端 ----------------
  renderInventory(inventory, equipped, selectedUid) {
    this._lastInventory = inventory;
    this._lastEquipped = equipped;
    this._selectedUid = selectedUid;
    const filter = this._invFilter || 'all';
    const list = inventory.filter((w) => filter === 'all' || (filter === 'primary' ? w.archetype !== 'pistol' : w.archetype === 'pistol'));
    this.invList.innerHTML = '';
    for (const w of list) {
      const b = document.createElement('button');
      b.className = 'inv-item';
      if (w.uid === selectedUid) b.classList.add('active');
      if (equipped.primary === w || equipped.secondary === w) b.classList.add('eq');
      b.dataset.uid = w.uid;
      b.textContent = `${w.qualityLabel} · ${w.name}`;
      b.style.borderColor = w.qualityColor;
      b.style.color = w.qualityColor;
      this.invList.appendChild(b);
    }
  }

  setInvDetail(text) { this.invDetail.textContent = text; }

  setCompare(curText, selText) {
    this.compareCur.innerHTML = curText;
    this.compareSel.innerHTML = selText;
  }

  setUpgradeResult(text, ok = true) {
    this.upgradeResult.textContent = text;
    this.upgradeResult.style.color = ok ? 'var(--amber)' : 'var(--red)';
  }

  setShdInfo(points, levels) {
    this.shdPoints.textContent = `${points} 点`;
    this.shdLevels.textContent = `火力 Lv${levels.damage} · 技能 Lv${levels.skill} · 韧性 Lv${levels.toughness}`;
  }

  // ---------------- 军需商店 ----------------
  openShop(title, items, credits, shdPoints = 0) {
    this.shopTitle.textContent = title;
    this.shopCredits.textContent = credits;
    this.shopShd.textContent = shdPoints;
    this.renderShop(items);
    this.shopResult.textContent = '';
    this.shopScreen.classList.remove('hidden');
  }
  closeShop() { this.shopScreen.classList.add('hidden'); }
  renderShop(items) {
    this.shopList.innerHTML = '';
    for (const it of items) {
      const b = document.createElement('button');
      b.className = 'inv-item';
      b.dataset.shop = it.id;
      const price = it.currency === 'shd' ? `${it.cost} SHD点` : `$${it.cost}`;
      b.innerHTML = `<span style="color:${it.color || 'var(--text)'}">${it.name}</span> · ${it.desc} <b style="color:var(--amber)">${price}</b>`;
      this.shopList.appendChild(b);
      b.addEventListener('click', () => this._onShopBuy?.(it.id));
    }
  }
  setShopResult(text, ok = true) {
    this.shopResult.textContent = text;
    this.shopResult.style.color = ok ? 'var(--amber)' : 'var(--red)';
  }

  // ---------------- 武器 ----------------
  setAmmo(state) {
    this.ammoCur.textContent = state.ammo;
    this.ammoRes.textContent = `/ ${state.reserve}`;
    this.weaponName.textContent = state.weapon;
    this.fireMode.textContent = state.reloading ? 'RELOADING' : `${state.fireMode}${state.qualityLabel ? ' · ' + state.qualityLabel : ''}`;
    this.fireMode.classList.toggle('reload-hint', !!state.reloading);
    this.ammoCur.style.color = state.ammo === 0 ? 'var(--red)' : (state.qualityColor || '#fff');
    this.weaponName.style.color = state.qualityColor || 'var(--amber)';
  }

  setStance(sprinting, crouching) {
    const key = `${sprinting ? 1 : 0}:${crouching ? 1 : 0}`;
    if (key === this._stanceKey) return;
    this._stanceKey = key;
    const tags = [];
    if (sprinting) tags.push('SPRINT');
    if (crouching) tags.push('CROUCH');
    this.stance.textContent = tags.length ? '· ' + tags.join(' · ') : '';
  }

  setCrosshair(px, hidden = false, ads = false) {
    const spread = Math.round(clamp(px, 2, 30));
    if (hidden !== this._crossHidden || ads !== this._crossAds || (!hidden && spread !== this._crossPx)) {
      this._crossPx = spread;
      this._crossHidden = hidden;
      this._crossAds = ads;
      const q = this.crosshair;
      q.classList.toggle('ads', ads);
      if (hidden) { q.style.opacity = 0; return; }
      q.style.opacity = 1;
      q.querySelector('.t').style.transform = `translateY(${-spread - 9}px)`;
      q.querySelector('.b').style.transform = `translateY(${spread + 9}px)`;
      q.querySelector('.l').style.transform = `translateX(${-spread - 9}px)`;
      q.querySelector('.r').style.transform = `translateX(${spread + 9}px)`;
    }
  }

  hitmarker(headshot = false) {
    this.hitmarkerEl.classList.remove('headshot');
    if (headshot) this.hitmarkerEl.classList.add('headshot');
    this.hitmarkerEl.style.opacity = 1;
    this.crosshair.classList.add('hit');
    clearTimeout(this._hmTimeout);
    clearTimeout(this._chHitTimeout);
    this._hmTimeout = setTimeout(() => { this.hitmarkerEl.style.opacity = 0; }, 100);
    this._chHitTimeout = setTimeout(() => this.crosshair.classList.remove('hit'), 90);
  }

  damageFlash(dmg) {
    const v = clamp(0.3 + dmg * 0.04, 0.35, 1);
    this.damageOverlay.style.opacity = v;
    clearTimeout(this._dmgTimeout);
    this._dmgTimeout = setTimeout(() => { this.damageOverlay.style.opacity = 0; }, 120);
  }

  killfeed(text, headshot = false) {
    const div = document.createElement('div');
    div.className = 'kill' + (headshot ? ' hs' : '');
    div.textContent = text;
    this.killfeedEl.prepend(div);
    while (this.killfeedEl.children.length > 4) this.killfeedEl.lastChild.remove();
    setTimeout(() => { if (div.parentNode) div.remove(); }, 3800);
  }

  // ---------------- 敌人情报 ----------------
  showEnemyCard(data) {
    this.enemyName.textContent = data.name || '敌对特工';
    this.enemyElite.classList.toggle('hidden', !data.elite);
    this.enemyDist.textContent = data.distance ? `${Math.round(data.distance)}m` : '';
    this.enemyHpFill.style.transform = `scaleX(${clamp(data.hpRatio ?? 1, 0, 1)})`;
    this.enemyArmorFill.style.transform = `scaleX(${clamp(data.armorRatio ?? 0, 0, 1)})`;
    this.enemyCard.classList.add('show');
  }
  hideEnemyCard() { this.enemyCard.classList.remove('show'); }

  // ---------------- 交互提示 ----------------
  showInteract(text) {
    this.interactPrompt.innerHTML = text;
    this.interactPrompt.classList.add('show');
  }
  hideInteract() { this.interactPrompt.classList.remove('show'); }

  // ---------------- 技能 ----------------
  _setSkill(el, cdEl, ready, cdLeft) {
    el.classList.toggle('ready', !!ready);
    el.classList.toggle('cd', !ready);
    cdEl.textContent = ready ? '就绪' : (cdLeft ? `${cdLeft.toFixed(0)}s` : '');
  }
  setSkillPulse(state) { this._setSkill(this.skillPulse, this.skillPulseCd, state.ready, state.cdLeft); }
  setSkillTurret(state) { this._setSkill(this.skillTurret, this.skillTurretCd, state.ready, state.cdLeft); }
  setSkillMedkit(state) { this._setSkill(this.skillMedkit, this.skillMedkitCd, state.ready, state.cdLeft); }

  // ---------------- 罗盘 ----------------
  updateCompass(yaw, objectiveBearing = null, distance = null) {
    const c = this.compassCtx;
    const w = this.compassCanvas.width, h = this.compassCanvas.height;
    c.clearRect(0, 0, w, h);
    const fx = -Math.sin(yaw), fz = -Math.cos(yaw);
    const heading = Math.atan2(fx, fz);
    const headingDeg = heading * 180 / Math.PI;
    const pxPerDeg = w / 160;

    const deg = ((headingDeg % 360) + 360) % 360;
    this.azimuthEl.textContent = `${String(Math.round(deg)).padStart(3, '0')}°`;
    this.distanceEl.textContent = Number.isFinite(distance) && distance != null ? `${Math.round(distance)}m` : '';

    c.font = '9px "Cascadia Mono", Consolas, monospace';
    c.textAlign = 'center';
    for (let i = -8; i <= 8; i++) {
      const tick = i * 15;
      const x = w / 2 + (tick - headingDeg) * pxPerDeg;
      if (x < -20 || x > w + 20) continue;
      const major = tick % 45 === 0;
      c.strokeStyle = major ? 'rgba(255,179,92,.8)' : 'rgba(220,235,245,.28)';
      c.lineWidth = 1;
      const top = major ? 4 : 7;
      c.beginPath(); c.moveTo(x, top); c.lineTo(x, h - (major ? 8 : 7)); c.stroke();
      if (major) {
        const norm = ((tick % 360) + 360) % 360;
        const label = norm === 0 ? 'N' : norm === 90 ? 'E' : norm === 180 ? 'S' : 'W';
        c.fillStyle = norm === 0 ? '#ffb35c' : '#dce6ef';
        c.fillText(label, x, h - 1);
      }
    }
    c.fillStyle = 'rgba(255,179,92,.9)';
    c.beginPath();
    c.moveTo(w / 2, h - 5); c.lineTo(w / 2 - 2.5, h - 10); c.lineTo(w / 2 + 2.5, h - 10);
    c.closePath(); c.fill();

    if (Number.isFinite(objectiveBearing)) {
      let rel = objectiveBearing * 180 / Math.PI - headingDeg;
      while (rel > 180) rel -= 360;
      while (rel < -180) rel += 360;
      const ox = w / 2 + rel * pxPerDeg;
      if (ox > 10 && ox < w - 10) {
        c.fillStyle = '#7fc8e8';
        c.beginPath();
        c.moveTo(ox, 3); c.lineTo(ox + 4, 10); c.lineTo(ox, 8); c.lineTo(ox - 4, 10);
        c.closePath(); c.fill();
      }
    }
  }

  // ---------------- 小地图 ----------------
  updateMinimap(playerPos, yaw, blips = [], objective = null) {
    const c = this.miniCtx;
    const S = this.minimap.width;
    const scale = S / (2 * (WORLD.half + 4));
    c.clearRect(0, 0, S, S);
    c.fillStyle = 'rgba(4,8,12,.82)';
    c.fillRect(0, 0, S, S);
    const toY = (wz) => S / 2 - wz * scale;
    const cx = S / 2 + playerPos.x * scale;
    const cz = toY(playerPos.z);

    c.strokeStyle = 'rgba(90,120,150,.4)';
    c.lineWidth = Math.max(1, WORLD.roadWidth * scale * 0.8);
    for (const r of WORLD.roadPositions) {
      c.beginPath(); c.moveTo(S / 2 + r * scale, 0); c.lineTo(S / 2 + r * scale, S); c.stroke();
      c.beginPath(); c.moveTo(0, toY(r)); c.lineTo(S, toY(r)); c.stroke();
    }
    c.strokeStyle = 'rgba(127,200,232,.25)';
    c.lineWidth = 1;
    c.strokeRect(1.5, 1.5, S - 3, S - 3);

    // 指挥中心
    c.fillStyle = 'rgba(127,200,232,.5)';
    c.fillRect(S / 2 - 2, toY(0) - 2, 4, 4);

    for (const b of blips) {
      if (!b.revealed) continue;
      const bx = S / 2 + b.x * scale;
      const bz = toY(b.z);
      const dist = Math.hypot(bx - cx, bz - cz);
      const edge = Math.max(6, S / 2 - 8);
      let ex = bx, ey = bz;
      if (dist > edge) { ex = cx + (bx - cx) / dist * edge; ey = cz + (bz - cz) / dist * edge; }
      c.fillStyle = b.attacking ? '#ff5d4d' : '#ffb35c';
      c.beginPath(); c.arc(ex, ey, b.attacking ? 3 : 2.2, 0, Math.PI * 2); c.fill();
    }

    if (objective) {
      const ox = S / 2 + objective.x * scale;
      const oy = toY(objective.z);
      c.strokeStyle = '#ffb35c';
      c.lineWidth = 1.4;
      c.beginPath();
      c.moveTo(ox, oy - 5); c.lineTo(ox + 4, oy); c.lineTo(ox, oy + 5); c.lineTo(ox - 4, oy);
      c.closePath(); c.stroke();
    }

    const heading = Math.atan2(-Math.sin(yaw), -Math.cos(yaw));
    c.save();
    c.translate(cx, cz);
    c.rotate(heading);
    c.fillStyle = '#7fc8e8';
    c.beginPath();
    c.moveTo(0, -5); c.lineTo(4, 4); c.lineTo(0, 2); c.lineTo(-4, 4);
    c.closePath(); c.fill();
    c.restore();
  }

  // ---------------- 全屏地图 ----------------
  openMap(data) {
    this.mapScreen.classList.remove('hidden');
    this.mapData = data;
    this._resizeMap();
    this._renderMap();
  }
  closeMap() { this.mapScreen.classList.add('hidden'); this.mapData = null; }
  updateMap(data) { if (this.mapData) { this.mapData = data; this._renderMap(); } }

  _resizeMap() {
    const wrap = this.el('map-canvas-wrap');
    const dpr = Math.min(window.devicePixelRatio || 1, 1.5);
    this.mapCanvas.width = Math.max(64, Math.floor(wrap.clientWidth * dpr));
    this.mapCanvas.height = Math.max(64, Math.floor(wrap.clientHeight * dpr));
    this.mapCanvas.style.width = `${wrap.clientWidth}px`;
    this.mapCanvas.style.height = `${wrap.clientHeight}px`;
  }

  _renderMap() {
    const data = this.mapData;
    if (!data) return;
    const c = this.mapCtx;
    const w = this.mapCanvas.width, h = this.mapCanvas.height;
    c.clearRect(0, 0, w, h);
    c.fillStyle = '#05080d';
    c.fillRect(0, 0, w, h);
    const scale = 2.6 * this.mapView.zoom * (w / 1000);
    const view = this.mapView;
    const toX = (x) => w / 2 + (x - (data.playerPos?.x || 0)) * scale + view.panX * scale;
    const toY = (z) => h / 2 - (z - (data.playerPos?.z || 0)) * scale + view.panZ * scale;

    // 网格
    c.strokeStyle = 'rgba(160,190,215,.06)';
    c.lineWidth = 1;
    const gridStep = 52;
    const startX = (data.playerPos?.x || 0) - WORLD.half;
    for (let gx = -3; gx <= 3; gx++) {
      const x = Math.round((data.playerPos?.x || 0) / gridStep) * gridStep + gx * gridStep;
      c.beginPath(); c.moveTo(toX(x), 0); c.lineTo(toX(x), h); c.stroke();
    }
    for (let gz = -3; gz <= 3; gz++) {
      const z = Math.round((data.playerPos?.z || 0) / gridStep) * gridStep + gz * gridStep;
      c.beginPath(); c.moveTo(0, toY(z)); c.lineTo(w, toY(z)); c.stroke();
    }

    // 道路
    c.strokeStyle = 'rgba(120,150,180,.28)';
    c.lineWidth = Math.max(1.5, 12 * scale / 52);
    for (const r of WORLD.roadPositions) {
      c.beginPath(); c.moveTo(toX(r), 0); c.lineTo(toX(r), h); c.stroke();
      c.beginPath(); c.moveTo(0, toY(r)); c.lineTo(w, toY(r)); c.stroke();
    }
    // 城市边界与区域
    c.strokeStyle = 'rgba(127,200,232,.3)';
    c.lineWidth = 1;
    const bx0 = toX(-WORLD.half), by0 = toY(WORLD.half), bx1 = toX(WORLD.half), by1 = toY(-WORLD.half);
    c.strokeRect(bx0, by0, bx1 - bx0, by1 - by0);
    c.font = '10px "Cascadia Mono", Consolas, monospace';
    c.textAlign = 'center';
    // 城区控制度：颜色越红表示敌对控制越高，恢复后转青
    for (const d of data.districts || []) {
      const x = toX(d.x), y = toY(d.z);
      const t = clamp(d.control / 100, 0, 1);
      c.strokeStyle = `rgba(${Math.round(255 * t)}, ${Math.round(90 + 80 * (1 - t))}, ${Math.round(80 + 120 * (1 - t))},.4)`;
      c.lineWidth = 1;
      c.beginPath(); c.arc(x, y, d.radius * scale, 0, Math.PI * 2); c.stroke();
      c.fillStyle = d.control <= 20 ? '#7fc8e8' : '#ffb0a2';
      c.globalAlpha = 0.5;
      c.fillText(`${d.name} ${Math.ceil(d.control)}%`, x, y);
      c.globalAlpha = 1;
    }
    // 高价值目标
    if (data.hvt) {
      const x = toX(data.hvt.x), y = toY(data.hvt.z);
      c.fillStyle = '#ff5d4d';
      c.beginPath();
      c.moveTo(x, y - 8); c.lineTo(x + 7, y); c.lineTo(x, y + 8); c.lineTo(x - 7, y);
      c.closePath(); c.fill();
      c.fillText(data.hvt.name, x, y - 12);
    }
    const zones = [
      { x: 55, z: -55, n: '东区 · 灰烬帮', col: '#b57a3e' },
      { x: -55, z: -55, n: '西区 · 毒蛇帮', col: '#6fae6a' },
      { x: 0, z: 55, n: '北区 · 铁网帮', col: '#6fa8d8' },
      { x: 55, z: 55, n: '市政中心 · 终末旅', col: '#d06a5a' },
    ];
    for (const z of zones) {
      c.fillStyle = z.col;
      c.globalAlpha = 0.35;
      c.fillText(z.n.toUpperCase(), toX(z.x), toY(z.z));
      c.globalAlpha = 1;
    }

    // 安全区（出生点）与指挥中心
    c.strokeStyle = 'rgba(143,212,138,.7)';
    c.lineWidth = 1.2;
    c.beginPath(); c.arc(toX(0), toY(104), 9 * scale / 2.6, 0, Math.PI * 2); c.stroke();
    c.fillStyle = 'rgba(127,200,232,.8)';
    c.beginPath(); c.arc(toX(0), toY(0), 3, 0, Math.PI * 2); c.fill();

    // 据点（红=敌对控制，青=已夺回）
    for (const s of data.strongholds || []) {
      const x = toX(s.x), y = toY(s.z);
      c.strokeStyle = s.captured ? '#7fc8e8' : '#ff5d4d';
      c.lineWidth = 2;
      c.strokeRect(x - 5, y - 5, 10, 10);
      c.fillStyle = c.strokeStyle;
      c.globalAlpha = 0.25;
      c.fillRect(x - 5, y - 5, 10, 10);
      c.globalAlpha = 1;
      c.fillStyle = s.captured ? '#7fc8e8' : '#ffb0a2';
      c.fillText(s.name, x, y - 9);
    }
    // 安全屋
    for (const s of data.safehouses || []) {
      const x = toX(s.x), y = toY(s.z);
      c.strokeStyle = '#8fd48a';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(x, y - 5); c.lineTo(x + 5, y); c.lineTo(x, y + 5); c.lineTo(x - 5, y);
      c.closePath(); c.stroke();
      c.fillStyle = 'rgba(143,212,138,.7)';
      c.fillText(s.name, x, y + 16);
    }

    // 敌人
    for (const b of data.blips || []) {
      if (!b.revealed) continue;
      c.fillStyle = b.attacking ? '#ff5d4d' : '#ffb35c';
      c.beginPath(); c.arc(toX(b.x), toY(b.z), 3.2, 0, Math.PI * 2); c.fill();
    }
    // 任务目标
    if (data.objective) {
      const ox = toX(data.objective.x), oy = toY(data.objective.z);
      c.strokeStyle = '#ffb35c';
      c.lineWidth = 2;
      c.beginPath();
      c.moveTo(ox, oy - 7); c.lineTo(ox + 6, oy); c.lineTo(ox, oy + 7); c.lineTo(ox - 6, oy);
      c.closePath(); c.stroke();
    }
    // 玩家
    const heading = Math.atan2(-Math.sin(data.yaw || 0), -Math.cos(data.yaw || 0));
    c.save();
    c.translate(toX(data.playerPos.x), toY(data.playerPos.z));
    c.rotate(heading);
    c.fillStyle = '#7fc8e8';
    c.beginPath();
    c.moveTo(0, -6); c.lineTo(4.5, 5); c.lineTo(0, 2.5); c.lineTo(-4.5, 5);
    c.closePath(); c.fill();
    c.restore();
  }

  // ---------------- 盲测 ----------------
  setBlindBadge(active, letter) {
    this.profileBadge.classList.toggle('hidden', !active);
    this.blindCur.textContent = letter;
  }
  setBlindReveal(text) { this.blindReveal.textContent = text; }
  setBlindStatus(text) { this.blindBadge.textContent = text; }
  setProfileInfo(text) { this.profileInfo.textContent = text; }

  setDebug(text) { this.debugPanel.textContent = text; this.debugPanel.classList.toggle('hidden', !text); }
}
