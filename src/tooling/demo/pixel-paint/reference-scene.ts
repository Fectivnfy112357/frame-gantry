// 只在调用端组合几何、材质角色和具名停靠点。
export function buildSketch(draw) {
  const leftHair = draw.stroke({ bow: .37, taper: .55, rake: -.25, teeth: 4, carry: .12 })
  const rightHair = draw.stroke({ bow: -.24, taper: .28, rake: .34, teeth: 2, carry: -.11 })
  const lid = draw.lens({ lift: .54, belly: .46, squareness: .66, tilt: .04 })
  const upperLash = draw.arc({ curvature: -.48, thickness: .24, taper: .20 })
  const curvedRibbon = draw.arc({ curvature: -.23, thickness: .20, turn: -.84, taper: .62 })
  const earWing = draw.lens({ lift: .22, belly: .38, tilt: .64, squareness: .35 })
  return {
    cells: 64,
    pitch: 12,
    parts: [
      { id: 'tail', shape: 'tail', color: 'ink', dock: draw.dock('right', 'lower'), fit: draw.fit('compact', 'compact'), lighting: 'satin' },
      { id: 'left-lock', shape: leftHair, color: 'blue', dock: draw.dock('left', 'lower'), fit: draw.fit('medium', 'broad'), lighting: 'satin' },
      { id: 'left-lock-wisp', parent: 'left-lock', shape: draw.lens({ lift: .37, belly: .63, tilt: -.26, squareness: .54 }),
        color: 'cyan', dock: draw.dock('left', 'lower'), fit: draw.fit('tiny'), outline: false },
      { id: 'right-lock', shape: rightHair, color: 'blue', dock: draw.dock('right', 'lower'), fit: draw.fit('medium', 'broad'), lighting: 'satin' },
      { id: 'left-tip', parent: 'left-lock', clipTo: 'left-lock', shape: curvedRibbon, color: 'cyan',
        dock: draw.dock('left', 'bottom'), fit: draw.fit('wide', 'large'), lighting: 'satin', outline: false, feather: .21 },
      { id: 'right-tip', parent: 'right-lock', clipTo: 'right-lock', shape: curvedRibbon, color: 'cyan',
        dock: draw.dock('right', 'bottom'), fit: draw.fit('large', 'large'), mirror: true, lighting: 'satin', outline: false, feather: .21 },
      ...['left', 'right'].flatMap((side) => {
        const parent = side + '-lock'
        const mirror = side === 'right'
        return [
          { id: side + '-sheen', parent, clipTo: parent, shape: curvedRibbon, color: 'blue', fit: draw.fit('broad', 'large'),
            dock: draw.dock(side, 'lower'), mirror, lighting: 'enamel', outline: false, feather: .26 },
          { id: side + '-pearl', parent, clipTo: parent, shape: 'oval', color: 'pearl', dock: draw.dock(side, 'middle'),
            fit: draw.fit('tiny', 'tiny'), outline: false }
        ]
      }),
      ...['left', 'right'].map((side) => ({
        id: 'shoe-' + side, shape: 'oval', color: 'ink', dock: draw.dock('center', 'bottom'),
        fit: draw.fit('tiny', 'small'),
      })),
      { id: 'skirt', shape: 'skirt', color: 'linen', dock: draw.dock('center', 'lower'), fit: draw.fit('broad', 'medium'), lighting: 'folds' },
      { id: 'hem-binding', parent: 'skirt', shape: draw.lens({ lift: .48, belly: .52, squareness: .65 }),
        color: 'linen', dock: draw.dock('center', 'bottom'), fit: draw.fit('tiny'), outline: false },
      { id: 'dress', parent: 'skirt', shape: 'skirt', color: 'ink', fit: draw.fit('full', 'full'), lighting: 'folds' },
      { id: 'shirt', parent: 'dress', shape: 'oval', color: 'linen', dock: draw.dock('center', 'upper'), fit: draw.fit('broad', 'broad'), },
      ...['left', 'right'].map((side) => ({
        id: 'hand-' + side, parent: 'shirt',
        shape: side === 'right' ? draw.capsule({ lean: .32, taper: .40, roundness: .42, bend: -.14 }) : 'oval', color: 'cuff', dock: draw.dock(side, 'lower'),
        fit: draw.fit('medium', 'broad'),
      })),
      ...['left', 'right'].map((side) => ({
        id: side + '-pleat', parent: 'dress', clipTo: 'dress', shape: curvedRibbon, color: 'pleat',
        dock: draw.dock(side, 'lower'), fit: draw.fit('compact', 'medium'),
        mirror: side === 'right', lighting: 'folds', outline: false, feather: .22
      })),
      { id: 'apron', parent: 'dress', shape: 'apron', color: 'linen', dock: draw.dock('center', 'lower'), fit: draw.fit('broad', 'medium'), lighting: 'folds' },
      { id: 'pocket', parent: 'apron', shape: 'bow', color: 'ink', dock: draw.dock('right', 'lower'), fit: draw.fit('compact', 'small'), },
      { id: 'fringe-base', shape: 'oval', color: 'blue', dock: draw.dock('center', 'upper'), fit: draw.fit('broad', 'broad'), lighting: 'satin' },
      ...['left', 'right'].map((side) => ({
        id: 'ear-' + side, parent: 'fringe-base', shape: earWing, color: 'ear', dock: draw.dock(side, 'lower'),
        fit: draw.fit('medium', 'compact'),
        mirror: side === 'left', lighting: 'satin'
      })),
      { id: 'face', parent: 'fringe-base', shape: 'oval', color: 'skin', dock: draw.dock('center', 'lower'),
        fit: draw.fit('large', 'large'), outline: false, lighting: 'skin' },
      { id: 'bangs', parent: 'fringe-base', shape: 'bangs', color: 'blue', dock: draw.dock('center', 'upper'), fit: draw.fit('full', 'large'), lighting: 'satin' },
      ...['left', 'right'].flatMap((side) => {
        const id = 'eye-' + side
        return [
          { id, parent: 'face', shape: lid, color: 'linen', dock: draw.dock(side, 'middle'), fit: draw.fit('medium', 'medium'), },
          { id: id + '-iris', parent: id, clipTo: id, shape: 'oval', color: 'iris', fit: draw.fit('wide', 'wide'), lighting: 'enamel' },
          { id: id + '-pupil', parent: id + '-iris', shape: 'oval', color: 'ink', fit: draw.fit('medium', 'large'), outline: false },
          { id: id + '-lash', parent: id, shape: upperLash, color: 'lash', dock: draw.dock('center', 'top'), fit: draw.fit('full', 'medium'), outline: false },
          { id: id + '-light', parent: id, shape: 'oval', color: 'pearl', dock: draw.dock('left', 'upper'), fit: draw.fit('compact', 'compact'), outline: false },
          { id: id + '-bounce', parent: id, clipTo: id, shape: 'oval', color: 'cyan', dock: draw.dock('center', 'bottom'),
            fit: draw.fit('medium', 'small'), outline: false, feather: .25 },
          { id: id + '-inner-corner', parent: id, clipTo: id,
            shape: draw.lens({ lift: .43, belly: .57, tilt: .32, squareness: .52 }), color: 'lash',
            dock: draw.dock('left', 'middle'), fit: draw.fit('small'), outline: false },
          { id: id + '-blush', parent: 'face', shape: 'oval', color: 'rose', dock: draw.dock(side, 'lower'), fit: draw.fit('compact', 'small'), outline: false, lighting: 'skin', feather: .30 }
        ]
      }),
      { id: 'mouth', parent: 'face', shape: 'oval', color: 'coral', dock: draw.dock('center', 'bottom'), fit: draw.fit('small', 'small'), outline: false },
      { id: 'cap', parent: 'fringe-base', shape: 'cap', color: 'linen', dock: draw.dock('center', 'top'), fit: draw.fit('full', 'broad'),
        lighting: 'satin' },
      { id: 'cap-ruffle', parent: 'cap', shape: draw.lens({ lift: .5, belly: .5, squareness: .46 }),
        color: 'linen', dock: draw.dock('left', 'upper'), fit: draw.fit('tiny'), outline: false },
      { id: 'tuft', parent: 'fringe-base', color: 'blue', dock: draw.dock('left', 'top'), fit: draw.fit('medium', 'compact'),
        shape: draw.arc({ curvature: -.90, thickness: .09, turn: .62, taper: .52 }), outline: false },
      { id: 'clip', parent: 'bangs', shape: 'bow', color: 'cyan', dock: draw.dock('right', 'middle'), fit: draw.fit('small', 'compact'), lighting: 'enamel' },
      { id: 'cap-side-fold', parent: 'cap', shape: draw.lens({ lift: .43, belly: .57, tilt: .52, squareness: .56 }),
        color: 'linen', dock: draw.dock('right', 'bottom'), fit: draw.fit('tiny'), outline: false },
      { id: 'ribbon', parent: 'shirt', shape: 'bow', color: 'ink', dock: draw.dock('center', 'upper'), fit: draw.fit('broad', 'medium'), }
    ]
  }
}

export default {
  mount(el, { authoring, slots }) {
    const scene = buildSketch(authoring.solve.pixelTools)
    const cells = slots.label === 'fine' ? 128 : scene.cells
    const { width, height, pixels } = authoring.solve.pixelSketch({ ...scene, cells }, 'portrait-study')
    const canvas = document.createElement('canvas')
    canvas.width = width
    canvas.height = height
    canvas.getContext('2d').putImageData(new ImageData(pixels, width, height), 0, 0)
    el.appendChild(canvas)
  },
  drawAt() {}
}
