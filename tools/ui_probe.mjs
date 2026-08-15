// UI 专项探针：验证地图、技能、敌人情报、装备终端与所有 HUD 元素。
import { spawn } from 'node:child_process';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

const EDGE = process.env.EDGE || 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const PORT = 9336;
const userDir = mkdtempSync(join(tmpdir(), 'echo-ui-'));
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const server = spawn(process.execPath, ['server.mjs'], { cwd: process.cwd(), stdio: 'ignore' });
const edge = spawn(EDGE, ['--headless=new', '--disable-extensions', '--no-first-run', `--remote-debugging-port=${PORT}`, `--user-data-dir=${userDir}`, '--window-size=1280,800', 'about:blank'], { stdio: 'ignore' });

async function getTarget() {
  for (let i = 0; i < 40; i++) {
    try {
      const list = await fetch(`http://127.0.0.1:${PORT}/json/list`).then((r) => r.json());
      const page = list.find((t) => t.type === 'page');
      if (page) return page;
    } catch {}
    await sleep(250);
  }
  throw new Error('no target');
}

try {
  const target = await getTarget();
  const ws = new WebSocket(target.webSocketDebuggerUrl);
  await new Promise((res, rej) => { ws.onopen = res; ws.onerror = rej; });
  let id = 0;
  const pending = new Map();
  const errors = [];
  ws.onmessage = (ev) => {
    const m = JSON.parse(ev.data);
    if (m.id && pending.has(m.id)) { pending.get(m.id)(m); pending.delete(m.id); return; }
    if (m.method === 'Runtime.exceptionThrown') errors.push(m.params.exceptionDetails?.exception?.description || m.params.exceptionDetails?.text);
  };
  const send = (method, params = {}) => new Promise((res) => { const i = ++id; pending.set(i, res); ws.send(JSON.stringify({ id: i, method, params })); });
  const evalJs = async (e) => {
    const r = await send('Runtime.evaluate', { expression: e, returnByValue: true });
    if (r.result?.exceptionDetails) { errors.push('eval: ' + r.result.exceptionDetails.exception?.description); return undefined; }
    return r.result?.result?.value;
  };

  await send('Runtime.enable');
  await send('Page.navigate', { url: 'http://127.0.0.1:8080/' });
  await sleep(3500);
  await evalJs(`document.getElementById('btn-start').click(); 'start'`);
  await sleep(1800);

  const ids = ['vitals', 'hp-bar', 'armor-bar', 'task-tracker', 'compass', 'ammo-panel', 'skills', 'minimap', 'crosshair', 'enemy-card', 'interact-prompt', 'map-screen', 'inv-list', 'inv-compare', 'btn-salvage'];
  const dom = await evalJs(`JSON.stringify({missing:${JSON.stringify(ids)}.filter(i=>!document.getElementById(i)),mapHidden:document.getElementById('map-screen').classList.contains('hidden'),hudHidden:document.getElementById('hud').classList.contains('hidden')})`);
  console.log('DOM:', dom);
  const bars = await evalJs(`JSON.stringify({hpSegs:__echo.hud.hpSegs.length,hpOn:__echo.hud.hpSegs.filter(s=>s.classList.contains('on')).length,armorSegs:__echo.hud.armorSegs.length,armorOn:__echo.hud.armorSegs.filter(s=>s.classList.contains('on')).length})`);
  console.log('SEG BARS:', bars);

  // 战术脉冲
  await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyQ'})); 'q'`);
  await sleep(300);
  const pulse = await evalJs(`JSON.stringify({cd:+__echo._pulseCd.toFixed(1),marked:__echo.enemies.enemies.filter(e=>e.markedUntil>__echo.time).length})`);
  console.log('PULSE:', pulse);

  // I 键打开背包并在背包内设置装备槽位
  await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyI'})); document.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyI'})); 'i-down'`);
  await sleep(400);
  const bagOpen = await evalJs(`JSON.stringify({state:__echo.state,pauseHidden:document.getElementById('pause-screen').classList.contains('hidden')})`);
  console.log('I BACKPACK:', bagOpen);
  await evalJs(`(()=>{const w=__echo.loot.generateWeapon('smg','superior'); __echo.loot.inventory.push(w); __echo._selectedWeaponUid=w.uid; __echo.hud._onEquipSlot?.('primary'); return w.uid})()`);
  await sleep(300);
  const slotCheck = await evalJs(`JSON.stringify({primary:__echo.loot.equipped.primary.name,primaryArchetype:__echo.loot.equipped.primary.archetype})`);
  console.log('I EQUIP PRIMARY:', slotCheck);
  await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyI'})); document.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyI'})); 'i-close'`);
  await sleep(400);
  const bagClose = await evalJs(`JSON.stringify({state:__echo.state,pauseHidden:document.getElementById('pause-screen').classList.contains('hidden')})`);
  console.log('I BACKPACK CLOSE:', bagClose);

  // 地图开关（模拟真实按键，keydown/keyup 成对）
  await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyM'})); document.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyM'})); 'm-down'`);
  await sleep(400);
  const mapState = await evalJs(`JSON.stringify({state:__echo.state,mapHidden:document.getElementById('map-screen').classList.contains('hidden'),pan:__echo.hud.mapView})`);
  console.log('MAP OPEN:', mapState);
  await evalJs(`__echo.hud.mapView.panX=0; __echo.hud.mapView.panZ=0; 'reset-pan'`);
  await evalJs(`(()=>{const c=document.getElementById('map-canvas'); const r=c.getBoundingClientRect(); c.dispatchEvent(new PointerEvent('pointerdown',{clientX:r.left+200,clientY:r.top+200,pointerId:1,bubbles:true})); c.dispatchEvent(new PointerEvent('pointermove',{clientX:r.left+260,clientY:r.top+230,pointerId:1,bubbles:true})); c.dispatchEvent(new PointerEvent('pointerup',{clientX:r.left+260,clientY:r.top+230,pointerId:1,bubbles:true})); return 'drag'})()`);
  await sleep(200);
  const drag = await evalJs(`JSON.stringify({panX:+__echo.hud.mapView.panX.toFixed(1),panZ:+__echo.hud.mapView.panZ.toFixed(1)})`);
  console.log('MAP DRAG:', drag);
  await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyM'})); document.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyM'})); 'm-close'`);
  await sleep(500);
  const mapClose = await evalJs(`JSON.stringify({state:__echo.state,mapHidden:document.getElementById('map-screen').classList.contains('hidden')})`);
  console.log('MAP CLOSE:', mapClose);

  // 敌人情报卡
  await evalJs(`__echo._updateTargetCard(); 'target'`);
  await sleep(200);
  const card = await evalJs(`JSON.stringify({card:document.getElementById('enemy-card').classList.contains('show')})`);
  console.log('ENEMY CARD:', card);

  // 装备拆解
  await evalJs(`(()=>{const w=__echo.loot.generateWeapon('smg','specialized'); __echo.loot.inventory.push(w); __echo._selectedWeaponUid=w.uid; __echo._updateInvDetail(); return w.uid})()`);
  const beforeSalvage = await evalJs(`JSON.stringify({credits:__echo.loot.credits,count:__echo.loot.inventory.length,detail:document.getElementById('inv-detail').textContent.slice(0,60),compare:document.getElementById('inv-compare').textContent.length})`);
  console.log('TERMINAL BEFORE:', beforeSalvage);
  await evalJs(`__echo._salvageSelected(); 'salvage'`);
  const afterSalvage = await evalJs(`JSON.stringify({credits:__echo.loot.credits,count:__echo.loot.inventory.length,result:document.getElementById('upgrade-result').textContent})`);
  console.log('TERMINAL AFTER:', afterSalvage);

  // ---- 开放世界专项 ----
  await evalJs(`__echo.campaign.startMission(1); 'to-m1'`);
  const ow = await evalJs(`JSON.stringify({civilians:__echo.openWorld.civilians.length,strongholds:__echo.openWorld.strongholds.length,collectibles:__echo.openWorld.collectibles.length,safehouses:__echo.openWorld.safehouses.filter(s=>s.unlocked).length,interiorDrops:__echo.loot.drops.length,interiorRooms:__echo.city.interiorCount||0,interiorSpots:(__echo.city.interiorLootSpots||[]).length})`);
  console.log('OPEN WORLD:', ow);

  await evalJs(`__echo.openWorld._spawnEvent(); 'spawn-event'`);
  await sleep(400);
  const ev = await evalJs(`JSON.stringify({events:__echo.openWorld.events.length,tagged:__echo.enemies.enemies.filter(e=>e.eventId).length})`);
  console.log('EVENT:', ev);

  await evalJs(`__echo.player.pos.set(26,0,-78); 'to-police'`);
  await sleep(1300);
  const sh = await evalJs(`JSON.stringify({active:__echo.openWorld.strongholds.find(s=>s.id==='police').active,enemies:__echo.enemies.enemies.filter(e=>String(e.eventId).startsWith('sh:')).length})`);
  console.log('STRONGHOLD:', sh);
  await evalJs(`__echo.enemies.enemies.filter(e=>String(e.eventId).startsWith('sh:')).forEach(e=>{if(e.alive)e.takeDamage(99999,false,e.pos.clone(),{x:0,y:1,z:0})}); 'clear-sh'`);
  await sleep(700);
  const sh2 = await evalJs(`JSON.stringify({captured:__echo.openWorld.strongholds.find(s=>s.id==='police').captured,safe:__echo.openWorld.safehouses.find(s=>s.id==='police_sh').unlocked,shd:__echo.loot.shdPoints})`);
  console.log('STRONGHOLD AFTER:', sh2);

  // 世界控制度 + HVT
  await evalJs(`__echo.openWorld._reduceControl('commercial', 22); 'control-down'`);
  const ctrl = await evalJs(`JSON.stringify({commercial:__echo.openWorld.districts.find(d=>d.id==='commercial').control})`);
  console.log('CONTROL:', ctrl);
  await evalJs(`__echo.openWorld._spawnHvt(); 'hvt'`);
  await sleep(500);
  await evalJs(`__echo.enemies.enemies.filter(e=>String(e.eventId).startsWith('hvt:')).forEach(e=>{if(e.alive)e.takeDamage(99999,false,e.pos.clone(),{x:0,y:1,z:0})}); 'kill-hvt'`);
  await sleep(500);
  const hvt = await evalJs(`JSON.stringify({active:__echo.openWorld.hvt.active,shd:__echo.loot.shdPoints})`);
  console.log('HVT:', hvt);

  const skills = await evalJs(`JSON.stringify({med:__echo.skills.triggerMedkit(),turret:__echo.skills.triggerTurret(),turretActive:!!__echo.skills.turret?.active})`);
  console.log('SKILLS:', skills);

  await evalJs(`__echo.player.pos.set(40,0,40); __echo.openWorld.fastTravel('command'); 'ft'`);
  const ft = await evalJs(`JSON.stringify({x:+__echo.player.pos.x.toFixed(1),z:+__echo.player.pos.z.toFixed(1)})`);
  console.log('FAST TRAVEL:', ft);

  // F 键在指挥中心打开军需商店并购买
  await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyF'})); document.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyF'})); 'f-shop'`);
  await sleep(400);
  const shopOpen = await evalJs(`JSON.stringify({state:__echo.state,shopHidden:document.getElementById('shop-screen').classList.contains('hidden'),credits:__echo.loot.credits})`);
  console.log('F SHOP OPEN:', shopOpen);
  await evalJs(`__echo._buyShopItem('ammo'); 'buy-ammo'`);
  const shopBuy = await evalJs(`JSON.stringify({credits:__echo.loot.credits,result:document.getElementById('shop-result').textContent})`);
  console.log('F SHOP BUY:', shopBuy);
  await evalJs(`__echo.loot.shdPoints=1; __echo._buyShopItem('shd-damage'); 'buy-shd'`);
  const shdBuy = await evalJs(`JSON.stringify({points:__echo.loot.shdPoints,damage:__echo.loot.shd.damage,result:document.getElementById('shop-result').textContent})`);
  console.log('F SHOP SHD:', shdBuy);
  await evalJs(`document.dispatchEvent(new KeyboardEvent('keydown',{code:'KeyF'})); document.dispatchEvent(new KeyboardEvent('keyup',{code:'KeyF'})); 'f-close'`);
  await sleep(400);
  const shopClose = await evalJs(`JSON.stringify({state:__echo.state,shopHidden:document.getElementById('shop-screen').classList.contains('hidden')})`);
  console.log('F SHOP CLOSE:', shopClose);

  await evalJs(`__echo.loot.shdPoints=2; __echo.loot.spendShd('damage'); __echo.loot.spendShd('skill'); 'shd'`);
  const shd = await evalJs(`JSON.stringify({pts:__echo.loot.shdPoints,shd:__echo.loot.shd,stats:__echo.loot.buildStats()})`);
  console.log('SHD:', shd);

  // 布局审计：关键面板必须可见、尺寸合理且不超出视口
  const layout = await evalJs(`JSON.stringify(['vitals','task-tracker','compass-wrap','threat','ammo-panel','skills','minimap-wrap'].map(id=>{const r=document.getElementById(id).getBoundingClientRect(); return {id,w:+r.width.toFixed(0),h:+r.height.toFixed(0),x:+r.x.toFixed(0),y:+r.y.toFixed(0),out:r.right>innerWidth||r.bottom>innerHeight||r.width<10||r.height<10};}))`);
  console.log('LAYOUT:', layout);

  console.log('ERRORS:', errors.length ? errors : 'none');
  ws.close();
} catch (e) {
  console.error('UI PROBE ERROR:', e.message);
} finally {
  try { edge.kill(); } catch {}
  try { server.kill(); } catch {}
  await sleep(400);
  try { rmSync(userDir, { recursive: true, force: true }); } catch {}
}
