import { workshop } from './workshop.mjs'

// 车身截面按车尾到车头排列，四个量分别为纵向位置、半宽、下缘和上缘。
// 用超椭圆的指数控制肩线圆度，首尾零尺寸截面由参数曲面收束。
function shell(ctx, rows, power) {
  const round = (x) => Math.sign(x) * Math.pow(Math.abs(x), power)
  return ctx.scene3d.geom.parametric({
    segments: [28, rows.length - 1],
    wrapU: true,
    position(u, v, patch, i, j) {
      const [z, r, low, high] = rows[j],
        angle = u * 2 * Math.PI
      return [r * round(Math.cos(angle)), (high + low + (high - low) * round(Math.sin(angle))) / 2, z]
    }
  }).geometry
}
function wheels(ctx, object, m, bus) {
  const wheels = []
  const r = bus ? 0.47 : 0.327
  for (const z of bus ? [-3.67, 3.37] : [-1.45, 1.43]) {
    const { rod, finish } = workshop(ctx)
    for (const side of [-1, 1]) {
      const x = side * (bus ? 1.16 : 0.885)
      const axle = (width, offset, d, material) =>
        rod([x + side * offset, 0, 0], [x + side * (width + offset), 0, 0], d, material)
      axle(0.27, -0.151, r * 2, m.rubber)
      axle(0.02, 0.12, r * 1.28, m.steel)
      axle(0.013, 0.14, r * 0.94, m.joint)
      axle(0.02, 0.153, r * 0.36, m.steel)
      for (let i = 0; i < 7; i++) {
        const t = (2 * i * Math.PI) / 7
        rod(
          [x + side * 0.16, 0, 0],
          [x + side * 0.16, r * 0.58 * Math.cos(t), r * 0.58 * Math.sin(t)],
          r * 0.085,
          m.steel
        )
      }
    }
    const axle = finish()
    axle.position.set(0, r, z)
    object.add(axle)
    wheels.push(axle)
  }
  return {
    object,
    roll(distance) {
      for (const axle of wheels) axle.rotation.x = distance / r
    }
  }
}
function bus(ctx, m) {
  const kit = workshop(ctx)
  const { box, rod, piece, beam, oval } = kit
  const body = shell(
    ctx,
    [
      [-5.73, 0, 1.5, 1.5],
      [-5.71, 1.18, 0.28, 2.94],
      [-5.48, 1.24, 0.27, 3.05],
      [5.24, 1.24, 0.27, 3.05],
      [5.58, 1.2, 0.28, 2.97],
      [5.6, 0, 1.52, 1.52]
    ],
    0.21
  )
  piece(body, m.pearl)
  box([0, 1.96, 5.63], [2.2, 1.93, 0.1], m.windshield)
  box([0, 2.69, 5.698], [1.56, 0.29, 0.044], m.rubber)
  for (let i = -5; i <= 5; i++)
    for (let j = -1; j <= 1; j++)
      if ((i * i + j) % 3 !== 0) box([i * 0.119, 2.69 + 0.072 * j, 5.729], [0.075, 0.049, 0.021], m.lamp)
  box([0, 0.43, 5.56], [2.32, 0.27, 0.23], m.blue)
  box([0, 0.52, 5.69], [0.46, 0.13, 0.045], m.mint)
  box([0, 0.74, 5.69], [0.72, 0.23, 0.04], m.joint)
  for (let j = 0; j < 3; j++) box([0, 0.66 + 0.07 * j, 5.72], [0.62, 0.019, 0.02], m.steel)
  for (const s of [-1, 1]) {
    box([s * 1.247, 1.98, 0], [0.054, 1.52, 10.82], m.windshield)
    box([s * 1.243, 0.56, 0], [0.06, 0.49, 10.85], m.blue)
    box([s * 1.284, 1.24, 0], [0.024, 0.052, 10.82], m.steel)
    for (let i = -5; i <= 5; i++) box([s * 1.283, 1.98, i], [0.027, 1.5, 0.069], m.rubber)
    for (const z of [-1.47, 4.39]) {
      box([s * 1.283, 1.48, z], [0.036, 2.3, 1.12], m.windshield)
      for (const d of [-0.55, 0, 0.55]) box([s * 1.312, 1.48, z + d], [0.026, 2.32, 0.039], m.steel)
    }
    box([s * 0.91, 0.78, 5.63], [0.35, 0.14, 0.09], m.cool)
    box([s * 1.052, 0.79, 5.682], [0.078, 0.13, 0.021], m.lamp)
    beam([s * 0.18, 1.03, 5.702], [s * 0.72, 1.29, 5.703], [0.036, 0.027], m.rubber)
    rod([s * 1.17, 2.7, 5.17], [s * 1.53, 2.62, 5.84], 0.058, m.joint)
    oval([s * 1.53, 2.42, 5.84], [0.24, 0.42, 0.16], m.rubber)
  }
  box([0, 3.13, -1], [1.64, 0.22, 4.24], m.steel)
  for (let i = 0; i < 18; i++) box([0, 3.25, -2.79 + i * 0.18], [1.35, 0.05, 0.058], m.joint)
  return wheels(ctx, kit.finish(), m, true)
}
function sedan(ctx, m, paint) {
  const kit = workshop(ctx)
  const { piece, box, beam, oval } = kit
  const body = shell(
    ctx,
    [
      [-2.38, 0, 0.56, 0.56],
      [-2.32, 0.83, 0.22, 0.9],
      [-2.08, 0.947, 0.2, 1.01],
      [-1.67, 0.975, 0.18, 1.01],
      [-0.14, 0.944, 0.17, 0.96],
      [1.5, 0.963, 0.18, 0.918],
      [2.08, 0.89, 0.19, 0.79],
      [2.32, 0.69, 0.23, 0.69],
      [2.37, 0, 0.43, 0.43]
    ],
    0.45
  )
  const canopy = shell(
    ctx,
    [
      [-1.91, 0, 0.85, 0.85],
      [-1.78, 0.81, 0.88, 0.99],
      [-0.94, 0.799, 0.91, 1.39],
      [-0.52, 0.782, 0.92, 1.46],
      [0.4, 0.79, 0.93, 1.415],
      [1.19, 0.847, 0.85, 0.94],
      [1.35, 0, 0.84, 0.84]
    ],
    0.48
  )
  piece(body, paint)
  piece(canopy, m.windshield)
  oval([0, 1.412, -0.18], [1.47, 0.091, 1.21], paint)
  box([0, 0.449, 2.305], [1.13, 0.18, 0.039], m.joint)
  box([0, 0.55, -2.36], [0.46, 0.134, 0.03], m.mint)
  box([0, 0.78, -2.342], [1.38, 0.046, 0.04], m.brake)
  for (const s of [-1, 1]) {
    beam([s * 0.83, 0.956, -1.64], [s * 0.836, 0.922, 1.23], [0.039, 0.038], m.steel)
    beam([s * 0.81, 0.927, -0.21], [s * 0.731, 1.361, -0.3], [0.053, 0.06], m.joint)
    beam([s * 0.836, 0.93, 1.17], [s * 0.708, 1.334, 0.44], [0.052, 0.055], paint)
    beam([s * 0.708, 1.334, -0.86], [s * 0.824, 0.95, -1.71], [0.06, 0.07], paint)
    for (const z of [-0.85, 0.41]) box([s * 0.91, 0.823, z], [0.052, 0.034, 0.19], m.steel)
    oval([s * 0.956, 1.001, 0.64], [0.26, 0.12, 0.23], paint)
    beam([s * 0.5, 0.697, 2.295], [s * 0.878, 0.755, 2.033], [0.086, 0.069], m.cool)
    beam([s * 0.58, 0.79, -2.316], [s * 0.855, 0.804, -2.238], [0.101, 0.08], m.brake)
  }
  return wheels(ctx, kit.finish(), m, false)
}

export function traffic(ctx, scene, m) {
  const fleet = []
  function lane({ object, roll }, x, z, speed) {
    const duration = ctx.frames / ctx.fps
    const route = ctx.scene3d.geom.route(
      [
        [x, 0, z],
        [x, 0, z + Math.sign(speed) * 80]
      ],
      0,
      [{ fromSeconds: 0, toSeconds: duration, metresPerSecond: Math.abs(speed) }]
    )
    scene.add(object)
    fleet.push((seconds) => {
      const { position, tangent, arcLength } = route.at(seconds)
      object.position.fromArray(position)
      object.rotation.y = Math.atan2(tangent[0], tangent[2])
      roll(arcLength)
    })
  }
  lane(bus(ctx, m), -6.3, 7.4, 6)
  lane(sedan(ctx, m, m.pearl), -2.76, 21.3, 8)
  lane(sedan(ctx, m, m.black), 2.71, 16.8, -9.5)
  lane(sedan(ctx, m, m.silver), 6.2, 8, -8.5)
  lane(sedan(ctx, m, m.pearl), 9.8, 5, -7)
  lane(sedan(ctx, m, m.pearl), 2.75, 0.5, -7.5)
  lane(sedan(ctx, m, m.silver), -2.75, -4.5, 8.1)
  lane(sedan(ctx, m, m.red), -9.78, -14, 9.4)
  lane(sedan(ctx, m, m.pearl), 6.2, 31.4, -10)
  lane(sedan(ctx, m, m.black), 9.8, 36, -9.2)
  lane(sedan(ctx, m, m.black), -6.28, -26.4, 9.4)
  return (seconds) => fleet.forEach((move) => move(seconds))
}
