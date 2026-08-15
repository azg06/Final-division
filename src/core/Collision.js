// 2D 圆 vs AABB 碰撞求解。
// collider 结构: { minX, maxX, minZ, maxZ, height }

// 沿单一轴移动并解算穿透。axis: 'x' | 'z'
// 返回 { pos, pushed, hit }
export function resolveAxis(pos, vel, axis, radius, colliders, dt) {
  let pushed = false;
  if (axis === 'x') {
    pos.x += vel * dt;
    for (const b of colliders) {
      if (b.height < 0.35) continue; // 路缘等低矮装饰不参与碰撞
      if (pos.z + radius <= b.minZ || pos.z - radius >= b.maxZ) continue;
      if (pos.x + radius > b.minX && pos.x - radius < b.maxX) {
        const push = vel >= 0
          ? b.minX - (pos.x + radius)
          : b.maxX - (pos.x - radius);
        pos.x += push;
        pushed = true;
      }
    }
  } else {
    pos.z += vel * dt;
    for (const b of colliders) {
      if (b.height < 0.35) continue;
      if (pos.x + radius <= b.minX || pos.x - radius >= b.maxX) continue;
      if (pos.z + radius > b.minZ && pos.z - radius < b.maxZ) {
        const push = vel >= 0
          ? b.minZ - (pos.z + radius)
          : b.maxZ - (pos.z - radius);
        pos.z += push;
        pushed = true;
      }
    }
  }
  return pushed;
}

// 全量求解（用于 AI 位置校正）：从重叠中推出。
export function resolveCircleAABB(pos, radius, colliders) {
  let resolved = false;
  for (const b of colliders) {
    if (b.height < 0.35) continue;
    const cx = Math.max(b.minX, Math.min(pos.x, b.maxX));
    const cz = Math.max(b.minZ, Math.min(pos.z, b.maxZ));
    const dx = pos.x - cx;
    const dz = pos.z - cz;
    const d2 = dx * dx + dz * dz;
    if (d2 >= radius * radius) continue;
    resolved = true;
    if (d2 > 1e-9) {
      const d = Math.sqrt(d2);
      const push = radius - d;
      pos.x += (dx / d) * push;
      pos.z += (dz / d) * push;
    } else {
      // 圆心在盒子内部：朝最近的面推出
      const pushL = pos.x - b.minX;
      const pushR = b.maxX - pos.x;
      const pushT = b.maxZ - pos.z;
      const pushB = pos.z - b.minZ;
      const m = Math.min(pushL, pushR, pushT, pushB);
      if (m === pushL) pos.x = b.minX - radius;
      else if (m === pushR) pos.x = b.maxX + radius;
      else if (m === pushB) pos.z = b.minZ - radius;
      else pos.z = b.maxZ + radius;
    }
  }
  return resolved;
}

export function clampToWorld(pos, half) {
  const limit = half - 1.0;
  pos.x = Math.max(-limit, Math.min(limit, pos.x));
  pos.z = Math.max(-limit, Math.min(limit, pos.z));
}
