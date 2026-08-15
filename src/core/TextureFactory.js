// 程序化纹理工厂：Canvas 实时生成所有 PBR 贴图与粒子/辉光图。
// 无任何外部图片资源 —— 全部可复现、可调参。
import * as THREE from 'three';
import { mulberry32 } from './SeededRandom.js';

function makeCanvas(w, h) {
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  return c;
}

function toTexture(canvas, opts = {}) {
  const t = new THREE.CanvasTexture(canvas);
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.anisotropy = 4;
  if (opts.colorSpace !== false) t.colorSpace = THREE.SRGBColorSpace;
  if (opts.nearest) { t.magFilter = THREE.NearestFilter; t.minFilter = THREE.NearestFilter; }
  else if (opts.linear !== false) { t.magFilter = THREE.LinearFilter; t.minFilter = THREE.LinearMipmapLinearFilter; }
  if (opts.repeat) { t.repeat.set(opts.repeat[0], opts.repeat[1]); t.wrapS = t.wrapT = THREE.RepeatWrapping; }
  else { t.wrapS = t.wrapT = THREE.ClampToEdgeWrapping; }
  t.generateMipmaps = opts.mipmaps !== false;
  return t;
}

// 可平铺的格点噪声（4 邻域环绕索引，接缝为零）
function tileNoise(ctx, w, h, cell, rand, drawCell) {
  const gx = Math.floor(w / cell), gy = Math.floor(h / cell);
  for (let y = 0; y < gy; y++) {
    for (let x = 0; x < gx; x++) {
      const v = rand();
      drawCell(ctx, x * cell, y * cell, cell, v);
    }
  }
}

function grimeStreak(ctx, w, h, rand, count) {
  ctx.globalAlpha = 0.05;
  ctx.fillStyle = '#000';
  for (let i = 0; i < count; i++) {
    const x = rand() * w;
    const bw = 2 + rand() * 8;
    const grad = ctx.createLinearGradient(0, 0, 0, h * 0.5 + rand() * h * 0.5);
    grad.addColorStop(0, 'rgba(0,0,0,0.9)');
    grad.addColorStop(1, 'rgba(0,0,0,0)');
    ctx.fillStyle = grad;
    ctx.fillRect(x, rand() * h * 0.2, bw, h * 0.55);
  }
  ctx.globalAlpha = 1;
}

// ---------- 建筑立面（含发光窗自发光贴图） ----------
export function facadeTexture(seed, litRatio = 0.24) {
  const W = 512, H = 768;
  const rand = mulberry32(seed);

  // 窗口布局（两张图共享，保证窗口对齐）
  const cols = 6, rows = 12;
  const lit = [];
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) lit.push(rand() < litRatio);
  }

  const diffuse = makeCanvas(W, H);
  const d = diffuse.getContext('2d');
  const g = d.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, '#394049'); g.addColorStop(0.55, '#2b2f36'); g.addColorStop(1, '#191d22');
  d.fillStyle = g; d.fillRect(0, 0, W, H);

  // 楼层带
  for (let r = 0; r < rows; r++) {
    const y = (r + 0.5) * (H / rows);
    d.fillStyle = 'rgba(0,0,0,0.16)';
    d.fillRect(0, y - 1.2, W, 2.4);
    d.fillStyle = 'rgba(255,255,255,0.045)';
    d.fillRect(0, y + 2, W, 1.2);
  }

  // 混凝土斑驳
  tileNoise(d, W, H, 16, rand, (ctx, x, y, s, v) => {
    ctx.fillStyle = v > 0.5 ? 'rgba(255,255,255,0.018)' : 'rgba(0,0,0,0.03)';
    ctx.fillRect(x, y, s, s);
  });

  // 窗户
  const cw = W / cols, ch = H / rows;
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      const x = c * cw, y = r * ch;
      const ix = x + cw * 0.16, iy = y + ch * 0.14, iw = cw * 0.68, ih = ch * 0.72;
      // 窗框
      d.fillStyle = '#0c0e12'; d.fillRect(ix - 4, iy - 4, iw + 8, ih + 8);
      if (lit[c + r * cols]) {
        const gg = d.createLinearGradient(ix, iy, ix, iy + ih);
        gg.addColorStop(0, '#ffd9a0'); gg.addColorStop(0.45, '#ffb45e'); gg.addColorStop(1, '#c96d2a');
        d.fillStyle = gg; d.fillRect(ix, iy, iw, ih);
        d.fillStyle = 'rgba(255,240,210,0.28)';
        d.fillRect(ix, iy, iw, ih * 0.34);
        d.strokeStyle = 'rgba(40,20,5,0.55)'; d.lineWidth = 3;
        d.strokeRect(ix + iw / 2 - 1.5, iy, 3, ih);
      } else {
        const gg = d.createLinearGradient(ix, iy, ix, iy + ih);
        const cool = rand() > 0.55;
        gg.addColorStop(0, cool ? '#355168' : '#18232f');
        gg.addColorStop(0.5, cool ? '#16222e' : '#0c141d');
        gg.addColorStop(1, '#060a0f');
        d.fillStyle = gg; d.fillRect(ix, iy, iw, ih);
        // 月光反射
        d.fillStyle = 'rgba(180,215,240,0.1)';
        d.beginPath();
        d.moveTo(ix, iy); d.lineTo(ix + iw, iy); d.lineTo(ix + iw * 0.72, iy + ih); d.lineTo(ix + iw * 0.3, iy + ih);
        d.closePath(); d.fill();
      }
    }
  }

  // 裂纹与污渍
  for (let i = 0; i < 14; i++) {
    let px = rand() * W, py = rand() * H;
    d.strokeStyle = 'rgba(8,10,13,0.4)'; d.lineWidth = 0.8;
    d.beginPath(); d.moveTo(px, py);
    for (let s = 0; s < 6; s++) { px += (rand() - 0.5) * 34; py += (rand() - 0.35) * 30; d.lineTo(px, py); }
    d.stroke();
  }
  grimeStreak(d, W, H, rand, 26);
  const dg = d.createLinearGradient(0, H * 0.8, 0, H);
  dg.addColorStop(0, 'rgba(0,0,0,0)'); dg.addColorStop(1, 'rgba(0,0,0,0.42)');
  d.fillStyle = dg; d.fillRect(0, H * 0.8, W, H * 0.2);

  // 自发光图：只有亮窗发光
  const em = makeCanvas(W, H);
  const e = em.getContext('2d');
  e.fillStyle = '#000'; e.fillRect(0, 0, W, H);
  for (let r = 0; r < rows; r++) {
    for (let c = 0; c < cols; c++) {
      if (!lit[c + r * cols]) continue;
      const x = c * cw + cw * 0.16, y = r * ch + ch * 0.14, iw = cw * 0.68, ih = ch * 0.72;
      const gg = e.createLinearGradient(x, y, x, y + ih);
      gg.addColorStop(0, '#ffe4bd'); gg.addColorStop(0.4, '#ffbe72'); gg.addColorStop(1, '#8a4718');
      e.fillStyle = gg; e.fillRect(x, y, iw, ih);
    }
  }

  return { map: toTexture(diffuse, { colorSpace: true }), emissiveMap: toTexture(em, { colorSpace: true }) };
}

// ---------- 沥青路面（可平铺） ----------
export function asphaltTexture(seed = 7) {
  const S = 1024;
  const c = makeCanvas(S, S);
  const x = c.getContext('2d');
  const rand = mulberry32(seed);
  x.fillStyle = '#191d21'; x.fillRect(0, 0, S, S);
  tileNoise(x, S, S, 4, rand, (ctx, px, py, s, v) => {
    const b = Math.floor(26 + v * 22);
    ctx.fillStyle = `rgb(${b + 2},${b + 3},${b + 4})`;
    ctx.fillRect(px, py, s, s);
  });
  // 修补块
  for (let i = 0; i < 9; i++) {
    const px = rand() * S, py = rand() * S, w = 60 + rand() * 190, h = 40 + rand() * 140;
    x.fillStyle = `rgba(${30 + rand() * 16},${30 + rand() * 16},${32 + rand() * 16},0.5)`;
    x.fillRect(px, py, w, h);
    x.strokeStyle = 'rgba(0,0,0,0.35)'; x.lineWidth = 2; x.strokeRect(px, py, w, h);
  }
  // 裂纹
  for (let i = 0; i < 40; i++) {
    let px = rand() * S, py = rand() * S;
    x.strokeStyle = 'rgba(5,6,8,0.5)'; x.lineWidth = 0.7 + rand();
    x.beginPath(); x.moveTo(px, py);
    const segs = 3 + Math.floor(rand() * 7);
    for (let s = 0; s < segs; s++) {
      px += (rand() - 0.5) * 90; py += (rand() - 0.5) * 90;
      x.lineTo(px, py);
    }
    x.stroke();
  }
  // 井盖
  for (let i = 0; i < 4; i++) {
    const px = rand() * (S - 60), py = rand() * (S - 60);
    x.fillStyle = 'rgba(8,9,12,0.7)';
    x.beginPath(); x.arc(px + 30, py + 30, 26, 0, Math.PI * 2); x.fill();
    x.strokeStyle = 'rgba(90,96,104,0.25)'; x.lineWidth = 2;
    x.beginPath(); x.arc(px + 30, py + 30, 26, 0, Math.PI * 2); x.stroke();
  }
  // 潮湿反光细颗粒
  tileNoise(x, S, S, 2, rand, (ctx, px, py, s, v) => {
    if (v > 0.96) { ctx.fillStyle = 'rgba(150,175,200,0.05)'; ctx.fillRect(px, py, s, s); }
  });
  return toTexture(c, { repeat: [18, 18] });
}

// ---------- 屋顶 ----------
export function roofTexture(seed = 5) {
  const S = 256;
  const c = makeCanvas(S, S);
  const x = c.getContext('2d');
  const rand = mulberry32(seed);
  x.fillStyle = '#24272c'; x.fillRect(0, 0, S, S);
  tileNoise(x, S, S, 8, rand, (ctx, px, py, s, v) => {
    ctx.fillStyle = v > 0.5 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.06)';
    ctx.fillRect(px, py, s, s);
  });
  x.strokeStyle = 'rgba(0,0,0,0.5)'; x.lineWidth = 3;
  for (let i = 1; i < 4; i++) { x.beginPath(); x.moveTo(0, i * S / 4); x.lineTo(S, i * S / 4); x.stroke(); x.beginPath(); x.moveTo(i * S / 4, 0); x.lineTo(i * S / 4, S); x.stroke(); }
  for (let i = 0; i < 6; i++) {
    x.fillStyle = 'rgba(0,0,0,0.25)';
    x.beginPath(); x.ellipse(rand() * S, rand() * S, 8 + rand() * 22, 5 + rand() * 14, rand() * 3, 0, Math.PI * 2); x.fill();
  }
  return toTexture(c, { colorSpace: true });
}

// ---------- 弹着点 / 贴花 ----------
export function decalTextureRGB(r, green, b, alpha = 0.88) {
  const S = 128;
  const c = makeCanvas(S, S);
  const x = c.getContext('2d');
  const grad = x.createRadialGradient(S / 2, S / 2, S * 0.05, S / 2, S / 2, S / 2);
  grad.addColorStop(0, `rgba(${r},${green},${b},${alpha})`);
  grad.addColorStop(0.5, `rgba(${r},${green},${b},${alpha * 0.5})`);
  grad.addColorStop(1, `rgba(${r},${green},${b},0)`);
  x.fillStyle = grad;
  x.fillRect(0, 0, S, S);
  return toTexture(c, { colorSpace: false });
}

// ---------- 辉光 / 粒子 ----------
export function glowTexture(inner = 'rgba(255,200,140,1)', mid = 'rgba(255,160,80,0.28)') {
  const S = 128;
  const c = makeCanvas(S, S);
  const x = c.getContext('2d');
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, inner); g.addColorStop(0.28, mid); g.addColorStop(1, 'rgba(0,0,0,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  return toTexture(c, { colorSpace: true });
}

export function softParticleTexture() {
  const S = 64;
  const c = makeCanvas(S, S);
  const x = c.getContext('2d');
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.4, 'rgba(255,255,255,0.55)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  return toTexture(c, { colorSpace: false });
}

export function muzzleTexture() {
  const S = 128;
  const c = makeCanvas(S, S);
  const x = c.getContext('2d');
  const g = x.createRadialGradient(S / 2, S / 2, 0, S / 2, S / 2, S / 2);
  g.addColorStop(0, 'rgba(255,255,245,1)');
  g.addColorStop(0.18, 'rgba(255,214,130,0.95)');
  g.addColorStop(0.45, 'rgba(255,140,50,0.4)');
  g.addColorStop(1, 'rgba(255,90,20,0)');
  x.fillStyle = g;
  x.fillRect(0, 0, S, S);
  return toTexture(c, { colorSpace: false });
}
