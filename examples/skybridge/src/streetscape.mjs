// 道路两侧的铺装仅保留独立顶面。砖缝露出下方的砂浆层，坡脚与楼梯起点齐平。
export function sidewalk(ctx, kit, m, side) {
  const { box, piece } = kit
  const T = ctx.three
  const next = ctx.prim.det.rng(131, 'granite-' + side).next
  const clay = m.vehicle.clay
  const stone = clay ? m.stone : new T.MeshStandardMaterial({ vertexColors: true, roughness: 0.66 })
  const tiles = []
  const gravel = [0x9e9893, 0x9f9b96, 0xb6b1aa, 0xada79e, 0x968d85, 0xb0aca7]
  const blue = [0x757475, 0x817e7e, 0x817f7f, 0x777377]
  const tile = (x, z, w, l, tones) => {
    const c = new T.Color(tones[Math.floor(next() * tones.length)])
    c.multiplyScalar(0.84 + next() * 0.31)
    tiles.push({ x: x * side, z, w: w - 0.017, l: l - 0.017, c })
  }
  for (let row = -82; row < 58; row++) {
    const z = row * 0.45
    for (let col = 0; col < 15; col++) {
      const x = 12.26 + (col + 0.5) * 0.63
      const band = col === 0 || col === 4 || col === 11 || row % 12 === 0
      if (col === 2) {
        tile(x, z, 0.63, 0.45, [0xd0b680, 0xc8ad7f, 0xc6b085])
      } else if (col < 4) {
        tile(x - 0.1575, z, 0.315, 0.45, band ? blue : gravel)
        tile(x + 0.1575, z, 0.315, 0.45, band ? blue : gravel)
      } else tile(x, z, 0.63, 0.45, band ? blue : gravel)
    }
  }
  const floor = ctx.scene3d.geom.parametric({
    segments: [1, 1],
    patches: tiles.length,
    position(u, v, i) {
      const { x, z, w, l } = tiles[i]
      return [x + (u - 0.5) * w, 0.18, z + (0.5 - v) * l]
    }
  }).geometry
  if (!clay) {
    const colors = new Float32Array(tiles.length * 16)
    for (const [i, { c }] of tiles.entries()) {
      for (let j = 0; j < 4; j++) {
        const light = 0.91 + 0.16 * next()
        colors.set([c.r * light, c.g * light, c.b * light, 1], i * 16 + j * 4)
      }
    }
    floor.setAttribute('color', new T.BufferAttribute(colors, 4))
  }
  piece(floor, stone)
  // 行道缘石、雨水篦子、盲道边线和护栏底座共用街道纵向基准。
  for (let j = -32; j < 22; j++) {
    const z = j * 1.2
    box([side * 12.102, 0.09, z], [0.307, 0.18, 1.183], j % 4 === 0 ? m.plaster : m.stone)
    box([side * 12.12, 0.22, z], [0.139, 0.086, 0.16], m.joint)
    if (j % 8 === 0) {
      box([side * 11.814, 0.006, z], [0.224, 0.012, 0.79], m.rubber)
      for (let k = -5; k <= 5; k++) box([side * 11.814, 0.016, z + k * 0.067], [0.21, 0.014, 0.028], m.steel)
    }
    for (let k = 0; k < 7; k++) box([side * 12.12, 0.576, z + (k * 1.2) / 7], [0.027, 0.697, 0.025], m.steel)
  }
  for (const h of [0.256, 0.907]) box([side * 12.12, h, -6], [0.047, 0.042, 64], m.steel)
  for (const shift of [-0.16, -0.08, 0, 0.08, 0.16])
    box([side * (13.835 + shift), 0.183, -6], [0.027, 0.008, 63], m.plaster)
}
