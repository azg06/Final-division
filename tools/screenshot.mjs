// ECHO // 断线之城 — 用 Edge Headless + CDP 从真实游戏画面截取封面与截图（写入 dist/）
// 用法: node tools/screenshot.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';

const ROOT = resolve(import.meta.dirname, '..');
const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9334;
const userDir = mkdtempSync(join(tmpdir(), 'echo-shot-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, ['server.mjs'], { cwd: ROOT, stdio: 'ignore' });
const edge = spawn(EDGE, [
  '--headless=new', '--disable-extensions', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDir}`,
  '--window-size=1600,900', 'about:blank',
], { stdio: 'ignore' });

async function getTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error('CDP target not found');
}

const shots = [];
async function shoot(ws, send, name) {
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot.result?.data) {
    const file = join(ROOT, 'dist', name);
    writeFileSync(file, Buffer.from(shot.result.data, 'base64'));
    shots.push(name);
  }
}

try {
  const target = await getTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve2, reject) => { ws.onopen = resolve2; ws.onerror = reject; });

  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); }
  };
  const send = (method, params = {}) => new Promise((resolve2) => {
    const mid = ++id;
    pending.set(mid, resolve2);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

  await send('Page.enable');
  await send('Runtime.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:8080/' });
  await sleep(4500);

  const state1 = await send('Runtime.evaluate', {
    expression: `JSON.stringify({canvas:!!document.querySelector('#game-root canvas'),start:document.getElementById('start-screen').classList.contains('hidden')})`,
    returnByValue: true,
  });
  console.log('START SCREEN:', state1.result?.result?.value);
  await shoot(ws, send, 'cover.png');

  await send('Runtime.evaluate', { expression: `document.getElementById('btn-start').click(); 'clicked'`, returnByValue: true });
  await sleep(3500);
  await shoot(ws, send, 'shot-1.png');

  await send('Runtime.evaluate', {
    expression: `__echo.player.pos.set(14,0,14); __echo.camera.rotation.y += 1.1; 'move'`,
    returnByValue: true,
  });
  await sleep(1500);
  await shoot(ws, send, 'shot-2.png');

  await send('Runtime.evaluate', {
    expression: `__echo.player.pos.set(-18,0,22); __echo.camera.rotation.y += 2.0; 'move2'`,
    returnByValue: true,
  });
  await sleep(1500);
  await shoot(ws, send, 'shot-3.png');

  ws.close();
} catch (e) {
  console.error('SHOT ERROR:', e.message);
} finally {
  try { edge.kill(); } catch {}
  try { server.kill(); } catch {}
  await sleep(400);
  try { rmSync(userDir, { recursive: true, force: true }); } catch {}
}
console.log('SHOTS:', shots.length ? shots.join(', ') : 'none');
