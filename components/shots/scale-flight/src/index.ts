// shot.scale-flight：尺度参照 + 速度/高度响应。
//
// 画面里四样东西是证据：
//   1 参照杆：两根 1.0 场景单位高的立柱（y 从 -1 到 0，z=-1.5，x=±2.5）——引擎声明的 referenceHeight
//     与它对应，成片里量出来的柱高要能对上声明的像素比例；
//   2 尾迹：craft 后方一根沿 -x 的条状体，长度与不透明度**只**来自声明的响应值
//     （ctx.response：镜声明的 curve/gain/cap 解出来的），组件不留自己的封顶常量；
//   3 材质响应板：固定位置的一块板，材质参数（自发光强度、粗糙度偏移）随绑定量变化——
//     位置不动才能在同一个屏幕区域里量出「材质真的变了」；
//   4 遮挡响应：craft 飞到立柱（x=0, z=+1.2，位于相机与 craft 之间）后面时，前方 z=+1.5 出现一枚
//     强调色标记——被挡住也看得见「它在那儿」。
//
// 组件不设相机：机位由装配的 scale/view 解出、宿主逐帧应用。相机一旦由组件自设，
// 声明的尺度就不可核对了。响应同理：解算在引擎（response-track.ts），组件只负责把值落到自己的网格与材质上。
export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const material = opts && opts.material
    if (!three || !scene || !material) throw new Error('shot.scale-flight requires the three channel')
    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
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

    const trailMaterial = material('color.accent')
    trailMaterial.transparent = true
    const trail = new three.Mesh(new three.BoxGeometry(1, 0.07, 0.09), trailMaterial)
    trail.position.set(-3, 0, 0)
    scene.add(trail)

    // 遮挡响应标记：在被遮住时出现在遮挡柱前方，与被挡对象同 x/y
    const marker = new three.Mesh(new three.BoxGeometry(0.6, 0.6, 0.04), material('color.accent'))
    marker.position.set(0, 0, 1.5)
    marker.visible = false
    scene.add(marker)

    // 材质响应板：固定位置（x=3.6），自发光取主题的 material.emissive 色；强度与粗糙度由响应值给
    const boardMaterial = material('color.surface', { emissive: 'material.emissive' })
    const board = new three.Mesh(new three.BoxGeometry(1, 1, 0.08), boardMaterial)
    board.position.set(3.6, 0, 0)
    scene.add(board)
    const boardBaseRoughness = typeof boardMaterial.roughness === 'number' ? boardMaterial.roughness : 0.5

    el.__scaleFlight = { craft, trail, marker, masts, board, boardMaterial, trailMaterial, boardBaseRoughness }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__scaleFlight
    if (!st) return
    const slots = ctx.slots || {}
    const speed = typeof slots.speed === 'number' ? slots.speed : 12
    const altitude = typeof slots.altitude === 'number' ? slots.altitude : 0.4
    const resp = ctx.response || null
    const t = ((ctx.clock.localFrame / ctx.clock.fps) % 2) / (47 / 24)
    // 速度同时决定本次横穿的跨度（声明输入 → 运动），响应曲线只决定尾迹与材质
    const span = Math.max(3, Math.min(7, speed / 2))
    const x = -3 + span * t
    const y = altitude - 0.4
    st.craft.position.set(x, y, 0)

    // 尾迹：长度 / 不透明度只来自声明解出的响应值；没有声明就没有尾迹（不拿组件常量顶替）
    const len = resp ? Math.max(0, resp.trailLength) : 0
    st.trail.visible = len > 0.02
    st.trail.scale.x = Math.max(0.02, len)
    st.trail.position.set(x - 0.25 - len / 2, y, 0)
    st.trailMaterial.opacity = resp ? resp.trailOpacity : 0

    // 材质：自发光强度与粗糙度偏移同来自响应值；粗糙度以主题材质为基线，不做写死档位
    st.boardMaterial.emissiveIntensity = resp ? resp.materialEmissive : 0
    const roughness = st.boardBaseRoughness + (resp ? resp.roughnessDelta : 0)
    st.boardMaterial.roughness = Math.max(0, Math.min(1, roughness))

    // 遮挡响应：|x| < 0.5 时 craft 被柱挡住，标记亮起
    const hidden = Math.abs(x) < 0.5
    st.marker.visible = hidden
    st.marker.position.set(x, y, 1.5)
  }
}
