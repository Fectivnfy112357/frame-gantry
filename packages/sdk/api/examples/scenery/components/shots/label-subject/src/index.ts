// Study preset: the authored subject and blockers are real render objects.
export default {
  mount(el: any, ctx: any) {
    const T = ctx.three
    // The HUD surveys live geometry before paint, not the GPU upload receipt.
    function panel(name: string, size: number, z: number) {
      const part = new T.Mesh(new T.PlaneGeometry(size, size), new T.MeshBasicMaterial())
      part.name = name
      part.position.z = z
      part.frustumCulled = false
      ctx.scene.add(part)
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
        const subject = el.subject
        const project = (offset: number) =>
          ctx.scene3d.projectOpaqueAnchor(
            subject.localToWorld(new T.Vector3(0, 0, offset)).toArray(),
            { width, height },
            {
              objectId: ref.objectId,
              resultName: ref.resultName,
              viewId: ctx.instancePath,
              seconds
            }
          )
        const front = project(0.00001)
        if (front.clip !== 'inside') return front
        const unknown = () => ({ ...front, visibility: { kind: 'unknown', reason: 'no-occluder-set' } })
        // This author-owned study uses one named, opaque, unculled plane.
        // We do not have a receipt that it reached the GPU's final color pass.
        if (
          !subject.visible ||
          subject.parent !== ctx.scene ||
          subject.name !== ref.objectId ||
          subject.material.visible !== true ||
          subject.material.transparent ||
          subject.material.opacity !== 1
        )
          return unknown()
        if (front.visibility.kind !== 'visible') return front
        // A clear ray to a point is not proof of a target. Probe through the
        // plane on the same locked view and require the named target itself
        // to be the blocking geometry, not just an unobstructed location.
        const back = project(-0.00001)
        if (
          back.clip !== 'inside' ||
          !front.point ||
          !back.point ||
          Math.hypot(front.point[0] - back.point[0], front.point[1] - back.point[1]) > 1e-6 ||
          back.visibility.kind !== 'occluded' ||
          back.visibility.evidence !== 'ray' ||
          back.visibility.by.length !== 1 ||
          back.visibility.by[0] !== ref.objectId
        )
          return unknown()
        return front
      }
    })
  },
  drawAt({ el, frameIndex, theme }: { el: any; frameIndex: number; theme: Record<string, string> }) {
    el.subject.material.color.set(theme['color.accent'])
    el.blocker.material.color.set(theme['color.surface'])
    el.veil.material.color.set(theme['color.text'])
    el.blocker.visible = frameIndex >= 8 && frameIndex < 16
    el.veil.visible = frameIndex >= 16 && frameIndex < 24
    el.subject.visible = frameIndex < 28 || frameIndex >= 32
    // After a second visible window, exercise lateral and rear clipping.
    const x =
      frameIndex >= 32 && frameIndex < 40 ? 12 : frameIndex >= 43 && frameIndex < 46 ? -1 : frameIndex >= 46 ? 1 : 0
    el.subject.position.set(x, 0, frameIndex >= 40 ? 7 : 0)
  }
}
