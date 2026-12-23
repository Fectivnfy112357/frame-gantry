// 整个路幅共用一个 UV 周期。按三车道的中心线和不同轮距，给柏油表面两组深浅不等的压痕。
function asphalt(ctx) {
  const field = ctx.scene3d.noise3d({ seed: 436, size: 64, cells: 8, octaves: 3, gain: 0.64 })
  const bands = []
  for (const direction of [-1, 1])
    for (const lane of [2.76, 6.29, 9.81]) {
      for (const wheel of [-1, 1]) {
        const center = 0.5 + (direction * lane + wheel * 0.845) / 24
        const compression = lane === 6.29 ? 0.86 : lane === 2.76 ? 0.74 : 0.65
        bands.push({ axis: 'u', center, width: 0.69 / 24, strength: compression })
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
    base: { color: 'color.road', roughness: 0.43, metalness: 0 },
    wear: { color: 'color.gravel', roughness: 0.39, metalness: 0, amount: 0.23 },
    dust: { color: 'color.dust', roughness: 0.76, metalness: 0, amount: 0.045 },
    micro: { color: 0.28, roughness: 0.1, normal: 0.13 },
    weathering: { frequency: [3, 4], bands },
    wet: { amount: 0.393, roughness: 0.225, darkening: 0.54 }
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
          roughness: 0.24,
          clearcoat: 1,
          clearcoatRoughness: 0.09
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
          clearcoat: 0.52,
          clearcoatRoughness: 0.045
        })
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
      blue: body(0x077eac, 0.36),
      pearl: body(0xe1e2e0, 0.31),
      black: body(0x151318),
      silver: body(0x939698, 0.74),
      champagne: body(0xbaac94),
      window: glazing(0x829aab, 0.61, 0.019),
      lens: glazing(0xe3f0f5, 0.94, 0.014),
      sunroof: glazing(0x233442, 0.52, 0.024),
      frame: body(0x10141b, 0.25),
      chrome: body(0xced1d2, 0.88),
      ruby: body(0x711312, 0.25),
      dipped: luminous(0xffedce, 6.1),
      running: luminous(0xdceeff, 3.6),
      stop: luminous(0xff1f0c, 2.55),
      marker: luminous(0xfa730b, 1.48)
    }
  }
}
