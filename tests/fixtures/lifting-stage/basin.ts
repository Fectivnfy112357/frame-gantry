export default {
  mount(el, ctx) {
    const { scene, scene3d, three: T, slots, world } = ctx
    if (slots.path.length)
      world.motion('guide', {
        partId: 'gate',
        keys: slots.path,
        spray: { windowSeconds: 0.01, lifeSeconds: 0.2, ratePerSecond: 1, acceleration: [0, -9.81, 0] }
      })
    world.bind('track')
    el.take = scene3d.direct(ctx, {
      camera: { type: 'fixed', position: [0, 2.5, 5], lookAt: [0, 0, 0], fov: 42 },
      sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 30, azimuth: 90 } }
    })
    el.gate = new T.Mesh(new T.BoxGeometry(0.6, 0.28, 0.18), ctx.material('color.accent', { emissive: 'color.accent' }))
    el.drop = new T.Mesh(new T.SphereGeometry(0.07), ctx.material('color.marker', { emissive: 'color.marker' }))
    el.sheet = new T.Mesh(new T.PlaneGeometry(1, 1).rotateX(-Math.PI / 2), ctx.material('color.water'))
    scene.add(el.gate, el.drop, el.sheet)
    if (slots.mirror !== 'off') {
      const pass = { id: 'sheet', surface: el.sheet, normal: [0, 1, 0] }
      ctx.planarReflection(pass)
      if (slots.mirror === 'twice') ctx.planarReflection(pass)
      el.sheet.material = ctx.shader({
        vertex:
          'varying vec4 reflected; uniform mat4 uMirrorVP; void main(){vec4 world=modelMatrix*vec4(position,1.); reflected=uMirrorVP*world; gl_Position=projectionMatrix*viewMatrix*world;}',
        fragment:
          'varying vec4 reflected; uniform sampler2D uMirror; void main(){vec2 p=reflected.xy/reflected.w*.5+.5; gl_FragColor=vec4(texture2D(uMirror,p).rgb,1.0);}',
        uniforms: {
          uMirror: { source: 'pass.color', pass: 'sheet', type: 'sampler2D' },
          uMirrorVP: { source: 'pass.viewProjection', pass: 'sheet', type: 'mat4' }
        }
      })
    }
  },
  drawAt({ el, world, clock }) {
    el.take.setFrame(clock)
    const [state] = world.read('track')
    const {
      position,
      surfaces: [surface],
      particles
    } = state
    const { x0, x1, height } = surface.wet
    el.gate.position.set(...position)
    el.sheet.position.set((x0 + x1) / 2, height, (surface.max[2] + surface.min[2]) / 2)
    el.sheet.scale.set(x1 - x0, 1, surface.max[2] - surface.min[2])
    el.drop.visible = particles.length > 0
    if (particles.length) el.drop.position.set(...particles[0].position)
  }
}
