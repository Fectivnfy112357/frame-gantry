// 一排檐口按横向位置错峰松动，近灯的雪块偏暖。按绝对秒重取时无需预热。
export function snow(api) {
  const residual = api.particles({
    maxInstances: 3000,
    maxBytes: 121000,
    emitters: [
      {
        id: 'breeze',
        seed: 57,
        count: 3000,
        startSeconds: -1,
        spreadSeconds: 0,
        lifeSeconds: 7.25,
        origin: [0, 7.5, 20.5],
        extent: [17, 7.5, 20.5],
        velocity: [0, -0.3, 0],
        jitter: [0, 0.17, 0],
        gravity: 0.018,
        radius: 0.006,
        color: '#dbdbdc',
        opacity: 0.56
      }
    ]
  })
  const emitters = []
  for (let i = 0; i < 50; i++) {
    const x = (i - 24.5) * 0.22
    const delay = 0.17 + 0.082 * Math.sin(x * 2) + 0.13 * Math.sin(1.1 * x)
    const warm = Math.abs(Math.abs(x) - 2) < 0.78
    const base = {
      startSeconds: delay,
      spreadSeconds: 0.34,
      origin: [x, 5.61, 5.93],
      extent: [0.133, 0.105, 0.055],
      velocity: [0.11, 0.05, 1.28],
      jitter: [0.49, 0.5, 0.72],
      groundY: 0.16,
      color: warm ? '#ebbe99' : '#97bcdc'
    }
    emitters.push(
      {
        ...base,
        id: 'flakes' + i,
        seed: 570 + i,
        count: 216,
        gravity: 8.92,
        lifeSeconds: 1.64,
        radius: 0.009,
        opacity: 0.76,
        restitution: 0.18,
        impact: { count: 1, lifeSeconds: 0.31, speed: 1.68, radius: 0.014, color: '#c3dfff' }
      },
      {
        ...base,
        id: 'chunks' + i,
        seed: 719 + i,
        count: 24,
        gravity: 9.81,
        lifeSeconds: 1.51,
        radius: 0.026,
        opacity: 0.94,
        restitution: 0.24
      },
      {
        ...base,
        id: 'powder' + i,
        seed: 853 + i,
        count: 160,
        spreadSeconds: 0.43,
        gravity: 4.6,
        lifeSeconds: 2.44,
        radius: 0.107,
        velocity: [0.21, 0.12, 1.38],
        jitter: [0.94, 0.6, 0.8],
        opacity: 0.0032,
        restitution: 0.08
      },
      {
        ...base,
        id: 'mist' + i,
        seed: 984 + i,
        count: 6,
        spreadSeconds: 0.25,
        gravity: 2.85,
        lifeSeconds: 2.37,
        radius: 0.19,
        opacity: 0.009
      }
    )
  }
  const fall = api.particles({ maxInstances: 31100, maxBytes: 1300000, emitters })
  return (m, position, wind) => {
    const air = m.t < 6.25 && m.veil < 0.4
    residual.object.visible = air
    if (air) {
      residual.object.position.fromArray(position)
      residual.drawAt(m.t, wind)
    }
    const release = air && m.age > -0.05 && m.age < 3.1
    fall.object.visible = release
    if (release) {
      fall.object.position.fromArray(position)
      fall.drawAt(
        m.age,
        wind.map((v) => v * 0.18)
      )
    }
  }
}
