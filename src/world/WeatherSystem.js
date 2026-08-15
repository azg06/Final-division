// 动态天气系统：暴雪 / 暴雨 / 晴夜。
// 粒子池围绕玩家以环形方式包裹，保证无限移动无边界感。
import * as THREE from 'three';
import { softParticleTexture } from '../core/TextureFactory.js';

const RANGE = 48;
const HEIGHT = 34;

export class WeatherSystem {
  constructor(scene, quality) {
    this.scene = scene;
    this.quality = quality;
    this.mode = 'snow';
    this.density = 1.0;
    this.wind = 1.2;
    this.system = null;
    this.count = 0;
    this._positions = null;
    this._seeds = null;
    this._sizes = null;
    this._soft = softParticleTexture();
  }

  setMode(mode) {
    if (mode === this.mode && this.system) return;
    this.mode = mode;
    this._dispose();
    if (mode === 'clear') return;
    this._build();
  }

  setDensity(d) { this.density = d; }
  setQuality(q) {
    if (q === this.quality) return;
    this.quality = q;
    const mode = this.mode;
    this._dispose();
    if (mode !== 'clear') { this.mode = mode; this._build(); }
    else this.mode = 'clear';
  }

  _build() {
    const factor = this.quality.weatherFactor;
    if (this.mode === 'snow') {
      this.count = Math.floor(6500 * factor);
      const geo = new THREE.BufferGeometry();
      this._positions = new Float32Array(this.count * 3);
      this._seeds = new Float32Array(this.count);
      this._sizes = new Float32Array(this.count);
      for (let i = 0; i < this.count; i++) {
        this._positions[i * 3] = (Math.random() * 2 - 1) * RANGE;
        this._positions[i * 3 + 1] = Math.random() * HEIGHT;
        this._positions[i * 3 + 2] = (Math.random() * 2 - 1) * RANGE;
        this._seeds[i] = Math.random();
        this._sizes[i] = 0.35 + Math.random() * 0.75;
      }
      geo.setAttribute('position', new THREE.BufferAttribute(this._positions, 3));
      geo.setAttribute('aSize', new THREE.BufferAttribute(this._sizes, 1));
      const mat = new THREE.ShaderMaterial({
        uniforms: { uTex: { value: this._soft }, uPixelRatio: { value: 1 } },
        vertexShader: /* glsl */`
          attribute float aSize;
          uniform float uPixelRatio;
          varying float vAlpha;
          void main(){
            vec4 mv = modelViewMatrix * vec4(position, 1.0);
            gl_PointSize = aSize * uPixelRatio * (58.0 / max(1.0, -mv.z));
            gl_Position = projectionMatrix * mv;
            vAlpha = smoothstep(28.0, 4.0, -mv.z);
          }`,
        fragmentShader: /* glsl */`
          uniform sampler2D uTex; varying float vAlpha;
          void main(){
            vec4 t = texture2D(uTex, gl_PointCoord);
            gl_FragColor = vec4(vec3(0.82,0.9,1.0)*t.a, t.a * vAlpha * 0.92);
          }`,
        transparent: true,
        depthWrite: false,
      });
      const points = new THREE.Points(geo, mat);
      points.frustumCulled = false;
      this.system = points;
      this.scene.add(points);
    } else if (this.mode === 'rain') {
      this.count = Math.floor(1500 * factor);
      const geo = new THREE.BufferGeometry();
      this._positions = new Float32Array(this.count * 6); // 每滴：上端+下端
      this._seeds = new Float32Array(this.count);
      this._sizes = new Float32Array(this.count);
      for (let i = 0; i < this.count; i++) {
        const x = (Math.random() * 2 - 1) * RANGE;
        const y = Math.random() * HEIGHT;
        const z = (Math.random() * 2 - 1) * RANGE;
        this._positions[i * 6] = x; this._positions[i * 6 + 1] = y; this._positions[i * 6 + 2] = z;
        this._positions[i * 6 + 3] = x; this._positions[i * 6 + 4] = y - 1.35; this._positions[i * 6 + 5] = z;
        this._seeds[i] = Math.random();
        this._sizes[i] = 0.5 + Math.random();
      }
      geo.setAttribute('position', new THREE.BufferAttribute(this._positions, 3));
      const mat = new THREE.LineBasicMaterial({
        color: 0x6f87a3,
        transparent: true,
        opacity: 0.34,
        depthWrite: false,
      });
      const lines = new THREE.LineSegments(geo, mat);
      lines.frustumCulled = false;
      this.system = lines;
      this.scene.add(lines);
    }
  }

  _dispose() {
    if (!this.system) return;
    this.scene.remove(this.system);
    this.system.geometry?.dispose();
    this.system.material?.dispose();
    this.system = null;
  }

  update(dt, time, playerPos) {
    if (!this.system) return;
    // 固定 30Hz 步进：60fps 下 CPU 更新减半，视觉无差异
    this._acc = (this._acc || 0) + dt;
    const step = 1 / 30;
    while (this._acc >= step) {
      this._acc -= step;
      this._simTime = (this._simTime || 0) + step;
      this._simulate(step, this._simTime, playerPos);
    }
  }

  _simulate(dt, time, playerPos) {
    const pos = this._positions;
    const n = this.count;
    if (this.mode === 'snow') {
      const fall = 1.55 * this.density;
      const sway = 0.5 + this.wind * 0.4;
      for (let i = 0; i < n; i++) {
        const j = i * 3;
        const s = this._seeds[i];
        pos[j] += (this.wind * 0.55 + Math.sin(time * (0.7 + s * 1.3) + s * 9.4) * sway) * dt;
        pos[j + 1] -= fall * (0.6 + s * 0.9) * dt;
        pos[j + 2] += Math.cos(time * (0.5 + s) + s * 12.0) * sway * 0.55 * dt;
        if (pos[j + 1] < 0) {
          pos[j] = playerPos.x + (Math.random() * 2 - 1) * RANGE;
          pos[j + 1] = HEIGHT;
          pos[j + 2] = playerPos.z + (Math.random() * 2 - 1) * RANGE;
        }
      }
      this.system.material.uniforms.uPixelRatio.value = this.quality.pixelRatio;
      this.system.geometry.attributes.position.needsUpdate = true;
    } else if (this.mode === 'rain') {
      const fall = 44 * this.density;
      for (let i = 0; i < n; i++) {
        const j = i * 6;
        const s = this._seeds[i];
        pos[j] += this.wind * 0.7 * dt;
        pos[j + 1] -= fall * (0.82 + s * 0.4) * dt;
        pos[j + 2] += this.wind * 0.3 * dt;
        if (pos[j + 1] < -1.5) {
          const x = playerPos.x + (Math.random() * 2 - 1) * RANGE;
          const y = HEIGHT + Math.random() * 4;
          const z = playerPos.z + (Math.random() * 2 - 1) * RANGE;
          pos[j] = x; pos[j + 1] = y; pos[j + 2] = z;
          pos[j + 3] = x; pos[j + 4] = y - 1.35; pos[j + 5] = z;
        } else {
          pos[j + 3] = pos[j]; pos[j + 4] = pos[j + 1] - 1.35; pos[j + 5] = pos[j + 2];
        }
      }
      this.system.geometry.attributes.position.needsUpdate = true;
    }
  }

  dispose() { this._dispose(); }
}
