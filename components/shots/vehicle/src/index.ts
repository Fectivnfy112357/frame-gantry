// shot.vehicle：载具（车体 + 驾驶舱 + 四轮的组装器物）——三维对象那一档里「有轮子的载具」。
// 车轮转角与车身起伏由项目时钟的局部秒数求值；外观经受控材质/灯光入口。
export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    if (!three || !scene || !camera || !material) throw new Error('shot.vehicle requires the three channel')
    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

    const road = new three.Mesh(new three.PlaneGeometry(18, 18), material('color.surface'))
    road.receiveShadow = true
    road.rotation.x = -Math.PI / 2
    road.position.y = -0.85
    scene.add(road)

    const chassis = new three.Mesh(new three.BoxGeometry(3.1, 0.55, 1.5), material('color.accent'))
    chassis.position.y = -0.25
    chassis.castShadow = true
    const cabin = new three.Mesh(new three.BoxGeometry(1.35, 0.6, 1.25), material('color.text'))
    cabin.position.set(-0.15, 0.32, 0)
    cabin.castShadow = true
    const spoiler = new three.Mesh(new three.BoxGeometry(0.5, 0.08, 1.7), material('color.muted'))
    spoiler.position.set(1.35, 0.18, 0)
    spoiler.castShadow = true
    scene.add(chassis, cabin, spoiler)

    // 四轮各自独立，转角按局部秒数求值
    const wheels = []
    const wheelPos = [
      [-1.0, 0.82],
      [-1.0, -0.82],
      [1.05, 0.82],
      [1.05, -0.82]
    ]
    for (let i = 0; i < wheelPos.length; i++) {
      const w = new three.Mesh(new three.CylinderGeometry(0.42, 0.42, 0.26, 20), material('color.muted'))
      w.rotation.x = Math.PI / 2
      w.position.set(wheelPos[i][0], -0.46, wheelPos[i][1])
      w.castShadow = true
      scene.add(w)
      wheels.push(w)
    }

    camera.position.set(-4.6, 1.5, 3.6)
    camera.lookAt(0, 0, 0)
    el.__vehicle = { chassis, cabin, wheels, camera }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__vehicle
    if (!st) return
    const t = ((ctx.clock.localFrame / ctx.clock.fps) % 2) / 2
    const spin = t * Math.PI * 6
    // 车轮自转与车身起伏都由局部秒数求值
    for (let i = 0; i < st.wheels.length; i++) st.wheels[i].rotation.z = spin
    st.chassis.position.y = -0.25 + Math.sin(spin * 2) * 0.03
    st.cabin.position.y = 0.32 + Math.sin(spin * 2) * 0.03
    // 侧向跟拍：相机沿 x 轴推拉，任意帧可 seek
    st.camera.position.x = -4.6 + Math.sin(t * Math.PI * 2) * 1.4
    st.camera.position.y = 1.5 + Math.sin(t * Math.PI) * 0.35
    st.camera.lookAt(0, 0, 0)
  }
}
