import { workshop } from './workshop.mjs'

// 车身截面从后向前排列。带轮拱的截面只抬高侧裙，两轮之间仍有完整的地板。
export function shell(ctx, rows, power) {
  const round = (x) => Math.sign(x) * Math.abs(x) ** power
  return ctx.scene3d.geom.parametric({
    segments: [36, rows.length - 1],
    wrapU: true,
    position(u, v, patch, i, j) {
      const [z, r, low, high] = rows[j]
      const angle = u * Math.PI * 2,
        side = round(Math.cos(angle))
      const height = (1 + round(Math.sin(angle))) / 2
      return [r * side * (1 - 0.046 * (1 - height)), low + (high - low) * height, z]
    }
  }).geometry
}

// 半径从侧壁过渡到胎冠。半轴节点可独立转动，轮辐和胎面接触点共用行驶里程。
function tires(ctx, radius) {
  const profile = [
    [-0.13, 0.65],
    [-0.128, 0.85],
    [-0.096, 0.988],
    [-0.075, 1],
    [0.075, 1],
    [0.096, 0.988],
    [0.128, 0.85],
    [0.13, 0.65]
  ]
  return ctx.scene3d.geom.parametric({
    segments: [24, profile.length - 1],
    wrapU: true,
    position(u, v, part, i, j) {
      const [x, r] = profile[j]
      return [x, r * radius * Math.cos(u * 2 * Math.PI), r * radius * Math.sin(u * 2 * Math.PI)]
    }
  }).geometry
}

export function chassis(ctx, object, m, bus, headlights) {
  const axles = []
  const r = bus ? 0.475 : 0.333
  const tire = tires(ctx, r)
  for (const z of bus ? [-3.67, 3.37] : [-1.45, 1.43]) {
    const { piece, rod, beam, finish } = workshop(ctx)
    for (const side of [-1, 1]) {
      const x = side * (bus ? 1.14 : 0.853)
      piece(tire, m.rubber, [x, 0, 0])
      const hub = (left, right, d, mat) => rod([x + side * left, 0, 0], [x + side * right, 0, 0], d, mat)
      hub(-0.132, 0.13, r * 1.34, m.vehicle.chrome)
      hub(0.13, 0.133, r * 1.19, m.joint)
      hub(0.133, 0.154, r * 0.38, m.vehicle.chrome)
      for (let i = 0; i < (bus ? 8 : 7); i++) {
        const t = (i * Math.PI * 2) / (bus ? 8 : 7)
        beam(
          [x + side * 0.143, r * 0.16 * Math.cos(t), r * 0.16 * Math.sin(t)],
          [x + side * 0.137, r * 0.625 * Math.cos(t + 0.18), r * 0.625 * Math.sin(t + 0.18)],
          [0.024, bus ? 0.05 : 0.031],
          m.steel
        )
      }
    }
    const axle = finish()
    axle.position.set(0, r, z)
    object.add(axle)
    axles.push(axle)
  }
  // 灯具和瞄准点都在局部车架内。主车的近光束负责照亮路面，远景只保留发光灯芯以控制积分方差。
  if (headlights && !m.vehicle.clay) {
    for (const side of [-1, 1]) {
      const x = side * (bus ? 0.87 : 0.678),
        y = bus ? 0.77 : 0.642,
        z = bus ? 5.805 : 2.39
      const light = new ctx.three.SpotLight(bus ? 0xffcf88 : 0xffdfa9, bus ? 112 : 86, 12, 0.342, 0.62, 2)
      light.position.set(x, y, z)
      light.target.position.set(x + side * 0.18, 0, z + 4.6)
      object.add(light, light.target)
    }
  }
  return {
    object,
    roll(distance) {
      for (const axle of axles) axle.rotation.x = distance / r
    }
  }
}
