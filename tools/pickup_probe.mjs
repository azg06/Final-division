// 复现探针：击杀 Boss → 拾取 Boss 掉落 → 观察渲染异常与画面冻结。
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9335;
const userDir = mkdtempSync(join(tmpdir(), 'echo-pickup-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, ['server.mjs'], { cwd: process.cwd(), stdio: 'ignore' });
const edge = spawn(EDGE, [
  '--headless=new', '--disable-extensions', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDir}`, '--window-size=1280,800', 'about:blank',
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

try {
  const target = await getTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((resolve, reject) => { ws.onopen = resolve; ws.onerror = reject; });
  let id = 0;
  const pending = new Map();
  const consoleErrors = [];
  const exceptions = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (msg.method === 'Runtime.exceptionThrown') {
      exceptions.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text);
    }
    if (msg.method === 'Runtime.consoleAPICalled' && ['error', 'warning'].includes(msg.params.type)) {
      consoleErrors.push(msg.params.type + ': ' + msg.params.args.map((a) => a.value || a.description || '').join(' ').slice(0, 300));
    }
    if (msg.method === 'Log.entryAdded' && msg.params.entry.level === 'error') {
      consoleErrors.push('log: ' + msg.params.entry.text.slice(0, 300));
    }
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const mid = ++id; pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true });
    if (r.result?.exceptionDetails) {
      exceptions.push('eval: ' + r.result.exceptionDetails.exception?.description);
      return undefined;
    }
    return r.result?.result?.value;
  };

  await send('Runtime.enable');
  await send('Log.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:8080/' });
  await sleep(3500);
  await evalJs(`document.getElementById('btn-start').click(); 'start'`);
  await sleep(2000);

  // 进入 M1 并推进至 Boss
  await evalJs(`__echo.player.pos.set(0,0,6); 'to-cc'`);
  await sleep(3800);
  await evalJs(`__echo.campaign.kills = Math.max(0,(__echo.campaign.activeMission?.target||10)-2); 'boss-phase'`);
  await sleep(1600);
  const boss = await evalJs(`(()=>{const b=__echo.enemies.enemies.find(e=>e.isBoss); return b?JSON.stringify({hp:b.hp,x:+b.pos.x.toFixed(1),z:+b.pos.z.toFixed(1)}):'no-boss'})()`);
  console.log('BOSS:', boss);

  // 击杀 Boss（走真实 applyHit 路径）
  await evalJs(`(()=>{const b=__echo.enemies.enemies.find(e=>e.isBoss); if(b){__echo.enemies.applyHit({enemy:b,distance:12,point:b.pos.clone().setY(1.5),normal:{x:0,y:1,z:0},headshot:true}, __echo.weapon.def);} return 'boss-dead'})()`);
  await sleep(800);
  const dropInfo = await evalJs(`JSON.stringify(__echo.loot.drops.map(d=>({x:+d.group.position.x.toFixed(1),y:+d.group.position.y.toFixed(2),z:+d.group.position.z.toFixed(1)})))`);
  console.log('DROPS:', dropInfo);

  // 记录渲染计数，然后传送到掉落物上触发拾取
  const callsBefore = await evalJs(`__echo.renderer.info.render.calls`);
  const drop = JSON.parse(await evalJs(`JSON.stringify(__echo.loot.drops[0]?.group.position||null)`));
  if (drop) {
    await evalJs(`__echo.player.pos.set(${drop.x},0,${drop.z}); 'pickup'`);
  }
  await sleep(1500);
  const after = await evalJs(`JSON.stringify({callsBefore:${callsBefore},callsNow:__echo.renderer.info.render.calls,drops:__echo.loot.drops.length,inventory:__echo.loot.inventory.length,equipped:__echo.loot.equipped.primary.name,ctxLost:__echo.renderer.getContext().isContextLost()})`);
  console.log('AFTER PICKUP:', after);

  // 再等 1 秒观察渲染帧计数是否继续增长
  const f2 = await evalJs(`__echo.renderer.info.render.frame`);
  await sleep(1000);
  const f3 = await evalJs(`__echo.renderer.info.render.frame`);
  console.log('RENDER FRAME:', f2, '->', f3, f3 > f2 ? '(rendering continues)' : '(RENDER FROZEN)');

  console.log('EXCEPTIONS:', exceptions.length ? exceptions.slice(0, 5) : 'none');
  console.log('CONSOLE ERRORS:', consoleErrors.length ? consoleErrors.slice(0, 8) : 'none');
  ws.close();
} catch (e) {
  console.error('PICKUP PROBE ERROR:', e.message);
} finally {
  try { edge.kill(); } catch {}
  try { server.kill(); } catch {}
  await sleep(400);
  try { rmSync(userDir, { recursive: true, force: true }); } catch {}
}
