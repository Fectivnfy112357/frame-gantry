// 抛光地面只读取反射，不构造水体、入水事件或粒子。
export default {
  mount(el, o) {
    const { three: T, scene, scene3d: k } = o
    const frame = k.structure()
    const { box, beam } = frame
    const ink = k.surface({ kind: 'stone', color: 'color.muted' })
    const brass = k.surface({ kind: 'metal', color: 'color.warning', wear: 0.08 })
    const porcelain = k.surface({ kind: 'stone', color: 'color.text' })
    const light = (token, power) =>
      new T.MeshBasicMaterial({ color: new T.Color(o.material(token).color).multiplyScalar(power) })
    const lens = light('color.accent', 2.8),
      white = light('color.text', 3)
    o.light('ambient')
    o.light('fill')
    const sun = o.light('key')
    sun.position.set(-5, 9, 4)
    Object.assign(sun.shadow.camera, { left: -10, right: 10, top: 10, bottom: -10, near: 0.1, far: 32 })
    sun.shadow.normalBias = 0.015
    scene.add(k.polishedFloor('floor', [38, 38], 'color.muted'))
    box([0, 3, -7], [28, 7, 0.6], ink)
    for (let i = -12; i <= 12; i++) {
      box([i, 2.8, -6.5], [0.16, 5.7, 0.26], brass)
      box([i + 0.32, 3, -6.55], [0.06, 6, 0.1], white)
    }
    for (let i = 0; i < 9; i++) {
      const z = -6 + i * 1.28
      for (const side of [-1, 1]) {
        beam([side * 5, 0, z], [side * 4, 4.8, z], [0.32, 0.42], porcelain)
        beam([side * 4, 4.8, z], [0, 5.5, z], [0.2, 0.38], porcelain)
        beam([side * 4.05, 0, z], [side * 3.94, 3, z], [0.07, 0.07], white)
      }
    }
    for (const x of [-2, 1.7]) {
      box([x, 1.6, 1.8], [0.39, 3.2, 0.57], ink)
      box([x - 0.16, 1.59, 2.106], [0.034, 3.12, 0.036], brass)
    }
    scene.add(frame.build())
    const sculpture = k.structure()
    sculpture.box([0, 1.55, 0], [0.94, 3.1, 0.94], lens)
    for (let i = 0; i < 7; i++) sculpture.box([0, 0.15 + 0.44 * i, 0], [0.96, 0.055, 0.96], ink)
    sculpture.box([0, 3.15, 0], [0.61, 0.1, 0.61], white)
    el.subject = sculpture.build()
    scene.add(el.subject)
  },
  drawAt({ el, frameIndex, frames, camera }) {
    const t = frameIndex / Math.max(1, frames - 1)
    el.subject.position.x = -3.6 + t * 7.2
    el.subject.rotation.y = frameIndex * 0.032
    camera.position.set((t - 0.5) * 1.55, 2.7, 11.5 - 1.2 * t)
    camera.lookAt(0, 0.07, 0)
  }
}
