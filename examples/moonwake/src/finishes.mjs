import shader from './shaders.ts'

// 引擎的涂层控制覆盖、磨损和物理响应。保留窗纸投影、灯笼经线、鲸腹喉褶等专属图案。
export function finishes(ctx, world, field, uniforms) {
  const api = ctx.scene3d,
    stock = ctx.material('color.text')
  for (const { mesh, m, fallback } of world.batches) {
    const metal = m === 3 || m === 12,
      gloss = metal || m >= 20 || m === 11
    const frost = m === 5 || m === 10 || m === 11 || m === 13 || m === 14
    const material = api.layeredSurface({
      field,
      base: { color: 'color.text', roughness: gloss ? stock.roughness : 0.73, metalness: metal ? stock.metalness : 0 },
      pattern: {
        uniforms: { ...uniforms, surfaceId: { value: m }, instanceData: { value: fallback } },
        offset: shader['common.glsl'] + '\n' + shader['world.vert'],
        fragment: shader['common.glsl'] + '\n' + api.depth.glsl + '\n' + shader['surface.frag']
      },
      layers: [
        {
          color: frost ? 'color.frost' : 'color.patina',
          amount: frost ? 0.64 : 0.42,
          wear: metal ? 0.61 : 0.27,
          period: m >= 20 ? [54, 22, 37] : m <= 2 ? [0.91, 6.4, 1.22] : [2.5, 2.1, 2.5],
          offset: [0.13 * m, 0.37, 0.21],
          threshold: [0.41, 0.72],
          roughness: gloss ? 0.48 : 0.85,
          metalness: metal ? 0.42 : 0
        }
      ]
    })
    mesh.material = material
    material.side = ctx.three.DoubleSide
  }
}
