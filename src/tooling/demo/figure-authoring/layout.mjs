// 验证分支：关系和坐标求解集中于此，样例只声明轮廓意图、材质和姿态。
const TAU = 2 * Math.PI

function oval(x, y, w, h) {
  return Array.from({ length: 48 }, (_, i) => {
    const angle = (i / 48) * TAU
    return [x + w * Math.cos(angle), y + h * Math.sin(angle)]
  })
}

function outline(start, curves) {
  const points = [start]
  for (const [x1, y1, x2, y2, x3, y3] of curves) {
    const [x0, y0] = points.at(-1)
    for (let i = 1; i <= 12; i++) {
      const t = i / 12
      const s = 1 - t
      points.push([
        s ** 3 * x0 + 3 * s ** 2 * t * x1 + 3 * s * t ** 2 * x2 + t ** 3 * x3,
        s ** 3 * y0 + 3 * s ** 2 * t * y1 + 3 * s * t ** 2 * y2 + t ** 3 * y3
      ])
    }
  }
  return points
}

function fit(bounds, points) {
  const [x, y, width, height] = bounds
  return points.map(([u, v]) => [x + u * width, y + v * height])
}

function horizontalExtent(points, y) {
  const crossings = []
  let previous = points.at(-1)
  for (const current of points) {
    if (previous[1] > y !== current[1] > y) {
      const t = (y - previous[1]) / (current[1] - previous[1])
      crossings.push(previous[0] + t * (current[0] - previous[0]))
    }
    previous = current
  }
  if (crossings.length < 2) throw new Error('Coat contour does not cover the shoulder line')
  return [Math.min(...crossings), Math.max(...crossings)]
}

function lens(width, height, lift) {
  return outline(
    [-width, 0],
    [
      [-width * 0.5, -height * (1 + lift), width * 0.55, -height, width, 0],
      [width * 0.6, height, -width * 0.7, height * 0.8, -width, 0]
    ]
  )
}

export function layoutFigure(spec, { width, height }, solveRibbons) {
  const unit = Math.min(width / 104, height / 148)
  const cx = width / 2
  const cy = (height - unit * 134) / 2
  const point = ([x, y]) => [cx + x * unit, cy + y * unit]
  const layers = []
  const add = (id, points, colors, extra = {}) =>
    layers.push({
      id,
      contour: points.map(point),
      colors,
      direction: [0.32, 1],
      ...extra
    })

  const { palette, face, pose, hair, outfit } = spec
  const head = [-face.width / 2 + pose.lean * 0.5, 7, face.width, face.height]
  const under = point([0, 133])
  layers.push({
    id: 'ground',
    contour: oval(...under, 25 * unit, 3 * unit),
    colors: ['#40345226']
  })
  const ribbonDefinitions = []
  const ribbonAnchors = {}
  const ribbons = []
  const queue = (id, points, profile, colors) => {
    const through = points.map(([x, y], i) => {
      const key = id + '-' + i
      ribbonAnchors[key] = { x, y }
      return key
    })
    ribbonDefinitions.push({ id, through, widths: profile.map((width) => [width, width]) })
    ribbons.push({ id, colors })
  }

  // 相对于同一个身体坐标系，换画幅和姿态会同步改变衣物、四肢和头部。
  const waist = [pose.lean * 0.3, 78]
  const shoulders = [pose.lean * 0.65, 52]
  const neck = [pose.lean * 0.5, 46]
  const torsoBounds = [waist[0] - outfit.width / 2, 46, outfit.width, outfit.length]
  const coat = fit(torsoBounds, outline(...outfit.cut))
  const shoulderLine = 54
  const shoulderEdges = horizontalExtent(coat, shoulderLine)
  for (const side of [-1, 1]) {
    const reach = side === 1 ? pose.gesture : 0
    const elbow = [shoulders[0] + side * (outfit.shoulders + 7), 68 - reach * 8]
    const wrist = [elbow[0] + side * (3 + reach * 6), 88 - reach * 33]
    const handRoot = wrist.map((value, index) => value * 0.93 + elbow[index] * 0.07)
    const shoe = [side * 13 + pose.stride * 3, 130 + side * pose.stride * 2]
    queue(
      'leg-' + side,
      [[waist[0] + side * 8, 89], [side * 10 + pose.stride, 109], shoe],
      [5.8, 4.3, 3.2],
      palette.legs
    )
    queue(
      'arm-' + side,
      [[shoulderEdges[side === -1 ? 0 : 1] - side * 2, shoulderLine], elbow, wrist],
      [4.7, 3.7, 2.5],
      palette.sleeves ?? palette.coat
    )
    queue(
      'hand-' + side,
      [handRoot, [wrist[0] + side * 1.4, wrist[1] + (reach > 0.8 ? -3 : 3)]],
      [2.8, 1.4],
      palette.skin
    )
  }

  const geometry = solveRibbons({ anchors: ribbonAnchors, pieces: ribbonDefinitions })
  const limb = (id) => {
    const { contour } = geometry.find((piece) => piece.id === id)
    add(
      id,
      contour.map(({ x, y }) => [x, y]),
      ribbons.find((piece) => piece.id === id).colors
    )
  }
  const headOutline = (points) => fit(head, points)
  const details = (items, bounds) => {
    for (const item of items ?? []) {
      const { id, path, colors, ...material } = item
      add(id, fit(bounds, outline(...path)), palette[colors], material)
    }
  }
  add('hair-back', headOutline(outline(...hair.back)), palette.hair)
  details(hair.rearDetails, head)
  for (const side of [-1, 1]) {
    limb('leg-' + side)
    add(
      'shoe-' + side,
      oval(side * 13 + pose.stride * 3 + side * 1.2, 130 + side * pose.stride * 2, 5.6, 3.1),
      palette.trim
    )
    limb('arm-' + side)
    limb('hand-' + side)
  }
  add('neck', oval(neck[0], 46, 5.7, 8), palette.skin)
  add('coat', coat, palette.coat)
  const facing = [
    [0.39, 0.05],
    [0.55, 0.06],
    [0.61, 0.79],
    [0.53, 0.94],
    [0.47, 0.53]
  ]
  if (outfit.fasteners !== false) {
    add('coat-facing', fit(torsoBounds, facing), palette.trim, { clipTo: 'coat' })
    for (let i = 0; i < 3; i++) {
      add('fastener-' + i, oval(waist[0] + 0.9 + i * 0.5, 57 + i * 8, 1.4, 1.5), palette.accent, { clipTo: 'coat' })
    }
  }
  details(outfit.details, torsoBounds)

  const cheek = face.jaw
  add(
    'face',
    headOutline(
      outline(
        [0.08, 0.34],
        [
          [0.02, -0.12, 0.94, -0.12, 0.96, 0.34],
          [0.99, 0.69, 0.5 + cheek, 0.91, 0.52, 0.99],
          [0.35, 1.06, 0.03, 0.75, 0.08, 0.34]
        ]
      )
    ),
    palette.skin,
    { contactShadow: { from: 'fringe', radius: 2.6 * unit, strength: 0.35 } }
  )

  const facialX = neck[0] + pose.turn * 3
  const noseY = head[1] + head[3] * 0.75
  for (const side of [-1, 1]) {
    add(
      'cheek-' + side,
      oval(facialX + side * face.width * 0.26, noseY, face.width * 0.13, face.height * 0.035),
      palette.lips,
      { clipTo: 'face', opacity: 0.24 }
    )
  }
  add(
    'nose-shadow',
    lens(face.width * 0.052, face.height * 0.037, -0.25).map(([x, y]) => [facialX + x + 0.7, noseY + y]),
    palette.lips,
    { clipTo: 'face', opacity: 0.48 }
  )
  add('nose-light', oval(facialX, noseY - 0.8, face.width * 0.037, face.height * 0.029), palette.skin.slice(0, 1), {
    clipTo: 'face',
    opacity: 0.65
  })

  for (const side of [-1, 1]) {
    const eyeId = side === -1 ? 'eye-left' : 'eye-right'
    const x = neck[0] + pose.turn * 2.9 + side * face.width * 0.24
    const y = 7 + face.height * (0.59 - side * pose.turn * 0.022)
    const w = face.width * face.eyeWidth * (1 + side * pose.turn * 0.25)
    const h = face.height * face.eyeOpen
    const position = ([dx, dy]) => [x + dx, y + dy + dx * side * face.eyeTilt]
    add(eyeId + '-lash', lens(w + 0.7, h + 0.6, face.eyeLift).map(position), palette.trim, { clipTo: 'face' })
    add(eyeId, lens(w, h, face.eyeLift).map(position), ['#faf2ec', '#cec4dc'], { clipTo: 'face' })
    const gazeX = x + pose.gaze * w * 0.78
    add(eyeId + '-iris', oval(gazeX, y, w * 0.51, h * 1.03), palette.iris, { clipTo: eyeId })
    add(eyeId + '-pupil', oval(gazeX, y - 0.2, w * 0.23, h * 0.73), palette.trim, { clipTo: eyeId + '-iris' })
    add(eyeId + '-glint', oval(gazeX - w * 0.19, y - h * 0.29, 0.86, 0.74), ['#fffdf5'], { clipTo: eyeId + '-iris' })
    add(eyeId + '-lower-light', oval(gazeX + w * 0.19, y + h * 0.36, w * 0.14, h * 0.12), palette.iris.slice(-1), {
      clipTo: eyeId + '-iris'
    })
    add(
      eyeId + '-outer-lash',
      [
        [w * 0.58, -h * 0.25],
        [w * 1.23, -h * 0.38],
        [w * 0.97, h * 0.13]
      ].map(([dx, dy]) => position([side * dx, dy])),
      palette.trim,
      { clipTo: 'face' }
    )
    add(
      eyeId + '-brow',
      lens(w * 0.82, 0.63, 0.2).map(([dx, dy]) => position([dx, dy - h * 1.39 - 1.6])),
      palette.hair.slice(0, 1),
      { clipTo: 'face' }
    )
  }
  const mouthX = neck[0] + pose.turn * 2.2
  add(
    'mouth',
    lens(2.4, 0.72, 0).map(([x, y]) => [mouthX + x, 7 + face.height * 0.84 + y]),
    palette.lips,
    { clipTo: 'face' }
  )
  add('fringe', headOutline(outline(...hair.fringe)), palette.hair)
  if (hair.accent) add('hair-accent', headOutline(outline(...hair.accent)), palette.accent, { clipTo: 'fringe' })
  details(hair.frontDetails, head)

  if (spec.margin !== undefined) {
    const points = layers.flatMap((layer) => layer.contour)
    const minX = Math.min(...points.map(([x]) => x))
    const maxX = Math.max(...points.map(([x]) => x))
    const minY = Math.min(...points.map(([, y]) => y))
    const maxY = Math.max(...points.map(([, y]) => y))
    const padding = spec.margin * unit
    const factor = Math.min(1, (104 * unit - 2 * padding) / (maxX - minX), (148 * unit - 2 * padding) / (maxY - minY))
    const midX = (minX + maxX) / 2
    const midY = (minY + maxY) / 2
    for (const layer of layers) {
      layer.contour = layer.contour.map(([x, y]) => [cx + (x - midX) * factor, height / 2 + (y - midY) * factor])
      if (layer.contactShadow) layer.contactShadow.radius *= factor
    }
  }
  return { width, height, background: palette.background, subsamples: 4, layers }
}
