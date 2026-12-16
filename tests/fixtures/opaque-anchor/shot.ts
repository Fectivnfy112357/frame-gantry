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
    // The GPU retains the mounted position buffer when an edit is not marked for upload.
    el.panel.geometry.attributes.position.array[0] = frameIndex >= 64 ? 0 : -1
  }
}
