// shot.prop：道具（台座 + 环 + 顶件 + 球组成的程序化器物）——三维对象那一档里最基础的一枚。
// 外观参数经 opts.material/light 从主题取；运动由项目时钟的局部秒数算出。
// 声明输入 label = 顶件的形态（cone / sphere / cube）；未声明或未识别 = cone。
// 三种顶件都 castShadow，投影与遮挡关系不随 label 丢失。
const TOP = { cone: 'cone', spike: 'cone', sphere: 'sphere', ball: 'sphere', cube: 'cube', box: 'cube' }

export default {
  mount(el: any, opts: any) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    if (!three || !scene || !camera || !material) throw new Error('shot.prop requires the three channel')
    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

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

    const raw = opts && opts.slots && typeof opts.slots.label === 'string' ? opts.slots.label : ''
    const top = TOP[raw.trim().toLowerCase() as keyof typeof TOP] ?? 'cone'

    // 器物：环 + 顶件 + 球，三件绕同一轴心
    const body = new three.Group()
    body.position.y = 0.05
    const ring = new three.Mesh(new three.TorusGeometry(0.72, 0.1, 14, 40), material('color.accent'))
    ring.rotation.x = Math.PI / 2
    ring.castShadow = true
    const head =
      top === 'sphere'
        ? new three.Mesh(new three.SphereGeometry(0.45, 24, 18), material('color.text'))
        : top === 'cube'
          ? new three.Mesh(new three.BoxGeometry(0.72, 0.72, 0.72), material('color.text'))
          : new three.Mesh(new three.ConeGeometry(0.42, 0.9, 24), material('color.text'))
    head.position.y = 0.55
    head.castShadow = true
    const core = new three.Mesh(new three.SphereGeometry(0.3, 20, 16), material('color.accent'))
    core.position.y = -0.18
    core.castShadow = true
    body.add(ring, head, core)
    scene.add(body)

    camera.position.set(0, 0.75, 5.2)
    camera.lookAt(0, 0.1, 0)
    el.__prop = { body, ring, head, camera, top }
  },

  drawAt(ctx: any) {
    const st = ctx.el && ctx.el.__prop
    if (!st) return
    const t = ((ctx.clock.localFrame / ctx.clock.fps) % 2) / 2
    // 器物绕轴慢转：由局部秒数直接求角度，不逐帧累加
    st.body.rotation.y = t * Math.PI * 2
    st.ring.rotation.z = t * Math.PI * 4
    st.head.rotation.y = -t * Math.PI * 2
    // 相机做一次极轻的环绕：任意帧都可独立取回
    const orbit = Math.sin(t * Math.PI * 2) * 0.5
    st.camera.position.x = orbit
    st.camera.position.z = 5.2 - Math.sin(t * Math.PI) * 0.8
    st.camera.lookAt(0, 0.1, 0)
  }
}
