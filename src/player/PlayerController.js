// 第一人称控制器：分轴 AABB 碰撞、动量加速度、蹲伏/疾跑、程序化头部摆动、镜头冲击。
import * as THREE from 'three';
import { PLAYER, clamp, damp, lerp } from '../config.js';
import { resolveAxis, clampToWorld } from '../core/Collision.js';

export class PlayerController {
  constructor(camera, input, colliders, audio, worldHalf = 132, spawn = new THREE.Vector3(0, 0, 104)) {
    this.camera = camera;
    this.input = input;
    this.colliders = colliders;
    this.audio = audio;
    this.worldHalf = worldHalf;

    this.pos = new THREE.Vector3(spawn.x, 0, spawn.z);
    this.vel = new THREE.Vector3();
    this.yaw = 0; // 出生在南缘 (0,0,104)，yaw=0 面向 -Z，即市中心方向
    this.pitch = 0;
    this.eyeHeight = PLAYER.eyeHeight;
    this.crouchAmount = 0;
    this.grounded = true;
    this.bobTime = 0;
    this.bobX = 0; this.bobY = 0;
    this.speed2D = 0;
    this.sprinting = false;
    this.crouching = false;

    this.hp = PLAYER.maxHealth;
    this.maxHealth = PLAYER.maxHealth;
    this.lastDamageTime = -99;
    this.alive = true;

    this.kick = new THREE.Vector3(); // pitch, yaw, roll 冲击，逐帧衰减
    this._lastFootY = 0;
    this._wasAirborne = false;
  }

  get eyePos() { return new THREE.Vector3(this.pos.x, this.pos.y + this.eyeHeight, this.pos.z); }
  get moving() { return this.speed2D > 0.6; }

  // 供 AI 听觉使用：疾跑 > 步行 > 蹲伏
  noiseLevel() {
    if (!this.grounded) return 0.9;
    if (this.sprinting && this.speed2D > 5) return 1.5;
    if (this.crouching) return 0.3;
    return this.speed2D > 0.8 ? 1.0 : 0;
  }

  addKick(pitch, yaw = 0, roll = 0) {
    this.kick.x = Math.min(this.kick.x + pitch, 0.06);
    this.kick.y = Math.min(this.kick.y + yaw, 0.04);
    this.kick.z = Math.min(this.kick.z + roll, 0.03);
  }

  setMaxHealth(v, heal = true) {
    this.maxHealth = Math.max(50, v);
    if (heal) this.hp = this.maxHealth;
  }

  takeDamage(dmg, fromDir = null) {
    if (!this.alive) return;
    this.hp = Math.max(0, this.hp - dmg * (this.damageTakenMult ?? 1));
    this.lastDamageTime = this.time;
    if (fromDir) {
      const side = Math.sign(this.camera.getWorldDirection(new THREE.Vector3()).dot(fromDir));
      this.addKick(0.012, -side * 0.006, 0.008);
    }
    this.audio.hurt();
    this._onDamage?.({ hp: this.hp, dmg });
    if (this.hp <= 0) {
      this.alive = false;
      this._onDeath?.();
    }
  }

  reset(spawn = new THREE.Vector3(0, 0, 104)) {
    this.pos.set(spawn.x, 0, spawn.z);
    this.vel.set(0, 0, 0);
    this.hp = this.maxHealth;
    this.alive = true;
    this.lastDamageTime = -99;
    this.yaw = 0;
    this.pitch = 0;
    this.kick.set(0, 0, 0);
    this._onDamage?.({ hp: this.hp, dmg: 0 });
  }

  update(dt, time, canControl = true, adsActive = false) {
    this.time = time;
    // ---- 视角 ----
    if (canControl) {
      const sens = PLAYER.mouseSensitivity * (adsActive ? 0.62 : 1.0);
      this.yaw -= this.input.mouseDX * sens;
      this.pitch -= this.input.mouseDY * sens;
      this.pitch = clamp(this.pitch, -1.45, 1.45);
    }

    // ---- 意图 ----
    const f = this.input.isDown('KeyW', 'ArrowUp') ? 1 : 0;
    const b = this.input.isDown('KeyS', 'ArrowDown') ? 1 : 0;
    const l = this.input.isDown('KeyA', 'ArrowLeft') ? 1 : 0;
    const r = this.input.isDown('KeyD', 'ArrowRight') ? 1 : 0;
    const sprintHeld = this.input.isDown('ShiftLeft', 'ShiftRight');
    const crouchHeld = this.input.isDown('ControlLeft', 'ControlRight');
    const wantCrouch = crouchHeld && this.grounded;

    this.sprinting = sprintHeld && f > b && !wantCrouch && !adsActive;
    this.crouching = wantCrouch;

    let speed = this.crouching ? PLAYER.crouchSpeed : this.sprinting ? PLAYER.sprintSpeed : PLAYER.walkSpeed;
    if (adsActive) speed = Math.min(speed, PLAYER.adsSpeed);

    const wx = (r - l), wz = (b - f);
    const wish = new THREE.Vector3(wx, 0, wz);
    if (wish.lengthSq() > 0) wish.normalize().multiplyScalar(speed);
    // 将输入从世界系转到 yaw 系：wish 先绕 Y 旋转
    wish.applyAxisAngle(new THREE.Vector3(0, 1, 0), this.yaw);
    // 上式中 wz = b - f（S 为正前方），applyAxisAngle 得到正确前向（+Z 为前，yaw 已面向 +Z）

    const accel = this.grounded ? PLAYER.acceleration : PLAYER.airAcceleration;
    const blend = 1 - Math.exp(-accel * dt);
    this.vel.x = lerp(this.vel.x, wish.x, blend);
    this.vel.z = lerp(this.vel.z, wish.z, blend);

    // ---- 跳跃与重力 ----
    if (this.grounded && this.input.wasPressed('Space')) {
      this.vel.y = PLAYER.jumpSpeed;
      this.grounded = false;
      this.audio.jump();
      this._wasAirborne = true;
    }
    if (!this.grounded) {
      this.vel.y += PLAYER.gravity * dt;
      this.vel.y = Math.max(this.vel.y, -38);
    }

    // ---- 分轴碰撞 ----
    resolveAxis(this.pos, this.vel.x, 'x', PLAYER.radius, this.colliders, dt);
    resolveAxis(this.pos, this.vel.z, 'z', PLAYER.radius, this.colliders, dt);
    this.pos.y += this.vel.y * dt;
    if (this.pos.y <= 0) {
      if (!this.grounded && this._wasAirborne) {
        this.audio.land(this.vel.y < -10);
        this._wasAirborne = false;
      }
      this.pos.y = 0;
      this.vel.y = 0;
      this.grounded = true;
    } else {
      this.grounded = false;
    }
    clampToWorld(this.pos, this.worldHalf);

    // ---- 蹲伏高度与头部摆动 ----
    const targetEye = this.crouching ? PLAYER.crouchEyeHeight : PLAYER.eyeHeight;
    this.eyeHeight = damp(this.eyeHeight, targetEye, 11, dt);
    this.crouchAmount = 1 - (this.eyeHeight - PLAYER.crouchEyeHeight) / (PLAYER.eyeHeight - PLAYER.crouchEyeHeight);

    this.speed2D = Math.hypot(this.vel.x, this.vel.z);
    const bobScale = clamp(this.speed2D / PLAYER.sprintSpeed, 0, 1) * (this.crouching ? 0.5 : 1);
    if (this.grounded && this.speed2D > 0.5 && !adsActive) {
      this.bobTime += dt * (5.4 + this.speed2D * 1.25);
    }
    this.bobY = Math.sin(this.bobTime * 2.0) * 0.034 * bobScale;
    this.bobX = Math.sin(this.bobTime) * 0.024 * bobScale;
    const bobPitch = Math.sin(this.bobTime * 2.0) * 0.0018 * bobScale;
    const bobRoll = Math.sin(this.bobTime) * 0.0016 * bobScale * (this.vel.x * 0.2);

    // 脚步声
    if (this.grounded && this.speed2D > 1.2) this.audio.footstep(this.sprinting, this.crouching);

    // ---- 生命回复 ----
    if (this.alive && this.hp < this.maxHealth && time - this.lastDamageTime > PLAYER.regenDelay) {
      this.hp = Math.min(this.maxHealth, this.hp + PLAYER.regenRate * dt);
      this._onDamage?.({ hp: this.hp, dmg: 0, regen: true });
    }

    // ---- 镜头冲击衰减 ----
    this.kick.multiplyScalar(Math.exp(-9 * dt));

    // ---- 写回相机 ----
    this.camera.position.set(
      this.pos.x,
      this.pos.y + this.eyeHeight + this.bobY,
      this.pos.z
    );
    this.camera.rotation.order = 'YXZ';
    this.camera.rotation.set(
      this.pitch + bobPitch + this.kick.x,
      this.yaw + this.kick.y,
      bobRoll + this.kick.z
    );
  }
}
