// 电影级后期管线：
// Render → SSAO → UnrealBloom(HDR) → 自定义分级（ACES 色调映射 + 对比/饱和/暗角/颗粒/色差 + sRGB 编码） → SMAA
import * as THREE from 'three';
import { EffectComposer } from 'three/addons/postprocessing/EffectComposer.js';
import { RenderPass } from 'three/addons/postprocessing/RenderPass.js';
import { UnrealBloomPass } from 'three/addons/postprocessing/UnrealBloomPass.js';
import { ShaderPass } from 'three/addons/postprocessing/ShaderPass.js';
import { SSAOPass } from 'three/addons/postprocessing/SSAOPass.js';
import { SMAAPass } from 'three/addons/postprocessing/SMAAPass.js';
import { PROFILES } from '../config.js';

const GradeShader = {
  uniforms: {
    tDiffuse: { value: null },
    uTime: { value: 0 },
    uSaturation: { value: 1.0 },
    uContrast: { value: 1.0 },
    uVignette: { value: 0.35 },
    uGrain: { value: 0.02 },
    uAberration: { value: 0.0008 },
    uExposure: { value: 1.0 },
    uLift: { value: 0.0 },
  },
  vertexShader: /* glsl */`
    varying vec2 vUv;
    void main(){ vUv = uv; gl_Position = projectionMatrix * modelViewMatrix * vec4(position,1.0); }
  `,
  fragmentShader: /* glsl */`
    uniform sampler2D tDiffuse;
    uniform float uTime,uSaturation,uContrast,uVignette,uGrain,uAberration,uExposure,uLift;
    varying vec2 vUv;

    vec3 aces(vec3 x){
      return clamp((x*(2.51*x+0.03))/(x*(2.43*x+0.59)+0.14), 0.0, 1.0);
    }
    float hash(vec2 p){ return fract(sin(dot(p,vec2(127.1,311.7)))*43758.5453); }

    void main(){
      vec2 uv = vUv;
      // 径向色差（中心无偏移，边缘红蓝分离）
      vec2 c = uv - 0.5;
      float r2 = dot(c,c);
      vec2 off = c * r2 * uAberration;
      float cr = texture2D(tDiffuse, uv + off).r;
      float cg = texture2D(tDiffuse, uv).g;
      float cb = texture2D(tDiffuse, uv - off).b;
      vec3 col = vec3(cr,cg,cb);

      // 曝光与线性提亮
      col = col * uExposure + vec3(uLift);
      col = (col - 0.5) * uContrast + 0.5;
      // ACES 电影色调映射
      col = aces(max(col, 0.0));

      // 饱和度
      float luma = dot(col, vec3(0.2126,0.7152,0.0722));
      col = mix(vec3(luma), col, uSaturation);

      // 暗角
      float vig = smoothstep(1.28, 0.36, distance(vUv, vec2(0.5)));
      col *= mix(1.0, vig, uVignette);

      // 动态胶片颗粒
      float g = hash(vUv * (917.0 + sin(uTime*0.7)*13.0) + fract(uTime)*11.0);
      col += (g - 0.5) * uGrain;

      // 线性 → sRGB（末级直出屏幕，跳过 OutputPass 以避免额外拷贝）
      col = pow(clamp(col, 0.0, 1.0), vec3(1.0/2.2));
      gl_FragColor = vec4(col, 1.0);
    }
  `,
};

export class PostFX {
  constructor(renderer, scene, camera, quality = 'high', profileKey = 'A') {
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.qualityKey = quality;
    this.profileKey = profileKey;
    this.time = 0;

    const size = renderer.getSize(new THREE.Vector2());
    this.composer = new EffectComposer(renderer);
    this.renderPass = new RenderPass(scene, camera);
    this.ssao = new SSAOPass(scene, camera, size.x, size.y);
    this.ssao.kernelRadius = 1.1;
    this.ssao.minDistance = 0.0012;
    this.ssao.maxDistance = 0.08;
    this.bloom = new UnrealBloomPass(new THREE.Vector2(size.x, size.y), 0.7, 0.4, 0.78);
    this.grade = new ShaderPass(GradeShader);
    this.smaa = new SMAAPass(size.x, size.y);

    this.composer.addPass(this.renderPass);
    this.composer.addPass(this.ssao);
    this.composer.addPass(this.bloom);
    this.composer.addPass(this.grade);
    this.composer.addPass(this.smaa);

    this.setQuality(quality);
    this.applyProfile(PROFILES[profileKey]);
  }

  setQuality(key) {
    this.qualityKey = key;
    this.ssao.enabled = key !== 'low';
    // 像素比由 main 统一设置，这里只记录档位
  }

  applyProfile(p) {
    this.profileKey = p.key;
    this.bloom.strength = p.bloomStrength;
    this.bloom.threshold = p.bloomThreshold;
    const u = this.grade.uniforms;
    u.uSaturation.value = p.saturation;
    u.uContrast.value = p.contrast;
    u.uVignette.value = p.vignette;
    u.uGrain.value = p.grain;
    u.uAberration.value = p.aberration;
    u.uExposure.value = p.exposure;
    u.uLift.value = p.key === 'A' ? 0.045 : 0.022;
  }

  setSize(w, h, pixelRatio) {
    this.composer.setPixelRatio(pixelRatio);
    this.composer.setSize(w, h);
  }

  render(dt) {
    this.time += dt;
    this.grade.uniforms.uTime.value = this.time;
    this.composer.render(dt);
  }
}
