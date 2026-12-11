// 这份场景由调用方组装。比例与锚点属于画作；引擎把它们换算成输出网格。
export const scene = {
  cells: 64,
  pitch: 12,
  parts: [
    { id: 'tail', shape: 'tail', color: 'ink', at: ['right', 'lower'], size: [.30, .27], offset: [.01, .07], lighting: 'satin' },
    { id: 'left-lock', shape: 'lock', color: 'blue', at: ['left', 'lower'], size: [.34, .62], offset: [.015, -.10], lighting: 'satin' },
    { id: 'right-lock', shape: 'lock', color: 'blue', at: ['right', 'lower'], size: [.38, .68], offset: [-.10, -.10], mirror: true, lighting: 'satin' },
    { id: 'left-tip', parent: 'left-lock', shape: 'lock', color: 'cyan', at: ['left', 'bottom'], size: [.62, .51], offset: [.12, -.16], lighting: 'satin', outline: false, feather: .12 },
    { id: 'right-tip', parent: 'right-lock', shape: 'lock', color: 'cyan', at: ['right', 'bottom'], size: [.59, .54], offset: [-.16, -.15], mirror: true, lighting: 'satin', outline: false, feather: .12 },
    { id: 'left-lock-glint', parent: 'left-lock', shape: 'oval', color: 'linen', at: ['left', 'lower'], size: [.045, .055], outline: false },
    { id: 'right-lock-glint', parent: 'right-lock', shape: 'oval', color: 'linen', at: ['right', 'middle'], size: [.044, .062], offset: [-.13, .10], outline: false },
    ...['left', 'right'].map((side, i) => ({
      id: 'shoe-' + side, shape: 'oval', color: 'ink', at: ['center', 'bottom'],
      size: [.085, .14], offset: [i ? .07 : -.07, 0]
    })),
    { id: 'skirt', shape: 'skirt', color: 'linen', at: ['center', 'lower'], size: [.52, .43], offset: [-.04, .01], lighting: 'folds' },
    { id: 'dress', parent: 'skirt', shape: 'skirt', color: 'ink', size: [.93, .92], offset: [0, -.02], lighting: 'folds' },
    { id: 'shirt', parent: 'dress', shape: 'oval', color: 'linen', at: ['center', 'upper'], size: [.44, .49], offset: [0, -.05] },
    ...['left', 'right'].map((side) => ({
      id: 'hand-' + side, parent: 'shirt', shape: 'oval', color: 'skin', at: [side, 'lower'],
      size: [.32, .43], offset: [side === 'left' ? -.18 : .18, -.02]
    })),
    { id: 'apron', parent: 'dress', shape: 'apron', color: 'linen', at: ['center', 'lower'], size: [.54, .40], offset: [0, -.015], lighting: 'folds' },
    { id: 'pocket', parent: 'apron', shape: 'bow', color: 'ink', at: ['right', 'lower'], size: [.21, .19], offset: [-.09, -.08] },
    { id: 'fringe-base', shape: 'oval', color: 'blue', at: ['center', 'upper'], size: [.56, .52], offset: [-.06, .03], lighting: 'satin' },
    ...['left', 'right'].map((side) => ({
      id: 'ear-' + side, parent: 'fringe-base', shape: 'tail', color: 'blue', at: [side, 'lower'],
      size: [.34, .18], offset: [side === 'left' ? -.27 : .27, .04], mirror: side === 'left', lighting: 'satin'
    })),
    { id: 'face', parent: 'fringe-base', shape: 'oval', color: 'skin', at: ['center', 'lower'],
      size: [.66, .59], offset: [-.01, .045], outline: false, lighting: 'skin' },
    { id: 'bangs', parent: 'fringe-base', shape: 'bangs', color: 'blue', at: ['center', 'upper'], size: [.97, .72],
      offset: [0, .13], lighting: 'satin', shine: { at: .39, slope: .12, width: .23, strength: .22 } },
    ...['left', 'right'].flatMap((side) => {
      const id = 'eye-' + side
      return [
        { id, parent: 'face', shape: 'oval', color: 'linen', at: [side, 'middle'], size: [.31, .37] },
        { id: id + '-iris', parent: id, shape: 'oval', color: 'iris', size: [.66, .81], offset: [.05, .045], lighting: 'enamel' },
        { id: id + '-pupil', parent: id + '-iris', shape: 'oval', color: 'ink', size: [.47, .57], offset: [0, -.11], outline: false },
        { id: id + '-light', parent: id, shape: 'oval', color: 'linen', at: ['left', 'upper'], size: [.27, .25], offset: [.15, .04], outline: false },
        { id: id + '-blush', parent: 'face', shape: 'oval', color: 'rose', at: [side, 'lower'], size: [.20, .12], offset: [0, .08], outline: false, lighting: 'skin', feather: .30 }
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
  mount(el, { authoring, slots }) {
    const cells = slots.label === 'fine' ? 128 : scene.cells
    const { width, height, pixels } = authoring.solve.pixelScene({ ...scene, cells })
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0)
    el.appendChild(canvas)
  },
  drawAt() {}
}
