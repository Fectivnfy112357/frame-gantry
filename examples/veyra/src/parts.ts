// 模板留在引擎场景根上。两套活动装配共享静态几何，不把变换后的网格当作静态回查面。
export function tooling(ctx) {
  const { three: T, scene3d } = ctx
  const stock = ctx.material('color.graphite')
  stock.side = T.DoubleSide
  const catalog = new Map()
  function part(spec) {
    const key = JSON.stringify(spec)
    if (!catalog.has(key)) {
      const id = 'pulse-part-' + catalog.size
      const s = scene3d.geom.solid({ ...spec, id, material: stock })
      if (s.status !== 'solid' || !s.sourceAt(0).slot) throw Error('invalid profile ' + id)
      s.object.visible = false
      catalog.set(key, s.object.geometry)
    }
    return new T.Mesh(catalog.get(key), stock)
  }
  function spin(radiusHeight, closed = false, fillets = [], hardVertices = [], divisions = 288, caps = 'none') {
    const bands = Array(radiusHeight.length - (closed ? 0 : 1)).fill('surface')
    return part({
      kind: 'revolve',
      radiusHeight,
      divisions,
      axis: [0, 1, 0],
      profile: closed ? 'closed' : 'open',
      caps,
      fillets,
      hardVertices,
      bands
    })
  }
  function round(r, y, h, rad, depth) {
    const lo = y - h / 2,
      hi = y + h / 2
    const fillets = [1, 2].map((vertex) => ({
      vertex,
      radius: Math.min(rad, h * 0.48, depth * 0.9),
      arcSteps: 4,
      slot: 'edge'
    }))
    return spin(
      [
        [r - depth, lo],
        [r, lo],
        [r, hi],
        [r - depth, hi]
      ],
      true,
      fillets,
      [0, 3]
    )
  }
  function plate(w, h, totalDepth, v = 0) {
    const x = w / 2 - v,
      y = h / 2 - v
    return part({
      kind: 'extrude',
      section: {
        outer: [
          [-x, -y],
          [-x, y],
          [x, y],
          [x, -y]
        ],
        holes: []
      },
      totalDepth,
      ...(v ? { edge: { lateral: v, axial: v, steps: 3 } } : {})
    })
  }
  const button = (r, h, n = 64) =>
    spin(
      [
        [r, -h / 2],
        [r, h / 2]
      ],
      false,
      [],
      [],
      n,
      'both'
    )
  function array(source, id, count = 12, step = 0) {
    const result = scene3d.geom.solid({
      kind: 'array',
      id,
      source,
      pattern: step ? 'linear' : 'radial',
      axis: [0, 1, 0],
      pivot: [0, 0, 0],
      count,
      pitch: step || 360 / count,
      followRotation: true,
      mode: 'instances'
    })
    if (result.status !== 'array' || result.ids.length !== count) throw Error('invalid pattern')
    return result.object
  }
  const scalar = (key) => ({ key: 'material.' + key, as: 'number' })
  async function finish(mesh, key) {
    type Scalar = ReturnType<typeof scalar>
    const base: {
      kind: 'metal'
      color: { key: string; as: 'srgb' }
      roughness: Scalar
      metalness: Scalar
      brush?: { amount: Scalar; radians: Scalar }
    } = {
      kind: 'metal',
      color: { key: 'color.' + key, as: 'srgb' },
      roughness: scalar(key + 'R'),
      metalness: scalar(key + 'M')
    }
    const recipe: { base: typeof base; clear?: { amount: Scalar; roughness: Scalar } } = { base }
    if (key === 'silver' || key === 'graphite') {
      // 旋转面为非索引三角形。补周向单位切线供引擎解析拉丝，无需重建面或改写共享模板。
      const g = (mesh.geometry = mesh.geometry.clone()),
        p = g.attributes.position
      const tangents = new Float32Array(4 * p.count)
      for (let i = 0; i < p.count; i++) {
        const a = Math.atan2(p.getX(i), p.getZ(i))
        tangents.set([Math.cos(a), 0, -Math.sin(a), 1], i * 4)
      }
      g.setAttribute('tangent', new T.BufferAttribute(tangents, 4))
      base.brush = { amount: scalar('brush'), radians: scalar('angle') }
      recipe.clear = { amount: scalar('coat'), roughness: scalar('polish') }
    }
    const { material } = await scene3d.finish(mesh, 0, recipe)
    if (mesh.material !== material || !material.isMeshPhysicalMaterial) throw Error('finish did not bind ' + key)
    return material
  }
  function flute() {
    const mesh = part({
      kind: 'extrude',
      section: {
        outer: [
          [1.4, -0.452],
          [1.477, -0.452],
          [1.514, -0.39],
          [1.542, -0.316],
          [1.558, -0.245],
          [1.561, -0.202],
          [1.555, -0.167],
          [1.48, -0.167]
        ].reverse(),
        holes: []
      },
      totalDepth: 0.031,
      edge: { lateral: 0.003, axial: 0.003, steps: 3 }
    })
    mesh.rotation.y = -Math.PI / 2
    mesh.position.x = 0.0155
    return mesh
  }
  return { spin, round, plate, button, array, finish, flute }
}
