// shot.character：角色（躯干 + 头 + 四肢的程序化装配件）——三维对象那一档里的「人形主语」。
// 关节角由项目时钟的局部秒数算出，不累加；任意时刻可独立取回。
export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    if (!three || !scene || !camera || !material) throw new Error('shot.character requires the three channel')
    opts.light('key')
    opts.light('fill')
    opts.light('ambient')

    const floor = new three.Mesh(new three.PlaneGeometry(14, 14), material('color.surface'))
    floor.receiveShadow = true
    floor.rotation.x = -Math.PI / 2
    floor.position.y = -1.05
    scene.add(floor)

    const rig = new three.Group()
    const torso = new three.Mesh(new three.BoxGeometry(0.72, 0.95, 0.4), material('color.accent'))
    torso.position.y = 0.1
    torso.castShadow = true
    const head = new three.Mesh(new three.SphereGeometry(0.3, 20, 16), material('color.text'))
    head.position.y = 0.86
    head.castShadow = true
    rig.add(torso, head)

    // 肩关节：上臂挂在肩点，绕 x 轴摆动
    const arms = []
    for (let i = 0; i < 2; i++) {
      const shoulder = new three.Group()
      shoulder.position.set(i === 0 ? -0.46 : 0.46, 0.5, 0)
      const upper = new three.Mesh(new three.BoxGeometry(0.18, 0.62, 0.18), material('color.muted'))
      upper.position.y = -0.3
      upper.castShadow = true
      shoulder.add(upper)
      rig.add(shoulder)
      arms.push(shoulder)
    }
    // 髋关节：大腿挂在髋点
    const legs = []
    for (let i = 0; i < 2; i++) {
      const hip = new three.Group()
      hip.position.set(i === 0 ? -0.19 : 0.19, -0.55, 0)
      const thigh = new three.Mesh(new three.BoxGeometry(0.22, 0.72, 0.22), material('color.muted'))
      thigh.position.y = -0.36
      thigh.castShadow = true
      hip.add(thigh)
      rig.add(hip)
      legs.push(hip)
    }
    scene.add(rig)

    camera.position.set(0.4, 0.5, 3.6)
    camera.lookAt(0, 0.1, 0)
    el.__character = { rig, arms, legs, head, camera }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__character
    if (!st) return
    const seconds = ctx.clock.localFrame / ctx.clock.fps
    const t = seconds * Math.PI
    const swing = Math.sin(t)
    st.arms[0].rotation.x = swing * 0.55
    st.arms[1].rotation.x = -swing * 0.55
    st.legs[0].rotation.x = -swing * 0.32
    st.legs[1].rotation.x = swing * 0.32
    st.rig.position.y = Math.sin(t * 2) * 0.04
    st.head.rotation.y = Math.sin(t) * 0.35
    st.camera.position.z = 3.6 - Math.sin(t) * 0.5
    st.camera.lookAt(0, 0.1, 0)
  }
}
