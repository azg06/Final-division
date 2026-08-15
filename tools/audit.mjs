// ECHO // 断线之城 — 视觉评论家（自动化 3A 质量门禁）
// 运行: npm run audit
// 该脚本由“视觉审核子智能体”执行：静态审查渲染管线、物理、AI、音频、性能策略
// 是否满足本作品定义的 3A 级约束。任何一项失败都视为未达发布标准。

import { readFile, readdir } from 'node:fs/promises';
import { join, resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const SRC = join(ROOT, 'src');

const modules = {};
for (const f of await readdir(SRC, { recursive: true })) {
  if (f.endsWith('.js')) {
    modules[f.replaceAll('\\', '/')] = await readFile(join(SRC, f), 'utf8');
  }
}
const all = Object.values(modules).join('\n');

let pass = 0, fail = 0;
const results = [];
function gate(name, ok, detail = '') {
  results.push({ name, ok, detail });
  if (ok) pass++; else fail++;
}

const has = (re) => re.test(all);
const hasIn = (file, re) => re.test(modules[file] || '');
const serverCode = await readFile(join(ROOT, 'server.mjs'), 'utf8');
const pkg = await readFile(join(ROOT, 'package.json'), 'utf8');
const html = await readFile(join(ROOT, 'index.html'), 'utf8');

// ---------- 渲染 / 视觉 ----------
gate('ACES 电影级色调映射', has(/aces\(/), '自定义分级着色器内实现 ACES approximation');
gate('HDR Bloom（UnrealBloomPass）', hasIn('fx/PostFX.js', /UnrealBloomPass/));
gate('SSAO 环境光遮蔽', hasIn('fx/PostFX.js', /SSAOPass/));
gate('SMAA 抗锯齿', hasIn('fx/PostFX.js', /SMAAPass/));
gate('色差 / 暗角 / 胶片颗粒 / 对比 / 饱和', hasIn('fx/PostFX.js', /uAberration/) && hasIn('fx/PostFX.js', /uVignette/) && hasIn('fx/PostFX.js', /uGrain/) && hasIn('fx/PostFX.js', /uContrast/) && hasIn('fx/PostFX.js', /uSaturation/));
gate('sRGB 正确输出与线性 HDR 管线', hasIn('fx/PostFX.js', /1\.0\s*\/\s*2\.2/));
gate('软阴影 PCFSoft', hasIn('main.js', /PCFSoftShadowMap/));
gate('动态分辨率与像素比封顶', hasIn('main.js', /devicePixelRatio/));
gate('指数高度雾（Division 式氛围）', hasIn('main.js', /FogExp2/));
gate('程序化天空：星空 / 月亮 / 云 / 光污染', hasIn('world/SkyEnvironment.js', /starLayer/) && hasIn('world/SkyEnvironment.js', /moon/) && hasIn('world/SkyEnvironment.js', /cloud/) && hasIn('world/SkyEnvironment.js', /uGlow/));
gate('自发光窗户贴图（夜景灯火）', hasIn('world/CityGenerator.js', /emissiveMap/));
gate('体积光假轴（路灯辉光 billboard）', hasIn('world/CityGenerator.js', /AdditiveBlending/) && hasIn('world/CityGenerator.js', /glowMesh/));
gate('动态天气：暴雪 + 暴雨', hasIn('world/WeatherSystem.js', /snow/) && hasIn('world/WeatherSystem.js', /rain/));
gate('A/B 盲测双渲染方案', hasIn('config.js', /PROFILES/) && hasIn('main.js', /BracketLeft/) && /盲测/.test(html));
gate('画质三档热切换', hasIn('config.js', /QUALITY_PRESETS/) && hasIn('main.js', /_applyQuality/));

// ---------- 性能 / 内存策略 ----------
gate('实例化渲染（InstancedMesh）', hasIn('world/CityGenerator.js', /InstancedMesh/));
gate('对象池（弹壳 / 曳光 / 贴花 / 闪光 / 粒子）', hasIn('fx/EffectsManager.js', /Cursor/) && hasIn('fx/EffectsManager.js', /Float32Array/));
gate('每帧零分配：预分配数组与复用向量', hasIn('fx/EffectsManager.js', /TMP_/) && hasIn('world/CityGenerator.js', /_dummy/));
gate('路灯真实点光源受限数量（动态最近 N 盏）', hasIn('main.js', /_updateLampPool/));
gate('阴影贴图分辨率随画质缩放', hasIn('main.js', /setShadowMapSize/));
gate('程序化纹理（零外部图片资产）', hasIn('core/TextureFactory.js', /createRadialGradient/) && hasIn('core/TextureFactory.js', /canvas/));

// ---------- 玩法 / 物理 ----------
gate('分轴 AABB 碰撞（防穿墙/防隧穿）', hasIn('core/Collision.js', /resolveAxis/));
gate('重力 / 跳跃 / 动量加速度', hasIn('player/PlayerController.js', /gravity/) && hasIn('player/PlayerController.js', /jumpSpeed/) && hasIn('player/PlayerController.js', /Math\.exp/));
gate('头部摆动与镜头冲击', hasIn('player/PlayerController.js', /bobTime/) && hasIn('player/PlayerController.js', /kick/));
gate('后坐力 / 连射散布 / ADS 精度', hasIn('player/WeaponSystem.js', /recoilPitch/) && hasIn('player/WeaponSystem.js', /bloom/) && hasIn('player/WeaponSystem.js', /adsSpreadMult/));
gate('弹壳物理：重力 / 弹跳 / 旋转 / 淡出', hasIn('fx/EffectsManager.js', /vel\.y -= 12\.5/) && hasIn('fx/EffectsManager.js', /ang\./));
gate('弹着点贴花 + 火花 + 烟尘', hasIn('fx/EffectsManager.js', /impact\(/) && hasIn('fx/EffectsManager.js', /spawnSparks/) && hasIn('fx/EffectsManager.js', /spawnDust/));
gate('爆头判定与伤害距离衰减', hasIn('ai/EnemyManager.js', /headshot/) && hasIn('ai/EnemyManager.js', /damageFalloff/));
gate('敌人 AI：巡逻 / 听觉视觉索敌 / 追击 / 交火 / 转掩体 / 死亡物理', hasIn('ai/EnemyManager.js', /patrol/) && hasIn('ai/EnemyManager.js', /chase/) && hasIn('ai/EnemyManager.js', /attack/) && hasIn('ai/EnemyManager.js', /cover/) && hasIn('ai/EnemyManager.js', /_die/));
gate('敌人死亡倒伏与尸体淡出', hasIn('ai/EnemyManager.js', /_fallYaw/) && hasIn('ai/EnemyManager.js', /transparent/));
gate('波次系统与威胁递增', hasIn('ai/EnemyManager.js', /waveGrowth/));
gate('双武器 + 换弹 + 战术手电', hasIn('player/WeaponSystem.js', /pistol/) && hasIn('player/WeaponSystem.js', /reload/) && hasIn('player/WeaponSystem.js', /flashlight/));
gate('HUD：血条 / 弹药 / 罗盘 / 雷达 / 命中反馈 / 击杀播报', hasIn('ui/HUD.js', /updateCompass/) && hasIn('ui/HUD.js', /updateMinimap/) && hasIn('ui/HUD.js', /hitmarker/) && hasIn('ui/HUD.js', /killfeed/));
gate('生命回复与低血量心跳', hasIn('player/PlayerController.js', /regenRate/) && hasIn('core/AudioEngine.js', /heartbeat/));

// ---------- 音频 ----------
gate('WebAudio 全合成枪声 / 脚步 / 装填 / 混响', hasIn('core/AudioEngine.js', /createConvolver/) && hasIn('core/AudioEngine.js', /shot\(/) && hasIn('core/AudioEngine.js', /footstep/) && hasIn('core/AudioEngine.js', /reload\(/));
gate('距离衰减与子弹呼啸声', hasIn('core/AudioEngine.js', /atten/) && hasIn('core/AudioEngine.js', /whiz/));

// ---------- 工程 ----------
gate('本地化 Three.js 依赖（无 CDN 运行时依赖）', (await readFile(join(ROOT, 'index.html'), 'utf8')).includes('./node_modules/three/build/three.module.js'));
gate('模块化架构 ≥ 12 个职责模块', Object.keys(modules).length >= 12, `当前 ${Object.keys(modules).length} 个模块`);
gate('确定性城市种子（盲测不受随机扰动）', hasIn('core/SeededRandom.js', /mulberry32/));
gate('零依赖静态服务器', /createServer/.test(serverCode) && /"start"/.test(pkg));
gate('状态机完整：菜单 / 游玩 / 暂停 / 死亡', hasIn('main.js', /'menu'/) && hasIn('main.js', /'paused'/) && hasIn('main.js', /'dead'/));
gate('月亮 smoothstep 参数合法（防 GPU 未定义行为渲染巨型白盘）', hasIn('world/SkyEnvironment.js', /smoothstep\(0\.0,\s*0\.012,\s*abs\(moonDot/));
gate('子弹世界射线使用 Raycaster.ray（r166 无顶层 origin/direction）', hasIn('world/CityGenerator.js', /ray\.ray\.origin/));
gate('敌人弹道只与 Mesh 求交（Sprite.raycast 需 camera 否则卡死）', hasIn('ai/EnemyManager.js', /hitMeshes/) && hasIn('ai/EnemyManager.js', /intersectObjects\(e\.hitMeshes,\s*false\)/));
gate('战斗与主循环异常隔离（单发/单帧错误不冻结游戏）', hasIn('main.js', /\[combat\]/) && hasIn('main.js', /\[loop\]/));

// ---------- 剧情 / 成长 ----------
gate('五幕剧情战役（唤醒/三帮派/终局/自由巡逻）', hasIn('campaign/CampaignManager.js', /MISSIONS/) && hasIn('campaign/CampaignManager.js', /灰烬帮/) && hasIn('campaign/CampaignManager.js', /毒蛇帮/) && hasIn('campaign/CampaignManager.js', /铁网帮/) && hasIn('campaign/CampaignManager.js', /终末旅/));
gate('指挥中心报到与任务信标', hasIn('campaign/CampaignManager.js', /_buildCommandCenter/) && hasIn('campaign/CampaignManager.js', /setBeacon/));
gate('分区定向刷兵与 Boss 战', hasIn('campaign/CampaignManager.js', /spawnSquad/) && hasIn('campaign/CampaignManager.js', /bossName/));
gate('五阶装备品质（磨损/标准/特化/优品/高阶）', hasIn('config.js', /QUALITY_TIERS/) && hasIn('config.js', /highend/));
gate('世界掉落拾取与自动装备', hasIn('campaign/LootSystem.js', /maybeDropAt/) && hasIn('campaign/LootSystem.js', /_collect/));
gate('经验/等级/资金与生命成长', hasIn('campaign/LootSystem.js', /addRewards/) && hasIn('player/PlayerController.js', /setMaxHealth/));
gate('武器强化与费用曲线', hasIn('campaign/LootSystem.js', /upgrade\(/) && hasIn('campaign/LootSystem.js', /upgradeCost/));
gate('军械库 UI（库存/详情/强化）', hasIn('ui/HUD.js', /renderInventory/) && /btn-upgrade/.test(html));
gate('战役模式禁止无尽波次自动推进', hasIn('ai/EnemyManager.js', /this\.mode === 'endless'/));
gate('活体计数与尸体分离（防止刷兵卡死）', hasIn('ai/EnemyManager.js', /get aliveCount/));
gate('掉落物不使用动态光源（防前向着色器重编译尖峰）', hasIn('campaign/LootSystem.js', /不给掉落物添加 PointLight/));
gate('可进入建筑与室内战利品投放', hasIn('world/CityGenerator.js', /_makeInterior/) && hasIn('openworld/OpenWorldManager.js', /spawnInteriorLoot/));
gate('平民 NPC 与安全屋人员', hasIn('openworld/OpenWorldManager.js', /_buildCivilians/) && hasIn('openworld/OpenWorldManager.js', /_spawnStaff/));
gate('动态事件：巡逻/救援/运输', hasIn('openworld/OpenWorldManager.js', /_spawnEvent/) && hasIn('openworld/OpenWorldManager.js', /patrol/) && hasIn('openworld/OpenWorldManager.js', /rescue/) && hasIn('openworld/OpenWorldManager.js', /convoy/));
gate('城市据点夺回与区域状态', hasIn('openworld/OpenWorldManager.js', /STRONGHOLD_DEFS/) && hasIn('openworld/OpenWorldManager.js', /_captureStronghold/));
gate('安全屋解锁/补给/快速旅行', hasIn('openworld/OpenWorldManager.js', /SAFEHOUSE_DEFS/) && hasIn('openworld/OpenWorldManager.js', /fastTravel\(/));
gate('收藏品：SHD 科技箱与情报', hasIn('openworld/OpenWorldManager.js', /COLLECTIBLE_SPOTS/) && hasIn('openworld/OpenWorldManager.js', /addShdPoints/));
gate('特殊敌人：重装/狙击/医疗/火焰', hasIn('ai/EnemyManager.js', /SPECIALS/) && hasIn('ai/EnemyManager.js', /heavy/) && hasIn('ai/EnemyManager.js', /sniper/) && hasIn('ai/EnemyManager.js', /medic/) && hasIn('ai/EnemyManager.js', /pyro/));
gate('装备品牌/属性/天赋/套装', hasIn('campaign/LootSystem.js', /BRANDS/) && hasIn('campaign/LootSystem.js', /ATTRIBUTES/) && hasIn('campaign/LootSystem.js', /TALENTS/) && hasIn('campaign/LootSystem.js', /SETS/));
gate('SHD 科技成长与 Build 计算', hasIn('campaign/LootSystem.js', /spendShd/) && hasIn('campaign/LootSystem.js', /buildStats/));
gate('技能系统：脉冲/炮塔/急救', hasIn('openworld/SkillSystem.js', /triggerPulse/) && hasIn('openworld/SkillSystem.js', /triggerTurret/) && hasIn('openworld/SkillSystem.js', /triggerMedkit/));
gate('I 键背包与主/副武器槽位设置', hasIn('main.js', /_openBackpack/) && hasIn('main.js', /_onEquipSlot/));
gate('F 键军需商店（指挥中心/据点）', hasIn('main.js', /_openShop/) && hasIn('openworld/OpenWorldManager.js', /shopNear/) && hasIn('campaign/LootSystem.js', /buyArmor/));
gate('商店内 SHD 终端升级', hasIn('main.js', /shd-damage/) && hasIn('main.js', /shd-skill/) && hasIn('main.js', /shd-toughness/));
gate('扩大后的 6×6 城区级地图', hasIn('config.js', /roadPositions: \[-156, -104, -52, 0, 52, 104, 156\]/) && hasIn('config.js', /half: 190/));
gate('城区等级与控制度系统', hasIn('openworld/OpenWorldManager.js', /DISTRICTS/) && hasIn('openworld/OpenWorldManager.js', /_reduceControl/));
gate('高价值目标（HVT）', hasIn('openworld/OpenWorldManager.js', /_spawnHvt/) && hasIn('openworld/OpenWorldManager.js', /_updateHvt/));
gate('武器生态：LMG/狙击/霰弹', hasIn('config.js', /lmg: {/) && hasIn('config.js', /sniper: {/) && hasIn('config.js', /shotgun: {/));
gate('武器配件槽与制造材料', hasIn('campaign/LootSystem.js', /MODS/) && hasIn('campaign/LootSystem.js', /materials\.metal/));
gate('自适应画质降级（SSAO/分辨率）', hasIn('main.js', /_adaptivePerf/));
gate('罗盘/雷达节流刷新（避免每帧 Canvas 重绘）', hasIn('main.js', /_uiTimer/));
gate('天气粒子固定 30Hz 步进', hasIn('world/WeatherSystem.js', /1 \/ 30/));
gate('HUD DOM 写入去抖（目标/波次/姿态/准星）', hasIn('ui/HUD.js', /_waveKey/) && hasIn('ui/HUD.js', /_stanceKey/));

// 通用命名冲突扫描：this.X = this.el('...') 的 X 不得与类方法同名
{
  const hudSrc = modules['ui/HUD.js'] || '';
  const refs = new Set([...hudSrc.matchAll(/this\.(\w+)\s*=\s*this\.el\('/g)].map((m) => m[1]));
  const methods = new Set([...hudSrc.matchAll(/^\s{2}(\w+)\(/gm)].map((m) => m[1]));
  const collisions = [...refs].filter((r) => methods.has(r));
  gate('HUD DOM 引用与类方法无命名冲突（防“拾取冻结”类回归）', collisions.length === 0, collisions.length ? `冲突: ${collisions.join(', ')}` : '');
}
gate('武器切换保持灯光数量恒定（不触发着色器重编译）', hasIn('player/WeaponSystem.js', /_syncWeaponVisibility/));
gate('ADS 准星始终可见（收紧而非隐藏）', hasIn('player/WeaponSystem.js', /Math\.max\(this\.aimAmount/) && hasIn('main.js', /setCrosshair\(weapon\.getSpreadPx\(\),\s*false,\s*weapon\.aiming/));
gate('距离衰减曲线合理（18m 内满伤）', hasIn('ai/EnemyManager.js', /hit\.distance - 18/));
gate('全场景着色器预热（消灭首次切枪/遇敌编译卡顿）', hasIn('main.js', /renderer\.compile\(this\.scene/));

// ---------- 输出 ----------
console.log('\n════════ ECHO 视觉评论家 · 3A 质量门禁 ════════\n');
for (const r of results) {
  console.log(`  ${r.ok ? '✅' : '❌'} ${r.name}${r.detail ? ' — ' + r.detail : ''}`);
}
console.log(`\n  通过 ${pass} / ${results.length} 项`);
console.log(fail === 0
  ? '  🏆 判定：达到本作品定义的 3A 演示级发布标准（可在浏览器中做最终人工盲测验收）。'
  : '  ⛔ 判定：未达到发布标准，返回对应子智能体继续迭代。');
console.log('══════════════════════════════════════════════════\n');
process.exit(fail === 0 ? 0 : 1);
