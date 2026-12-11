// shot.scale-flight：尺度参照 + 速度/高度响应（A03 的随包 3D 样片）。
//
// 画面里三样东西是证据：
//   1 参照杆：两根 1.0 场景单位高的立柱（y 从 -1 到 0，z=-1.5，x=±2.5）——引擎声明的 referenceHeight
//     与它对应，成片里量出来的柱高要能对上声明的像素比例；
//   2 尾迹：craft 后方一根沿 -x 的条状体，长度与不透明度随速度封顶（cap 由声明给，组件只按同一口径近似）；
//   3 遮挡响应：craft 飞到立柱（x=0, z=+1.2，位于相机与 craft 之间）后面时，前方 z=+1.5 出现一枚
//     强调色标记——被挡住也看得见「它在那儿」。
//
// 组件不设相机：机位由装配的 scale/view 解出、宿主逐帧应用（A03 的 C 段）。这是有意的——
// 相机一旦由组件自设，声明的尺度就不可核对了。
export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const material = opts && opts.material
    if (!three || !scene || !material) throw new Error('shot.scale-flight requires the three channel')
    opts.light('key')
    opts.light('fill')
    opts.light('ambient')

    const ground = new three.Mesh(new three.PlaneGeometry(30, 30), material('color.surface'))
    ground.rotation.x = -Math.PI / 2
    ground.position.y = -1
    scene.add(ground)

    // 参照杆：1.0 场景单位高（-1..0），杆身上每 0.2 一段刻度环
    const masts = []
    for (const x of [-2.5, 2.5]) {
      const mast = new three.Mesh(new three.BoxGeometry(0.09, 1.0, 0.09), material('color.muted'))
      mast.position.set(x, -0.5, -1.5)
      scene.add(mast)
      masts.push(mast)
      for (let k = 1; k <= 4; k++) {
        const tick = new three.Mesh(new three.BoxGeometry(0.22, 0.02, 0.02), material('color.text'))
        tick.position.set(x, -1 + k * 0.2, -1.5)
        scene.add(tick)
      }
    }

    // 遮挡柱：在相机与 craft 之间
    const pillar = new three.Mesh(new three.BoxGeometry(0.42, 2.0, 0.42), material('color.surface'))
    pillar.position.set(0, 0, 1.2)
    scene.add(pillar)

    const craft = new three.Mesh(new three.BoxGeometry(0.5, 0.25, 0.35), material('color.text'))
    craft.position.set(-3, 0, 0)
    scene.add(craft)

    const trail = new three.Mesh(new three.BoxGeometry(1, 0.07, 0.09), material('color.accent'))
    trail.position.set(-3, 0, 0)
    scene.add(trail)

    // 遮挡响应标记：在被遮住时出现在遮挡柱前方，与被挡对象同 x/y
    const marker = new three.Mesh(new three.BoxGeometry(0.6, 0.6, 0.04), material('color.accent'))
    marker.position.set(0, 0, 1.5)
    marker.visible = false
    scene.add(marker)

    el.__scaleFlight = { craft, trail, marker, masts }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__scaleFlight
    if (!st) return
    const slots = ctx.slots || {}
    const speed = typeof slots.speed === 'number' ? slots.speed : 12
    const altitude = typeof slots.altitude === 'number' ? slots.altitude : 0.4
    const f = ctx.frameIndex % 48
    const t = f / 47
    const x = -3 + 6 * t
    st.craft.position.set(x, altitude - 0.4, 0)
    // 尾迹：长度随速度增长并封顶在 1.8 单位；起点贴住 craft 尾部
    const len = Math.min(1.8, 0.06 * speed)
    st.trail.scale.x = Math.max(0.02, len)
    st.trail.position.set(x - 0.25 - len / 2, altitude - 0.4, 0)
    st.trail.visible = len > 0.05
    // 遮挡响应：|x| < 0.5 时 craft 被柱挡住，标记亮起
    const hidden = Math.abs(x) < 0.5
    st.marker.visible = hidden
    st.marker.position.set(x, altitude - 0.4, 1.5)
  }
}
