// 战斗特效管理器：全池化（对象池）设计，杜绝每帧分配。
// 包含：火花粒子、烟尘、曳光弹、弹壳（重力+弹跳+角动量）、弹着贴花、枪口闪光。
import * as THREE from 'three';
import { decalTextureRGB, softParticleTexture, muzzleTexture } from '../core/TextureFactory.js';

const TMP_Q = new THREE.Quaternion();
const TMP_P = new THREE.Vector3();

export class EffectsManager {
  constructor(scene, quality) {
    this.scene = scene;
    this.quality = quality;
    this.time = 0;
    this._buildDecals();
    this._buildSparks();
    this._buildDust();
    this._buildTracers();
    this._buildShells();
    this._buildFlashes();
  }

  // 画质热切换：销毁并重建全部池（共享纹理不销毁）。
  setQuality(q) {
    if (q === this.quality) return;
    this.quality = q;
    const dropMesh = (m) => { this.scene.remove(m); m.geometry?.dispose(); m.material?.dispose?.(); };
    for (const d of this.decals || []) dropMesh(d.mesh);
    this.decalTex?.dispose();
    if (this.sparks) { this.scene.remove(this.sparks); this.sparks.geometry.dispose(); this.sparkMat.map?.dispose(); this.sparks.material.dispose(); }
    if (this.dust) { this.scene.remove(this.dust); this.dust.geometry.dispose(); this.dustMat.map?.dispose(); this.dust.material.dispose(); }
    for (const t of this.tracers || []) dropMesh(t.mesh);
    for (const s of this.shells || []) { this.scene.remove(s.mesh); s.mesh.material.dispose(); }
    if (this.shells?.length) this.shells[0].mesh.geometry.dispose();
    for (const f of this.flashes || []) { this.scene.remove(f.sprite); f.sprite.material.dispose(); }
    if (this.flashes?.length) this.flashes[0].sprite.material.map?.dispose();
    this._buildDecals();
    this._buildSparks();
    this._buildDust();
    this._buildTracers();
    this._buildShells();
    this._buildFlashes();
  }

  _buildDecals() {
    this.decalTex = decalTextureRGB(14, 16, 20, 0.85);
    this.maxDecals = this.quality.maxDecals;
    this.decals = [];
    for (let i = 0; i < this.maxDecals; i++) {
      const mat = new THREE.MeshBasicMaterial({
        map: this.decalTex,
        transparent: true,
        depthWrite: false,
        polygonOffset: true,
        polygonOffsetFactor: -2,
        opacity: 0,
      });
      const mesh = new THREE.Mesh(new THREE.PlaneGeometry(1, 1), mat);
      mesh.visible = false;
      mesh.renderOrder = 2;
      this.scene.add(mesh);
      this.decals.push({ mesh, mat, life: 0, maxLife: 16, rot: 0 });
    }
    this._decalCursor = 0;
  }

  impact(point, normal, r = 15, g = 16, b = 20, size = 0.5) {
    const d = this.decals[this._decalCursor];
    this._decalCursor = (this._decalCursor + 1) % this.decals.length;
    const m = d.mesh;
    m.position.copy(point).addScaledVector(normal, 0.025);
    if (Math.abs(normal.y) > 0.7) {
      m.rotation.set(-Math.PI / 2, 0, Math.random() * Math.PI * 2);
    } else {
      TMP_P.copy(point).add(normal);
      m.lookAt(TMP_P);
      m.rotateZ(Math.random() * Math.PI * 2);
    }
    const s = size * (0.7 + Math.random() * 0.55);
    m.scale.setScalar(s);
    d.mat.opacity = 0.85;
    d.life = 0;
    m.visible = true;
  }

  _buildSparks() {
    this.maxSparks = this.quality.maxSparks;
    this.sparkCount = 0;
    this.sparkPos = new Float32Array(this.maxSparks * 3);
    this.sparkVel = new Float32Array(this.maxSparks * 3);
    this.sparkLife = new Float32Array(this.maxSparks);
    this.sparkMax = new Float32Array(this.maxSparks);
    this.sparkCol = new Float32Array(this.maxSparks * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.sparkPos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.sparkCol, 3));
    this.sparkMat = new THREE.PointsMaterial({
      size: 0.09, vertexColors: true, transparent: true, opacity: 0.95,
      blending: THREE.AdditiveBlending, depthWrite: false, map: softParticleTexture(),
    });
    this.sparks = new THREE.Points(geo, this.sparkMat);
    this.sparks.frustumCulled = false;
    this.scene.add(this.sparks);
    for (let i = 0; i < this.maxSparks; i++) { this.sparkPos[i * 3 + 1] = -9999; }
    geo.attributes.position.needsUpdate = true;
  }

  spawnSparks(point, normal, color = new THREE.Color(0xd8c6a8), count = 12, speed = 5, spread = 1) {
    for (let k = 0; k < count; k++) {
      if (this.sparkCount >= this.maxSparks) break;
      const i = this._sparkCursor = (this._sparkCursor ?? 0) % this.maxSparks;
      this._sparkCursor++;
      // 找一个生命耗尽的槽位
      let slot = -1;
      for (let s = 0; s < this.maxSparks; s++) {
        const idx = (i + s) % this.maxSparks;
        if (this.sparkLife[idx] <= 0) { slot = idx; break; }
      }
      if (slot < 0) slot = i;
      const j = slot * 3;
      this.sparkPos[j] = point.x; this.sparkPos[j + 1] = point.y; this.sparkPos[j + 2] = point.z;
      const side = new THREE.Vector3(
        (Math.random() * 2 - 1), (Math.random() * 2 - 1), (Math.random() * 2 - 1)
      ).normalize().addScaledVector(normal, 1.0).normalize();
      const v = speed * (0.35 + Math.random() * 0.8) * spread;
      this.sparkVel[j] = side.x * v; this.sparkVel[j + 1] = side.y * v + 1.4; this.sparkVel[j + 2] = side.z * v;
      const life = 0.28 + Math.random() * 0.5;
      this.sparkLife[slot] = life; this.sparkMax[slot] = life;
      this.sparkCol[j] = color.r * (0.7 + Math.random() * 0.3);
      this.sparkCol[j + 1] = color.g * (0.7 + Math.random() * 0.3);
      this.sparkCol[j + 2] = color.b * (0.7 + Math.random() * 0.3);
      this.sparkCount++;
    }
  }

  _buildDust() {
    this.maxDust = Math.floor(this.maxSparks * 0.5);
    this.dustCount = 0;
    this.dustPos = new Float32Array(this.maxDust * 3);
    this.dustVel = new Float32Array(this.maxDust * 3);
    this.dustLife = new Float32Array(this.maxDust);
    this.dustMax = new Float32Array(this.maxDust);
    this.dustCol = new Float32Array(this.maxDust * 3);
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(this.dustPos, 3));
    geo.setAttribute('color', new THREE.BufferAttribute(this.dustCol, 3));
    this.dustMat = new THREE.PointsMaterial({
      size: 0.34, vertexColors: true, transparent: true, opacity: 0.4,
      depthWrite: false, map: softParticleTexture(),
    });
    this.dust = new THREE.Points(geo, this.dustMat);
    this.dust.frustumCulled = false;
    this.scene.add(this.dust);
    for (let i = 0; i < this.maxDust; i++) { this.dustPos[i * 3 + 1] = -9999; }
    geo.attributes.position.needsUpdate = true;
  }

  spawnDust(point, count = 5) {
    for (let k = 0; k < count; k++) {
      if (this.dustCount >= this.maxDust) break;
      const i = this._dustCursor = (this._dustCursor ?? 0) % this.maxDust;
      this._dustCursor++;
      let slot = -1;
      for (let s = 0; s < this.maxDust; s++) {
        const idx = (i + s) % this.maxDust;
        if (this.dustLife[idx] <= 0) { slot = idx; break; }
      }
      if (slot < 0) slot = i;
      const j = slot * 3;
      this.dustPos[j] = point.x + (Math.random() - 0.5) * 0.3;
      this.dustPos[j + 1] = point.y + 0.05;
      this.dustPos[j + 2] = point.z + (Math.random() - 0.5) * 0.3;
      this.dustVel[j] = (Math.random() - 0.5) * 0.7;
      this.dustVel[j + 1] = 0.5 + Math.random() * 0.8;
      this.dustVel[j + 2] = (Math.random() - 0.5) * 0.7;
      const life = 0.8 + Math.random() * 1.3;
      this.dustLife[slot] = life; this.dustMax[slot] = life;
      const c = 0.5 + Math.random() * 0.2;
      this.dustCol[j] = c; this.dustCol[j + 1] = c * 1.04; this.dustCol[j + 2] = c * 1.12;
      this.dustCount++;
    }
  }

  _buildTracers() {
    this.maxTracers = this.quality.maxTracers;
    this.tracers = [];
    const geo = new THREE.BoxGeometry(1, 1, 1);
    for (let i = 0; i < this.maxTracers; i++) {
      const mat = new THREE.MeshBasicMaterial({
        color: 0xffd9a0, transparent: true, opacity: 0,
        blending: THREE.AdditiveBlending, depthWrite: false,
      });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.tracers.push({ mesh, mat, life: 0 });
    }
    this._tracerCursor = 0;
  }

  tracer(from, to, color = 0xffd9a0, thickness = 0.022) {
    const t = this.tracers[this._tracerCursor];
    this._tracerCursor = (this._tracerCursor + 1) % this.tracers.length;
    const m = t.mesh;
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = dir.length();
    if (len < 0.3) return;
    m.position.copy(from).addScaledVector(dir, 0.5);
    TMP_Q.setFromUnitVectors(new THREE.Vector3(0, 0, 1), dir.normalize());
    m.quaternion.copy(TMP_Q);
    m.scale.set(thickness, thickness, len);
    t.mat.color.setHex(color);
    t.mat.opacity = 0.9;
    t.life = 0;
    m.visible = true;
  }

  _buildShells() {
    this.maxShells = this.quality.maxShells;
    this.shells = [];
    const geo = new THREE.CylinderGeometry(0.008, 0.008, 0.032, 6);
    for (let i = 0; i < this.maxShells; i++) {
      const mat = new THREE.MeshStandardMaterial({ color: 0xc9933f, roughness: 0.32, metalness: 0.9, emissive: 0x2a1800, emissiveIntensity: 0.4 });
      const mesh = new THREE.Mesh(geo, mat);
      mesh.visible = false;
      this.scene.add(mesh);
      this.shells.push({
        mesh, vel: new THREE.Vector3(), ang: new THREE.Vector3(), life: 0, maxLife: 3.4,
      });
    }
    this._shellCursor = 0;
  }

  shell(point, right, up, forward) {
    const s = this.shells[this._shellCursor];
    this._shellCursor = (this._shellCursor + 1) % this.shells.length;
    s.mesh.position.copy(point);
    s.vel.set(
      right.x * (1.4 + Math.random() * 1.6) + up.x * (1.2 + Math.random() * 1.1) + forward.x * 0.4,
      right.y * (1.4 + Math.random() * 1.6) + up.y * (1.2 + Math.random() * 1.1) + forward.y * 0.4 + 1.1,
      right.z * (1.4 + Math.random() * 1.6) + up.z * (1.2 + Math.random() * 1.1) + forward.z * 0.4,
    );
    s.ang.set(Math.random() * 22, Math.random() * 22, Math.random() * 22);
    s.life = 0;
    s.mesh.visible = true;
  }

  _buildFlashes() {
    this.flashes = [];
    const tex = muzzleTexture();
    for (let i = 0; i < 14; i++) {
      const mat = new THREE.SpriteMaterial({ map: tex, blending: THREE.AdditiveBlending, depthWrite: false, transparent: true });
      const sprite = new THREE.Sprite(mat);
      sprite.visible = false;
      this.scene.add(sprite);
      this.flashes.push({ sprite, life: 0, maxLife: 0.06 });
    }
    this._flashCursor = 0;
  }

  flash(point, scale = 0.8, color = 0xffb35c) {
    const f = this.flashes[this._flashCursor];
    this._flashCursor = (this._flashCursor + 1) % this.flashes.length;
    f.sprite.position.copy(point);
    f.sprite.scale.setScalar(scale * (0.7 + Math.random() * 0.6));
    f.sprite.material.color.setHex(color);
    f.sprite.material.opacity = 1;
    f.life = 0;
    f.sprite.visible = true;
  }

  update(dt, time) {
    this.time = time;
    // 火花
    for (let i = 0; i < this.maxSparks; i++) {
      if (this.sparkLife[i] <= 0) continue;
      this.sparkLife[i] -= dt;
      const j = i * 3;
      if (this.sparkLife[i] <= 0) { this.sparkPos[j + 1] = -9999; this.sparkCount--; continue; }
      this.sparkVel[j + 1] -= 15 * dt;
      this.sparkPos[j] += this.sparkVel[j] * dt;
      this.sparkPos[j + 1] += this.sparkVel[j + 1] * dt;
      this.sparkPos[j + 2] += this.sparkVel[j + 2] * dt;
      if (this.sparkPos[j + 1] < 0.015 && this.sparkVel[j + 1] < 0) {
        this.sparkPos[j + 1] = 0.015;
        this.sparkVel[j + 1] *= -0.35;
        this.sparkVel[j] *= 0.55; this.sparkVel[j + 2] *= 0.55;
      }
      const a = this.sparkLife[i] / this.sparkMax[i];
      this.sparkCol[j] *= a > 0.7 ? 1 : 0.92;
    }
    if (this.sparkCount > 0) {
      this.sparks.geometry.attributes.position.needsUpdate = true;
      this.sparks.geometry.attributes.color.needsUpdate = true;
    }

    // 烟尘
    for (let i = 0; i < this.maxDust; i++) {
      if (this.dustLife[i] <= 0) continue;
      this.dustLife[i] -= dt;
      const j = i * 3;
      if (this.dustLife[i] <= 0) { this.dustPos[j + 1] = -9999; this.dustCount--; continue; }
      this.dustVel[j + 1] += 0.25 * dt;
      this.dustPos[j] += this.dustVel[j] * dt;
      this.dustPos[j + 1] += this.dustVel[j + 1] * dt;
      this.dustPos[j + 2] += this.dustVel[j + 2] * dt;
    }
    if (this.dustCount > 0) this.dust.geometry.attributes.position.needsUpdate = true;

    // 曳光弹
    for (const t of this.tracers) {
      if (!t.mesh.visible) continue;
      t.life += dt;
      if (t.life > 0.09) { t.mesh.visible = false; continue; }
      t.mat.opacity = 0.9 * (1 - t.life / 0.09);
    }

    // 弹壳
    for (const s of this.shells) {
      if (!s.mesh.visible) continue;
      s.life += dt;
      if (s.life > s.maxLife) { s.mesh.visible = false; continue; }
      s.vel.y -= 12.5 * dt;
      s.mesh.position.addScaledVector(s.vel, dt);
      s.mesh.rotation.x += s.ang.x * dt;
      s.mesh.rotation.y += s.ang.y * dt;
      s.mesh.rotation.z += s.ang.z * dt;
      if (s.mesh.position.y < 0.03) {
        s.mesh.position.y = 0.03;
        s.vel.y *= -0.28;
        s.vel.x *= 0.6; s.vel.z *= 0.6;
        s.ang.multiplyScalar(0.5);
      }
      if (s.life > s.maxLife - 0.8) s.mesh.material.opacity = Math.max(0, (s.maxLife - s.life) / 0.8);
      else s.mesh.material.opacity = 1;
      s.mesh.material.transparent = s.life > s.maxLife - 0.8;
    }

    // 闪光
    for (const f of this.flashes) {
      if (!f.sprite.visible) continue;
      f.life += dt;
      if (f.life > f.maxLife) { f.sprite.visible = false; continue; }
      f.sprite.material.opacity = 1 - f.life / f.maxLife;
    }

    // 贴花淡出
    for (const d of this.decals) {
      if (!d.mesh.visible) continue;
      d.life += dt;
      if (d.life > d.maxLife - 4) {
        d.mat.opacity = 0.85 * Math.max(0, (d.maxLife - d.life) / 4);
        if (d.life > d.maxLife) d.mesh.visible = false;
      }
    }
  }
}
