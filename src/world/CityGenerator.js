// 程序化末世城市生成器。
// 性能策略：全部静态几何使用 InstancedMesh（同屏上百栋建筑仅 3 次 draw call）。
// 碰撞与射线查询使用轻量 AABB / InstancedMesh 精确相交。
import * as THREE from 'three';
import { WORLD, PALETTE } from '../config.js';
import { mulberry32, seededRange } from '../core/SeededRandom.js';
import { facadeTexture, roofTexture, asphaltTexture, glowTexture } from '../core/TextureFactory.js';

const R = WORLD.roadPositions;

export class CityGenerator {
  constructor(scene) {
    this.scene = scene;
    this.group = new THREE.Group();
    this.colliders = [];
    this.raycastMeshes = [];
    this.waypoints = [];
    this.coverSpots = [];
    this.lampPositions = [];
    this.buildingSideMaterials = [];
    this.raycaster = new THREE.Raycaster();
    this.glowMesh = null;
    this._dummy = new THREE.Object3D();

    const rand = mulberry32(20241007);
    this._buildGround();
    this._buildBuildings(rand);
    this._buildRoadMarkings(rand);
    this._buildProps(rand);
    this._buildStreetLife(rand);
    this._buildLamps(rand);
    this._buildTrees(rand);
    this._buildSnowPatches(rand);
    this._buildWaypointsAndCover();
    scene.add(this.group);
  }

  // ---------------- 地面 ----------------
  _buildGround() {
    const ground = new THREE.Mesh(
      new THREE.CircleGeometry(WORLD.groundRadius, 64),
      new THREE.MeshStandardMaterial({
        map: asphaltTexture(7),
        color: 0x9aa0a8,
        roughness: 0.82,
        metalness: 0.18,
      })
    );
    ground.rotation.x = -Math.PI / 2;
    ground.position.y = 0;
    ground.receiveShadow = true;
    ground.name = 'ground';
    this.group.add(ground);
    this.raycastMeshes.push(ground);

    const under = new THREE.Mesh(
      new THREE.CircleGeometry(WORLD.groundRadius + 40, 48),
      new THREE.MeshBasicMaterial({ color: 0x020408 })
    );
    under.rotation.x = -Math.PI / 2;
    under.position.y = -1.2;
    this.group.add(under);
  }

  // ---------------- 建筑 ----------------
  _buildBuildings(rand) {
    const geo = new THREE.BoxGeometry(1, 1, 1);
    const roofMat = new THREE.MeshStandardMaterial({ map: roofTexture(5), roughness: 0.95, metalness: 0.05, color: 0xb8bcc2 });
    const bottomMat = new THREE.MeshStandardMaterial({ color: 0x0a0d11, roughness: 1 });
    const variants = [facadeTexture(11, 0.26), facadeTexture(22, 0.18), facadeTexture(33, 0.32)];
    const buildingsByVariant = variants.map(() => []);
    this.buildingSideMaterials = variants.map((f) => new THREE.MeshStandardMaterial({
      map: f.map,
      emissive: PALETTE.windowWarm,
      emissiveMap: f.emissiveMap,
      emissiveIntensity: 1.0,
      roughness: 0.88,
      metalness: 0.12,
    }));

    const roofs = [];
    const blockCenters = [];
    for (let i = 0; i < R.length - 1; i++) {
      const cx = (R[i] + R[i + 1]) / 2;
      for (let j = 0; j < R.length - 1; j++) {
        blockCenters.push([cx, (R[j] + R[j + 1]) / 2]);
      }
    }
    const blockSpan = WORLD.roadSpacing - WORLD.roadWidth; // 36
    const margin = 1.6;
    const lot = (blockSpan - margin * 2) / 2;

    for (const [bcx, bcz] of blockCenters) {
      for (let sx = 0; sx < 2; sx++) {
        for (let sz = 0; sz < 2; sz++) {
          const lotCX = bcx - blockSpan / 2 + margin + lot / 2 + sx * lot;
          const lotCZ = bcz - blockSpan / 2 + margin + lot / 2 + sz * lot;
          const roll = rand();
          if (roll < 0.14) {
            // 部分空地块变成可进入的室内空间，其余做公园
            if ((this.interiorCount || 0) < 8 && rand() < 0.5) this._makeInterior(lotCX, lotCZ, lot, rand);
            else this._makePark(lotCX, lotCZ, lot, rand);
            continue;
          }

          const ruin = roll > 0.86;
          const w = seededRange(rand, lot * 0.62, lot * 0.94);
          const d = seededRange(rand, lot * 0.62, lot * 0.94);
          const ox = seededRange(rand, -lot * 0.5 + w * 0.5, lot * 0.5 - w * 0.5);
          const oz = seededRange(rand, -lot * 0.5 + d * 0.5, lot * 0.5 - d * 0.5);
          const cx = lotCX + ox;
          const cz = lotCZ + oz;

          let h;
          if (ruin) {
            h = seededRange(rand, 2.4, 7.0);
          } else {
            const dist = Math.hypot(cx, cz) / 150;
            h = 9 + (1 - Math.min(dist, 1)) * seededRange(rand, 12, 46) + rand() * 12;
          }

          const variant = Math.floor(rand() * variants.length);
          const color = new THREE.Color().setHSL(0.58 + rand() * 0.08, 0.1, 0.22 + rand() * 0.16);
          buildingsByVariant[variant].push({ cx, cz, w, d, h, color, ruin });

          this.colliders.push({ minX: cx - w / 2, maxX: cx + w / 2, minZ: cz - d / 2, maxZ: cz + d / 2, height: h });

          // 屋顶设备（天线 / 空调外机）
          if (!ruin && h > 14) {
            const n = 1 + Math.floor(rand() * 4);
            for (let k = 0; k < n; k++) {
              roofs.push({
                x: cx + seededRange(rand, -w * 0.3, w * 0.3),
                z: cz + seededRange(rand, -d * 0.3, d * 0.3),
                h,
                s: seededRange(rand, 0.7, 2.4),
                kind: rand() > 0.55 ? 'antenna' : 'ac',
              });
            }
          }
          if (!ruin && h > 26 && rand() > 0.4) {
            roofs.push({ x: cx, z: cz, h, s: 0.5, kind: 'beacon' });
          }
        }
      }
    }

    this.buildingMeshes = [];
    for (let v = 0; v < variants.length; v++) {
      const list = buildingsByVariant[v];
      if (!list.length) continue;
      const mesh = new THREE.InstancedMesh(geo, [
        this.buildingSideMaterials[v], this.buildingSideMaterials[v],
        roofMat, bottomMat,
        this.buildingSideMaterials[v], this.buildingSideMaterials[v],
      ], list.length);
      list.forEach((b, i) => {
        this._dummy.position.set(b.cx, b.h / 2, b.cz);
        this._dummy.scale.set(b.w, b.h, b.d);
        this._dummy.rotation.set(0, 0, 0);
        this._dummy.updateMatrix();
        mesh.setMatrixAt(i, this._dummy.matrix);
        mesh.setColorAt(i, b.color);
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      mesh.instanceMatrix.needsUpdate = true;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.group.add(mesh);
      this.buildingMeshes.push(mesh);
      this.raycastMeshes.push(mesh);
    }

    // 屋顶设备（含红光航空信标）
    if (roofs.length) {
      const acGeo = new THREE.BoxGeometry(1, 1, 1);
      const acMat = new THREE.MeshStandardMaterial({ color: 0x242a30, roughness: 0.9 });
      const beaconGeo = new THREE.SphereGeometry(0.22, 8, 8);
      const beaconMat = new THREE.MeshBasicMaterial({ color: 0xff2a1a });
      const beaconMesh = new THREE.InstancedMesh(beaconGeo, beaconMat, roofs.filter((r) => r.kind === 'beacon').length);
      const acMesh = new THREE.InstancedMesh(acGeo, acMat, roofs.filter((r) => r.kind !== 'beacon').length);
      let ai = 0, bi = 0;
      for (const r of roofs) {
        if (r.kind === 'beacon') {
          this._dummy.position.set(r.x, r.h + 0.55, r.z);
          this._dummy.scale.setScalar(1);
          this._dummy.updateMatrix();
          beaconMesh.setMatrixAt(bi++, this._dummy.matrix);
        } else {
          this._dummy.position.set(r.x, r.h + (r.kind === 'antenna' ? r.s * 0.4 : 0.3), r.z);
          this._dummy.scale.set(0.55, r.kind === 'antenna' ? r.s * 0.8 : 0.55, 0.55);
          this._dummy.updateMatrix();
          acMesh.setMatrixAt(ai++, this._dummy.matrix);
        }
      }
      acMesh.castShadow = true; beaconMesh.frustumCulled = false;
      this.group.add(acMesh, beaconMesh);
      this.raycastMeshes.push(acMesh);
    }
  }

  _makePark(cx, cz, lot, rand) {
    this.parkPatches = this.parkPatches || [];
    this.parkPatches.push({ cx, cz, s: lot * 0.9 });
    for (let i = 0; i < 2; i++) {
      this.treeSpots = this.treeSpots || [];
      this.treeSpots.push({
        x: cx + seededRange(rand, -lot * 0.3, lot * 0.3),
        z: cz + seededRange(rand, -lot * 0.3, lot * 0.3),
        s: seededRange(rand, 0.8, 1.35),
      });
    }
  }

  // 可进入的室内空间：门洞 + 货架 + 灯带，供探索与战利品投放
  _makeInterior(cx, cz, lot, rand) {
    this.interiorCount = (this.interiorCount || 0) + 1;
    this.interiorLootSpots = this.interiorLootSpots || [];
    const w = 7.2, d = 7.2, h = 3.1;
    const floor = new THREE.Mesh(
      new THREE.PlaneGeometry(w, d),
      new THREE.MeshStandardMaterial({ color: 0x2a2d33, roughness: 0.95 })
    );
    floor.rotation.x = -Math.PI / 2;
    floor.position.set(cx, 0.02, cz);
    floor.receiveShadow = true;
    this.group.add(floor);

    const wallMat = new THREE.MeshStandardMaterial({ color: 0x3a3f47, roughness: 0.9 });
    const ceilMat = new THREE.MeshStandardMaterial({ color: 0x181b20, roughness: 0.95 });
    const stripMat = new THREE.MeshStandardMaterial({ color: 0x0a0f14, emissive: 0x9fd8ff, emissiveIntensity: 0.7 });
    const addWall = (x, z, sx, sz, ry = 0) => {
      const m = new THREE.Mesh(new THREE.BoxGeometry(sx, h, sz), wallMat);
      m.position.set(x, h / 2, z);
      m.rotation.y = ry;
      m.castShadow = true;
      m.receiveShadow = true;
      this.group.add(m);
      return m;
    };
    const door = 1.7;
    const half = w / 2;
    // 南墙留门（面向道路），其余三面封死
    addWall(cx - half, cz, 0.28, d);
    addWall(cx + half, cz, 0.28, d);
    addWall(cx, cz + half, w + 0.56, 0.28);
    addWall(cx - (half - door) / 2, cz - half, half - door, 0.28);
    addWall(cx + (half - door) / 2, cz - half, half - door, 0.28);
    // 门楣
    const lintel = new THREE.Mesh(new THREE.BoxGeometry(door + 0.4, 0.5, 0.28), wallMat);
    lintel.position.set(cx, h - 0.25, cz - half);
    this.group.add(lintel);
    const ceil = new THREE.Mesh(new THREE.BoxGeometry(w, 0.18, d), ceilMat);
    ceil.position.set(cx, h, cz);
    this.group.add(ceil);
    // 灯带
    const strip = new THREE.Mesh(new THREE.BoxGeometry(w - 1.4, 0.04, 0.06), stripMat);
    strip.position.set(cx, h - 0.12, cz);
    this.group.add(strip);
    // 货架与箱子
    const shelfMat = new THREE.MeshStandardMaterial({ color: 0x454b33, roughness: 0.85 });
    for (let i = 0; i < 3; i++) {
      const shelf = new THREE.Mesh(new THREE.BoxGeometry(2.4, 1.5, 0.6), shelfMat);
      shelf.position.set(cx - 1.8 + i * 1.8, 0.75, cz + 1.2);
      shelf.castShadow = true;
      this.group.add(shelf);
    }
    // 碰撞：四面墙 + 门洞缺口
    this.colliders.push({ minX: cx - half, maxX: cx - half + 0.28, minZ: cz - half, maxZ: cz + half, height: h });
    this.colliders.push({ minX: cx + half - 0.28, maxX: cx + half, minZ: cz - half, maxZ: cz + half, height: h });
    this.colliders.push({ minX: cx - half, maxX: cx + half, minZ: cz + half - 0.28, maxZ: cz + half, height: h });
    this.colliders.push({ minX: cx - half, maxX: cx - (half - door) / 2, minZ: cz - half, maxZ: cz - half + 0.28, height: h });
    this.colliders.push({ minX: cx + (half - door) / 2, maxX: cx + half, minZ: cz - half, maxZ: cz - half + 0.28, height: h });
    this.interiorLootSpots.push({ x: cx, z: cz + 1.4 });
  }

  // ---------------- 道路标线与路缘 ----------------
  _buildRoadMarkings(rand) {
    const dashGeo = new THREE.BoxGeometry(0.18, 0.022, 2.6);
    const dashMat = new THREE.MeshStandardMaterial({ color: 0xc9b98a, emissive: 0x8a7a4a, emissiveIntensity: 0.25, roughness: 0.7 });
    const dashes = [];
    const stopGeo = new THREE.BoxGeometry(1, 0.022, 1);
    const stopMat = new THREE.MeshStandardMaterial({ color: 0xd8cdb0, emissive: 0x777055, emissiveIntensity: 0.2, roughness: 0.7 });
    const stops = [];
    const curbGeo = new THREE.BoxGeometry(1, 1, 1);
    const curbMat = new THREE.MeshStandardMaterial({ color: 0x2c323b, roughness: 0.9 });
    const curbs = [];

    const halfRoad = WORLD.roadWidth / 2;
    const nearIntersection = (v) => R.some((q) => Math.abs(v - q) < halfRoad + 3);
    for (const r of R) {
      // 南北向与东西向的车道中心虚线（避开路口）
      for (let p = -160; p < 160; p += 7.2) {
        if (nearIntersection(p)) continue;
        dashes.push({ x: r, z: p, ry: 0 });
        dashes.push({ x: p, z: r, ry: Math.PI / 2 });
      }
    }
    // 路口停止线
    for (const rx of R) {
      for (const rz of R) {
        for (const s of [-1, 1]) {
          stops.push({ x: rx + s * (halfRoad + 1.4), z: rz, ry: Math.PI / 2, w: WORLD.roadWidth, d: 0.6 });
          stops.push({ x: rx, z: rz + s * (halfRoad + 1.4), ry: 0, w: WORLD.roadWidth, d: 0.6 });
        }
      }
    }
    // 街区路缘（纯视觉，不碰撞）
    for (let i = 0; i < R.length - 1; i++) {
      const bx = (R[i] + R[i + 1]) / 2;
      for (let j = 0; j < R.length - 1; j++) {
        const bz = (R[j] + R[j + 1]) / 2;
        const edge = (WORLD.roadSpacing - WORLD.roadWidth) / 2;
        const len = WORLD.roadSpacing - WORLD.roadWidth;
        curbs.push({ x: bx - edge, z: bz, ry: Math.PI / 2, w: len, d: 0.7, h: 0.09 });
        curbs.push({ x: bx + edge, z: bz, ry: Math.PI / 2, w: len, d: 0.7, h: 0.09 });
        curbs.push({ x: bx, z: bz - edge, ry: 0, w: len, d: 0.7, h: 0.09 });
        curbs.push({ x: bx, z: bz + edge, ry: 0, w: len, d: 0.7, h: 0.09 });
      }
    }

    const dashMesh = new THREE.InstancedMesh(dashGeo, dashMat, dashes.length);
    dashes.forEach((s, i) => {
      this._dummy.position.set(s.x, 0.012, s.z); this._dummy.rotation.set(0, s.ry, 0); this._dummy.scale.setScalar(1); this._dummy.updateMatrix();
      dashMesh.setMatrixAt(i, this._dummy.matrix);
    });
    dashMesh.receiveShadow = true;
    this.group.add(dashMesh);

    const stopMesh = new THREE.InstancedMesh(stopGeo, stopMat, stops.length);
    stops.forEach((s, i) => {
      this._dummy.position.set(s.x, 0.012, s.z); this._dummy.rotation.set(0, s.ry, 0); this._dummy.scale.set(s.w, 1, s.d); this._dummy.updateMatrix();
      stopMesh.setMatrixAt(i, this._dummy.matrix);
    });
    stopMesh.receiveShadow = true;
    this.group.add(stopMesh);

    const curbMesh = new THREE.InstancedMesh(curbGeo, curbMat, curbs.length);
    curbs.forEach((s, i) => {
      this._dummy.position.set(s.x, s.h / 2, s.z); this._dummy.rotation.set(0, s.ry, 0); this._dummy.scale.set(s.w, s.h, s.d); this._dummy.updateMatrix();
      curbMesh.setMatrixAt(i, this._dummy.matrix);
    });
    curbMesh.receiveShadow = true;
    this.group.add(curbMesh);
  }

  // ---------------- 道具 / 载具 / 废墟 ----------------
  _buildProps(rand) {
    const addInstanced = (geo, mat, list, shadow = true, raycast = true, colliderScale = 1) => {
      if (!list.length) return;
      const mesh = new THREE.InstancedMesh(geo, mat, list.length);
      list.forEach((p, i) => {
        this._dummy.position.set(p.x, p.y, p.z);
        this._dummy.rotation.set(p.rx || 0, p.ry || 0, p.rz || 0);
        this._dummy.scale.set(p.sx || 1, p.sy || 1, p.sz || 1);
        this._dummy.updateMatrix();
        mesh.setMatrixAt(i, this._dummy.matrix);
        if (p.color) mesh.setColorAt(i, p.color);
      });
      mesh.castShadow = shadow; mesh.receiveShadow = shadow;
      if (mesh.instanceColor) mesh.instanceColor.needsUpdate = true;
      this.group.add(mesh);
      if (raycast) this.raycastMeshes.push(mesh);
      if (colliderScale) {
        for (const p of list) {
          this.colliders.push({
            minX: p.x - p.cw / 2, maxX: p.x + p.cw / 2,
            minZ: p.z - p.cd / 2, maxZ: p.z + p.cd / 2,
            height: p.ch,
          });
        }
      }
    };

    const carGeo = new THREE.BoxGeometry(1, 1, 1);
    const carMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.4, metalness: 0.55 });
    const cars = [];
    const halfRoad = WORLD.roadWidth / 2;
    for (let i = 0; i < 30; i++) {
      const horizontal = rand() > 0.5;
      const road = R[1 + Math.floor(rand() * (R.length - 2))];
      const along = seededRange(rand, -160, 160);
      if (Math.abs(along - road) < halfRoad) continue;
      const lane = (rand() > 0.5 ? 1 : -1) * seededRange(rand, 2.2, halfRoad - 1.4);
      const wreck = rand() > 0.72;
      const w = 1.85, d = 4.15, h = wreck ? 1.12 : 1.38;
      cars.push({
        x: horizontal ? along : road + lane,
        z: horizontal ? road + lane : along,
        y: h / 2 - 0.02,
        ry: horizontal ? (rand() > 0.5 ? 0 : Math.PI) + (wreck ? seededRange(rand, -0.5, 0.5) : 0) : Math.PI / 2 + (wreck ? seededRange(rand, -0.5, 0.5) : 0),
        sx: w, sy: h, sz: d,
        cw: w * 1.6, cd: d * 1.6, ch: h,
        color: wreck ? new THREE.Color().setHSL(0.055, 0.42, 0.16 + rand() * 0.08) : new THREE.Color().setHSL(0.58, 0.2, 0.12 + rand() * 0.14),
      });
    }
    addInstanced(carGeo, carMat, cars);

    const dumpGeo = new THREE.BoxGeometry(1, 1, 1);
    const dumpMat = new THREE.MeshStandardMaterial({ color: 0x2b3a2a, roughness: 0.85, metalness: 0.3 });
    const dumps = [];
    for (let i = 0; i < 18; i++) {
      const bx = R[Math.floor(rand() * R.length)];
      const bz = R[Math.floor(rand() * R.length)];
      if (Math.abs(bx) < 6 && Math.abs(bz) < 6) continue;
      dumps.push({
        x: bx + seededRange(rand, -4, 4), z: bz + seededRange(rand, 7, 9),
        y: 0.6, ry: seededRange(rand, 0, Math.PI * 2),
        sx: 1.7, sy: 1.2, sz: 0.95,
        cw: 1.7, cd: 0.95, ch: 1.2,
        color: new THREE.Color().setHSL(0.27, 0.16, 0.12 + rand() * 0.06),
      });
    }
    addInstanced(dumpGeo, dumpMat, dumps);

    const crateGeo = new THREE.BoxGeometry(1, 1, 1);
    const crateMat = new THREE.MeshStandardMaterial({ color: 0x6b5638, roughness: 0.9, metalness: 0.05 });
    const crates = [];
    for (let i = 0; i < 34; i++) {
      const nearRoad = R[Math.floor(rand() * R.length)];
      const s = 0.85 + rand() * 0.4;
      crates.push({
        x: nearRoad + seededRange(rand, -5, 5), z: seededRange(rand, -110, 110),
        y: s / 2, ry: seededRange(rand, 0, Math.PI * 2),
        sx: s, sy: s, sz: s,
        cw: s, cd: s, ch: s,
      });
    }
    addInstanced(crateGeo, crateMat, crates);

    // 低矮废墟（不碰撞，只做视觉与弹道阻挡层）
    const rubbleGeo = new THREE.BoxGeometry(1, 1, 1);
    const rubbleMat = new THREE.MeshStandardMaterial({ color: 0x4a4642, roughness: 1 });
    const rubble = [];
    for (let i = 0; i < 140; i++) {
      const s = seededRange(rand, 0.25, 1.1);
      rubble.push({
        x: seededRange(rand, -178, 178), z: seededRange(rand, -178, 178),
        y: s * 0.22, ry: seededRange(rand, 0, Math.PI * 2),
        sx: s, sy: s * 0.42, sz: s * 0.8,
        cw: s, cd: s, ch: 0.3,
      });
    }
    addInstanced(rubbleGeo, rubbleMat, rubble, true, true, 0); // 不写碰撞

    this.parkPatches = this.parkPatches || [];
  }

  // ---------------- 街头生活痕迹：招牌/摊位/路障/特殊车辆/电线/地铁口 ----------------
  _buildStreetLife(rand) {
    const halfRoad = WORLD.roadWidth / 2;
    const edge = halfRoad + 2.0;
    const side = () => (rand() > 0.5 ? 1 : -1);

    // 广告牌（发光招牌，夜城信息密度）
    const signGeo = new THREE.BoxGeometry(3.4, 1.4, 0.18);
    const signMat = new THREE.MeshStandardMaterial({ color: 0x10151c, roughness: 0.6, metalness: 0.4, emissive: 0xffffff, emissiveIntensity: 0.5 });
    const signs = [];
    for (let i = 0; i < 26; i++) {
      const r = R[1 + Math.floor(rand() * (R.length - 2))];
      const p = seededRange(rand, -160, 160);
      if (Math.abs(p - r) < halfRoad + 2) continue;
      const hz = rand() > 0.5;
      signs.push({
        x: hz ? p : r + side() * edge, z: hz ? r + side() * edge : p,
        y: seededRange(rand, 4.2, 6.5), ry: hz ? (side() > 0 ? 0 : Math.PI) : (side() > 0 ? Math.PI / 2 : -Math.PI / 2),
        color: new THREE.Color().setHSL(rand(), 0.55, 0.5 + rand() * 0.2),
      });
    }
    const signMesh = new THREE.InstancedMesh(signGeo, signMat, signs.length);
    signs.forEach((s, i) => {
      this._dummy.position.set(s.x, s.y, s.z);
      this._dummy.rotation.set(0, s.ry, 0);
      this._dummy.scale.setScalar(1);
      this._dummy.updateMatrix();
      signMesh.setMatrixAt(i, this._dummy.matrix);
      signMesh.setColorAt(i, s.color);
    });
    signMesh.castShadow = true;
    if (signMesh.instanceColor) signMesh.instanceColor.needsUpdate = true;
    this.group.add(signMesh);
    this.raycastMeshes.push(signMesh);

    // 街头家具：花坛/报刊亭/消防栓/垃圾袋/路障/帐篷
    const propDefs = [
      { geo: new THREE.CylinderGeometry(0.35, 0.42, 0.5, 8), mat: new THREE.MeshStandardMaterial({ color: 0x3a4038, roughness: 0.95 }), n: 30, h: 0.25 },
      { geo: new THREE.BoxGeometry(0.6, 0.9, 0.5), mat: new THREE.MeshStandardMaterial({ color: 0x31405a, roughness: 0.85 }), n: 18, h: 0.45 },
      { geo: new THREE.CylinderGeometry(0.14, 0.18, 0.7, 6), mat: new THREE.MeshStandardMaterial({ color: 0x8a2f22, roughness: 0.7, metalness: 0.5 }), n: 20, h: 0.35 },
      { geo: new THREE.BoxGeometry(0.7, 0.55, 0.55), mat: new THREE.MeshStandardMaterial({ color: 0x1c2a22, roughness: 1 }), n: 34, h: 0.28 },
      { geo: new THREE.BoxGeometry(2.6, 1.0, 0.5), mat: new THREE.MeshStandardMaterial({ color: 0x3a4048, roughness: 0.9 }), n: 16, h: 0.5 },
      { geo: new THREE.BoxGeometry(2.2, 1.7, 2.2), mat: new THREE.MeshStandardMaterial({ color: 0x2b3530, roughness: 0.95 }), n: 12, h: 0.85 },
    ];
    for (const def of propDefs) {
      const list = [];
      for (let i = 0; i < def.n; i++) {
        const r = R[Math.floor(rand() * R.length)];
        const p = seededRange(rand, -178, 178);
        const s = side();
        list.push({
          x: (rand() > 0.5 ? p : r + s * seededRange(rand, edge - 0.5, edge + 2.2)),
          z: (rand() > 0.5 ? r + s * seededRange(rand, edge - 0.5, edge + 2.2) : p),
          y: def.h,
          ry: seededRange(rand, 0, Math.PI * 2),
        });
      }
      const mesh = new THREE.InstancedMesh(def.geo, def.mat, list.length);
      list.forEach((p, i) => {
        this._dummy.position.set(p.x, p.y, p.z);
        this._dummy.rotation.set(0, p.ry, 0);
        this._dummy.scale.setScalar(1);
        this._dummy.updateMatrix();
        mesh.setMatrixAt(i, this._dummy.matrix);
      });
      mesh.castShadow = true;
      mesh.receiveShadow = true;
      this.group.add(mesh);
      this.raycastMeshes.push(mesh);
    }

    // 特殊车辆（救护车/警车/军车）复用车辆几何
    const specGeo = new THREE.BoxGeometry(1.9, 1.5, 4.6);
    const specMat = new THREE.MeshStandardMaterial({ color: 0xffffff, roughness: 0.5, metalness: 0.4 });
    const specs = [];
    const specColors = [0xd8dde2, 0x2b3a55, 0x4a5540, 0xb8452f];
    for (let i = 0; i < 10; i++) {
      const r = R[1 + Math.floor(rand() * (R.length - 2))];
      const p = seededRange(rand, -156, 156);
      specs.push({
        x: rand() > 0.5 ? p : r + side() * 3.5,
        z: rand() > 0.5 ? r + side() * 3.5 : p,
        y: 0.72, ry: rand() > 0.5 ? 0 : Math.PI / 2,
        color: new THREE.Color(specColors[i % specColors.length]),
      });
    }
    const specMesh = new THREE.InstancedMesh(specGeo, specMat, specs.length);
    specs.forEach((s, i) => {
      this._dummy.position.set(s.x, s.y, s.z);
      this._dummy.rotation.set(0, s.ry, 0);
      this._dummy.scale.setScalar(1);
      this._dummy.updateMatrix();
      specMesh.setMatrixAt(i, this._dummy.matrix);
      specMesh.setColorAt(i, s.color);
    });
    specMesh.castShadow = true;
    if (specMesh.instanceColor) specMesh.instanceColor.needsUpdate = true;
    this.group.add(specMesh);
    this.raycastMeshes.push(specMesh);

    // 电线（连接附近路灯，轻量 LineSegments）
    const wirePts = [];
    for (const r of R) {
      for (let p = -104; p < 104; p += 44) {
        wirePts.push([p, r + side() * edge, p + 44, r + side() * edge]);
      }
    }
    const wireGeo = new THREE.BufferGeometry();
    const wirePos = new Float32Array(wirePts.length * 6);
    wirePts.forEach((w, i) => {
      wirePos.set([w[0], 5.4, w[1], w[2], 5.4, w[3]], i * 6);
    });
    wireGeo.setAttribute('position', new THREE.BufferAttribute(wirePos, 3));
    const wires = new THREE.LineSegments(wireGeo, new THREE.LineBasicMaterial({ color: 0x0a0e12, transparent: true, opacity: 0.8 }));
    this.group.add(wires);

    // 地铁入口（两处地面门厅，地下系统视觉入口）
    for (const [mx, mz] of [[0, 52], [0, -52]]) {
      const g = new THREE.Group();
      const base = new THREE.Mesh(new THREE.BoxGeometry(7, 3.2, 4.4), new THREE.MeshStandardMaterial({ color: 0x1d242c, roughness: 0.8 }));
      base.position.y = 1.6;
      const roof = new THREE.Mesh(new THREE.BoxGeometry(7.4, 0.2, 4.8), new THREE.MeshStandardMaterial({ color: 0x151a20, roughness: 0.8 }));
      roof.position.y = 3.2;
      const sign = new THREE.Mesh(new THREE.BoxGeometry(3.2, 0.7, 0.12), new THREE.MeshStandardMaterial({
        color: 0x0a0f14, emissive: 0x37c8e8, emissiveIntensity: 1.2,
      }));
      sign.position.set(0, 2.6, -2.35);
      g.add(base, roof, sign);
      g.position.set(mx, 0, mz);
      this.group.add(g);
      this.colliders.push({ minX: mx - 3.5, maxX: mx + 3.5, minZ: mz - 2.2, maxZ: mz + 2.2, height: 3.2 });
      this.raycastMeshes.push(base, roof);
    }
  }

  _buildLamps(rand) {
    const halfRoad = WORLD.roadWidth / 2;
    const edge = halfRoad + 1.5;
    for (const r of R) {
      for (let p = -160; p <= 160; p += WORLD.lampInterval) {
        if (Math.abs(p - r) < halfRoad) continue;
        // 东西向道路两侧
        this.lampPositions.push(new THREE.Vector3(p, 0, r - edge));
        this.lampPositions.push(new THREE.Vector3(p, 0, r + edge));
        // 南北向道路两侧
        this.lampPositions.push(new THREE.Vector3(r - edge, 0, p));
        this.lampPositions.push(new THREE.Vector3(r + edge, 0, p));
      }
    }
    // 去重（交叉口附近）
    const seen = new Set();
    this.lampPositions = this.lampPositions.filter((v) => {
      const k = `${Math.round(v.x * 2)},${Math.round(v.z * 2)}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return true;
    });
    // 只剔除真正侵入建筑占地的灯（街道侧的路灯应尽量保留）
    this.lampPositions = this.lampPositions.filter((v) => {
      for (const b of this.colliders) {
        if (b.height < 3) continue;
        const hw = (b.maxX - b.minX) / 2;
        const hd = (b.maxZ - b.minZ) / 2;
        const nearX = Math.abs(v.x - (b.minX + b.maxX) / 2) < hw + 0.35;
        const nearZ = Math.abs(v.z - (b.minZ + b.maxZ) / 2) < hd + 0.35;
        if (nearX && nearZ) return false;
      }
      return true;
    });

    const poleGeo = new THREE.CylinderGeometry(0.055, 0.085, 5.4, 7);
    const poleMat = new THREE.MeshStandardMaterial({ color: 0x1a2026, roughness: 0.6, metalness: 0.6 });
    const pole = new THREE.InstancedMesh(poleGeo, poleMat, this.lampPositions.length);
    const headGeo = new THREE.BoxGeometry(0.52, 0.14, 0.24);
    const headMat = new THREE.MeshStandardMaterial({ color: 0x191d22, emissive: PALETTE.lamp, emissiveIntensity: 2.4, roughness: 0.5, metalness: 0.4 });
    const head = new THREE.InstancedMesh(headGeo, headMat, this.lampPositions.length);
    const glowGeo = new THREE.PlaneGeometry(1.7, 1.7);
    const glowMat = new THREE.MeshBasicMaterial({
      map: glowTexture('rgba(255,190,120,0.30)', 'rgba(255,150,70,0.05)'),
      blending: THREE.AdditiveBlending, depthWrite: false, transparent: true, opacity: 0.55, side: THREE.DoubleSide,
    });
    const glow = new THREE.InstancedMesh(glowGeo, glowMat, this.lampPositions.length);

    this.lampPositions.forEach((v, i) => {
      this._dummy.position.set(v.x, 2.7, v.z); this._dummy.rotation.set(0, 0, 0); this._dummy.scale.setScalar(1); this._dummy.updateMatrix();
      pole.setMatrixAt(i, this._dummy.matrix);
      this._dummy.position.set(v.x, 5.25, v.z); this._dummy.rotation.set(0, 0, 0); this._dummy.scale.setScalar(1); this._dummy.updateMatrix();
      head.setMatrixAt(i, this._dummy.matrix);
      this._dummy.position.set(v.x, 5.25, v.z); this._dummy.scale.setScalar(1); this._dummy.updateMatrix();
      glow.setMatrixAt(i, this._dummy.matrix);
      this.colliders.push({ minX: v.x - 0.14, maxX: v.x + 0.14, minZ: v.z - 0.14, maxZ: v.z + 0.14, height: 5.4 });
    });
    pole.castShadow = true; head.castShadow = true;
    glow.frustumCulled = false;
    this.glowMesh = glow;
    this.group.add(pole, head, glow);
    this.raycastMeshes.push(pole, head);
  }

  // ---------------- 行道树 ----------------
  _buildTrees(rand) {
    this.treeSpots = this.treeSpots || [];
    if (this.treeSpots.length < 14) {
      const halfRoad = WORLD.roadWidth / 2;
      const validSpot = (x, z) => {
        for (const r of R) {
          if (Math.abs(x - r) < halfRoad + 1.6) return false;
          if (Math.abs(z - r) < halfRoad + 1.6) return false;
        }
        for (const b of this.colliders) {
          if (x > b.minX - 0.6 && x < b.maxX + 0.6 && z > b.minZ - 0.6 && z < b.maxZ + 0.6) return false;
        }
        return true;
      };
      let attempts = 0;
      while (this.treeSpots.length < 30 && attempts++ < 400) {
        const x = seededRange(rand, -176, 176);
        const z = seededRange(rand, -176, 176);
        if (validSpot(x, z)) {
          this.treeSpots.push({ x, z, s: seededRange(rand, 0.8, 1.4) });
        }
      }
    }
    const trunkGeo = new THREE.CylinderGeometry(0.09, 0.16, 2.2, 6);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x2e2620, roughness: 0.95 });
    const canopyGeo = new THREE.ConeGeometry(1.15, 3.4, 7);
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x1d2c26, roughness: 0.95, emissive: 0x0a1612, emissiveIntensity: 0.35 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, this.treeSpots.length);
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, this.treeSpots.length);
    this.treeSpots.forEach((t, i) => {
      this._dummy.position.set(t.x, 1.1, t.z); this._dummy.rotation.set(0, 0, 0); this._dummy.scale.set(t.s, t.s, t.s); this._dummy.updateMatrix();
      trunks.setMatrixAt(i, this._dummy.matrix);
      this._dummy.position.set(t.x, 2.2 + 1.7 * t.s, t.z); this._dummy.rotation.set(0, 0, 0); this._dummy.scale.set(t.s, t.s, t.s); this._dummy.updateMatrix();
      canopies.setMatrixAt(i, this._dummy.matrix);
      this.colliders.push({ minX: t.x - 0.2, maxX: t.x + 0.2, minZ: t.z - 0.2, maxZ: t.z + 0.2, height: 2.2 });
    });
    trunks.castShadow = true; canopies.castShadow = true;
    this.group.add(trunks, canopies);
    this.raycastMeshes.push(trunks, canopies);
  }

  // ---------------- 积雪斑块 ----------------
  _buildSnowPatches(rand) {
    const spots = this.parkPatches || [];
    for (let i = 0; i < 70; i++) {
      spots.push({ cx: seededRange(rand, -120, 120), cz: seededRange(rand, -120, 120), s: seededRange(rand, 1.6, 5.2) });
    }
    const geo = new THREE.CircleGeometry(1, 18);
    const mat = new THREE.MeshStandardMaterial({ color: 0xcfdde6, roughness: 0.95, transparent: true, opacity: 0.42 });
    const mesh = new THREE.InstancedMesh(geo, mat, spots.length);
    spots.forEach((s, i) => {
      this._dummy.position.set(s.cx, 0.02, s.cz); this._dummy.rotation.set(-Math.PI / 2, 0, 0); this._dummy.scale.set(s.s, s.s, 1); this._dummy.updateMatrix();
      mesh.setMatrixAt(i, this._dummy.matrix);
    });
    mesh.receiveShadow = true;
    this.group.add(mesh);
  }

  _buildWaypointsAndCover() {
    for (const rx of R) {
      for (const rz of R) {
        this.waypoints.push(new THREE.Vector3(rx, 0, rz));
      }
    }
    // 街道中段巡逻点
    for (const r of R) {
      for (let p = -78; p <= 78; p += 52) {
        this.waypoints.push(new THREE.Vector3(p, 0, r));
        this.waypoints.push(new THREE.Vector3(r, 0, p));
      }
    }
    // 建筑转角掩体点
    for (const b of this.colliders) {
      if (b.height < 3) continue;
      const pts = [
        [b.minX - 1.1, b.minZ - 1.1], [b.maxX + 1.1, b.minZ - 1.1],
        [b.minX - 1.1, b.maxZ + 1.1], [b.maxX + 1.1, b.maxZ + 1.1],
      ];
      for (const [x, z] of pts) {
        if (Math.abs(x) > WORLD.half - 2 || Math.abs(z) > WORLD.half - 2) continue;
        this.coverSpots.push(new THREE.Vector3(x, 0, z));
      }
    }
  }

  // ---------------- 每帧更新 ----------------
  update(camera, dt = 1 / 30) {
    if (!this.glowMesh) return;
    // 辉光牌无需每帧更新：30Hz 足够，且避免每帧重写全部实例矩阵
    this._glowAcc = (this._glowAcc || 0) + dt;
    if (this._glowAcc < 1 / 30) return;
    this._glowAcc = 0;
    this._dummy.rotation.set(0, 0, 0);
    this._dummy.scale.setScalar(1);
    for (let i = 0; i < this.lampPositions.length; i++) {
      const p = this.lampPositions[i];
      this._dummy.position.copy(p).y = 5.25;
      this._dummy.lookAt(camera.position);
      this._dummy.updateMatrix();
      this.glowMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this.glowMesh.instanceMatrix.needsUpdate = true;
  }

  setEmissiveIntensity(v) {
    for (const m of this.buildingSideMaterials) m.emissiveIntensity = v;
  }

  // 子弹射线：返回最近静态命中 { distance, point, normal, object }，无命中返回 null。
  raycast(ray, maxDist) {
    if (!ray?.ray?.origin || !ray?.ray?.direction || !Number.isFinite(ray.ray.direction.x)) return null;
    // 注意：THREE.Raycaster 的属性是 ray.origin / ray.direction，不存在顶层 .origin/.direction
    this.raycaster.set(ray.ray.origin, ray.ray.direction);
    this.raycaster.near = 0.02;
    this.raycaster.far = maxDist;
    const hits = this.raycaster.intersectObjects(this.raycastMeshes, false);
    if (!hits.length) return null;
    const h = hits[0];
    const n = h.face ? h.face.normal.clone() : new THREE.Vector3(0, 1, 0);
    n.transformDirection(h.object.matrixWorld).normalize();
    return { distance: h.distance, point: h.point.clone(), normal: n, object: h.object };
  }

  // from/to 为世界坐标。返回两点间是否被静态几何遮挡。
  lineBlocked(from, to, ignoreDistance = 0.12) {
    const dir = new THREE.Vector3().subVectors(to, from);
    const len = dir.length();
    if (len < 0.001) return false;
    dir.multiplyScalar(1 / len);
    this.raycaster.set(from, dir);
    this.raycaster.far = len - ignoreDistance;
    this.raycaster.near = 0.05;
    const hits = this.raycaster.intersectObjects(this.raycastMeshes, false);
    for (const h of hits) {
      if (h.distance < len - ignoreDistance) return true;
    }
    return false;
  }
}
