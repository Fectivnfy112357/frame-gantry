// 模型描述（ModelDoc）的真实出片组件：两块模型都由 JSON 描述构造，不读任何外部模型文件。
// 资产只从清单声明来（ctx.asset 只接受字面量逻辑路径）；材质只写 token 名，色值来自主题。
// 两次构造的几何摘要在 mount 期现场比对：不一致直接让就绪失败，而不是渲染出「看起来对」的画面。
export default {
  async mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    if (!three || !scene || !camera) throw new Error('shot.modeldoc requires the three channel')
    if (!opts.scene3d || typeof opts.scene3d.build !== 'function')
      throw new Error('shot.modeldoc requires ctx.scene3d (vendor/scene3d.min.js)')

    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

    const [kartDoc, mascotDoc] = await Promise.all([
      fetch(opts.asset('assets/kart.model.json')).then((r) => r.json()),
      fetch(opts.asset('assets/mascot.model.json')).then((r) => r.json())
    ])

    const kartA = opts.scene3d.build(kartDoc)
    const kartB = opts.scene3d.build(kartDoc)
    const mascotA = opts.scene3d.build(mascotDoc)
    const mascotB = opts.scene3d.build(mascotDoc)
    const report = {
      kart: kartA.digest,
      kartAgain: kartB.digest,
      mascot: mascotA.digest,
      mascotAgain: mascotB.digest,
      degraded: kartA.degraded.concat(mascotA.degraded)
    }
    console.info('__renderSdk:model-doc ' + JSON.stringify(report))
    if (kartA.digest !== kartB.digest || mascotA.digest !== mascotB.digest)
      throw new Error('E_MODELDOC_NONDETERMINISTIC: two builds of the same doc disagreed')

    const kart = kartA.root
    kart.position.set(-1.2, 0.02, 0.15)
    kart.scale.set(0.9, 0.9, 0.9)
    scene.add(kart)

    const mascot = mascotA.root
    mascot.position.set(1.35, 0.5, 0)
    mascot.scale.set(1.1, 1.1, 1.1)
    scene.add(mascot)

    el.__modeldoc = { kart, mascot, camera }
  },

  // 运动由项目时钟的局部秒数算出，不保留跨帧累加状态。
  drawAt(ctx) {
    const st = ctx.el && ctx.el.__modeldoc
    if (!st) return
    const t = (ctx.clock.localFrame / ctx.clock.fps) * Math.PI
    st.kart.rotation.y = Math.sin(t) * 0.25
    st.mascot.rotation.y = Math.cos(t) * 0.7
    st.mascot.position.y = 0.5 + Math.sin(t * 2) * 0.06
    st.camera.position.set(Math.sin(t * 0.6) * 1.1, 1.45, 4.7)
    st.camera.lookAt(0, 0.55, 0)
  }
}
