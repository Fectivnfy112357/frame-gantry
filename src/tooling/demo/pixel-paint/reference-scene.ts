// 这份场景由调用方组装。比例与锚点属于画作；引擎把它们换算成输出网格。
export const scene = {
  cells: 64,
  pitch: 12,
  parts: [
    { id: 'tail', shape: 'tail', color: 'ink', at: ['right', 'lower'], size: [.30, .27], offset: [.01, .07] },
    { id: 'left-lock', shape: 'lock', color: 'blue', at: ['left', 'lower'], size: [.34, .60], offset: [.01, -.11] },
    { id: 'right-lock', shape: 'lock', color: 'blue', at: ['right', 'lower'], size: [.36, .66], offset: [-.12, -.10], mirror: true },
    { id: 'left-tip', parent: 'left-lock', shape: 'lock', color: 'cyan', at: ['left', 'bottom'], size: [.47, .42], offset: [.14, -.12] },
    { id: 'right-tip', parent: 'right-lock', shape: 'lock', color: 'cyan', at: ['right', 'bottom'], size: [.53, .46], offset: [-.19, -.10], mirror: true },
    ...['left', 'right'].map((side, i) => ({
      id: 'shoe-' + side, shape: 'oval', color: 'ink', at: ['center', 'bottom'],
      size: [.085, .14], offset: [i ? .07 : -.07, 0]
    })),
    { id: 'skirt', shape: 'skirt', color: 'linen', at: ['center', 'lower'], size: [.52, .43], offset: [-.04, .01] },
    { id: 'dress', parent: 'skirt', shape: 'skirt', color: 'ink', size: [.93, .92], offset: [0, -.02] },
    { id: 'shirt', parent: 'dress', shape: 'oval', color: 'linen', at: ['center', 'upper'], size: [.44, .49], offset: [0, -.05] },
    ...['left', 'right'].map((side) => ({
      id: 'hand-' + side, parent: 'shirt', shape: 'oval', color: 'skin', at: [side, 'lower'],
      size: [.32, .43], offset: [side === 'left' ? -.18 : .18, -.02]
    })),
    { id: 'apron', parent: 'dress', shape: 'apron', color: 'linen', at: ['center', 'lower'], size: [.54, .40], offset: [0, -.015] },
    { id: 'pocket', parent: 'apron', shape: 'bow', color: 'ink', at: ['right', 'lower'], size: [.21, .19], offset: [-.09, -.08] },
    { id: 'fringe-base', shape: 'oval', color: 'blue', at: ['center', 'upper'], size: [.56, .52], offset: [-.06, .03] },
    ...['left', 'right'].map((side) => ({
      id: 'ear-' + side, parent: 'fringe-base', shape: 'tail', color: 'blue', at: [side, 'lower'],
      size: [.39, .23], offset: [side === 'left' ? -.32 : .32, .03], mirror: side === 'left'
    })),
    { id: 'face', parent: 'fringe-base', shape: 'oval', color: 'skin', at: ['center', 'lower'],
      size: [.66, .59], offset: [-.01, .045], outline: false },
    { id: 'bangs', parent: 'fringe-base', shape: 'bangs', color: 'blue', at: ['center', 'upper'], size: [.97, .72],
      offset: [0, .13], shine: { at: .39, slope: .12, width: .23, strength: .37 } },
    ...['left', 'right'].flatMap((side) => {
      const id = 'eye-' + side
      return [
        { id, parent: 'face', shape: 'oval', color: 'linen', at: [side, 'middle'], size: [.31, .37] },
        { id: id + '-iris', parent: id, shape: 'oval', color: 'iris', size: [.66, .81], offset: [.06, .045] },
        { id: id + '-light', parent: id, shape: 'oval', color: 'linen', at: ['left', 'upper'], size: [.26, .25], offset: [.13, .02], outline: false },
        { id: id + '-blush', parent: 'face', shape: 'oval', color: 'rose', at: [side, 'lower'], size: [.25, .19], offset: [0, .08], outline: false }
      ]
    }),
    { id: 'mouth', parent: 'face', shape: 'oval', color: 'rose', at: ['center', 'bottom'], size: [.16, .14], offset: [0, -.11], outline: false },
    { id: 'cap', parent: 'fringe-base', shape: 'cap', color: 'linen', at: ['center', 'top'], size: [.99, .46], offset: [0, .10] },
    { id: 'tuft', parent: 'fringe-base', color: 'blue', at: ['left', 'top'], size: [.32, .22],
      shape: [['M', 0, .51], ['Q', .29, .02, .54, .05], ['C', .88, -.02, 1, .44, .96, 1],
        ['L', .83, .95], ['Q', .87, .20, .54, .18], ['Q', .22, .25, .08, .54], ['Z']],
      offset: [.035, -.055], outline: false },
    { id: 'clip', parent: 'bangs', shape: 'bow', color: 'cyan', at: ['right', 'middle'], size: [.17, .20], offset: [.14, .04] },
    { id: 'ribbon', parent: 'shirt', shape: 'bow', color: 'ink', at: ['center', 'upper'], size: [.43, .33], offset: [0, .20] }
  ]
}

export default {
  mount(el, { authoring }) {
    const { width, height, pixels } = authoring.solve.pixelScene(scene)
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0)
    el.appendChild(canvas)
  },
  drawAt() {}
}
