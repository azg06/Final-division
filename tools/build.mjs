// ECHO // 断线之城 — 组装 dist/ 静态部署目录（解析 importmap 与 ESM 依赖，仅拷贝运行所需文件）
// 用法: node tools/build.mjs
import { copyFileSync, mkdirSync, readFileSync, rmSync, readdirSync, writeFileSync } from 'node:fs';
import { dirname, join, normalize, relative, resolve, sep } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const DIST = join(ROOT, 'dist');
const THREE_ROOT = join(ROOT, 'node_modules', 'three');

rmSync(DIST, { recursive: true, force: true });

const indexHtml = join(ROOT, 'index.html');
const entry = readFileSync(indexHtml, 'utf8').match(/<script type="importmap">([\s\S]*?)<\/script>/);
if (!entry) throw new Error('index.html 缺少 importmap');
const bare = Object.entries(JSON.parse(entry[1]).imports);

const copied = new Set();
const queue = [];

function enqueue(abs, fromFile) {
  abs = normalize(abs);
  if (!abs.startsWith(ROOT + sep) && abs !== ROOT) return;
  if (copied.has(abs)) return;
  copied.add(abs);
  queue.push(abs);
}

for (const [k] of bare) {
  if (k === 'three') enqueue(join(THREE_ROOT, 'build', 'three.module.js'), indexHtml);
}

{
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = join(dir, e.name);
      if (e.isDirectory()) walk(p);
      else if (e.name.endsWith('.js')) enqueue(p, indexHtml);
    }
  };
  walk(join(ROOT, 'src'));
}

while (queue.length) {
  const file = queue.shift();
  if (file.endsWith('.js')) {
    const text = readFileSync(file, 'utf8');
    for (const m of text.matchAll(/(?:import|export)\s+(?:[^'"]*?\s+from\s+)?['"]([^'"]+)['"]/g)) {
      const spec = m[1];
      if (spec.includes('three/addons/')) {
        enqueue(join(THREE_ROOT, 'examples', 'jsm', spec.slice('three/addons/'.length)), file);
      } else if (spec.startsWith('.')) {
        enqueue(resolve(dirname(file), spec), file);
      }
    }
  }
  const rel = relative(ROOT, file);
  const dest = join(DIST, rel);
  mkdirSync(dirname(dest), { recursive: true });
  copyFileSync(file, dest);
  console.log('dist/' + rel.split(sep).join('/'));
}

copyFileSync(indexHtml, join(DIST, 'index.html'));
console.log('DONE: files=' + copied.size);
