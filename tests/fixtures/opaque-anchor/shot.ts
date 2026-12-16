export default {
  mount(el, o) {
    const T = o.three
    const panel = new T.Mesh(new T.PlaneGeometry(2, 2), new T.MeshBasicMaterial({ color: '#e02828' }))
    panel.name = 'panel'
    panel.frustumCulled = false
    panel.position.z = 1
    const unsupported = new T.Mesh(
      new T.PlaneGeometry(0.5, 0.5),
      new T.MeshBasicMaterial({ color: '#dedeff', transparent: true, opacity: 0.5 })
    )
    unsupported.frustumCulled = false
    unsupported.position.set(-2, 0, 1)
    o.scene.add(panel, unsupported)
    o.scene3d.observeOpaqueMesh(panel)
    el.enroll = () => o.scene3d.observeOpaqueMesh(panel)
    el.initialPosition = panel.geometry.attributes.position.array.slice()
    el.initialIndex = panel.geometry.index.array.slice()
    el.revision = null
    el.panel = panel
    el.unsupported = unsupported
    o.camera.position.set(0, 0, 6)
    o.camera.lookAt(0, 0, 0)
    o.domain.publish({
      ref: { instancePath: o.instancePath, objectId: 'marker', resultName: 'screen' },
      kind: 'screenProjection',
      space: 'screen',
      instanceStartSeconds: o.clock.instanceStartFrame / o.fps,
      window: { fromSeconds: 0, toSeconds: o.frames / o.fps },
      dependencies: [],
      sample: (seconds) => o.scene3d.projectOpaqueAnchor(
        [0, 0, 0], { width: o.composition.width, height: o.composition.height },
        { objectId: 'marker', resultName: 'screen', viewId: o.instancePath, seconds }
      )
    })
  },
  drawAt({el, frameIndex}) {
    el.panel.position.x = frameIndex < 24 ? 0 : 3
    el.unsupported.visible = frameIndex >= 48 && frameIndex < 64
    const { position } = el.panel.geometry.attributes
    const indices = el.panel.geometry.index
    if (frameIndex >= 67) {
      el.panel.position.x = 0
      const revision = frameIndex >= 69 ? 'flat-index' : 'original'
      if (el.revision !== revision) {
        position.array.set(el.initialPosition)
        position.needsUpdate = true
        if (revision === 'flat-index') indices.array.fill(0)
        else indices.array.set(el.initialIndex)
        indices.needsUpdate = true
        el.enroll()
        el.revision = revision
      }
    } else if (frameIndex >= 65) {
      el.panel.position.x = 0
      if (el.revision !== 'partial') {
        position.array.set(el.initialPosition)
        position.array[1] = position.array[1] - 0.01
        // On the CPU this triangle moves away from the sightline. The submitted
        // range contains only the first vertex's Y component, so GPU red stays.
        for (let i = 1; i < position.count; i++) position.array[3 * i] = position.array[3 * i] + 10
        position.needsUpdate = true
        el.enroll()
        position.addUpdateRange(1, 1)
        el.revision = 'partial'
      }
    } else {
      // The GPU retains the mounted position buffer when an edit is not marked for upload.
      position.array[0] = frameIndex >= 64 ? 0 : -1
    }
  }
}
