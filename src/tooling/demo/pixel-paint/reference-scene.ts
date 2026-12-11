// 这份场景由调用方组装。比例与锚点属于画作；引擎把它们换算成输出网格。
import { artDirection } from './art-direction.ts'
const leftHair = [
  ['M', .64, 0], ['C', .84, .04, .97, .19, .81, .40], ['C', .67, .58, .56, .69, .57, .78],
  ['L', .44, .96], ['L', .37, .91], ['L', .28, 1], ['L', .20, .94], ['L', .23, .87],
  ['L', .12, .88], ['L', .14, .80], ['Q', .01, .80, 0, .68], ['Q', .05, .61, .12, .53],
  ['C', .16, .38, .27, .32, .41, .22], ['Z']
]
const rightHair = [
  ['M', .17, 0], ['C', .47, .02, .67, .08, .66, .30], ['Q', .86, .36, .85, .51],
  ['C', .94, .61, 1.02, .70, .89, .89], ['L', .76, .93], ['L', .73, .98],
  ['L', .44, 1], ['L', .29, .92], ['Q', .33, .84, .23, .74], ['C', .11, .66, .20, .54, .03, .39],
  ['Z']
]
const lid = [
  ['M', 0, .28], ['Q', .18, .02, .50, .03], ['Q', .77, .04, .95, .22],
  ['L', 1, .51], ['L', .96, .82], ['Q', .77, 1, .46, 1], ['Q', .20, .99, .04, .83], ['Z']
]
const upperLash = [
  ['M', 0, .85], ['L', .05, .37], ['Q', .45, -.06, .90, .27], ['L', 1, .75],
  ['L', .90, .64], ['Q', .51, .32, .11, .71], ['Z']
]
const curvedRibbon = [
  ['M', .45, .08], ['C', .38, .28, .36, .57, .16, .71], ['L', 0, .94],
  ['Q', .38, .97, .58, .77], ['C', .78, .60, .80, .23, 1, 0], ['Z']
]
const earWing = [
  ['M', 0, .02], ['Q', .32, .12, .35, .41], ['Q', .59, .75, 1, .86],
  ['L', .91, .96], ['L', .70, 1], ['Q', .30, .97, .17, .78], ['Z']
]
export const baseScene = {
  cells: 64,
  pitch: 12,
  parts: [
    { id: 'tail', shape: 'tail', color: 'ink', at: ['right', 'lower'], size: [.30, .27], offset: [.01, .07], lighting: 'satin' },
    { id: 'left-lock', shape: leftHair, color: 'blue', at: ['left', 'lower'], size: [.36, .49], offset: [.018, -.075], lighting: 'satin' },
    { id: 'right-lock', shape: rightHair, color: 'blue', at: ['right', 'lower'], size: [.34, .55], offset: [-.10, -.035], lighting: 'satin' },
    { id: 'left-tip', parent: 'left-lock', clipTo: 'left-lock', shape: curvedRibbon, color: 'cyan',
      at: ['left', 'bottom'], size: [.76, .66], offset: [.12, -.15], lighting: 'satin', outline: false, feather: .21 },
    { id: 'right-tip', parent: 'right-lock', clipTo: 'right-lock', shape: curvedRibbon, color: 'cyan',
      at: ['right', 'bottom'], size: [.68, .69], offset: [-.19, -.17], mirror: true, lighting: 'satin', outline: false, feather: .21 },
    ...['left', 'right'].flatMap((side) => {
      const parent = side + '-lock'
      const mirror = side === 'right'
      return [
        { id: side + '-sheen', parent, clipTo: parent, shape: curvedRibbon, color: 'blue', size: [.46, .63],
          at: [side, 'lower'], offset: [mirror ? -.06 : .08, -.03], mirror, lighting: 'enamel', outline: false, feather: .26 },
        { id: side + '-pearl', parent, clipTo: parent, shape: 'oval', color: 'pearl', at: [side, 'middle'],
          size: [.052, .066], offset: [mirror ? -.06 : .055, mirror ? -.04 : .015], outline: false }
      ]
    }),
    ...['left', 'right'].map((side, i) => ({
      id: 'shoe-' + side, shape: 'oval', color: 'ink', at: ['center', 'bottom'],
      size: [.085, .13], offset: [i ? .025 : -.135, 0]
    })),
    { id: 'skirt', shape: 'skirt', color: 'linen', at: ['center', 'lower'], size: [.51, .40], offset: [-.073, .031], lighting: 'folds' },
    { id: 'dress', parent: 'skirt', shape: 'skirt', color: 'ink', size: [.93, .92], offset: [0, -.02], lighting: 'folds' },
    { id: 'shirt', parent: 'dress', shape: 'oval', color: 'linen', at: ['center', 'upper'], size: [.44, .49], offset: [0, -.05] },
    ...['left', 'right'].map((side) => ({
      id: 'hand-' + side, parent: 'shirt', shape: 'oval', color: 'cuff', at: [side, 'lower'],
      size: [.32, .43], offset: [side === 'left' ? -.18 : .18, -.02]
    })),
    ...['left', 'right'].map((side) => ({
      id: side + '-pleat', parent: 'dress', clipTo: 'dress', shape: curvedRibbon, color: 'pleat',
      at: [side, 'lower'], size: [.28, .35], offset: [side === 'left' ? .04 : -.04, -.01],
      mirror: side === 'right', lighting: 'folds', outline: false, feather: .22
    })),
    { id: 'apron', parent: 'dress', shape: 'apron', color: 'linen', at: ['center', 'lower'], size: [.55, .41], offset: [0, -.015], lighting: 'folds' },
    { id: 'pocket', parent: 'apron', shape: 'bow', color: 'ink', at: ['right', 'lower'], size: [.21, .19], offset: [-.09, -.08] },
    { id: 'fringe-base', shape: 'oval', color: 'blue', at: ['center', 'upper'], size: [.56, .52], offset: [-.06, .03], lighting: 'satin' },
    ...['left', 'right'].map((side) => ({
      id: 'ear-' + side, parent: 'fringe-base', shape: earWing, color: 'ear', at: [side, 'lower'],
      size: [.34, .22], offset: [side === 'left' ? -.27 : .29, side === 'left' ? .12 : .04],
      mirror: side === 'left', lighting: { across: .14, curve: .04, hueDrift: 4, rim: -.06,
        spots: [{ x: .64, y: .84, rx: .48, ry: .25, light: .44 }] }
    })),
    { id: 'face', parent: 'fringe-base', shape: 'oval', color: 'skin', at: ['center', 'lower'],
      size: [.66, .59], offset: [-.01, .045], outline: false, lighting: 'skin' },
    { id: 'bangs', parent: 'fringe-base', shape: 'bangs', color: 'blue', at: ['center', 'upper'], size: [.97, .72],
      offset: [0, .13], lighting: 'satin', shine: { at: .39, slope: .12, width: .23, strength: .22 } },
    ...['left', 'right'].flatMap((side) => {
      const id = 'eye-' + side
      return [
        { id, parent: 'face', shape: lid, color: 'linen', at: [side, 'middle'], size: [.31, .37], offset: [0, side === 'right' ? -.04 : 0] },
        { id: id + '-iris', parent: id, clipTo: id, shape: 'oval', color: 'iris', size: [.76, .87], offset: [.045, .03], lighting: 'enamel' },
        { id: id + '-pupil', parent: id + '-iris', shape: 'oval', color: 'ink', size: [.40, .60], offset: [.025, -.10], outline: false },
        { id: id + '-lash', parent: id, shape: upperLash, color: 'lash', at: ['center', 'top'], size: [1.02, .31], offset: [0, .015], outline: false },
        { id: id + '-light', parent: id, shape: 'oval', color: 'pearl', at: ['left', 'upper'], size: [.20, .25], offset: [.13, .06], outline: false },
        { id: id + '-bounce', parent: id, clipTo: id, shape: 'oval', color: 'cyan', at: ['center', 'bottom'],
          size: [.42, .16], offset: [.06, -.05], outline: false, feather: .25 },
        { id: id + '-blush', parent: 'face', shape: 'oval', color: 'rose', at: [side, 'lower'], size: [.20, .12], offset: [0, .08], outline: false, lighting: 'skin', feather: .30 }
      ]
    }),
    { id: 'mouth', parent: 'face', shape: 'oval', color: 'coral', at: ['center', 'bottom'], size: [.16, .14], offset: [0, -.11], outline: false },
    { id: 'cap', parent: 'fringe-base', shape: 'cap', color: 'linen', at: ['center', 'top'], size: [.99, .46], offset: [0, .10],
      lighting: { across: -.11, curve: .14, hueDrift: 12, rim: -.19,
        spots: [{ x: .47, y: .29, rx: .23, ry: .49, light: .30, hue: 8 }] } },
    { id: 'tuft', parent: 'fringe-base', color: 'blue', at: ['left', 'top'], size: [.32, .22],
      shape: [['M', 0, .51], ['Q', .29, .02, .54, .05], ['C', .88, -.02, 1, .44, .96, 1],
        ['L', .83, .95], ['Q', .87, .20, .54, .18], ['Q', .22, .25, .08, .54], ['Z']],
      offset: [.035, -.055], outline: false },
    { id: 'clip', parent: 'bangs', shape: 'bow', color: 'cyan', at: ['right', 'middle'], size: [.17, .20], offset: [.14, .04], lighting: 'enamel' },
    { id: 'ribbon', parent: 'shirt', shape: 'bow', color: 'ink', at: ['center', 'upper'], size: [.43, .33], offset: [0, .20] }
  ]
}

export const scene = {
  ...baseScene,
  parts: baseScene.parts.map((part) => ({ ...part, ...artDirection.parts[part.id] })),
  colorAdjustment: artDirection.colorAdjustment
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
