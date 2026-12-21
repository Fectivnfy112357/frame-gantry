// shot.water-surface：水面（水面底板 + 多行波峰条）——三维对象那一档里的「水面」。
// 相位由局部秒数与角速度求值；波峰条不保留跨帧状态。
const ROWS = 10
const CRESTS = 7
const SPAN = 14

export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    if (!three || !scene || !camera || !material) throw new Error('shot.water-surface requires the three channel')
    const environment = opts.scene3d?.environment
    if (typeof environment?.waterPhaseAt !== 'function') throw new Error('E_WATER_PHASE_BINDING')
    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

    const water = new three.Mesh(new three.PlaneGeometry(SPAN, SPAN, 1, 1), material('color.accent'))
    water.rotation.x = -Math.PI / 2
    water.position.y = -0.4
    water.receiveShadow = true
    scene.add(water)

    // 波峰：若干细长条，按行号排开，横向摆动由 drawAt 给出
    const crests = []
    for (let i = 0; i < CRESTS; i++) {
      const bar = new three.Mesh(new three.BoxGeometry(SPAN * 0.9, 0.05, 0.12), material('color.text'))
      bar.position.set(0, -0.34, (i - CRESTS / 2) * (SPAN / ROWS))
      bar.castShadow = true
      scene.add(bar)
      crests.push(bar)
    }

    const buoy = new three.Mesh(new three.SphereGeometry(0.24, 18, 14), material('color.muted'))
    buoy.position.set(0.6, -0.1, 0)
    buoy.castShadow = true
    scene.add(buoy)

    camera.position.set(0, 1.5, 5.4)
    camera.lookAt(0, -0.3, 0)
    el.__water = { crests, buoy, camera, phaseAt: (seconds) => environment.waterPhaseAt(seconds, 5.28) }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__water
    if (!st) return
    const seconds = ctx.primitives.localSecondsOf(ctx.clock)
    const phase = st.phaseAt(seconds)
    for (let i = 0; i < st.crests.length; i++) {
      const bar = st.crests[i]
      bar.position.x = Math.sin(phase + i * 0.7) * 0.55
      bar.position.y = -0.34 + Math.cos(phase + i * 0.5) * 0.05
    }
    st.buoy.position.y = -0.1 + Math.sin(phase * 1.4) * 0.14
    st.buoy.rotation.z = Math.sin(phase) * 0.25
    st.camera.position.y = 1.5 + Math.sin(phase * 0.5) * 0.1
    st.camera.lookAt(0, -0.3, 0)
  }
}
