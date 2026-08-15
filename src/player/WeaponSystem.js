// 武器系统：动态装备槽 + 品质武器实例 + ADS + 后坐力/散布/换弹/枪口闪光/战术手电。
// 主槽可使用步枪/冲锋枪/精确步枪模型，副槽使用手枪模型；实例由 LootSystem 生成。
import * as THREE from 'three';
import { WEAPONS, clamp, damp, lerp } from '../config.js';
import { muzzleTexture } from '../core/TextureFactory.js';

export class WeaponSystem {
  constructor(camera, input, audio, effects, callbacks = {}) {
    this.camera = camera;
    this.input = input;
    this.audio = audio;
    this.effects = effects;
    this.callbacks = callbacks;

    this.currentKey = 'primary';
    this.loadout = { primary: null, secondary: null };
    this.def = this._defFrom(WEAPONS.rifle);
    this.ammo = { primary: { mag: 30, reserve: 120 }, secondary: { mag: 12, reserve: 60 } };
    this.cooldown = 0;
    this.bloom = 0;
    this.reloading = false;
    this.reloadT = 0;
    this.reloadStage = -1;
    this.aimAmount = 0;
    this.switchT = 0;
    this.time = 0;
    this.swayX = 0; this.swayY = 0;
    this.recoil = 0;
    this.recoilPitch = 0;
    this.flashLife = 0;
    this.flashlightOn = false;

    this.group = new THREE.Group();
    this.group.position.set(0.3, -0.31, -0.6);
    camera.add(this.group);

    this.rifle = this._buildRifle();
    this.pistol = this._buildPistol();
    this.group.add(this.rifle, this.pistol);
    // 两组武器都保持 visible（枪上挂有 PointLight/SpotLight）：
    // 用位置切换而非可见性切换，保证灯光数量恒定，避免前向着色器重编译卡顿。
    this.rifle.visible = true;
    this.pistol.visible = true;
    this.pistol.position.y = -50;
    this._syncWeaponVisibility();

    this.muzzleFlash = new THREE.Sprite(new THREE.SpriteMaterial({
      map: muzzleTexture(), blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0,
    }));
    this.muzzleFlash.scale.setScalar(0.14);
    this.rifle.add(this.muzzleFlash);
    this.muzzleFlash.position.set(0, 0.008, -0.66);

    this.muzzleLight = new THREE.PointLight(0xffa64d, 0, 6, 1.7);
    this.muzzleLight.position.set(0, 0.05, -0.7);
    this.rifle.add(this.muzzleLight);

    this.flashlight = new THREE.SpotLight(0xfff1d6, 0, 42, 0.38, 0.5, 1.35);
    this.flashlight.position.set(0, 0.035, -0.18);
    this.flashlight.target.position.set(0, 0.02, -8);
    this.rifle.add(this.flashlight, this.flashlight.target);
  }

  _metal(color = 0x1b1f26) { return new THREE.MeshStandardMaterial({ color, roughness: 0.42, metalness: 0.88 }); }
  _poly(color = 0x232830) { return new THREE.MeshStandardMaterial({ color, roughness: 0.78, metalness: 0.3 }); }
  _dark() { return new THREE.MeshStandardMaterial({ color: 0x15120e, roughness: 0.92, metalness: 0.1 }); }

  _box(w, h, d, x, y, z, mat, rx = 0, ry = 0) {
    const m = new THREE.Mesh(new THREE.BoxGeometry(w, h, d), mat);
    m.position.set(x, y, z);
    m.rotation.set(rx, ry, 0);
    return m;
  }

  _buildRifle() {
    const g = new THREE.Group();
    const metal = this._metal(), poly = this._poly(), dark = this._dark();
    g.add(this._box(0.062, 0.092, 0.34, 0, 0.01, 0.02, poly));
    g.add(this._box(0.068, 0.078, 0.28, 0, 0.006, -0.26, metal));
    g.add(this._box(0.058, 0.1, 0.25, 0, -0.012, 0.29, dark));
    g.add(this._box(0.047, 0.15, 0.065, 0, -0.105, 0.115, dark, 0.24));
    g.add(this._box(0.052, 0.19, 0.085, 0, -0.13, -0.01, metal, 0.16));
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.015, 0.017, 0.36, 10), metal);
    barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.012, -0.48);
    g.add(barrel);
    const muzzle = new THREE.Mesh(new THREE.CylinderGeometry(0.024, 0.026, 0.09, 10), metal);
    muzzle.rotation.x = Math.PI / 2; muzzle.position.set(0, 0.012, -0.67);
    g.add(muzzle);
    g.add(this._box(0.034, 0.045, 0.05, 0, 0.072, -0.06, metal));
    g.add(this._box(0.022, 0.05, 0.02, 0, 0.08, 0.13, metal));
    const dot = this._box(0.004, 0.012, 0.004, 0, 0.08, 0.121, new THREE.MeshStandardMaterial({
      color: 0x111, emissive: 0xff3322, emissiveIntensity: 3,
    }));
    g.add(dot);
    g.add(this._box(0.018, 0.03, 0.08, 0.045, 0.015, 0.05, metal));
    g.add(this._box(0.062, 0.02, 0.1, 0, -0.225, -0.01, poly));
    this.muzzleObj = muzzle;
    return g;
  }

  _buildPistol() {
    const g = new THREE.Group();
    const metal = this._metal(), dark = this._dark();
    g.add(this._box(0.046, 0.056, 0.19, 0, 0.02, -0.02, metal));
    g.add(this._box(0.04, 0.075, 0.07, 0, -0.035, 0.075, dark, -0.18));
    const barrel = new THREE.Mesh(new THREE.CylinderGeometry(0.011, 0.012, 0.07, 8), metal);
    barrel.rotation.x = Math.PI / 2; barrel.position.set(0, 0.022, -0.14);
    g.add(barrel);
    g.add(this._box(0.008, 0.02, 0.012, 0, 0.065, -0.06, metal));
    g.add(this._box(0.008, 0.024, 0.012, 0, 0.065, 0.03, metal));
    this.pistolMuzzle = barrel;
    return g;
  }

  // 由品质武器实例或基础配置构造完整武器定义
  _defFrom(instance) {
    const base = WEAPONS[instance?.archetype] || WEAPONS.rifle;
    const s = instance?.stats || instance || WEAPONS.rifle;
    if (!instance) return { ...base, quality: 'standard', qualityColor: '#8fd48a', qualityLabel: '标准' };
    return {
      ...base,
      id: instance.archetype || base.id,
      name: instance.name || base.name,
      fireMode: base.auto ? 'AUTO' : 'SEMI',
      rpm: s.rpm,
      damage: s.damage,
      headshotMult: s.headshotMult,
      magSize: s.magSize,
      reserve: s.reserve,
      reloadTime: s.reloadTime,
      baseSpreadDeg: s.baseSpreadDeg,
      bloomPerShot: s.bloomPerShot,
      bloomMax: s.bloomMax,
      adsFovMult: s.adsFovMult,
      adsSpreadMult: s.adsSpreadMult,
      recoilPitch: s.recoilPitch,
      recoilYaw: s.recoilYaw,
      auto: instance.auto ?? base.auto,
      damageFalloff: s.damageFalloff,
      viewmodel: instance.viewmodel || (base.id === 'pistol' ? 'pistol' : 'rifle'),
      quality: instance.quality || 'standard',
      qualityColor: instance.qualityColor || '#8fd48a',
      qualityLabel: instance.qualityLabel || '标准',
      upgradeLevel: instance.upgradeLevel || 0,
    };
  }

  // 未使用的武器移到镜头外（不可见但不改变场景灯光数量）
  _syncWeaponVisibility() {
    const pistolActive = this.def.viewmodel === 'pistol';
    this.rifle.position.y = pistolActive ? -50 : 0;
    this.pistol.position.y = pistolActive ? 0 : -50;
  }

  setLoadout(loadout) {
    this.loadout = loadout;
    this.def = this._defFrom(loadout.primary);
    const primary = this.def;
    this.ammo = {
      primary: { mag: primary.magSize, reserve: primary.reserve },
      secondary: (() => { const d = this._defFrom(loadout.secondary); return { mag: d.magSize, reserve: d.reserve }; })(),
    };
    this.currentKey = 'primary';
    this.reloading = false;
    this.reloadT = 0;
    this.switchT = 1;
    this._syncWeaponVisibility();
    this._notify();
  }

  refreshEquipped(loadout) {
    const sameSlot = this.currentKey === 'primary' ? loadout.primary : loadout.secondary;
    this.loadout = loadout;
    this.def = this._defFrom(sameSlot);
    this.reloading = false;
    this.reloadT = 0;
    this._syncWeaponVisibility();
    this._notify();
  }

  get aiming() { return this.aimAmount > 0.5; }
  get adsFovMult() { return lerp(1, this.def.adsFovMult, this.aimAmount); }

  switchTo(key) {
    if ((key !== 'primary' && key !== 'secondary') || key === this.currentKey || this.switchT < 1) return;
    this.currentKey = key;
    this.def = this._defFrom(this.loadout[key]);
    this._syncWeaponVisibility();
    this.switchT = 0;
    this.reloading = false;
    this.reloadT = 0;
    this.audio.reload(0);
    this._notify();
  }

  startReload() {
    if (this.reloading || this.switchT < 1) return;
    const am = this.ammo[this.currentKey];
    if (am.mag >= this.def.magSize || am.reserve <= 0) return;
    this.reloading = true;
    this.reloadT = 0;
    this.reloadStage = -1;
    this._notify();
  }

  _notify() {
    this.callbacks.onHUD?.({
      ammo: this.ammo[this.currentKey].mag,
      reserve: this.ammo[this.currentKey].reserve,
      weapon: this.def.name,
      fireMode: this.def.fireMode,
      reloading: this.reloading,
      reloadT: this.reloadT,
      reloadTime: this.def.reloadTime,
      quality: this.def.quality,
      qualityLabel: this.def.qualityLabel,
      qualityColor: this.def.qualityColor,
      slot: this.currentKey,
    });
  }

  update(dt, playerState = {}) {
    this.time += dt;

    if (this.switchT < 1) {
      this.switchT = Math.min(1, this.switchT + dt / 0.26);
    }
    const switchDown = Math.sin(clamp(this.switchT, 0, 1) * Math.PI);

    if (this.reloading) {
      this.reloadT += dt;
      const stage = this.reloadT / this.def.reloadTime < 0.45 ? 0 : 1;
      if (stage !== this.reloadStage) { this.reloadStage = stage; this.audio.reload(stage); }
      if (this.reloadT >= this.def.reloadTime) {
        const am = this.ammo[this.currentKey];
        const need = this.def.magSize - am.mag;
        const take = Math.min(need, am.reserve);
        am.mag += take; am.reserve -= take;
        this.reloading = false;
        this._notify();
      }
    }

    if (this.input.wasPressed('KeyR')) this.startReload();
    if (this.input.wasPressed('Digit1')) this.switchTo('primary');
    if (this.input.wasPressed('Digit2')) this.switchTo('secondary');

    const wantAim = this.input.isMouseDown(2) && !playerState.sprinting && !this.reloading && this.switchT > 0.7;
    this.aimAmount = damp(this.aimAmount, wantAim ? 1 : 0, 13, dt);

    this.swayX = damp(this.swayX, clamp(this.input.mouseDX * 0.0016, -0.02, 0.02), 9, dt);
    this.swayY = damp(this.swayY, clamp(this.input.mouseDY * 0.0016, -0.02, 0.02), 9, dt);

    this.recoil = damp(this.recoil, 0, 11, dt);
    this.recoilPitch = damp(this.recoilPitch, 0, 13, dt);
    this.bloom = Math.max(0, this.bloom - dt * 1.9);
    this.cooldown -= dt;
    this.flashLife -= dt;
    this.muzzleLight.intensity = Math.max(0, this.muzzleLight.intensity - dt * 260);
    this.muzzleFlash.material.opacity = this.flashLife > 0 ? clamp(this.flashLife / 0.05, 0, 1) * 0.85 : 0;

    if (this.def.auto ? this.input.isMouseDown(0) : this.input.wasMousePressed(0)) {
      this.tryFire(playerState);
    }

    const ads = this.aimAmount;
    const isPistol = this.def.viewmodel === 'pistol';
    const hip = isPistol
      ? new THREE.Vector3(0.24, -0.29, -0.55)
      : new THREE.Vector3(0.3, -0.31, -0.6);
    const aimPos = isPistol
      ? new THREE.Vector3(0.0, -0.225, -0.5)
      : new THREE.Vector3(0.0, -0.228, -0.48);

    this.group.position.set(
      lerp(hip.x, aimPos.x, ads) + playerState.bobX * 0.55 + this.swayX * (1 - ads * 0.6),
      lerp(hip.y, aimPos.y, ads) + playerState.bobY * 0.65 - switchDown * 0.22 + this.swayY * (1 - ads * 0.5) - this.recoil * 0.02,
      lerp(hip.z, aimPos.z, ads) + this.recoil * 0.11
    );
    this.group.rotation.set(
      this.recoilPitch + this.swayY * (1 - ads * 0.7) + playerState.bobY * 0.08,
      this.swayX * (1 - ads * 0.7),
      this.swayX * 0.35 * (1 - ads * 0.7)
    );
  }

  tryFire(playerState = {}) {
    if (this.cooldown > 0 || this.reloading || this.switchT < 0.9) return;
    const am = this.ammo[this.currentKey];
    if (am.mag <= 0) {
      if (this.input.wasMousePressed(0)) this.audio.empty();
      this.startReload();
      return;
    }

    am.mag--;
    this.cooldown = 60 / this.def.rpm;
    this.bloom = Math.min(this.def.bloomMax, this.bloom + this.def.bloomPerShot);

    let spread = this.def.baseSpreadDeg + this.bloom;
    spread += clamp((playerState.speed2D || 0) / 8.4, 0, 1) * 0.55;
    if (!playerState.grounded) spread += 0.4;
    spread *= this.aimAmount > 0.5 ? this.def.adsSpreadMult : 1;
    const rad = spread * Math.PI / 180;
    const r = Math.sqrt(Math.random()) * Math.tan(rad);
    const a = Math.random() * Math.PI * 2;

    const origin = this.camera.position.clone();
    const dir = this.camera.getWorldDirection(new THREE.Vector3());
    const right = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 0);
    const up = new THREE.Vector3().setFromMatrixColumn(this.camera.matrixWorld, 1);
    dir.addScaledVector(right, Math.cos(a) * r).addScaledVector(up, Math.sin(a) * r).normalize();

    const result = this.callbacks.onFireResolve?.({ origin, dir, def: this.def }) || {};

    const muzzleWorld = (this.def.viewmodel === 'pistol' ? this.pistolMuzzle : this.muzzleObj)
      .getWorldPosition(new THREE.Vector3());

    const end = result.point
      ? result.point.clone()
      : origin.clone().addScaledVector(dir, 200);
    this.effects.tracer(muzzleWorld, end, 0xffd9a0, 0.02);
    this.effects.flash(muzzleWorld, this.def.viewmodel === 'pistol' ? 0.55 : 0.75);
    this.flashLife = 0.05;
    this.muzzleLight.intensity = 30;

    this.effects.shell(
      this.camera.position.clone().addScaledVector(right, 0.24).addScaledVector(up, -0.16).addScaledVector(dir, 0.45),
      right, up, dir
    );

    this.audio.shot(this.def.viewmodel === 'pistol' ? 'pistol' : 'rifle');

    this.recoil += 0.55 + Math.random() * 0.25;
    this.recoilPitch -= this.def.recoilPitch * (0.75 + Math.random() * 0.5);
    this.recoilPitch = Math.max(this.recoilPitch, -0.045);
    this.callbacks.onKick?.(this.def.recoilPitch * 1.3, (Math.random() - 0.5) * this.def.recoilYaw * 2.2);
    this.callbacks.onShots?.(1);

    this._notify();
  }

  getSpreadPx() {
    let spread = this.def.baseSpreadDeg + this.bloom;
    spread *= this.aimAmount > 0.5 ? this.def.adsSpreadMult : 1;
    const px = Math.tan(spread * Math.PI / 180) * 260;
    // ADS 时准星收紧为清晰小十字，而不是消失
    return Math.max(this.aimAmount > 0.5 ? 6 : 2, px);
  }

  // 安全屋补给：补满全部弹药
  refillAmmo() {
    for (const key of ['primary', 'secondary']) {
      const d = this._defFrom(this.loadout[key]);
      this.ammo[key] = { mag: d.magSize, reserve: d.reserve };
    }
    this.reloading = false;
    this._notify();
  }

  toggleFlashlight() {
    this.flashlightOn = !this.flashlightOn;
    this.flashlight.intensity = this.flashlightOn ? 55 : 0;
    this.audio.reload(0);
    return this.flashlightOn;
  }
}
