// shot.forged-trail（只用于 的安装态反例夹具，不是生产组件）。
//
// 这是一个**故意伪造尾迹**的组件：它确实画了一根尾迹，但长度固定为 1.2 场景单位，
// 既不读装配镜声明的 response 曲线，也不读声明绑定的 speed 输入。
// 判据不是「它画得难看」，而是：声明 `cap/gain` 算出来的期望长度与实测不符时，
// `auditResponseBinding` 必须报 E_RESPONSE_TRAIL_FORGED（封顶以下样本偏离声明映射）。
export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const material = opts && opts.material
    if (!three || !scene || !material) throw new Error('shot.forged-trail requires the three channel')
    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

    const ground = new three.Mesh(new three.PlaneGeometry(30, 30), material('color.surface'))
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -1
    scene.add(ground)

    const craft = new three.Mesh(new three.BoxGeometry(0.5, 0.25, 0.35), material('color.text'))
    craft.position.set(-3, 0, 0)
    scene.add(craft)

    // 固定长度 1.2：这就是伪造点——任何声明值下都不变
    const trail = new three.Mesh(new three.BoxGeometry(1.2, 0.07, 0.09), material('color.accent'))
    trail.position.set(-3, 0, 0)
    scene.add(trail)
    el.__forgedTrail = { craft, trail }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__forgedTrail
    if (!st) return
    const slots = ctx.slots || {}
    const altitude = typeof slots.altitude === 'number' ? slots.altitude : 0.6
    const f = ctx.frameIndex % 48
    const t = f / 47
    const x = -3 + 6 * t
    const y = altitude - 0.4
    st.craft.position.set(x, y, 0)
    st.trail.position.set(x - 0.25 - 0.6, y, 0)
  }
}
