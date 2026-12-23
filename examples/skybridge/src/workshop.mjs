import { transportPalette } from './transport.mjs'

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
  const stock = {
    ...curtainWall(T),
    ash: standard(0x675442, 0.59),
    lining: standard(0x2d3845, 0.86),
    legend: light(0xeef7fe, 1.84),
    brass: standard(0xcc9a65, 0.35, 0.61),
    plaster: standard(0xb1aa9c, 0.79),
    shelf: light(0x97572d, 0.81),
    ceiling: light(0xffcd83, 2.7),
    wood: standard(0x66372a, 0.58),
    leafGold: standard(0xca9245, 0.74),
    ivory: standard(0xece1d5, 0.35, 0.25),
    steel: standard(0x989b9b, 0.32, 0.7),
    joint: standard(0x43434b, 0.31, 0.74),
    paper: new T.MeshStandardMaterial({ color: 0xffe6bd, side: T.DoubleSide, roughness: 0.67 }),
    glass: new T.MeshPhysicalMaterial({
      color: 0xf4f6f5,
      roughness: 0.018,
      transmission: 0.989,
      ior: 1.45,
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
    bark: standard(0x524333),
    skin: standard(0xc58964),
    jeans: standard(0x2d3845),
    saffron: standard(0xe39d23),
    coat: standard(0xb63122),
    mint: standard(0x33696d),
    leaf: standard(0x80823e),
    pine: standard(0x435127),
    olive: standard(0x989436),
    gold: standard(0xbd7c25),
    rose: standard(0xd58a91),
    cherry: standard(0xf7c2c1)
  }
  if (clay) {
    const white = standard(0xe1e0dd)
    const insert = standard(0x969594)
    Object.assign(stock, {
      ...Object.fromEntries([...Object.keys(stock), 'stone'].map((k) => [k, white])),
      glass: standard(0xb9baba),
      sign: insert,
      joint: insert,
      paper: new T.MeshStandardMaterial({ color: white.color, side: T.DoubleSide })
    })
    return Object.assign(stock, transportPalette(ctx, clay, stock))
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
  stock.stone = pavement([3, 5], 'color.stone', 'color.chalk', 'color.wash', 0.75)
  field.dispose()
  return Object.assign(stock, transportPalette(ctx, clay, stock))
}

// 外层低辐射镀膜、阴面玻璃和亮房间的透光单片均从此处定义。
function curtainWall(T) {
  const coating = (color) =>
    new T.MeshPhysicalMaterial({
      color,
      metalness: 0.382,
      transmission: 0.88,
      thickness: 0,
      ior: 1.54,
      roughness: 0.035,
      clearcoat: 0.78,
      clearcoatRoughness: 0.045
    })
  return {
    curtain: coating(0xb6c4cd),
    shade: coating(0x8ca2b3),
    window: new T.MeshPhysicalMaterial({
      color: 0xcbd7da,
      transmission: 0.85,
      thickness: 0,
      roughness: 0.046,
      ior: 1.49
    })
  }
}

// 同一张环境图照亮幕墙、车漆和路面。日盘直射只交给方向灯，环境图保留暖色光晕。
export function twilight(ctx, scene, mode) {
  const T = ctx.three
  const { texture, sunDirection } = ctx.scene3d.environment.sky({
    width: 2048,
    zenith: [0.46, 0.63, 1.02],
    horizon: [2.35, 1.6, 1.18],
    horizonWidthDeg: 10,
    ground: [0.15, 0.125, 0.103],
    sun: { elevation: 18, azimuth: 18, radiusDeg: 0.27, disc: [0, 0, 0], halo: [2.2, 1.33, 0.75] },
    clouds: {
      seed: 619,
      scale: 0.305,
      coverage: 0.398,
      stretch: 1.04,
      azimuth: 206,
      color: [0.396, 0.36, 0.41],
      detail: 1
    }
  })
  scene.background = scene.environment = texture
  const sun = new T.DirectionalLight(0xffe9cd, 2.81)
  scene.environmentIntensity = 0.945
  sun.position.fromArray(sunDirection).multiplyScalar(60)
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
      sun.intensity = 4.1
      scene.environmentIntensity = 0.57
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
