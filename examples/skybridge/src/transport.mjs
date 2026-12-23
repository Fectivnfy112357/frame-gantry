// 整个路幅共用一个 UV 周期。按三车道的中心线和不同轮距，给柏油表面两组深浅不等的压痕。
function asphalt(ctx) {
  const field = ctx.scene3d.noise3d({ seed: 436, size: 64, cells: 8, octaves: 3, gain: 0.64 })
  const bands = []
  for (const direction of [-1, 1])
    for (const lane of [2.76, 6.29, 9.81]) {
      for (const wheel of [-1, 1]) {
        const center = 0.5 + (direction * lane + wheel * 0.845) / 24
        const compression = lane === 6.29 ? 0.86 : lane === 2.76 ? 0.74 : 0.65
        bands.push({ axis: 'u', center, width: 0.96 / 24, strength: compression })
        bands.push({
          axis: 'u',
          center: center + (wheel * 0.068) / 24,
          width: 0.275 / 24,
          strength: compression + 0.11
        })
      }
    }
  const road = ctx.scene3d.weatheredSurface({
    field,
    size: 512,
    repeat: [1, 4],
    base: { color: 'color.road', roughness: 0.47, metalness: 0 },
    wear: { color: 'color.gravel', roughness: 0.43, metalness: 0, amount: 0.105 },
    dust: { color: 'color.dust', roughness: 0.76, metalness: 0, amount: 0.045 },
    micro: { color: 0.17, roughness: 0.075, normal: 0.09 },
    weathering: { frequency: [3, 4], bands },
    wet: { amount: 0.33, roughness: 0.29, darkening: 0.49 }
  })
  field.dispose()
  return road
}

export function transportPalette(ctx, clay, stock) {
  const T = ctx.three
  const body = (color, metalness = 0.64) =>
    clay
      ? stock.ivory
      : new T.MeshPhysicalMaterial({
          color,
          metalness,
          roughness: 0.185,
          clearcoat: 1,
          clearcoatRoughness: 0.056
        })
  const glazing = (color, transmission, thickness) =>
    clay
      ? stock.joint
      : new T.MeshPhysicalMaterial({
          color,
          transmission,
          thickness,
          ior: 1.5,
          roughness: 0.064,
          clearcoat: 0.24,
          clearcoatRoughness: 0.045
        })
  function coachGlass(color) {
    if (clay) return stock.joint
    const pane = glazing(color, 0.989, 0)
    pane.roughness = 0.014
    pane.clearcoat = 0
    pane.side = T.DoubleSide
    return pane
  }
  const luminous = (emissive, emissiveIntensity) =>
    clay
      ? stock.ivory
      : new T.MeshStandardMaterial({
          color: emissive,
          emissive,
          emissiveIntensity,
          roughness: 0.25
        })
  return {
    road: clay ? new T.MeshStandardMaterial({ color: 0xb8b8b8 }) : asphalt(ctx),
    vehicle: {
      clay,
      blue: body(0x0085b5, 0.23),
      pearl: body(0xf4f3ef, 0.26),
      black: body(0x130f10, 0.41),
      silver: body(0xcac9c4, 0.43),
      champagne: body(0xe0cba4, 0.4),
      window: glazing(0xb1bfc3, 0.62, 0.012),
      windscreen: coachGlass(0xdbe7de),
      saloon: coachGlass(0xc5cec8),
      upholstery: luminous(0x364047, 0.23),
      headrest: luminous(0xa4afa4, 0.23),
      handrail: luminous(0xe6b560, 0.41),
      strip: luminous(0xffe7b7, 1.65),
      instruments: luminous(0x77aeab, 0.23),
      plate: luminous(0x47ae82, 0.24),
      lens: glazing(0xe3f0f5, 0.94, 0.014),
      sunroof: glazing(0x233442, 0.52, 0.024),
      frame: body(0x10141b, 0.25),
      chrome: body(0xe3e3df, 0.66),
      ruby: body(0x711312, 0.25),
      dipped: luminous(0xffedce, 6.1),
      running: luminous(0xdceeff, 3.6),
      stop: luminous(0xff1f0c, 2.55),
      marker: luminous(0xfa730b, 1.48)
    }
  }
}
