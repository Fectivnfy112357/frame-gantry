// 3D 场景组件：模型（程序化几何）+ 材质 + 灯光 + 阴影 + 后处理 + 相机推拉。
// 全部外观参数来自主题（ctx.material/light/post 内部按 token 取值），组件不传数字与色值（LINT-THEME-006）。
// 运动由项目时钟的局部秒数计算，不保留跨帧累加状态。
// 声明输入 label = 被环绕的主体形态（cube / sphere / torus / cylinder）；未声明或未识别 = cube。
// 相机与透视始终跟着同一个主体（每实例只挂一个主体），换 label 换的是主体本身。
const SUBJECT = {
  cube: 'cube',
  box: 'cube',
  sphere: 'sphere',
  ball: 'sphere',
  torus: 'torus',
  ring: 'torus',
  cylinder: 'cylinder',
  tube: 'cylinder'
}

export default {
  mount(el: any, opts: any) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    const light = opts && opts.light
    if (!three || !scene || !camera || !material) return

    light('key').position.set(3, 4, 5)
    light('fill').position.set(-4, 2, -3)
    light('ambient')

    const raw = opts && opts.slots && typeof opts.slots.label === 'string' ? opts.slots.label : ''
    const subject = SUBJECT[raw.trim().toLowerCase() as keyof typeof SUBJECT] ?? 'cube'
    const geometry =
      subject === 'sphere'
        ? new three.SphereGeometry(0.95, 28, 20)
        : subject === 'torus'
          ? new three.TorusGeometry(0.85, 0.3, 18, 40)
          : subject === 'cylinder'
            ? new three.CylinderGeometry(0.85, 0.85, 1.6, 28)
            : new three.BoxGeometry(1.6, 1.6, 1.6)
    const body = new three.Mesh(geometry, material('color.accent'))
    body.castShadow = true
    scene.add(body)

    const ground = new three.Mesh(new three.PlaneGeometry(12, 12), material('color.surface'))
    ground.receiveShadow = true
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -1.6
    scene.add(ground)

    const ring = new three.Mesh(new three.BoxGeometry(2.6, 0.08, 2.6), material('color.text'))
    ring.position.y = 1.4
    ring.castShadow = true
    scene.add(ring)

    el.__orbit = { body, ring, camera, subject }
  },

  drawAt(ctx: any) {
    const st = ctx.el && ctx.el.__orbit
    if (!st) return
    const t = ((ctx.clock.localFrame / ctx.clock.fps) % 2) / 2
    const spin = t * Math.PI * 2
    st.body.rotation.y = spin
    st.body.rotation.x = spin * 0.35
    st.body.position.y = Math.sin(spin) * 0.3
    st.ring.position.y = 1.4 + Math.cos(spin) * 0.2
    // 相机推拉 + 轻微横移：z 轴推拉是架构 12.3#5 的验收项
    st.camera.position.z = 6 - Math.sin(t * Math.PI) * 2
    st.camera.position.x = Math.sin(spin) * 1.2
    st.camera.lookAt(0, 0, 0)
  }
}
