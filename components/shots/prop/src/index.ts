// shot.prop：道具（台座 + 环 + 锥 + 球组成的程序化器物）——三维对象那一档里最基础的一枚。
// 外观参数全部经 opts.material/light 从主题取（LINT-THEME-006/007）；运动只由 frameIndex 算出。
export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    if (!three || !scene || !camera || !material) throw new Error('shot.prop requires the three channel')
    opts.light('key')
    opts.light('fill')
    opts.light('ambient')

    // 台座与地面：几何尺寸是常量，材质与光照走受控入口
    const ground = new three.Mesh(new three.PlaneGeometry(14, 14), material('color.surface'))
    ground.receiveShadow = true
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -0.9
    scene.add(ground)

    const pedestal = new three.Mesh(new three.CylinderGeometry(1.15, 1.35, 0.36, 28), material('color.muted'))
    pedestal.position.y = -0.72
    pedestal.castShadow = true
    pedestal.receiveShadow = true
    scene.add(pedestal)

    // 器物：环 + 锥 + 球，三件绕同一轴心
    const body = new three.Group()
    body.position.y = 0.05
    const ring = new three.Mesh(new three.TorusGeometry(0.72, 0.1, 14, 40), material('color.accent'))
    ring.rotation.x = Math.PI / 2
    ring.castShadow = true
    const cone = new three.Mesh(new three.ConeGeometry(0.42, 0.9, 24), material('color.text'))
    cone.position.y = 0.55
    cone.castShadow = true
    const core = new three.Mesh(new three.SphereGeometry(0.3, 20, 16), material('color.accent'))
    core.position.y = -0.18
    core.castShadow = true
    body.add(ring, cone, core)
    scene.add(body)

    camera.position.set(0, 0.75, 5.2)
    camera.lookAt(0, 0.1, 0)
    el.__prop = { body, ring, cone, camera }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__prop
    if (!st) return
    const f = ctx.frameIndex % 48
    const t = f / 48
    // 器物绕轴慢转：转一圈由帧号决定，不累加角速度
    st.body.rotation.y = t * Math.PI * 2
    st.ring.rotation.z = t * Math.PI * 4
    st.cone.rotation.y = -t * Math.PI * 2
    // 相机做一次极轻的环绕：任意帧都可独立取回
    const orbit = Math.sin(t * Math.PI * 2) * 0.5
    st.camera.position.x = orbit
    st.camera.position.z = 5.2 - Math.sin(t * Math.PI) * 0.8
    st.camera.lookAt(0, 0.1, 0)
  }
}
