// shot.product-stage：产品台（圆台 + 产品 + 环形灯）——「把东西摆出来」那一档的通用件。
// 台面旋转、产品自转、环灯升落和相机推拉由局部秒数算出。
export default {
  mount(el: any, opts: any) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    const material = opts && opts.material
    if (!three || !scene || !camera || !material) throw new Error('shot.product-stage requires the three channel')
    const slideAssembly = opts.scene3d?.geom?.slideAssembly
    if (typeof slideAssembly !== 'function') throw new Error('shot.product-stage requires geom.slideAssembly')
    const haloTravel = 0.16
    const haloTrack = slideAssembly({
      track: { pivot: [0, -0.72, 0], axis: [0, 1, 0] },
      part: { pivot: [0, 0, 0], axis: [0, 0, -1] },
      limit: [-haloTravel, haloTravel]
    })
    opts.light('key').position.set(3, 4, 5)
    opts.light('fill').position.set(-4, 2, -3)
    opts.light('ambient')

    const floor = new three.Mesh(new three.PlaneGeometry(16, 16), material('color.surface'))
    floor.receiveShadow = true
    floor.rotation.x = -Math.PI / 2
    floor.position.y = -1.0
    scene.add(floor)

    const stage = new three.Mesh(new three.CylinderGeometry(1.5, 1.6, 0.24, 40), material('color.muted'))
    stage.position.y = -0.86
    stage.receiveShadow = true
    stage.castShadow = true
    scene.add(stage)

    const product = new three.Mesh(new three.BoxGeometry(0.9, 0.9, 0.9), material('color.accent'))
    product.position.y = -0.2
    product.castShadow = true
    scene.add(product)

    // 环形灯：托在台下，随帧升降
    const halo = new three.Mesh(new three.TorusGeometry(1.35, 0.06, 12, 60), material('color.text'))
    // The carriage owns the solved pose; visual scaling belongs to the ring beneath it.
    const carriage = new three.Group()
    carriage.matrixAutoUpdate = false
    carriage.matrix.copy(haloTrack.at(0).local)
    carriage.add(halo)
    scene.add(carriage)

    camera.position.set(0, 0.9, 4.6)
    camera.lookAt(0, -0.1, 0)
    el.__stage = { stage, product, halo, haloTrack, haloTravel, carriage, camera }
  },

  drawAt(ctx: any) {
    const st = ctx.el && ctx.el.__stage
    if (!st) return
    const t = ((ctx.clock.localFrame / ctx.clock.fps) % 2) / 2
    st.product.rotation.y = t * Math.PI * 2
    st.product.rotation.x = Math.sin(t * Math.PI * 2) * 0.15
    st.stage.rotation.y = -t * Math.PI
    const pulse = Math.sin(t * Math.PI * 2)
    st.carriage.matrix.copy(st.haloTrack.at(pulse * st.haloTravel).local)
    st.carriage.matrixWorldNeedsUpdate = true
    st.halo.scale.set(1, 1, 1 + pulse * 0.08)
    st.camera.position.z = 4.6 - Math.sin(t * Math.PI) * 0.7
    st.camera.position.y = 0.9 + Math.sin(t * Math.PI * 2) * 0.12
    st.camera.lookAt(0, -0.1, 0)
  }
}
