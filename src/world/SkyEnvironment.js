// 夜空穹顶：程序化星空 / 月亮 / 薄云 / 地平线光污染，全部由单个全屏着色器完成。
import * as THREE from 'three';
import { PALETTE } from '../config.js';

const SKY_VERT = /* glsl */`
varying vec3 vWorld;
void main(){
  vec4 wp = modelMatrix * vec4(position, 1.0);
  vWorld = wp.xyz;
  gl_Position = projectionMatrix * viewMatrix * wp;
}
`;

const SKY_FRAG = /* glsl */`
precision highp float;
varying vec3 vWorld;
uniform vec3 uTop; uniform vec3 uMid; uniform vec3 uHorizon; uniform vec3 uGlow;
uniform vec3 uMoonDir; uniform vec3 uMoonColor; uniform float uTime;

float hash21(vec2 p){ p = fract(p*vec2(234.34,435.345)); p += dot(p,p+34.23); return fract(p.x*p.y); }
float starLayer(vec3 dir, float scale){
  vec2 id = floor(dir.xz*scale + 0.0);
  vec2 g = fract(dir.xz*scale)-0.5;
  float h = hash21(id);
  float star = smoothstep(0.45, 0.0, length(g)) * step(0.985, h);
  star *= step(0.02, dir.y);
  return star;
}
float hash13(vec3 p){ p = fract(p*0.3183099 + .1); p *= 17.0; return fract(p.x*p.y*p.z*(p.x+p.y+p.z)); }
float noise3(vec3 x){
  vec3 i = floor(x); vec3 f = fract(x); f = f*f*(3.0-2.0*f);
  return mix(mix(mix(hash13(i+vec3(0,0,0)), hash13(i+vec3(1,0,0)),f.x),
                 mix(hash13(i+vec3(0,1,0)), hash13(i+vec3(1,1,0)),f.x),f.y),
             mix(mix(hash13(i+vec3(0,0,1)), hash13(i+vec3(1,0,1)),f.x),
                 mix(hash13(i+vec3(0,1,1)), hash13(i+vec3(1,1,1)),f.x),f.y),f.z);
}
float fbm(vec3 p){ float v=0.0; float a=0.5; for(int i=0;i<4;i++){ v+=a*noise3(p); p*=2.1; a*=0.5; } return v; }

void main(){
  vec3 d = normalize(vWorld - cameraPosition);
  float h = clamp(d.y, -1.0, 1.0);

  // 天空基底（在 HDR 管线中会被曝光 1.2-1.5x，因此这里刻意压低，
  // 否则街道走廊尽头的天空会被 ACES 压成全白并形成“亮板”）
  vec3 base = mix(uHorizon, uMid, smoothstep(0.0, 0.22, h));
  base = mix(base, uTop, smoothstep(0.12, 0.62, h));
  base += uGlow * exp(-max(d.y, 0.0) * 7.0) * 0.30;
  base *= 0.42;

  // 薄云
  float cloud = fbm(vec3(d.xz * 2.4 + vec2(uTime * 0.008, 0.0), uTime * 0.003));
  base += vec3(0.06, 0.09, 0.13) * smoothstep(0.42, 0.9, cloud) * smoothstep(0.0, 0.35, d.y);

  vec3 col = base;

  // 星空（两层视差 + 闪烁）—— 保持为高光，不参与基底压缩
  float star = starLayer(d, 42.0) * 0.9 + starLayer(d, 83.0) * 0.6;
  star *= 0.75 + 0.25 * sin(uTime * 1.7 + hash21(floor(d.xz * 83.0)) * 40.0);
  col += vec3(0.7, 0.82, 1.0) * star * smoothstep(0.0, 0.25, d.y);

  // 月亮 + 月晕 —— 保持高光
  // 注意：smoothstep 必须满足 edge0 < edge1，反向参数属于 GLSL 未定义行为，
  // 会在部分 GPU 上返回大范围 1，把月亮渲染成巨型白盘。
  float moonDot = dot(d, uMoonDir);
  float moon = 1.0 - smoothstep(0.0, 0.012, abs(moonDot - 0.0445));
  float halo = pow(max(moonDot, 0.0), 12.0) * 0.35;
  float halo2 = pow(max(moonDot, 0.0), 40.0) * 0.5;
  col += uMoonColor * moon * 2.4;
  col += uMoonColor * (halo + halo2);

  gl_FragColor = vec4(col, 1.0);
}
`;

export class SkyEnvironment {
  constructor(scene) {
    this.scene = scene;
    this.uniforms = {
      uTop: { value: new THREE.Color(PALETTE.skyTop) },
      uMid: { value: new THREE.Color(PALETTE.skyMid) },
      uHorizon: { value: new THREE.Color(PALETTE.skyHorizon) },
      uGlow: { value: new THREE.Color(PALETTE.horizonGlow) },
      uMoonDir: { value: new THREE.Vector3(0.42, 0.68, 0.35).normalize() },
      uMoonColor: { value: new THREE.Color(PALETTE.moonColor) },
      uTime: { value: 0 },
    };

    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(420, 48, 24),
      new THREE.ShaderMaterial({
        vertexShader: SKY_VERT,
        fragmentShader: SKY_FRAG,
        uniforms: this.uniforms,
        side: THREE.BackSide,
        depthWrite: false,
        fog: false,
      })
    );
    sky.name = 'sky';
    sky.renderOrder = -10;
    this.sky = sky;
    scene.add(sky);

    this.hemi = new THREE.HemisphereLight(PALETTE.ambient, PALETTE.groundAmbient, 1.6);
    scene.add(this.hemi);

    this.moon = new THREE.DirectionalLight(PALETTE.moonLight, 3.2);
    this.moon.position.set(58, 96, 46);
    this.moon.castShadow = true;
    this.moon.shadow.mapSize.set(2048, 2048);
    this.moon.shadow.camera.left = -170;
    this.moon.shadow.camera.right = 170;
    this.moon.shadow.camera.top = 170;
    this.moon.shadow.camera.bottom = -170;
    this.moon.shadow.camera.near = 20;
    this.moon.shadow.camera.far = 460;
    this.moon.shadow.bias = -0.00035;
    this.moon.shadow.normalBias = 0.025;
    this.moon.shadow.radius = 4;
    this.moon.shadow.intensity = 0.9;
    scene.add(this.moon);
    scene.add(this.moon.target);
  }

  setShadowMapSize(size) {
    this.moon.shadow.mapSize.set(size, size);
    this.moon.shadow.map?.dispose();
  }

  applyProfile(profile, quality) {
    this.moon.intensity = 3.2 * profile.moonIntensity * (quality.pixelRatio >= 2 ? 1.08 : 1.0);
    this.hemi.intensity = 1.6 + profile.ambientIntensity * 1.6;
  }

  update(time) {
    this.uniforms.uTime.value = time;
  }
}
