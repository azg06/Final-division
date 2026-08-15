// 第一人称技能系统：战术脉冲 / 自动炮塔 / 急救包。
// 全部以设备/注射器形式呈现，不引入第三人称动作。
import * as THREE from 'three';

export class SkillSystem {
  constructor(scene, player, enemies, effects, audio, hud) {
    this.scene = scene;
    this.player = player;
    this.enemies = enemies;
    this.effects = effects;
    this.audio = audio;
    this.hud = hud;
    this.cd = { pulse: 0, turret: 0, medkit: 0 };
    this.turret = null;
    this.time = 0;
  }

  // 返回实际冷却（受 Build 冷却缩减影响）
  triggerPulse() {
    if (this.cd.pulse > 0) return false;
    this.cd.pulse = 12;
    const n = this.enemies.pulseMark(60, 6);
    this.hud.killfeed(`战术脉冲 · 标记 ${n} 个信号`, false);
    return n;
  }

  triggerMedkit() {
    if (this.cd.medkit > 0 || !this.player.alive) return false;
    this.cd.medkit = 18;
    const heal = Math.round(this.player.maxHealth * 0.35);
    this.player.hp = Math.min(this.player.maxHealth, this.player.hp + heal);
    this.player._onDamage?.({ hp: this.player.hp, dmg: 0, regen: true });
    this.hud.killfeed(`急救注射 · 恢复 ${heal} 生命`, false);
    this.audio.reload(1);
    return true;
  }

  triggerTurret() {
    if (this.cd.turret > 0) return false;
    if (this.turret?.active) return false;
    this.cd.turret = 30;

    const g = new THREE.Group();
    const body = new THREE.Mesh(
      new THREE.BoxGeometry(0.34, 0.2, 0.3),
      new THREE.MeshStandardMaterial({ color: 0x1b222b, roughness: 0.5, metalness: 0.7, emissive: 0x0a1418, emissiveIntensity: 0.6 })
    );
    body.position.y = 0.2;
    const head = new THREE.Mesh(
      new THREE.CylinderGeometry(0.07, 0.07, 0.3, 8),
      new THREE.MeshStandardMaterial({ color: 0x11161c, roughness: 0.4, metalness: 0.85, emissive: 0x37c8e8, emissiveIntensity: 0.8 })
    );
    head.rotation.x = Math.PI / 2;
    head.position.set(0, 0.34, 0.16);
    const muzzle = new THREE.Object3D();
    muzzle.position.set(0, 0.34, 0.32);
    g.add(body, head, muzzle);

    const dir = this.player.camera.getWorldDirection(new THREE.Vector3());
    g.position.copy(this.player.pos).addScaledVector(dir, 1.4).add(new THREE.Vector3(0, 0.1, 0));
    g.position.y = 0.06;
    this.scene.add(g);
    this.turret = { group: g, muzzle, active: true, life: 16, fireTimer: 0.4 };
    this.hud.killfeed('自动炮塔已部署', false);
    return true;
  }

  update(dt, time, cooldownMult = 1) {
    this.time = time;
    this.cd.pulse -= dt;
    this.cd.turret -= dt;
    this.cd.medkit -= dt;
    this.hud.setSkillPulse({ ready: this.cd.pulse <= 0, cdLeft: Math.max(0, this.cd.pulse) });
    this.hud.setSkillTurret({ ready: this.cd.turret <= 0 && !this.turret?.active, cdLeft: Math.max(0, this.cd.turret) });
    this.hud.setSkillMedkit({ ready: this.cd.medkit <= 0, cdLeft: Math.max(0, this.cd.medkit) });

    const t = this.turret;
    if (!t?.active) return;
    t.life -= dt;
    if (t.life <= 0) { this.scene.remove(t.group); this.turret = null; return; }

    // 寻找最近敌人
    let best = null, bestD = 46;
    for (const e of this.enemies.enemies) {
      if (!e.alive) continue;
      const d = e.pos.distanceTo(t.group.position);
      if (d < bestD) { bestD = d; best = e; }
    }
    if (best) {
      const muzzle = t.muzzle.getWorldPosition(new THREE.Vector3());
      t.group.lookAt(best.pos.x, 1.4, best.pos.z);
      t.fireTimer -= dt;
      if (t.fireTimer <= 0) {
        t.fireTimer = 0.4;
        const target = best.pos.clone().setY(1.4);
        this.effects.tracer(muzzle, target, 0x9fe8ff, 0.014);
        best.takeDamage(16, false, target, new THREE.Vector3(0, 1, 0));
      }
    }
  }

  reset() {
    this.cd = { pulse: 0, turret: 0, medkit: 0 };
    if (this.turret) { this.scene.remove(this.turret.group); this.turret = null; }
  }
}
