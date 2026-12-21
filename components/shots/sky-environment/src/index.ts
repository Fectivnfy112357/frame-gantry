// shot.sky-environment：天空环境（天幕背板 + 日盘 + 云块）——三维对象那一档里的「天空底板」。
// 云块漂移与日盘升降由局部秒数求值；天幕不吃光，只当背景板。
const CLOUDS = 7

export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    if (!three || !scene || !camera || !material) throw new Error('shot.sky-environment requires the three channel')
    const environment = opts.scene3d?.environment
    if (typeof environment?.wind !== 'function') throw new Error('E_WIND_FIELD_BINDING')
    // Cloud cards are artistic anchors with local wind exposure, not a volumetric fluid simulation.
    const wind = environment.wind({
      id: 'deck',
      seed: 0,
      min: [-15, 0, -17],
      max: [16, 4, -13],
      velocity: [2.88, 0, 0],
      wavelength: 18,
      periodSeconds: 4,
      bendPerSpeed: 0
    })
    const key = opts.light('key')
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

    // 天幕：远距离大背板（材质取自主题的弱化色）
    const sky = new three.Mesh(new three.PlaneGeometry(70, 40), material('color.surface'))
    sky.position.set(0, 2, -24)
    scene.add(sky)

    const sun = new three.Mesh(new three.SphereGeometry(1.05, 24, 18), material('color.accent'))
    sun.position.set(-4.2, 2.2, -20)
    scene.add(sun)
    key.position.copy(sun.position)

    const clouds = []
    for (let i = 0; i < CLOUDS; i++) {
      const cloud = new three.Mesh(new three.BoxGeometry(3.2, 0.7, 1.2), material('color.text'))
      cloud.position.set(-14 + i * 4.4, 0.9 + (i % 3) * 0.8, -16 + (i % 2) * 2.4)
      clouds.push({ mesh: cloud, anchor: cloud.position.toArray() })
      scene.add(cloud)
    }

    // 地平线：给画面一个落脚，避免只有天空
    const horizon = new three.Mesh(new three.PlaneGeometry(70, 16), material('color.muted'))
    horizon.rotation.x = -Math.PI / 2
    horizon.position.y = -2.2
    scene.add(horizon)

    camera.position.set(0, 1.1, 6)
    camera.lookAt(0, 1.4, -20)
    el.__sky = { sun, clouds, horizon, camera, wind, key }
  },

  drawAt(ctx) {
    const st = ctx.el && ctx.el.__sky
    if (!st) return
    const seconds = ctx.primitives.localSecondsOf(ctx.clock)
    for (let i = 0; i < st.clouds.length; i++) {
      const c = st.clouds[i]
      // The authored display span wraps; the field itself never wraps its physical bounds.
      const span = 30
      const [dx] = st.wind.exposureAt(c.anchor, 0, seconds)
      const x = ((((c.anchor[0] + dx + span / 2) % span) + span) % span) - span / 2
      c.mesh.position.x = x
      c.mesh.position.y = c.anchor[1] + Math.sin(seconds * 1.2 + i) * 0.12
    }
    st.sun.position.y = 2.2 + Math.sin(seconds * 0.96) * 0.5
    st.key.position.copy(st.sun.position)
    st.camera.position.y = 1.1 + Math.sin(seconds * 1.2) * 0.08
    st.camera.lookAt(0, 1.4, -20)
  }
}
