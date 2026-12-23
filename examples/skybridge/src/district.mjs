import { frontage, library } from './frontage.mjs'
const tau = 2 * Math.PI

// 一组互相搭接的封闭叶团负责遮挡。叶片沿同一组曲面散布，不用贴图裁切轮廓。
function canopy(ctx, kit, spray) {
  const T = ctx.three
  const { parametric } = ctx.scene3d.geom
  const lobes = 6
  function surface(index, phi, y) {
    const phase = index * 2.4
    const radial = Math.sqrt(1 - y * y)
    const x = Math.cos(phi) * radial,
      z = Math.sin(phi) * radial
    const bulge = 0.315 + 0.046 * Math.sin(6 * x + 4 * z + 3 * y + phase) + 0.026 * Math.cos(11 * z - 7 * y + phase)
    const distance = index === 0 ? 0 : 0.245
    return [
      distance * Math.cos(phase) + bulge * x,
      distance * Math.sin(phase * 2.8) * 0.75 + bulge * y * 0.87,
      distance * Math.sin(phase) + bulge * z
    ]
  }
  const cluster = parametric({
    segments: [13, 6],
    wrapU: true,
    patches: lobes,
    position: (u, v, i) => surface(i, tau * u, 1 - 2 * v)
  }).geometry
  const { position } = cluster.attributes
  const tones = new Float32Array(position.count * 4)
  for (let i = 0; i < position.count; i++) {
    const x = position.getX(i),
      y = position.getY(i),
      z = position.getZ(i)
    const light = 0.55 + 0.46 * y + 0.16 * Math.cos(27 * x + 11 * y) * Math.sin(31 * z)
    tones.set([light, light * 1.04, light * 0.91, 1], i * 4)
  }
  cluster.setAttribute('color', new T.BufferAttribute(tones, 4))

  // 叶片的姿态和尺度只消费各自的子序列，改变叶层数不会改变街区或窗灯。
  function leaves(layer, count) {
    const next = ctx.prim.det.rng(layer, 'leaf-orientation').next
    const points = spray.slice(0, count).map(([azimuth, height, offset], i) => {
      const phi = azimuth + layer * 2.4
      const y = 2 * height,
        angle = next() * tau
      const anchor = new T.Vector3(...surface((i + layer) % lobes, phi, y))
      const axis = new T.Vector3().setFromSphericalCoords(1, Math.acos(y), Math.PI / 2 - phi)
      anchor.addScaledVector(axis, 0.012 + 0.115 * offset)
      const side = new T.Vector3(-Math.sin(phi), 0, Math.cos(phi)).applyAxisAngle(axis, angle)
      const vein = new T.Vector3().crossVectors(axis, side).addScaledVector(axis, next() * 0.97 - 0.41)
      vein.normalize().multiplyScalar(0.036 + 0.026 * next())
      side.multiplyScalar(0.013 + 0.019 * next())
      return { anchor, side, vein }
    })
    return parametric({
      segments: [1, 1],
      patches: points.length,
      position(u, v, i) {
        const { anchor, side, vein } = points[i]
        return anchor
          .clone()
          .addScaledVector(vein, u + v - 1)
          .addScaledVector(side, u - v)
          .toArray()
      }
    }).geometry
  }
  const layers = Array.from({ length: 4 }, (_, i) => leaves(i, spray.length))
  const far = leaves(4, 128)
  const foliageMaterials = new Map()
  function foliageMaterial(material) {
    if (!foliageMaterials.has(material)) {
      const core = material.clone(),
        blade = material.clone()
      core.vertexColors = true
      blade.side = T.DoubleSide
      foliageMaterials.set(material, { core, blade })
    }
    return foliageMaterials.get(material)
  }
  return (p, size, angle, colors, index, density, blooming) => {
    const primary = foliageMaterial(colors[index % colors.length])
    if (!blooming) kit.piece(cluster, primary.core, p, size).rotation.y = angle
    for (let j = 0; j < density; j++) {
      const material = foliageMaterial(colors[(index + j + 1) % colors.length])
      kit.piece(density === 1 ? far : layers[j], material.blade, p, size).rotation.y = angle
    }
  }
}

function foliage(ctx, kit, m, random) {
  const { piece, rod } = kit
  const spray = Array.from({ length: 340 }, () => [random() * tau, random() - 0.5, random() * 0.38])
  const crownGroup = canopy(ctx, kit, spray)
  // 花序由枝梢附近成簇的小花组成，保留花簇间能望见后排楼宇的缝隙。
  const flowerRng = ctx.prim.det.rng(55, 'blossoms').next
  const flowers = Array.from({ length: 640 }, (_, i) => {
    const n = Math.floor(i / 32) * 2.4
    return [
      0.412 * Math.cos(n) + flowerRng() * 0.33 - 0.165,
      0.29 * Math.sin(n * 2.95) + flowerRng() * 0.3 - 0.15,
      0.4 * Math.sin(n) + flowerRng() * 0.36 - 0.18,
      flowerRng() * tau
    ]
  })
  const blossom = ctx.scene3d.geom.parametric({
    segments: [1, 1],
    patches: 640,
    position(u, v, p) {
      const [x, y, z, phase] = flowers[p]
      return [
        x + (0.042 * u - 0.021) * Math.cos(phase) + 0.035 * v * Math.sin(phase),
        y + 0.023 * u + 0.043 * v,
        z + (0.042 * u - 0.021) * Math.sin(phase) - 0.035 * v * Math.cos(phase)
      ]
    }
  })
  return (x, y, z, h, colors, detail = false, blooming = false, upright = false, phaseZ = z) => {
    const crown = h * 0.29
    const density = blooming ? 2 : detail ? 4 : z >= -50 ? 2 : 1
    rod([x, y, z], [x - 0.12, y + 0.78 * h, z], h * 0.032, m.bark)
    for (let i = 0; i < 6; i++) {
      const a = i * 2.4 + phaseZ * 0.59 + random() * 0.65
      const spread = upright ? 1.15 - 0.12 * i : 1
      const p = [
        x + Math.cos(a) * h * 0.159 * spread,
        y + h * (0.56 + 0.052 * i + 0.084 * random()),
        z + Math.sin(a) * h * 0.19 * spread
      ]
      rod([x, y + h * 0.38, z], p, h * 0.016, m.bark)
      const s = crown * (1 + random() * 0.3)
      if (blooming) {
        for (let j = 0; j < 3; j++) {
          piece(blossom.geometry, colors[(i + j) % colors.length], p, [s, s, s]).rotation.y = a + j * 1.9
        }
      }
      crownGroup(p, [s, s * (0.92 + 0.17 * Math.sin(a)), s], a, colors, i, density, blooming)
      if (detail) {
        for (let j = 0; j < 4; j++) {
          const t = a + j * 1.67
          rod(
            [p[0], p[1] - 0.5 * s, p[2]],
            [p[0] + s * 0.45 * Math.cos(t), p[1] + s * 0.31, p[2] + s * 0.45 * Math.sin(t)],
            h * 0.005,
            m.bark
          )
        }
      }
    }
    if (upright) {
      // 直立树种在主干上端逐渐收窄，两根侧梢错开高度。
      for (const [dx, dy, dz, r] of [
        [-0.064, 0.88, 0.053, 0.74],
        [0.059, 0.934, -0.022, 0.59],
        [0.022, 1.004, 0.01, 0.39]
      ]) {
        const tip = [x + dx * h, y + dy * h, z + dz * h]
        rod([x - 0.12, y + 0.74 * h, z], tip, h * 0.008, m.bark)
        crownGroup(tip, [r * crown, r * crown * 1.4, r * crown], dy * 9, colors, 0, 4, false)
      }
    }
  }
}

export function district(ctx, kit, m, random) {
  const { box, rod, rail } = kit
  box([0, -0.12, -78], [380, 0.2, 244], m.stone)
  box([0, -0.041, -80], [24, 0.082, 244], m.road)
  for (const s of [-1, 1]) {
    box([s * 24, 0.08, -66], [24, 0.2, 204], m.stone)
    box([s * 11.97, 0.07, -68], [0.17, 0.17, 204], m.stone)
    rail(
      [
        [s * 12.12, 0.18, 32],
        [s * 12.12, 0.18, -62]
      ],
      0.75,
      1.04,
      0.044,
      m.steel
    )
    box([s * 12.12, 0.4, -15], [0.04, 0.04, 94], m.steel)
    box([s * 0.95, 0.004, -61], [0.11, 0.008, 179], m.yellow)
    box([s * 11.63, 0.004, -61], [0.12, 0.008, 179], m.paint)
    for (const x of [4.5, 8.08]) for (let i = -21; i <= 4; i++) box([s * x, 0.004, i * 7], [0.125, 0.008, 3.3], m.paint)
    for (let i = -9; i <= 2; i++) {
      const z = i * 13 + 5
      if (Math.abs(z) < 6 || z > 12) continue
      rod([s * 12.38, 0.17, z], [s * 12.38, 7.1, z], 0.134, m.steel)
      rod([s * 12.38, 7.05, z], [s * 10.47, 7.48, z], 0.089, m.steel)
      box([s * 10.41, 7.47, z], [1.14, 0.12, 0.31], m.joint)
      box([s * 10.41, 7.4, z], [1.04, 0.046, 0.26], m.lamp)
    }
  }
  // 绿篱按修剪后的横截面连续放样，顶部和两侧点缀不同朝向的叶片。
  const clipped = (t) => Math.sign(t) * Math.abs(t) ** 0.32
  const line = ctx.scene3d.geom.parametric({
    segments: [16, 78],
    wrapU: true,
    position(u, v) {
      const a = tau * u
      return [
        clipped(Math.cos(a)) * (0.59 + 0.034 * Math.cos(v * 145 + a * 3)),
        0.36 * clipped(Math.sin(a)) + 0.036 * Math.sin(v * 93 + a * 5),
        v * 8.2 - 4.1
      ]
    }
  }).geometry
  const tips = Array.from({ length: 1800 }, () => [random() * Math.PI, 8.15 * (random() - 0.5), random() * 0.095])
  const hedge = ctx.scene3d.geom.parametric({
    segments: [1, 1],
    patches: tips.length,
    position(u, v, p) {
      const [a, z, r] = tips[p]
      return [(0.6 + r * u) * clipped(Math.cos(a)), (0.36 + (r + 0.021) * u) * clipped(Math.sin(a)), z + 0.062 * v]
    }
  }).geometry
  for (let i = -10; i < 3; i++) {
    const z = 10 * i
    box([0, 0.26, z], [1.39, 0.52, 8.42], m.stone)
    kit.piece(line, m.pine, [0, 0.68, z])
    if (i >= -2) {
      kit.piece(hedge, m.leaf, [0, 0.68, z])
      kit.piece(hedge, m.pine, [0, 0.716, z]).rotation.y = Math.PI
    }
  }
  const tree = foliage(ctx, kit, m, random)
  for (const s of [-1, 1]) {
    // 两处后梯占用首两株的种植带。左侧避开书廊和楼角，右侧接到第二排行道树外。
    const stairPlanting = s < 0 ? [-20.45, -13] : [24, 24]
    for (let i = 0; i < 13; i++) {
      const z = -8 - 6 * i
      // 固定树位也保留这次取样，避免后续树型和窗灯布局变化。
      const x = s * (14 + random() * 3)
      tree(
        stairPlanting[i] ?? x,
        0.15,
        z,
        5 + random() * 3,
        i % 4 === 1 ? [m.gold, m.olive] : [m.leaf, m.pine, m.olive],
        i < 3
      )
    }
    for (const z of [8, 1, -6, -13]) {
      if (s < 0) continue
      tree(z === 1 ? 24.1 : 21, 0.17, z, 6 + random() * 2, [m.leaf, m.pine], true)
    }
  }
  for (const x of [-0.8, 3.6]) {
    box([x, 6.24, -1.59], [1.9, 0.47, 1.13], m.bronze)
    tree(x, 6.45, -1.59, 2.35, [m.rose, m.cherry], true, true)
  }
  // 樱树沿书廊外缘前移，保留原来的树冠朝向。
  tree(-22.1, 0.18, 5.75, 5.88, [m.cherry, m.rose], true, true, false, 3.66)
  tree(13.75, 0.18, -12.3, 10.1, [m.gold, m.leafGold, m.olive], true, false, true)
  frontage(ctx, kit, m, random)
  library(ctx, kit, m)
}
