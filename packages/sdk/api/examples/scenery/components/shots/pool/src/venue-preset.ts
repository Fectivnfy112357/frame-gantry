type Vec3 = [number, number, number]
interface Kit {
  structure(): any
  surface(spec: { kind: 'metal' | 'wood' | 'stone'; color: string; seed: number; wear: number; scale: number }): any
  geom: {
    structureGrid(spec: {
      id: string
      start: number
      depth: number
      bays: number
      supports: number[]
      profile: [number, number][]
    }): { frames: { z: number; chords: { from: Vec3; to: Vec3 }[]; anchors: { localPosition: Vec3 }[] }[] }
  }
}

export interface HallSpec {
  /** 柱心之间的跨度。两侧另有独立的侧廊进深。 */
  span?: number
  depth?: number
  back?: number
  bays?: number
  aisle?: number
  eave?: number
  rise?: number
  gallery?: number
  seed?: number
  wear?: number
}

/** 主厅沿 +Z 开敞。建筑只拥有自身的结构与装饰，不占用场景的光源、相机或地面。 */
export function createVenuePreset(T: any, kit: Kit) {
  function hall({
    span = 12,
    depth = 30,
    back = -14,
    bays = 8,
    aisle = 3,
    eave = 6.3,
    rise = 2.1,
    gallery = 3.6,
    seed = 7,
    wear = 0.26
  }: HallSpec = {}) {
    const half = span / 2,
      edge = half + aisle,
      pitch = depth / bays,
      center = back + depth / 2
    if (
      ![span, depth, back, aisle, eave, rise, gallery, wear, back + depth].every(Number.isFinite) ||
      !Number.isSafeInteger(Math.ceil((edge + depth + eave + rise) * bays)) ||
      span < 6 ||
      aisle < 2 ||
      gallery < 2.9 ||
      eave - gallery < 2.35 ||
      rise < 0.8 ||
      !Number.isSafeInteger(bays) ||
      bays < 1 ||
      pitch < 2 ||
      back + depth <= back ||
      !Number.isSafeInteger(seed) ||
      wear < 0 ||
      wear > 1
    )
      throw new Error('E_HALL_DIMENSIONS')
    const frame = kit.structure(),
      rounds = kit.structure()
    const { box, beam, rail } = frame
    const surface = (kind: 'metal' | 'wood' | 'stone', color: string, scale = 1) => {
      const m = kit.surface({ kind, color, seed, wear, scale })
      if (kind === 'metal') {
        m.metalness = 0.36
        m.roughness = 0.49
      }
      // 表面图按通道打包高度、粗糙度与金属度。只取高度做灰度积灰，否则墙体会偏青。
      if (wear) {
        const { width, height, data } = m.bumpMap.image
        const pixels = new Uint8Array(width * height * 4)
        for (let n = 0; n < width * height; n++) {
          const u = (n % width) / width,
            v = Math.floor(n / width) / height
          const stain = (1 - v) ** 3 * (0.68 + 0.23 * Math.sin(u * 24 + seed) + 0.17 * Math.cos(u * 57))
          const shade = 255 * (1 - wear * (0.68 * (1 - data[n * 4] / 255) + stain))
          pixels.fill(Math.max(0, shade), 4 * n, 4 * n + 3)
          pixels[4 * n + 3] = 255
        }
        const map = new T.DataTexture(pixels, width, height)
        map.magFilter = T.LinearFilter
        map.minFilter = T.LinearMipmapLinearFilter
        map.generateMipmaps = true
        map.needsUpdate = true
        m.map = map
        m.addEventListener('dispose', () => map.dispose())
      }
      return m
    }
    const iron = surface('metal', 'color.muted')
    const enamel = surface('metal', 'color.accent')
    const plaster = surface('stone', 'color.text', 2)
    const wood = surface('wood', 'color.warning', 3)
    const nickel = surface('metal', 'color.surface')
    const warm = new T.Color().copy(plaster.color)
    const sky = new T.Color().copy(nickel.color)
    const lamp = new T.MeshBasicMaterial({ color: warm.clone().multiplyScalar(3.4) })
    const brass = surface('metal', 'color.warning')
    brass.color.lerp(warm, 0.37)
    enamel.color.lerp(warm, 0.19)
    enamel.emissive.copy(sky).multiplyScalar(0.067)
    nickel.color.lerp(warm, 0.73)
    nickel.metalness = 0.18
    plaster.color.lerp(wood.color, 0.14)
    plaster.emissive.copy(warm).multiplyScalar(0.086)
    brass.emissive.copy(warm).multiplyScalar(0.096)
    iron.color.multiplyScalar(0.56)
    // 玻璃自身不参与遮光。下方铸铁和窗棂才向室内投射阴影。
    const roof = new T.MeshBasicMaterial({ color: sky.clone().multiplyScalar(0.37), side: T.DoubleSide })
    const daylight = new T.MeshBasicMaterial({
      color: warm.clone().lerp(wood.color, 0.18).multiplyScalar(1.33),
      side: T.DoubleSide
    })
    const haze = new T.MeshBasicMaterial({
      color: sky.clone().lerp(warm, 0.34).multiplyScalar(0.57),
      side: T.DoubleSide
    })
    const recess = new T.MeshStandardMaterial({ color: iron.color.clone().multiplyScalar(0.6), roughness: 0.93 })
    const post = new T.CylinderGeometry(1, 1, 1, 12)
    const shade = new T.CylinderGeometry(0.07, 0.26, 0.118, 20)
    const globe = new T.SphereGeometry(0.104, 12, 8)
    const arc = new T.TorusGeometry(1, 0.055, 6, 32, Math.PI)
    function cylinder(x: number, y: number, z: number, r: number, h: number, m: any) {
      return rounds.place(post, m, [x, y, z]).scale.set(r, h, r)
    }
    function pendant(x: number, y: number, z: number, mount: number) {
      box([x, (mount + y) / 2, z], [0.023, mount - y, 0.023], iron)
      cylinder(x, y + 0.206, z, 0.069, 0.11, brass)
      rounds.place(shade, iron, [x, y + 0.117, z])
      cylinder(x, y + 0.054, z, 0.265, 0.023, brass)
      rounds.place(globe, lamp, [x, y, z]).scale.y = 1.29
    }
    const tie = eave - 0.38
    const galleryFront = half + 0.09
    const railHeight = 1.05
    const full = (x: number, y: number, w: number, h: number, m: any) => box([x, y, center], [w, h, depth], m)
    function column(x: number, z: number, index: number) {
      cylinder(x, eave * 0.5, z, 0.016 * eave, eave, iron)
      cylinder(x, eave * 0.085, z, 0.018 * eave, eave * 0.17, nickel)
      box([x, 0.08, z], [0.38, 0.16, 0.38], iron)
      for (const [y, r, h] of [
        [0.17, 0.167, 0.055],
        [eave * 0.17, 0.021 * eave, 0.053],
        [tie - 0.88, 0.129, 0.086],
        [tie - 0.75, 0.116, 0.034],
        [tie - 0.11, 0.142, 0.095],
        [tie, 0.17, 0.105]
      ] as const)
        cylinder(x, y, z, y > tie - 1 ? r * eave * 0.16 : r, h, iron)
      box([x, eave - 0.32, z], [0.42, 0.087, 0.42], enamel)
      for (const d of [-1, 1]) {
        if ((index !== 0 || d > 0) && (index !== bays || d < 0)) {
          const dz = Math.min(pitch * 0.42, 1.26) * d
          beam([x, tie - 0.9, z], [x, tie, z + dz], [0.14, 0.152], iron)
          beam([x, tie - 0.55, z], [x, tie, z + dz * 0.37], [0.054, 0.065], iron)
        }
        beam([x, tie - 0.86, z], [x + d * 0.98, eave, z], [0.12, 0.15], iron)
      }
    }
    // 四种屋面带共用折点。在折点上生成上下弦与腹杆，避免改变跨度后桁架悬空。
    const profile: [number, number][] = [
      [-edge, eave - 0.45],
      [-half - aisle * 0.52, eave + rise * 0.46],
      [-half, eave],
      [-half * 0.48, eave + rise * 0.63],
      [0, eave + rise],
      [half * 0.48, eave + rise * 0.63],
      [half, eave],
      [half + aisle * 0.55, eave + rise * 0.46],
      [edge, eave]
    ]
    const structure = kit.geom.structureGrid({
      id: 'main-structure',
      start: back,
      depth,
      bays,
      supports: [-half, half],
      profile
    })
    const paneCount = Math.ceil(pitch / 0.366)
    for (let i = 1; i < profile.length; i++) {
      const [a, h] = profile[i - 1]!,
        [b, k] = profile[i]!
      const point = (t: number, z: number, dy = 0): Vec3 => [a + t * (b - a), h + t * (k - h) + dy, z]
      const wing = i <= 2 || i >= 7
      full(a, h, 0.104, 0.114, enamel)
      full((a + b) / 2, (h + k) / 2, 0.046, 0.059, iron)
      const ridge = a === 0 || b === 0
      if (ridge) {
        const p = point(a === 0 ? 0.22 : 0.78, center)
        full(p[0], p[1], 0.12, 0.14, iron)
        full(p[0], p[1] - 0.35, 0.08, 0.1, enamel)
      }
      const links = Math.ceil((b - a) / 0.77)
      for (let j = 0; j <= bays; j++) {
        const frame = structure.frames[j]!
        const z = frame.z
        const chord = frame.chords[i - 1]!
        beam(chord.from, chord.to, [0.12, 0.12], enamel)
        beam(point(0, z, -0.38), point(1, z, -0.38), [0.077, 0.076], iron)
        for (let l = 0; l < links; l++) {
          const t = l / links
          beam(point(t, z), point(t, z, -0.38), [0.052, 0.052], enamel)
          beam(point(t, z, l % 2 ? 0 : -0.38), point((l + 1) / links, z, l % 2 ? -0.38 : 0), [0.03, 0.029], iron)
        }
        if (j === bays) continue
        for (let l = 0; l < paneCount; l++) {
          const width = pitch / paneCount,
            f = z + l * width
          const pattern = Math.sin((j * paneCount + l) * 79.13 + i * 63.7 + seed)
          const mat = wing ? (pattern < -0.32 ? haze : daylight) : pattern > 0.75 ? haze : roof
          const pane = (start: number, end: number, finish: any) => {
            const panel = beam(
              point(start, f + width / 2, 0.087),
              point(end, f + width / 2, 0.087),
              [0.014, width + 0.002],
              finish
            )
            panel.castShadow = panel.receiveShadow = false
          }
          if (ridge) {
            const split = a === 0 ? 0.22 : 0.78
            const skylight = pattern > 0.3 ? daylight : haze
            pane(0, split, a === 0 ? skylight : mat)
            pane(split, 1, b === 0 ? skylight : mat)
            if (l % 3 === 0) beam(point(split, f), point(split, f + width * 2, -0.35), [0.042, 0.042], iron)
          } else pane(0, 1, mat)
          const bar = beam(point(0, f, 0.055), point(1, f, 0.055), [0.032, 0.017], enamel)
          bar.castShadow = false
        }
      }
    }
    for (const side of [-1, 1]) {
      full(side * half, tie, 0.167, 0.183, iron)
      full(side * half, tie + 0.138, 0.217, 0.063, enamel)
      full(side * half, tie - 0.115, 0.184, 0.044, iron)
      full(side * edge, eave - 0.46, 0.135, 0.14, iron)
    }
    for (let j = 0; j <= bays; j++) {
      const { z, anchors } = structure.frames[j]!
      for (const anchor of anchors) column(anchor.localPosition[0], z, j)
      beam([-half, tie, z], [half, tie, z], [0.037, 0.037], iron)
      beam([0, tie, z], [0, eave + rise, z], [0.035, 0.035], iron)
      for (const s of [-1, 1])
        beam([s * half, tie - 0.64, z], [s * half * 0.48, eave + rise * 0.63 - 0.38, z], [0.085, 0.065], enamel)
      if (j === bays) continue
      // 独立坐标采样垂链，使每段都准确跨在相邻的吊挂点之间。
      const hang = (u: number): Vec3 => [
        0,
        eave + rise - 0.31 - Math.min(0.78, rise * 0.6) * 4 * u * (1 - u),
        z + pitch * u
      ]
      for (let k = 0; k < 10; k++) beam(hang(k / 10), hang((k + 1) / 10), [0.016, 0.016], iron)
      if (j % 2 === 0) pendant(0, eave * 0.79, z + pitch * 0.5, hang(0.5)[1])
      for (const orientation of [-1, 1]) {
        const x = orientation * half * 0.48
        beam([x, tie, z], [x, eave + rise * 0.63, z], [0.022, 0.022], iron)
        for (let i = 0; i < 3; i++)
          box([x, eave + rise * 0.63 - 0.07 - i * 0.095, z + 0.07], [0.06, 0.056, 0.037], iron)
      }
    }

    // 侧窗外另设两层退后的立面，移动视点时窗棂与街廓保留视差。
    full(-edge, 0.32, 0.31, 0.86, enamel)
    full(-edge - 4, eave * 0.48, 0.22, eave + 1, daylight).castShadow = false
    const windowTop = eave - 0.46
    for (let j = 0; j <= bays; j++) {
      const z = back + j * pitch
      box([-edge, windowTop * 0.5, z], [0.18, windowTop, 0.147], iron)
      if (j === bays) continue
      const count = Math.ceil(pitch / 0.34)
      for (let i = 1; i < count; i++) {
        box(
          [-edge, windowTop * 0.5, z + (pitch * i) / count],
          [0.059, windowTop, i % 4 ? 0.022 : 0.068],
          enamel
        ).castShadow = false
      }
      const ht = eave * (0.64 + 0.17 * Math.sin(seed + j * 4.3))
      box([-edge - 2.63, ht / 2, z + pitch / 2], [0.4, ht, pitch - 0.23], haze).castShadow = false
      for (let k = 0; k < 4; k++)
        box(
          [-edge - 2.37, ht * 0.51, z + ((k + 0.5) * pitch) / 4],
          [0.1, ht * 0.78, pitch * 0.16],
          daylight
        ).castShadow = false
    }
    for (let i = 0; i <= 10; i++)
      full(-edge + 0.024, 0.68 + ((windowTop - 0.68) * i) / 10, 0.078, i % 3 ? 0.032 : 0.09, enamel).castShadow = false
    const rear = back + aisle * 0.57
    // 回廊、基座、压顶和檐口。
    for (const y of [0.34, gallery]) {
      full(half + aisle / 2, y - 0.127, aisle, 0.254, plaster)
      box([-aisle * 0.5, y - 0.127, (rear + back) / 2], [span + aisle, 0.254, rear - back], plaster)
      full(half, y - 0.124, 0.183, 0.112, wood)
      box([-aisle * 0.5, y - 0.2, rear], [span + aisle, 0.114, 0.106], brass)
    }
    rail(
      [
        [galleryFront, gallery, center + depth / 2],
        [galleryFront, gallery, rear],
        [-edge, gallery, rear]
      ],
      railHeight,
      0.155,
      0.036,
      nickel
    )
    full(galleryFront, gallery + railHeight, 0.088, 0.072, brass)
    full(galleryFront, gallery + 0.103, 0.062, 0.092, enamel)
    full(edge, (eave - 0.2) / 2, 0.24, eave, plaster)
    const lintel = gallery - 0.29
    full(half + aisle * 0.21, lintel - 0.072, 0.2, 0.16, wood)
    full(half - 0.022, lintel, 0.164, 0.056, iron)
    full(half - 0.034, gallery, 0.174, 0.062, brass)
    for (let j = 0; j < bays; j++) {
      const z = back + pitch * (j + 0.5)
      // 下层走廊的独立方柱、托臂和镶板，避免侧廊跨空悬挂。
      const line = half + aisle * 0.21
      box([line, gallery / 2, z], [0.142, gallery, 0.163], plaster)
      for (const direction of [-1, 1]) {
        beam([line, lintel - 0.74, z], [line, lintel, z + direction * 0.73], [0.073, 0.117], brass)
      }
      box([line, lintel - 0.18, z], [0.22, 0.19, 0.265], iron)
      box([line, 0.92, z], [0.2, 1.21, 0.216], enamel)
      pendant(half + aisle * 0.55, lintel - 0.37, z, lintel)
      for (const floor of [0.34, gallery]) {
        const step = Math.ceil(pitch / 2.2)
        const w = pitch / step
        for (let d = 0; d < step; d++) {
          const t = back + j * pitch + (d + 0.5) * w
          const h = Math.min(2.67, (floor === gallery ? eave - gallery : lintel - 0.34) * 0.92)
          box([edge - 0.14, floor + h * 0.5, t], [0.12, h, w * 0.945], recess)
          box([edge - 0.21, floor + h * 0.4, t], [0.084, h * 0.8, w * 0.77], (j + d) % 3 ? wood : enamel)
          for (const s of [-1, 1]) {
            box([edge - 0.27, floor + h * 0.51, t + s * w * 0.44], [0.14, h, 0.075], nickel)
            box([edge - 0.27, floor + h * 0.39, t + s * w * 0.32], [0.08, h * 0.68, 0.032], brass)
          }
          for (let n = 0; n < 5; n++)
            box([edge - 0.28, floor + h * (0.81 + n * 0.037), t], [0.096, 0.039, w * 0.8], brass)
          box([edge - 0.23, floor + h, t], [0.17, 0.085, w * 0.97], plaster)
          box([edge - 0.3, floor + h * 0.44, t + w * 0.27], [0.09, 0.057, 0.065], brass)
        }
      }
    }
    const upper = gallery + 2.88
    if (eave > upper + 0.6) {
      const steps = Math.ceil((eave - upper) / 0.37)
      for (let j = 0; j < steps; j++) {
        const gap = (aisle * 0.8) / steps,
          x = half + aisle * 0.2 + (j + 0.5) * gap
        const y = upper + (j * (eave - upper)) / steps
        full(x, y, gap, 0.34, plaster)
        full(x, y + 0.17, gap + 0.033, 0.068, enamel)
      }
      rail(
        [
          [half + aisle * 0.2, upper, back],
          [half + aisle * 0.2, upper, back + depth]
        ],
        0.79,
        0.16,
        0.03,
        iron
      )
      for (let j = 2; j < bays; j += 4) {
        const z = back + pitch * j
        frame.stairs(
          [half + aisle * 0.1, gallery, z],
          [half + aisle * 0.1, upper, z + pitch * 0.86],
          aisle * 0.19,
          16,
          plaster
        )
        rail(
          [
            [half + 0.065, gallery, z],
            [half + 0.065, upper, z + pitch * 0.86]
          ],
          0.92,
          0.49,
          0.048,
          nickel
        )
      }
    }
    // 远墙的门窗、券拱与钟面分层，避免掠射角时共面闪烁。
    const wallFront = back + 0.17
    box([0, eave / 2, back], [edge * 2, eave, 0.34], plaster)
    const count = Math.max(3, Math.round(edge / 2.56))
    const width = (2 * edge) / (2 * count + 1)
    for (let n = -count; n <= count; n++) {
      const x = n * width
      if (eave - gallery > 4.2 && n !== 1) {
        const y = eave - 0.9
        const w = n % 3 === 0 ? width * 0.83 : width * 0.54
        box([x, y, wallFront + 0.065], [w, 0.89, 0.08], iron)
        box([x, y, wallFront + 0.123], [w - 0.1, 0.78, 0.057], n % 3 === 0 ? enamel : recess)
        for (const dx of [-1, 0, 1]) box([x + dx * w * 0.31, y, wallFront + 0.17], [0.046, 0.87, 0.057], nickel)
        box([x, y - 0.47, wallFront + 0.173], [w + 0.19, 0.093, 0.14], brass)
      }
      if (n < count) {
        const col = x + width * 0.5
        box([col, lintel * 0.5, wallFront + 0.113], [0.171, lintel, 0.145], plaster)
        for (const y of [0.63, lintel - 0.26, lintel - 0.09])
          box([col, y, wallFront + 0.179], [0.24, 0.075, 0.164], brass)
      }
      for (const floor of [0.34, gallery]) {
        if (floor === gallery && (n === -2 || n === 1)) continue
        const height = Math.min(2.98, (floor === gallery ? eave - gallery : gallery - 0.34) * 0.74)
        const y = floor + height * 0.51
        box([x, y, wallFront + 0.05], [width * 0.7, height, 0.1], recess)
        box(
          [x, y, wallFront + 0.11],
          [width * 0.63, height * 0.94, 0.05],
          n % 3 === 0 ? enamel : n % 2 === 0 ? wood : recess
        )
        for (const s of [-1, 1]) box([x + s * width * 0.36, y, wallFront + 0.13], [0.11, height + 0.09, 0.2], nickel)
        const glazed = n % 4 === 0 ? brass : n % 4 === 1 ? nickel : iron
        box([x, y + height * 0.305, wallFront + 0.15], [width * 0.61, height * 0.223, 0.046], glazed)
        for (const d of [-1, 1]) {
          box([x + d * width * 0.26, y - height * 0.131, wallFront + 0.157], [0.048, height * 0.51, 0.062], wood)
          box([x + d * width * 0.08, y - height * 0.093, wallFront + 0.237], [0.041, 0.155, 0.061], brass)
        }
        if (n % 2 === 0) box([x, y - height * 0.361, wallFront + 0.156], [width * 0.56, 0.054, 0.046], brass)
        box([x, y, wallFront + 0.17], [0.056, height, 0.09], plaster)
        for (const r of [0.19, 0.42]) box([x, y + height * r, wallFront + 0.18], [width * 0.7, 0.065, 0.085], plaster)
        box([x, y + height * 0.51, wallFront + 0.135], [width * 0.84, 0.13, 0.19], brass)
      }
      if (n % 2 === 0) pendant(x, gallery - 0.71, rear - 0.46, gallery - 0.23)
      if (n % 2 !== 0) box([x, 0.5 * gallery, rear - 0.14], [0.103, gallery, 0.12], iron)
    }
    for (const y of [gallery - 0.36, gallery + 0.04, eave - 0.27])
      box([0, y, wallFront + 0.13], [edge * 2, 0.14, 0.25], brass)
    const clockR = Math.min(width * 0.31, (eave - gallery) * 0.23)
    const clockY = gallery + (eave - gallery) * 0.46
    const clockX = -width * 2

    const radius = Math.min(width * 0.69, (eave - gallery) * 0.32)
    const archY = gallery + (eave - gallery) * 0.4
    const archFill = new T.CircleGeometry(radius, 32, 0, Math.PI)
    rounds.place(archFill, recess, [width, archY, wallFront + 0.12])
    box([width, (archY + gallery) / 2, wallFront + 0.06], [radius * 2, archY - gallery, 0.12], recess)
    for (const s of [-1, 1]) {
      box(
        [width + s * radius * 0.5, gallery + (archY - gallery) * 0.5, wallFront + 0.148],
        [radius * 0.78, archY - gallery, 0.023],
        wood
      )
      box(
        [width + s * radius * 0.5, gallery + (archY - gallery) * 0.66, wallFront + 0.18],
        [radius * 0.56, (archY - gallery) * 0.41, 0.036],
        enamel
      )
    }
    box([width, archY, wallFront + 0.175], [2 * radius, 0.064, 0.08], brass)
    rounds.place(arc, brass, [width, archY, wallFront + 0.16]).scale.setScalar(radius)
    for (const s of [-1, 1])
      box([width + s * radius, (archY + gallery) / 2, wallFront + 0.15], [0.13, archY - gallery, 0.21], nickel)
    for (let j = 1; j < 8; j++) {
      const theta = (j * Math.PI) / 8
      beam(
        [width, archY, wallFront + 0.16],
        [width + Math.cos(theta) * radius, archY + Math.sin(theta) * radius, wallFront + 0.16],
        [0.034, 0.05],
        brass
      )
    }
    const disk = new T.CylinderGeometry(1, 1, 0.065, 48).rotateX(Math.PI / 2)
    for (const [r, offset, m] of [
      [1, 0.32, iron],
      [0.9, 0.395, plaster]
    ] as const)
      rounds.place(disk, m, [clockX, clockY, wallFront + offset]).scale.set(clockR * r, clockR * r, 1)
    const dial = (theta: number, r: number): Vec3 => [
      clockX + Math.sin(theta) * clockR * r,
      clockY + Math.cos(theta) * clockR * r,
      wallFront + 0.457
    ]
    for (let j = 0; j < 12; j++)
      beam(dial((j * Math.PI) / 6, 0.68), dial((j * Math.PI) / 6, 0.84), [0.037, 0.033], iron)
    for (const angle of [-1.1, 0.87]) beam(dial(angle, 0), dial(angle, angle > 0 ? 0.73 : 0.48), [0.058, 0.045], iron)
    for (let i = 1; i <= 6; i++) {
      const [x, y] = profile[i]!
      const [next, high] = profile[i + 1]!
      const top = Math.max(y, high)
      if (top <= eave) continue
      const panel = box([(x + next) / 2, (top + eave) / 2, back - 0.17], [next - x, top - eave, 0.17], haze)
      panel.castShadow = false
      for (let j = 0; j < 6; j++)
        box([x + ((next - x) * j) / 6, (top + eave) / 2, back], [0.062, top - eave, 0.08], enamel)
    }
    const root = frame.build()
    root.add(rounds.build())
    root.name = 'hall'
    return root
  }
  return { hall }
}
