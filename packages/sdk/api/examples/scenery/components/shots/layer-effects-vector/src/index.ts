const WIDTH = 192
const HEIGHT = 128

function rectangle(x, y, w, h, token) {
  return {
    kind: 'path',
    contours: [
      [
        [x, y],
        [x + w, y],
        [x + w, y + h],
        [x, y + h]
      ]
    ],
    closed: true,
    fill: { kind: 'solid', token }
  }
}

export default {
  mount(_el, opts) {
    const crop = { kind: 'crop', rect: [90, 18, 58, 92] }
    const blur = { kind: 'blur', footprintPx: 10 }
    const order = opts.slots.order
    const glow = order === 'glow'
    const atoms = [rectangle(42, 38, 52, 52, 'color.accent')]
    const emitter = rectangle(119, 38, 10, 52, 'color.text')
    if (glow) atoms.push(emitter)
    opts.dom.vectorLayer({
      width: WIDTH,
      height: HEIGHT,
      atoms,
      effects: glow
        ? [{ kind: 'glow', footprintPx: 10, gain: 1 }]
        : order === 'crop-first'
          ? [crop, blur]
          : [blur, crop],
      ...(glow ? { emissive: [emitter] } : {})
    })
  },
  drawAt() {}
}
