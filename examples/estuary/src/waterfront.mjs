// 路面的 UV 原点在左侧缘石。每对压痕沿两侧车道中心线排布。
function wetRoad(ctx) {
  const bands = []
  for (const direction of [-1, 1])
    for (const lane of [5.18, 8.77])
      for (const wheel of [-0.96, 0.96]) {
        bands.push({ axis: 'u', center: 0.5 + (direction * lane + wheel) / 22, width: 0.85 / 22, strength: 0.86 })
      }
  const field = ctx.scene3d.noise3d({ seed: 607, size: 64, cells: 4, octaves: 4, gain: 0.62 })
  try {
    return ctx.scene3d.weatheredSurface({
      field,
      size: 512,
      repeat: [1, 48],
      base: { color: 'color.asphalt', metalness: 0, roughness: 0.35 },
      wear: { color: 'color.grit', metalness: 0, roughness: 0.31, amount: 0.16 },
      dust: { color: 'color.silt', metalness: 0, roughness: 0.72, amount: 0.035 },
      micro: { color: 0.2, roughness: 0.1, normal: 0.17 },
      weathering: { frequency: [3, 5], bands },
      wet: { amount: 0.565, roughness: 0.062, darkening: 0.46 }
    })
  } finally {
    field.dispose()
  }
}

function markings(ctx, scene) {
  const T = ctx.three
  const paint = (color) =>
    new T.MeshPhysicalMaterial({ color, roughness: 0.41, clearcoat: 0.56, clearcoatRoughness: 0.17 })
  const yellow = paint(0xc58d36),
    white = paint(0x9dabb4)
  const lines = new Map([
    [yellow, []],
    [white, []]
  ])
  function mark(x, z, w, d, material) {
    lines.get(material).push({ x, z, w, d })
  }
  for (const side of [-1, 1]) {
    for (const x of [10.4, 10.72]) mark(side * x, 1160, x === 10.4 ? 0.19 : 0.085, 1800, yellow)
    for (let z = 288; z < 2016; z += 96) {
      mark(side * 0.17, z + 50.3, 0.108, 91.4, yellow)
      for (let j = 1; j < 12; j++) for (const lane of [3.58, 7.1]) mark(side * lane, z + j * 8 + 1.7, 0.157, 3.4, white)
      for (let i = 0; i < 7; i++) mark(side * (0.66 + 1.32 * i), z + 2.3, 0.76, 4.6, white)
    }
  }
  // 同色标线各用一张多片曲面，避免为每段虚线展开一个独立网格。
  for (const [material, marks] of lines) {
    const { geometry } = ctx.scene3d.geom.parametric({
      segments: [1, 1],
      patches: marks.length,
      position(u, v, i) {
        const { x, z, w, d } = marks[i]
        return [x + (u - 0.5) * w, 0.009, z + (0.5 - v) * d]
      }
    })
    scene.add(new T.Mesh(geometry, material))
  }
}

// 两列不同方向的长波叠加。每次直接由绝对秒数求水面高度，跳帧不推进模拟。
function basin(ctx, scene, hybrid) {
  const T = ctx.three
  const geometry = ctx.scene3d.geom.parametric({
    segments: [112, 144],
    position: (u, v) => [(u - 0.5) * 1000, 0, 250 - v * 1250]
  }).geometry
  const water = new T.MeshPhysicalMaterial({
    color: 0x092534,
    roughness: 0.098,
    metalness: 0,
    ior: 1.333,
    clearcoat: 0.86,
    clearcoatRoughness: 0.052
  })
  if (hybrid) water.userData.rayStrength = 0.65
  scene.add(new T.Mesh(geometry, water))
  const { position } = geometry.attributes
  return (seconds) => {
    for (let i = 0; i < position.count; i++) {
      const x = position.getX(i),
        z = position.getZ(i)
      const level =
        0.17 * Math.sin(0.072 * x + 0.218 * z + seconds * 1.41) +
        0.087 * Math.cos(0.18 * x - 0.092 * z - seconds * 1.83)
      position.setY(i, level)
    }
    position.needsUpdate = true
    geometry.computeVertexNormals()
  }
}

export function waterfront(ctx, scene, hybrid = false) {
  const T = ctx.three
  function deck(x, y, z, width, length, material) {
    const mesh = new T.Mesh(new T.PlaneGeometry(width, length), material)
    mesh.rotation.x = -Math.PI / 2
    mesh.position.set(x, y, z)
    scene.add(mesh)
  }
  const quay = new T.MeshStandardMaterial({ color: 0x303947, roughness: 0.45 })
  // 地块分配为港池预留 x=±500、z=-1000 至 250 的水域。陆地只铺到岸线。
  deck(0, 0, -2500, 6250, 3000, quay)
  for (const s of [-1, 1]) {
    deck(s * 1812.5, 0, -375, 2625, 1250, quay)
    deck(s * 1568, 0, 2125, 3114, 3750, quay)
  }
  const road = wetRoad(ctx)
  if (hybrid) road.userData.rayStrength = 0.49
  deck(0, 0, 2125, 22, 3750, road)
  markings(ctx, scene)
  return basin(ctx, scene, hybrid)
}
