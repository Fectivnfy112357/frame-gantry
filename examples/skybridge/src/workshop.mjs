// 按原型分组，交给引擎构造同几何实例。车辆和固定结构在不同的局部坐标下装配。
export function workshop(ctx) {
  const T = ctx.three
  const parts = ctx.scene3d.structure()
  const prototypes = new Map()
  const tube = new T.CylinderGeometry(0.5, 0.5, 1, 10)
  const bulb = new T.SphereGeometry(0.5, 10, 7)
  function piece(geometry, material, position = [0, 0, 0], size = [1, 1, 1]) {
    if (!prototypes.has(geometry)) prototypes.set(geometry, ctx.scene3d.structure())
    const mesh = prototypes.get(geometry).place(geometry, material, position)
    mesh.scale.set(...size)
    return mesh
  }
  function rod(a, b, d, m) {
    const object = piece(tube, m)
    object.applyMatrix4(ctx.scene3d.geom.align(a, b, [d, d]))
    return object
  }
  function arc(path, diameter, m) {
    const profile = Array.from({ length: 18 }, (_, i) => {
      const angle = (i * Math.PI) / 9
      return [diameter * Math.cos(angle) * 0.5, diameter * Math.sin(angle) * 0.5]
    })
    return piece(ctx.scene3d.geom.sweep({ path, profile, steps: 1 }).geometry, m)
  }
  function finish() {
    const group = parts.build()
    for (const prototype of prototypes.values()) group.add(prototype.build())
    return group
  }
  return { ...parts, rod, piece, arc, finish, oval: (p, s, m) => piece(bulb, m, p, s) }
}

export function palette(ctx, clay) {
  const T = ctx.three
  const standard = (color, roughness = 0.65, metalness = 0) =>
    new T.MeshStandardMaterial({ color, roughness, metalness })
  const light = (color, strength) => new T.MeshStandardMaterial({ color, emissive: color, emissiveIntensity: strength })
  const body = (color) => new T.MeshPhysicalMaterial({ color, roughness: 0.22, metalness: 0.56, clearcoat: 0.9 })
  const stock = {
    ivory: standard(0xece1d5, 0.35, 0.25),
    steel: standard(0x989b9b, 0.32, 0.7),
    joint: standard(0x43434b, 0.31, 0.74),
    paper: new T.MeshStandardMaterial({ color: 0xffe6bd, side: T.DoubleSide, roughness: 0.67 }),
    glass: new T.MeshPhysicalMaterial({
      color: 0xc4e4df,
      roughness: 0.04,
      transmission: 0.95,
      ior: 1.5,
      thickness: 0.04
    }),
    office: standard(0x667686, 0.18, 0.83),
    officeBlue: standard(0x354957, 0.23, 0.77),
    bronze: standard(0xaf9478, 0.32, 0.58),
    interior: light(0xffce83, 1.4),
    lamp: light(0xffc581, 3.6),
    cool: light(0xdceaff, 2.8),
    brake: light(0xfe3215, 2.6),
    foyer: light(0x9e714a, 0.65),
    sign: standard(0x132c4a),
    yellow: standard(0xffbc45),
    paint: standard(0xe5e4db),
    rubber: standard(0x17171c, 0.79),
    windshield: standard(0x27303b, 0.09, 0.8),
    blue: body(0x2185ac),
    pearl: body(0xece8e3),
    black: body(0x242126),
    silver: body(0x9598a1),
    red: body(0xb94333),
    bark: standard(0x524333),
    skin: standard(0xc58964),
    jeans: standard(0x2d3845),
    saffron: standard(0xe39d23),
    coat: standard(0xb63122),
    mint: standard(0x33696d),
    leaf: standard(0x686d2f),
    pine: standard(0x303f23),
    olive: standard(0x989436),
    gold: standard(0xbd7c25),
    rose: standard(0xd58a91),
    cherry: standard(0xf7c2c1)
  }
  if (clay) {
    const white = standard(0xe1e0dd)
    const insert = standard(0x969594)
    return {
      ...Object.fromEntries([...Object.keys(stock), 'road', 'stone'].map((k) => [k, white])),
      glass: standard(0xb9baba),
      road: standard(0xb8b8b8),
      windshield: insert,
      sign: insert,
      joint: insert,
      paper: new T.MeshStandardMaterial({ color: white.color, side: T.DoubleSide })
    }
  }
  const field = ctx.scene3d.noise3d({ seed: 77, size: 48, cells: 3, octaves: 4, gain: 0.6 })
  function pavement(repeat, base, wear, dust, roughness) {
    return ctx.scene3d.weatheredSurface({
      field,
      size: 256,
      repeat,
      base: { color: base, roughness, metalness: 0 },
      wear: { color: wear, roughness: 0.55, metalness: 0, amount: 0.72 },
      dust: { color: dust, roughness: 0.94, metalness: 0, amount: 0.34 },
      micro: { color: 0.23, roughness: 0.12, normal: 0.31 }
    })
  }
  stock.road = pavement([6, 34], 'color.road', 'color.gravel', 'color.dust', 0.38)
  stock.stone = pavement([3, 5], 'color.stone', 'color.chalk', 'color.wash', 0.75)
  return stock
}

// 同一张线性全景图作为背景与环境照明。贴图从下到上写入，暖天际线过渡到蓝紫色天顶。
export function twilight(T, scene, mode) {
  const width = 512,
    height = 256,
    data = new Float32Array(width * height * 4)
  for (let y = 0; y < height; y++)
    for (let x = 0; x < width; x++) {
      const h = (y + 0.5) / height - 0.5,
        phi = ((x + 0.5) / width) * 2 * Math.PI
      const sky = Math.exp(-Math.max(h, 0) * 14)
      const glow = 0.6 + 0.4 * Math.cos(phi - 1.9)
      const cloud = 0.91 + 0.07 * Math.sin(4 * phi + 83 * h + Math.sin(15 * phi)) + 0.04 * Math.cos(230 * h + 6 * phi)
      const warm = sky * glow * cloud
      data.set(
        h < -0.004 ? [0.17, 0.13, 0.12, 1] : [0.22 + 1.85 * warm, 0.34 + 1.08 * warm, 0.58 + 0.46 * warm, 1],
        4 * (y * width + x)
      )
    }
  const env = new T.DataTexture(data, width, height, T.RGBAFormat, T.FloatType)
  env.mapping = T.EquirectangularReflectionMapping
  env.needsUpdate = true
  scene.background = scene.environment = env
  const sun = new T.DirectionalLight(0xffd8b1, 2.75)
  sun.position.set(-22, 28, 51)
  if (mode !== 'trace') {
    // 正交投影覆盖桥面、近景车道和两侧楼梯。同一帧的像素扰动共用这张灯光深度图。
    sun.castShadow = true
    sun.shadow.autoUpdate = false
    sun.shadow.mapSize.set(2048, 2048)
    Object.assign(sun.shadow.camera, { left: -37, right: 37, top: 37, bottom: -37, near: 1, far: 150 })
    sun.shadow.camera.updateProjectionMatrix()
    sun.shadow.normalBias = 0.027
    sun.shadow.bias = -0.00004
    sun.shadow.radius = 2.1
    if (mode === 'raster') {
      sun.intensity = 3.9
      scene.environmentIntensity = 0.78
    } else {
      sun.color.set(0xfff5ec)
      sun.position.set(-35, 46, 28)
      sun.intensity = 4.5
      scene.environmentIntensity = 0.6
    }
  }
  scene.add(sun)
  return sun
}
