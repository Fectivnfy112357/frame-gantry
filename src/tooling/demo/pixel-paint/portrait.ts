const ink = '#23223c'
const blue = ['#303455', '#5269a5', '#87c9de']
const violet = ['#39284f', '#79559e', '#d8a9e0']
const skin = ['#ce8894', '#f4baa9', '#fff0cb']

const polygon = (...points) => points.map(([x, y], i) => [i ? 'L' : 'M', x, y]).concat([['Z']])
const disk = (x, y, rx, ry) => {
  const k = 0.5523
  return [
    ['M', x, y - ry],
    ['C', x + k*rx, y - ry, x + rx, y - k*ry, x + rx, y],
    ['C', x + rx, y + k*ry, x + k*rx, y + ry, x, y + ry],
    ['C', x - k*rx, y + ry, x - rx, y + k*ry, x - rx, y],
    ['C', x - rx, y - k*ry, x - k*rx, y - ry, x, y - ry],
    ['Z']
  ]
}

export function portrait(variant) {
  const hair = variant === 'blue' ? blue : violet
  const shine = { at: variant === 'shifted' ? 0.52 : 0.32, slope: -0.19, width: 0.16, strength: 0.44 }
  const layer = (path, color, outline = undefined, options = {}) => ({ path, color, outline, ...options })
  const layers = [
    layer(disk(40, 43, 34, 34), '#343853'),
    layer(disk(40, 43, 30, 30), '#46475e'),
    layer([['M', 24, 23], ['Q', 13, 32, 15, 53], ['Q', 8, 60, 10, 66],
      ['Q', 22, 74, 39, 65], ['Q', 55, 75, 69, 65], ['Q', 59, 55, 63, 46],
      ['Q', 66, 17, 40, 16], ['Z']], hair, ink, { samples: 48 }),
    layer(polygon([22, 28], [21, 11], [25, 10], [35, 20]), hair, ink),
    layer(polygon([46, 20], [57, 11], [61, 12], [59, 29]), hair, ink),
    layer(polygon([23, 14], [31, 21], [24, 24]), '#e59fae'),
    layer(polygon([50, 21], [58, 14], [57, 25]), '#e59fae'),
    layer(disk(35, 71, 5, 4), '#35324c', ink),
    layer(disk(45, 71, 5, 4), '#35324c', ink),
    layer([['M', 34, 51], ['Q', 24, 54, 24, 67], ['Q', 38, 74, 56, 67],
      ['Q', 55, 55, 46, 51], ['Z']], ['#2e304e', '#444966', '#737a97'], ink),
    layer([['M', 35, 59], ['L', 45, 59], ['L', 50, 66], ['Q', 41, 71, 30, 66], ['Z']],
      ['#b2a6ba', '#e1d5da', '#fff4df'], ink),
    layer(disk(27, 60, 4, 4), skin, ink),
    layer(disk(53, 60, 4, 4), skin, ink),
    layer(disk(40, 39, 17, 15), skin, ink, { samples: 25 }),
    layer([['M', 22, 37], ['Q', 22, 15, 41, 16], ['Q', 58, 16, 60, 38],
      ['Q', 57, 43, 54, 44], ['L', 52, 33], ['L', 47, 37],
      ['L', 46, 30], ['Q', 40, 36, 36, 37], ['L', 36, 31],
      ['Q', 30, 37, 22, 40], ['Z']], hair, ink, { samples: 96, shine }),
    layer([['M', 23, 26], ['Q', 37, 12, 55, 24], ['L', 57, 27],
      ['Q', 38, 18, 24, 29], ['Z']], '#ece1d9', ink),
    layer(polygon([37, 54], [34, 54], [34, 58], [40, 56], [46, 58], [46, 54], [43, 54], [40, 56]),
      '#9c567c', ink)
  ]
  for (const x of [33, 47]) {
    layers.push(layer(disk(x, 42, 3.5, 4.5), ['#283454', '#426a9b', '#89cde0'], ink))
    layers.push(layer(disk(x - 1, 41, 1, 1.4), '#fff4de'))
  }
  for (const x of [29, 51]) layers.push(layer(disk(x, 47, 2.3, 1.1), '#e58f9d'))
  layers.push(layer(disk(40, 49, 1.4, 1.1), '#9d536d'))
  return { width: 80, height: 80, background: '#222539', layers }
}

export default {
  mount(el, { slots, authoring }) {
    const { width, height, pixels } = authoring.solve.pixelPaint(portrait(slots.label))
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.style.cssText = 'position:absolute;inset:0;width:100%;height:100%;image-rendering:pixelated'
    canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0)
    el.appendChild(canvas)
  },
  drawAt() {}
}
