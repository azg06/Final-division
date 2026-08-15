// 性能探针：记录游戏运行中的帧间隔，定位卡顿与 Boss 死亡瞬间的异常。
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9334;
const userDir = mkdtempSync(join(tmpdir(), 'echo-perf-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const server = spawn(process.execPath, ['server.mjs'], { cwd: process.cwd(), stdio: 'ignore' });
const edge = spawn(EDGE, [
  '--headless=new', '--disable-extensions', '--no-first-run',
  `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDir}`,
  '--window-size=1280,800', 'about:blank',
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
  const errors = [];
  ws.onmessage = (ev) => {
    const msg = JSON.parse(ev.data);
    if (msg.id && pending.has(msg.id)) { pending.get(msg.id)(msg); pending.delete(msg.id); return; }
    if (msg.method === 'Runtime.exceptionThrown') errors.push(msg.params.exceptionDetails?.exception?.description || msg.params.exceptionDetails?.text);
  };
  const send = (method, params = {}) => new Promise((resolve) => {
    const mid = ++id; pending.set(mid, resolve);
    ws.send(JSON.stringify({ id: mid, method, params }));
  });
  const evalJs = async (expression) => {
    const r = await send('Runtime.evaluate', { expression, returnByValue: true });
    return r.result?.result?.value;
  };

  await send('Runtime.enable');
  await send('Page.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:8080/' });
  await sleep(3500);

  await evalJs(`document.getElementById('btn-start').click(); 'start'`);
  await sleep(2000);

  // 帧采样器（持续采样，记录最大尖峰）
  await evalJs(`window.__frames=[]; window.__t0=performance.now(); window.__lastT=window.__t0; window.__samp=function(t){const d=t-window.__lastT; window.__lastT=t; window.__frames.push({d:+d.toFixed(1),at:+((t-window.__t0)/1000).toFixed(2)}); requestAnimationFrame(window.__samp)}; requestAnimationFrame(window.__samp); 'sampling'`);

  // 传送至指挥中心触发 M0 完成
  await evalJs(`__echo.player.pos.set(0,0,6); 'teleport'`);
  await sleep(4000);
  const m1 = await evalJs(`JSON.stringify({mission:__echo.campaign.missionIndex,stage:__echo.campaign.stage,enemies:__echo.enemies.aliveCount})`);
  console.log('M1 STATE:', m1);

  // 采样战斗阶段
  await sleep(5000);
  const combatFrames = await evalJs(`JSON.stringify({n:window.__frames.length,avg:+((window.__frames.reduce((a,b)=>a+b.d,0)/window.__frames.length).toFixed(2)),max:+Math.max(...window.__frames.map(x=>x.d)).toFixed(1),over33:window.__frames.filter(x=>x.d>33).length,over100:window.__frames.filter(x=>x.d>100).length,top:window.__frames.slice().sort((a,b)=>b.d-a.d).slice(0,6)})`);
  console.log('COMBAT FRAMES:', combatFrames);

  // 推进至 Boss 出场（把击杀数设为 target-2，下一次补兵会刷 Boss）
  await evalJs(`__echo.campaign.kills = Math.max(0, (__echo.campaign.activeMission?.target||10) - 2); 'force-boss-phase'`);
  await sleep(1500);
  const bossInfo = await evalJs(`(()=>{const b=__echo.enemies.enemies.find(e=>e.isBoss); return b?JSON.stringify({hp:b.hp,name:b.faction?.name}):'no-boss'})()`);
  console.log('BOSS BEFORE KILL:', bossInfo);

  // 重置采样并模拟 Boss 被击毙（走 applyHit → _die → 掉落/结算回调）
  await evalJs(`window.__frames=[]; window.__t0=performance.now(); window.__lastT=window.__t0; 'reset'`);
  await evalJs(`(()=>{const b=__echo.enemies.enemies.find(e=>e.isBoss); if(b){__echo.enemies.applyHit({enemy:b,distance:15,point:b.pos.clone().setY(1.5),normal:{x:0,y:1,z:0},headshot:true}, __echo.weapon.def);} return 'boss-hit'})()`);
  await sleep(2500);
  const afterBoss = await evalJs(`JSON.stringify({stage:__echo.campaign.stage,mission:__echo.campaign.missionIndex,enemies:__echo.enemies.aliveCount,frames:window.__frames.length,max:+Math.max(...window.__frames.map(x=>x.d)).toFixed(1),over100:window.__frames.filter(x=>x.d>100).length,over250:window.__frames.filter(x=>x.d>250).length,top:window.__frames.slice().sort((a,b)=>b.d-a.d).slice(0,6)})`);
  console.log('AFTER BOSS:', afterBoss);

  // 触发任务完成（Boss 已死，补最后一杀 → 结算 + 掉落箱 + 新任务）
  await evalJs(`__echo.campaign.kills = __echo.campaign.activeMission.target - 1; 'one-left'`);
  await evalJs(`(()=>{const e=__echo.enemies.enemies.find(x=>x.alive); if(e){e.hp=1; __echo.enemies.applyHit({enemy:e,distance:10,point:e.pos.clone().setY(1.5),normal:{x:0,y:1,z:0},headshot:true}, __echo.weapon.def);} return 'mission-complete-hit'})()`);
  await sleep(2500);
  const afterComplete = await evalJs(`JSON.stringify({mission:__echo.campaign.missionIndex,stage:__echo.campaign.stage,enemies:__echo.enemies.aliveCount,frames:window.__frames.length,max:+Math.max(...window.__frames.map(x=>x.d)).toFixed(1),over100:window.__frames.filter(x=>x.d>100).length,over250:window.__frames.filter(x=>x.d>250).length,top:window.__frames.slice().sort((a,b)=>b.d-a.d).slice(0,8)})`);
  console.log('AFTER COMPLETE:', afterComplete);

  // ---- 连续切枪采样 ----
  await evalJs(`window.__frames=[]; window.__t0=performance.now(); window.__lastT=window.__t0; 'switch-reset'`);
  for (const slot of ['secondary', 'primary', 'secondary', 'primary']) {
    await evalJs(`__echo.weapon.switchTo('${slot}'); '${slot}'`);
    await sleep(220);
  }
  await sleep(600);
  const switchFrames = await evalJs(`JSON.stringify({frames:window.__frames.length,max:+Math.max(...window.__frames.map(x=>x.d)).toFixed(1),avg:+((window.__frames.reduce((a,b)=>a+b.d,0)/Math.max(1,window.__frames.length)).toFixed(2)),over33:window.__frames.filter(x=>x.d>33).length,top:window.__frames.slice().sort((a,b)=>b.d-a.d).slice(0,5)})`);
  console.log('SWITCH FRAMES:', switchFrames);
  console.log('EXCEPTIONS:', errors.length ? errors.slice(0, 3) : 'none');

  ws.close();
} catch (e) {
  console.error('PERF PROBE ERROR:', e.message);
} finally {
  try { edge.kill(); } catch {}
  try { server.kill(); } catch {}
  await sleep(400);
  try { rmSync(userDir, { recursive: true, force: true }); } catch {}
}
