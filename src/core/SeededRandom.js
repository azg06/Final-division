// 确定性伪随机（mulberry32）—— 保证同一种子生成完全一致的城市，
// 便于视觉审核 A/B 对比时排除“随机差异”干扰。
export function mulberry32(seed) {
  let a = seed >>> 0;
  return function () {
    a |= 0; a = (a + 0x6D2B79F5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function hash2(x, y) {
  let h = Math.imul(x | 0, 374761393) + Math.imul(y | 0, 668265263);
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}

export function seededRange(rand, min, max) {
  return min + rand() * (max - min);
}

export function seededInt(rand, min, maxInclusive) {
  return Math.floor(min + rand() * (maxInclusive - min + 1));
}

export function pick(rand, arr) {
  return arr[Math.floor(rand() * arr.length) % arr.length];
}
