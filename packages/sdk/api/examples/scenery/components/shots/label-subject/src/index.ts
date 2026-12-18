// Study preset: the authored subject and blockers are real render objects.
export default {
  mount(el: any, ctx: any) {
    const T = ctx.three
    function panel(name: string, size: number, z: number) {
      const part = new T.Mesh(new T.PlaneGeometry(size, size), new T.MeshBasicMaterial())
      part.name = name
      part.position.z = z
      part.frustumCulled = false
      ctx.scene.add(part)
      ctx.scene3d.observeOpaqueMesh(part)
      return part
    }
    el.subject = panel('plate', 1.6, 0)
    el.blocker = panel('opaque-screen', 1.8, 1)
    el.veil = panel('translucent-screen', 1.8, 1)
    el.blocker.visible = el.veil.visible = false
    el.veil.material.transparent = true
    el.veil.material.opacity = 0.5
    ctx.camera.position.set(0, 0, 6)
    ctx.camera.lookAt(0, 0, 0)
    const start = ctx.clock.instanceStartFrame / ctx.clock.fps
    const { width, height } = ctx.composition
    const ref = { instancePath: ctx.instancePath, objectId: el.subject.name, resultName: 'screen' }
    ctx.domain.publish({
      ref,
      kind: 'screenProjection',
      space: 'screen',
      instanceStartSeconds: start,
      window: { fromSeconds: start, toSeconds: start + ctx.clock.validFrames / ctx.clock.fps },
      dependencies: [],
      sample(seconds: number) {
        const point = el.subject.localToWorld(new T.Vector3(0, 0, 0.00001)).toArray()
        return ctx.scene3d.projectOpaqueAnchor(
          point,
          { width, height },
          {
            objectId: ref.objectId,
            resultName: ref.resultName,
            viewId: ctx.instancePath,
            seconds
          }
        )
      }
    })
  },
  drawAt({ el, frameIndex, theme }: { el: any; frameIndex: number; theme: Record<string, string> }) {
    el.subject.material.color.set(theme['color.accent'])
    el.blocker.material.color.set(theme['color.surface'])
    el.veil.material.color.set(theme['color.text'])
    el.blocker.visible = frameIndex >= 8 && frameIndex < 16
    el.veil.visible = frameIndex >= 16 && frameIndex < 24
    // After a second visible window, exercise lateral and rear clipping.
    el.subject.position.set(frameIndex >= 32 && frameIndex < 40 ? 12 : 0, 0, frameIndex >= 40 ? 7 : 0)
  }
}
