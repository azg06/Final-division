// 浏览器探针：用 Edge Headless + CDP 复现“点击开始”，抓取 JS 异常与控制台错误。
// 用法: node tools/browser_probe.mjs
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9333;
const userDir = mkdtempSync(join(tmpdir(), 'echo-edge-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, ['server.mjs'], { cwd: process.cwd(), stdio: 'ignore' });
const edge = spawn(EDGE, [
  '--headless=new', '--disable-extensions', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDir}`,
  '--window-size=1280,800', 'about:blank',
], { stdio: 'ignore' });

const logs = [];
const exceptions = [];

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

try {
  const target = await getTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });

  let id = 0;
  const pending = new Map();
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params.exceptionDetails?.text + ' :: ' + (msg.params.exceptionDetails?.exception?.description || ''));
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      logs.push(msg.params.entry.text);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
      logs.push(msg.params.type + ': ' + msg.params.args?.map((a) => a.value || a.description).join(' '));
    }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const mid = ++id;
    pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:8080/' });
  await sleep(3500);

  const before = await send('Runtime.evaluate', {
    expression: `JSON.stringify({title:document.title,startHidden:document.getElementById('start-screen').classList.contains('hidden'),hudHidden:document.getElementById('hud').classList.contains('hidden'),canvas:!!document.querySelector('#game-root canvas')})`,
    returnByValue: true,
  });
  console.log('BEFORE CLICK:', before.result?.result?.value);

  await send('Runtime.evaluate', { expression: `document.getElementById('btn-start').click(); 'clicked'`, returnByValue: true });
  await sleep(2500);

  const after = await send('Runtime.evaluate', {
    expression: `JSON.stringify({state:__echo.state,mission:__echo.campaign.missionIndex,stage:__echo.campaign.stage,enemies:__echo.enemies.aliveCount,objective:__echo.campaign.objectivePos?{x:+__echo.campaign.objectivePos.x.toFixed(1),z:+__echo.campaign.objectivePos.z.toFixed(1)}:null,loot:__echo.loot.level,equipped:__echo.loot.equipped.primary.name,hp:__echo.player.hp})`,
    returnByValue: true,
  });
  console.log('AFTER CLICK:', after.result?.result?.value);
  console.log('AFTER CLICK RAW:', JSON.stringify(after).slice(0, 400));

  // ---- 屏幕中心射线：定位中央亮区对象 ----
  const centerProbe = await send('Runtime.evaluate', {
    expression: `(()=>{const r=new __THREE.Raycaster(); r.setFromCamera(new __THREE.Vector2(0,0), __echo.camera); const hits=r.intersectObjects(__echo.scene.children,true).filter(h=>h.object.type!=='Sprite').slice(0,4); return JSON.stringify(hits.map(h=>({type:h.object.type,name:h.object.name||h.object.parent?.name||'',dist:+h.distance.toFixed(1),point:[h.point.x.toFixed(1),h.point.y.toFixed(1),h.point.z.toFixed(1)],mat:h.object.material?.type})))})()`,
    returnByValue: true,
  });
  console.log('CENTER RAY:', centerProbe.result?.result?.value);
  const domProbe = await send('Runtime.evaluate', {
    expression: `JSON.stringify([[625,150],[625,200],[625,250],[625,352],[500,200],[750,200]].map(p=>({p,el:(document.elementFromPoint(p[0],p[1])||{}).id||document.elementFromPoint(p[0],p[1])?.tagName||'canvas?'})))`,
    returnByValue: true,
  });
  console.log('DOM AT PIXELS:', domProbe.result?.result?.value);

  // ---- 定位中央亮区：关闭后期层对比 ----
  for (const [label, expr] of [
    ['post_off', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; 'off'`],
    ['no_glow', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; __echo.city.glowMesh.visible=false; 'no_glow'`],
    ['no_weather', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; __echo.weather.system.visible=false; 'no_weather'`],
    ['no_glow_weather', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; __echo.city.glowMesh.visible=false; __echo.weather.system.visible=false; 'none'`],
    ['no_sky', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; __echo.sky.sky.visible=false; 'no_sky'`],
    ['no_city', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; __echo.city.group.visible=false; 'no_city'`],
    ['no_sky_city', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; __echo.sky.sky.visible=false; __echo.city.group.visible=false; 'no_sky_city'`],
    ['sky_black', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; __echo.sky.uniforms.uTop.value.setRGB(0,0,0); __echo.sky.uniforms.uMid.value.setRGB(0,0,0); __echo.sky.uniforms.uHorizon.value.setRGB(0,0,0); __echo.sky.uniforms.uGlow.value.setRGB(0,0,0); __echo.sky.uniforms.uMoonColor.value.setRGB(0,0,0); 'sky_black'`],
    ['u_glow_off', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; __echo.sky.uniforms.uGlow.value.setRGB(0,0,0); 'glow_off'`],
    ['u_base_off', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; __echo.sky.uniforms.uTop.value.setRGB(0,0,0); __echo.sky.uniforms.uMid.value.setRGB(0,0,0); __echo.sky.uniforms.uHorizon.value.setRGB(0,0,0); 'base_off'`],
    ['u_moon_off', `__echo.postfx.ssao.enabled=false; __echo.postfx.bloom.enabled=false; __echo.postfx.grade.enabled=false; __echo.sky.uniforms.uMoonColor.value.setRGB(0,0,0); 'moon_off'`],
  ]) {
    await send('Runtime.evaluate', { expression: `__echo.sky.sky.visible=true; __echo.city.group.visible=true; __echo.weather.system.visible=true; __echo.city.glowMesh.visible=true; __echo.sky.uniforms.uTop.value.setHex(0x040910); __echo.sky.uniforms.uMid.value.setHex(0x0d1a2b); __echo.sky.uniforms.uHorizon.value.setHex(0x2a3a4e); __echo.sky.uniforms.uGlow.value.setHex(0x4a3620); __echo.sky.uniforms.uMoonColor.value.setHex(0xbdd2ee); 'reset'`, returnByValue: true });
    await send('Runtime.evaluate', { expression: expr, returnByValue: true });
    await sleep(400);
    const shot = await send('Page.captureScreenshot', { format: 'png' });
    if (shot.result?.data) {
      const { writeFileSync } = await import('node:fs');
      writeFileSync(`probe_${label}.png`, Buffer.from(shot.result.data, 'base64'));
    }
  }
  await send('Runtime.evaluate', { expression: `__echo.postfx.ssao.enabled=true; __echo.postfx.bloom.enabled=true; __echo.postfx.grade.enabled=true; __echo.city.glowMesh.visible=true; __echo.weather.system.visible=true; __echo.sky.sky.visible=true; __echo.city.group.visible=true; __echo.sky.uniforms.uTop.value.setHex(0x040910); __echo.sky.uniforms.uMid.value.setHex(0x0d1a2b); __echo.sky.uniforms.uHorizon.value.setHex(0x2a3a4e); __echo.sky.uniforms.uGlow.value.setHex(0x4a3620); __echo.sky.uniforms.uMoonColor.value.setHex(0xbdd2ee); 'restore'`, returnByValue: true });

  // ---- 按住开火测试 ----
  const baseShot = await send('Page.captureScreenshot', { format: 'png' });
  if (baseShot.result?.data) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync('fire_base.png', Buffer.from(baseShot.result.data, 'base64'));
  }
  await send('Runtime.evaluate', { expression: `document.dispatchEvent(new MouseEvent('mousedown',{button:0,bubbles:true})); 'fire down'`, returnByValue: true });
  await sleep(250);
  const muzzleShot = await send('Page.captureScreenshot', { format: 'png' });
  if (muzzleShot.result?.data) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync('fire_muzzle.png', Buffer.from(muzzleShot.result.data, 'base64'));
  }
  await sleep(2750);
  const shot = await send('Page.captureScreenshot', { format: 'png' });
  if (shot.result?.data) {
    const { writeFileSync } = await import('node:fs');
    writeFileSync('fire_test.png', Buffer.from(shot.result.data, 'base64'));
  }
  const duringFire = await send('Runtime.evaluate', {
    expression: `JSON.stringify({state:__echo.state,ammo:__echo.weapon.ammo[__echo.weapon.currentKey].mag,hp:__echo.player.hp,hostiles:__echo.enemies.aliveCount,stage:__echo.campaign.stage,kills:__echo.campaign.kills})`,
    returnByValue: true,
  });
  console.log('DURING FIRE:', duringFire.result?.result?.value);
  await send('Runtime.evaluate', { expression: `document.dispatchEvent(new MouseEvent('mouseup',{button:0,bubbles:true})); 'fire up'`, returnByValue: true });

  // ---- 剧情流程自动化：报到 → 逐幕清剿 ----
  await send('Runtime.evaluate', { expression: `__echo.player.pos.set(0,0,6); 'teleport to CC'`, returnByValue: true });
  await sleep(1200);
  const afterCC = await send('Runtime.evaluate', {
    expression: `JSON.stringify({mission:__echo.campaign.missionIndex,stage:__echo.campaign.stage,enemies:__echo.enemies.aliveCount})`,
    returnByValue: true,
  });
  console.log('AFTER CC:', afterCC.result?.result?.value);
  for (let i = 0; i < 40; i++) {
    await send('Runtime.evaluate', {
      expression: `__echo.enemies.enemies.forEach(e=>{if(e.alive)e.takeDamage(99999,false,e.pos.clone(),new __THREE.Vector3(0,1,0))}); __echo.enemies.aliveCount`,
      returnByValue: true,
    });
    await sleep(650);
    if (i % 4 === 3) {
      const s = await send('Runtime.evaluate', {
        expression: `JSON.stringify({i:${i},mission:__echo.campaign.missionIndex,stage:__echo.campaign.stage,kills:__echo.campaign.kills,target:__echo.campaign.activeMission?.target,pending:__echo.campaign.pendingNext.toFixed(1),time:__echo.campaign.time.toFixed(1)})`,
        returnByValue: true,
      });
      console.log('ITER', s.result?.result?.value);
    }
  }
  const campaignEnd = await send('Runtime.evaluate', {
    expression: `JSON.stringify({mission:__echo.campaign.missionIndex,stage:__echo.campaign.stage,enemies:__echo.enemies.aliveCount,mode:__echo.enemies.mode,wave:__echo.enemies.wave,lootLevel:__echo.loot.level,credits:__echo.loot.credits,drops:__echo.loot.drops.length,inventory:__echo.loot.inventory.length})`,
    returnByValue: true,
  });
  console.log('CAMPAIGN END:', campaignEnd.result?.result?.value);

  console.log('EXCEPTIONS:', exceptions.length ? exceptions : 'none');
  console.log('CONSOLE:', logs.length ? logs : 'none');

  ws.close();
} catch (e) {
  console.error('PROBE ERROR:', e.message);
} finally {
  try { edge.kill(); } catch {}
  try { server.kill(); } catch {}
  await sleep(400);
  try { rmSync(userDir, { recursive: true, force: true }); } catch {}
}
