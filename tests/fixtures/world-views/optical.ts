export default {
  async mount(el, ctx) {
    const { scene, camera, three: T, slots, world, scene3d, material } = ctx
    const { shape, style, stage, tilt } = slots
    world.motion('guide', {
      partId: 'anchor',
      keys: [
        { frame: 0, position: [0, 0, 0] },
        { frame: 120, position: [1, 0, 0] }
      ]
    })
    world.bind('pose')
    if (slots.environment === 'yes') await ctx.environment(ctx.asset('studio.hdr'))
    const g =
      shape === 'sphere'
        ? new T.SphereGeometry(1, 64, 32)
        : shape === 'cylinder'
          ? new T.CylinderGeometry(0.7, 0.7, 2, 64)
          : shape === 'plane'
            ? new T.PlaneGeometry(2, 2)
            : new T.BoxGeometry(2, 2, 0.3)
    const model = style === 'legacy' || style === 'modelGlass'
    const mesh = model
      ? scene3d.build({
          units: 'm',
          materials: { pane: { base: 'color.text', roughness: 'material.roughness', transmission: 1 } },
          nodes: [{ id: 'pane', type: 'plane', width: 2, height: 2, material: 'pane' }]
        }).nodeIndex.pane
      : new T.Mesh(g, material('color.text'))
    if (model) g.dispose()
    mesh.castShadow = mesh.receiveShadow = true
    mesh.rotation.y = (tilt * Math.PI) / 180
    if (slots.rackDegrees) {
      const rig = new T.Group()
      rig.rotation.y = (slots.rackDegrees * Math.PI) / 180
      rig.add(mesh)
      scene.add(rig)
    } else scene.add(mesh)
    if (stage !== 'off') scene3d.bindings.point('target', mesh)
    const scalar = (key) => ({ key: 'material.' + key, as: 'number' })
    const color = { key: 'color.text', as: 'srgb' }
    const roughness = scalar('roughness')
    const glass = {
      kind: 'glass',
      color,
      roughness,
      transmission: scalar('metalness'),
      ior: scalar('ior'),
      thickness: scalar('thickness')
    }
    const base =
      style === 'glass' || style.endsWith('Glass')
        ? glass
        : style === 'frost' || style === 'screen'
          ? {
              kind: 'frost',
              glass,
              diffusion: scalar('diffusion'),
              mode: style === 'screen' ? 'screen' : 'transmission',
              ...(style === 'screen' ? { maxRadiusPx: 10 } : {})
            }
          : {
              kind: 'metal',
              color,
              roughness,
              metalness: scalar('metalness'),
              ...(style === 'metal' ? { brush: { amount: scalar('metalness'), radians: scalar('radians') } } : {})
            }
    const finish = { base }
    if (['clear', 'both', 'clearGlass', 'coatedGlass'].includes(style))
      finish.clear = { amount: scalar('coat'), roughness }
    if (['film', 'both', 'filmGlass', 'coatedGlass'].includes(style))
      finish.film = { strength: scalar('film'), ior: scalar('ior'), thicknessNm: [scalar('short'), scalar('long')] }
    if (slots.data === 'east' || slots.data === 'north')
      finish.base.brush.direction = { data: 'brush', assetId: 'control.png', uvSet: 0 }
    if (slots.data === 'film') finish.film.map = { data: 'thickness', assetId: 'control.png', uvSet: 0 }
    if (style !== 'theme' && style !== 'legacy') await scene3d.finish(mesh, 0, finish)
    if (style === 'legacy' ? mesh.material.isMeshPhysicalMaterial : !mesh.material.isMeshPhysicalMaterial)
      throw Error('wrong actual material ' + style)
    const eye = (slots.eye * Math.PI) / 180
    camera.position.set(4 * Math.sin(eye), 0, 4 * Math.cos(eye))
    camera.lookAt(0, 0, 0)
    if (stage === 'off') ctx.light('key')
    if (slots.shadow === 'yes') {
      const blocker = new T.Mesh(new T.BoxGeometry(0.9, 1.6, 0.15), material('color.rail'))
      blocker.castShadow = true
      scene.add(blocker)
      el.blocker = blocker
    }
    if (['screen', 'glass', 'frost', 'theme', 'legacy'].includes(style) || style.endsWith('Glass')) {
      const wall = new T.Group()
      const ink = ['color.accent', 'color.surface'].map((key) => {
        const mat = material(key, { emissive: key })
        mat.transmission = 0
        return mat
      })
      for (let i = -54; i <= 54; i++) {
        const bar = new T.Mesh(new T.PlaneGeometry(0.115, 6), ink[Math.abs(i % 2)])
        bar.position.x = i * 0.115
        wall.add(bar)
      }
      wall.position.z = -1
      scene.add(wall)
      el.wall = wall
    }
  },
  drawAt({ el, world, slots }) {
    const [sample] = world.read('pose')
    if (el.wall) el.wall.position.x = sample.position[0] * 0.23
    if (el.blocker) {
      if (slots.stage === 'shaft') el.blocker.position.set(3.375 + 3 * sample.position[0], 0.9, 1.8)
      else if (slots.stage === 'rim') el.blocker.position.set(1.65 + 3 * sample.position[0], 0.45, -1.2)
      else el.blocker.position.set(0.4 + sample.position[0], 0, 0.7)
    }
  }
}
