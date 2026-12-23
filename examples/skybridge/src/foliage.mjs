const tau = 2 * Math.PI

// 主枝数、侧梢数、每梢叶片数、叶长。远处以更稀疏的复叶表示枝条，所有尺度都保留枝间透光。
const sprays = {
  autumn: [13, 9, 36, 0.035],
  blossom: [12, 7, 32, 0.042],
  bud: [9, 5, 15, 0.054],
  near: [11, 6, 18, 0.057],
  middle: [9, 5, 14, 0.073],
  far: [7, 4, 9, 0.096],
  grove: [8, 5, 13, 0.054],
  distant: [6, 4, 7, 0.086]
}

// 一个原型包含从枝心长出的细枝、侧梢和叶片，共用一次参数曲面装配。
// 展开叶片取菱形，侧梢两面交叉，沿枝尖收窄。两个材质模式使用相同拓扑。
function branch(ctx, spray, mode, variant, clay) {
  const T = ctx.three
  const next = ctx.prim.det.rng(variant, 'shoot-' + mode).next
  const [arms, forks, count, size] = sprays[mode]
  const petals = mode === 'blossom' || mode === 'bud'
  const leaves = []
  const bark = new T.Color(0x594231)
  const wood = (a, b, r) => {
    const vein = b.clone().sub(a)
    const side = new T.Vector3(-vein.z, 0, vein.x).normalize().multiplyScalar(r)
    const second = new T.Vector3().crossVectors(vein, side).normalize().multiplyScalar(r)
    for (const width of [side, second]) leaves.push({ a, vein, width, color: bark, stem: true })
  }
  for (let i = 0; i < arms; i++) {
    const [azimuth, altitude, length] = spray[i + variant * arms]
    const angle = i * 2.4 + 0.32 * azimuth
    const arm = new T.Vector3(Math.cos(angle), 0.31 + altitude * 0.84, Math.sin(angle)).multiplyScalar(
      0.24 + 0.33 * length
    )
    const base = new T.Vector3()
    wood(base, arm, 0.008)
    for (let j = 0; j < forks; j++) {
      const t = (j + 0.6) / forks
      const start = base.clone().lerp(arm, t)
      const heading = angle + (j % 2 ? 1 : -1) * (0.5 + next() * 0.98)
      const shoot = new T.Vector3(Math.cos(heading), next() * 1.65 - 0.27, Math.sin(heading)).multiplyScalar(
        0.066 + 0.102 * next()
      )
      const end = start.clone().add(shoot)
      wood(start, end, 0.0038)
      const hue = next()
      for (let k = 0; k < count; k++) {
        const phase = 2.4 * k + heading + next() * 0.62
        const span = 0.055 + next() * 0.088
        const offset = new T.Vector3(Math.cos(phase) * span, (next() - 0.46) * 0.236, Math.sin(phase) * span)
        const a = start.clone().lerp(end, Math.sqrt(next())).addScaledVector(offset, Math.sqrt(next()))
        const vein = offset.normalize().multiplyScalar(size * (0.67 + next() * 0.78))
        const width = new T.Vector3(-Math.sin(phase), 0, Math.cos(phase))
          .applyAxisAngle(offset.clone().normalize(), next() * 2.5 - 1.25)
          .multiplyScalar(size * (0.38 + next() * 0.36))
        const shade = 0.67 + next() * 0.51 + 0.48 * a.y
        let color
        if (petals) {
          const green = k % 8 === 0
          color = new T.Color(green ? 0x637334 : 0xd46986)
          if (!green) color.lerp(new T.Color(0xffc0c7), 0.25 * hue + 0.75 * next())
        } else if (mode === 'autumn') {
          color = new T.Color(0xb46312).lerp(new T.Color(0xffc639), 0.22 + 0.45 * hue + 0.31 * next())
        } else {
          color = new T.Color(variant % 2 ? 0x193a29 : 0x1d3821).lerp(
            new T.Color(mode === 'distant' || mode === 'grove' ? 0x476232 : 0x798138),
            0.52 * hue + 0.28 * next()
          )
        }
        leaves.push({ a, vein, width, color: color.multiplyScalar(shade) })
      }
    }
  }
  const geometry = ctx.scene3d.geom.parametric({
    segments: [1, 1],
    patches: leaves.length,
    position(u, v, i) {
      const { a, vein, width, stem } = leaves[i]
      if (stem)
        return a
          .clone()
          .addScaledVector(vein, v)
          .addScaledVector(width, (2 * u - 1) * (1 - 0.65 * v))
          .toArray()
      return a
        .clone()
        .addScaledVector(vein, u + v - 1)
        .addScaledVector(width, u - v)
        .toArray()
    }
  }).geometry
  if (!clay) {
    const tone = new Float32Array(leaves.length * 16)
    for (const [i, leaf] of leaves.entries()) {
      for (let j = 0; j < 4; j++) {
        const w = j === 0 ? 0.65 : j === 3 ? 1.18 : 0.96
        const { r, g, b } = leaf.color
        tone.set([r * w, g * w, b * w, 1], 16 * i + 4 * j)
      }
    }
    geometry.setAttribute('color', new T.BufferAttribute(tone, 4))
  }
  return geometry
}

export function foliage(ctx, kit, m, random) {
  const spray = Array.from({ length: 340 }, () => [random() * tau, random() - 0.5, random() * 0.38])
  const clay = m.vehicle.clay
  const leaf = m.leaf.clone()
  leaf.vertexColors = !clay
  if (!clay) leaf.color.set(0xffffff)
  leaf.side = ctx.three.DoubleSide
  leaf.roughness = 0.86
  const prototypes = new Map()
  function sprig(mode, index, p, s, angle) {
    const variant = index % 3
    const key = mode + variant
    if (!prototypes.has(key)) prototypes.set(key, branch(ctx, spray, mode, variant, clay))
    kit.piece(prototypes.get(key), leaf, p, [s, s * (0.91 + 0.16 * Math.sin(angle)), s]).rotation.y = angle
  }
  const groveRng = ctx.prim.det.rng(74, 'avenue-grove').next
  function tree(x, y, z, h, mode, phaseZ = z) {
    const far = mode === 'distant' || mode === 'grove'
    const next = far ? groveRng : random
    const golden = mode === 'autumn',
      blooming = mode === 'blossom'
    const crown = h * (golden ? 0.23 : blooming ? 0.306 : far ? 0.317 : 0.285)
    const limbs = far ? 4 : 6
    kit.rod([x, y, z], [x - 0.12, y + 0.79 * h, z], h * 0.029, m.bark)
    for (let i = 0; i < limbs; i++) {
      const a = i * 2.4 + phaseZ * 0.59 + next() * 0.65
      const spread = golden ? 1.05 - 0.105 * i : blooming ? 0.74 : 1
      const tip = [
        x + Math.cos(a) * h * 0.159 * spread,
        y + h * ((far ? 0.45 : 0.56) + ((far ? 0.47 : 0.32) * i) / limbs + 0.084 * next()),
        z + Math.sin(a) * h * 0.19 * spread
      ]
      const start = [x - 0.07, y + h * (0.34 + (0.21 * i) / limbs), z]
      const joint = [0.62 * tip[0] + 0.38 * start[0], tip[1] - 0.105 * h, 0.62 * tip[2] + 0.38 * z]
      kit.rod(start, joint, h * 0.013, m.bark)
      kit.rod(joint, tip, h * 0.007, m.bark)
      const s = crown * (1 + next() * 0.28)
      sprig(mode, i, tip, s, a)
      if (blooming) {
        // 花枝在接近枝梢处再分出两杈，填补枝心与外围花簇之间的空档。
        for (const side of [-1, 1]) {
          const bud = [
            joint[0] + side * s * 0.214 * Math.sin(a),
            joint[1] + s * (side < 0 ? 0.24 : 0.51),
            joint[2] - side * s * 0.214 * Math.cos(a)
          ]
          kit.rod(joint, bud, h * 0.006, m.bark)
          sprig('bud', i + (side < 0 ? 2 : 1), bud, s * 0.88, a + side * 1.45)
        }
      }
    }
    if (golden) {
      for (const [i, [dx, dy, dz, r]] of [
        [-0.064, 0.88, 0.053, 0.76],
        [0.059, 0.934, -0.022, 0.6],
        [0.022, 1.004, 0.01, 0.42]
      ].entries()) {
        const tip = [x + dx * h, y + dy * h, z + dz * h]
        kit.rod([x - 0.12, y + 0.74 * h, z], tip, h * 0.007, m.bark)
        sprig(mode, i, tip, crown * r, dy * 9)
      }
    }
  }
  return tree
}
