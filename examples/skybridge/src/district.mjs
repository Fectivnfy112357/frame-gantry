import { frontage, library } from './frontage.mjs'
import { sidewalk } from './streetscape.mjs'
import { foliage } from './foliage.mjs'
const tau = 2 * Math.PI

export function district(ctx, kit, m, random) {
  const { box, rod, rail } = kit
  box([0, -0.12, -78], [380, 0.2, 244], m.stone)
  box([0, -0.041, -80], [24, 0.082, 244], m.road)
  for (const s of [-1, 1]) {
    box([s * 24, 0.071, -66], [24, 0.2, 204], m.stone)
    box([s * 16.985, 0.173, -5.625], [9.45, 0.005, 63], m.lining)
    sidewalk(ctx, kit, m, s)
    box([s * 11.97, 0.07, -100], [0.17, 0.17, 123], m.stone)
    rail(
      [
        [s * 12.12, 0.18, 32],
        [s * 12.12, 0.18, -62]
      ],
      0.75,
      1.2,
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
      return [(0.6 + r * u) * clipped(Math.cos(a)), (0.36 + (r + 0.021) * u) * clipped(Math.sin(a)), z + 0.081 * v]
    }
  }).geometry
  // 绿篱切口的枝叶朝向路口。正反面共享几何，不占用街树的随机序列。
  const sprout = ctx.prim.det.rng(931, 'hedge-ends').next
  const ends = Array.from({ length: 385 }, () => [1.08 * (sprout() - 0.5), sprout() * 0.425, sprout() * 0.058])
  const cut = ctx.scene3d.geom.parametric({
    segments: [1, 1],
    patches: ends.length,
    position(u, v, i) {
      const [x, y, r] = ends[i]
      return [x + 0.06 * u - 0.03, y + 0.076 * v, 0.009 + r * u + (r - 0.031) * v]
    }
  }).geometry
  // 每丛叶片沿叶脉从暗到亮，枝叶两面均能截获斜入射的天光。
  const leaves = m.leaf.clone()
  leaves.side = ctx.three.DoubleSide
  if (!m.vehicle.clay) {
    leaves.vertexColors = true
    for (const surface of [cut, hedge]) {
      const colors = new Float32Array(surface.attributes.position.count * 4)
      for (let i = 0; i < colors.length; i += 16) {
        const tone = 0.22 + sprout() ** 2 * 1.23
        for (let j = 0; j < 4; j++) {
          const lum = tone * (j < 2 ? 0.79 : 1.18)
          colors.set([lum, lum * (1 + sprout() * 0.18), lum * 0.77, 1], i + j * 4)
        }
      }
      surface.setAttribute('color', new ctx.three.BufferAttribute(colors, 4))
    }
  }
  for (let i = -10; i < 3; i++) {
    const z = 10 * i - 3.23
    box([0, 0.26, z], [1.39, 0.52, 8.42], m.stone)
    if (i >= -3) {
      for (const side of [-1, 1]) {
        box([side * 0.681, 0.488, z], [0.097, 0.08, 8.48], m.plaster)
        for (let j = -4; j <= 4; j++) box([side * 0.697, 0.224, z + j * 0.842], [0.011, 0.419, 0.021], m.lining)
      }
    }
    box([0, 0.736, z], [1.132, 0.521, 8.191], m.pine)
    kit.piece(line, m.pine, [0, 0.68, z])
    if (i >= -2) {
      for (const direction of [-1, 1]) {
        kit.piece(cut, leaves, [0, 0.525, z + direction * 4.096]).rotation.y = direction < 0 ? Math.PI : 0
      }
      kit.piece(hedge, leaves, [0, 0.68, z])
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
      tree(stairPlanting[i] ?? x, 0.15, z, 5 + random() * 3, i < 3 ? 'near' : z >= -50 ? 'middle' : 'far')
    }
    for (const z of [8, 1, -6, -13]) {
      if (s < 0) continue
      tree(z === 1 ? 24.1 : z === 8 ? 25 : 21, 0.17, z, 6 + random() * 2, 'near')
    }
  }
  for (const x of [-0.8, 3.6]) {
    box([x, 6.24, -1.59], [1.9, 0.47, 1.13], m.bronze)
    tree(x, 6.45, -1.59, 2.54, 'blossom')
  }
  // 樱树沿书廊外缘前移，保留原来的树冠朝向。
  tree(-22.1, 0.18, 5.75, 5.88, 'blossom', 3.66)
  tree(13.75, 0.18, -12.3, 9.65, 'autumn')
  // 楼群后退的路段延续深绿街树，远景植被不消费楼宇窗灯的随机数。
  const distant = ctx.prim.det.rng(287, 'treeline').next
  for (let j = 0; j < 12; j++) {
    const z = -24 - j * 5 - distant() * 1.2
    tree(17.15 + distant() * 1.3, 0.15, z, 8.3 + 2.2 * distant(), 'grove')
  }
  for (const side of [-1, 1]) {
    for (let i = 0; i < 16; i++) {
      const z = -85 - 5.5 * i - distant() * 1.5
      const h = (side < 0 && z > -124 ? 7.3 : 8.9) + distant() * 3
      tree(side * (14.15 + distant() * 0.95), 0, z, h, 'distant')
    }
  }
  // 延伸段的车行道止于 z=-228，在尽头与首排住宅之间留一行街树。
  for (let i = -3; i <= 3; i++) {
    tree(i * 4.3, 0, -230 - distant() * 0.85, 6 + distant() * 4, 'distant')
  }
  frontage(ctx, kit, m, random)
  library(ctx, kit, m)
}
