export function buildFigure(draw, alternate = false, attachedReturn = false, fabricStudy = false) {
  const { frame, resizeFrame, orientFrame, span, ribbon, attach, spaceRibbonByLength, pinRibbonWidths, bendRibbonTip,
    shapeRibbonBends, bowRibbonSegments, cutRibbon, band, fringe, panel, panelStrip, between, beyond, beside, region, cover, openFrame,
    capsule, lens, arc, flare, materialLight, silhouette } = draw
  const garment = capsule({ lean: -.12, taper: .38, roundness: .19 })
  const stocking = capsule({ lean: .07, taper: -.11, roundness: .10 })
  const darkFabric = alternate ? undefined : [9, -.10, -.04]
  const eyeAnchor = (side) => alternate ? 'eye-' + side
    : between('eye-' + side, 'chin', side === 'left' ? .15 : .28)
  const eyeEdgeSampling = (side) => !alternate && side === 'left' ? 'area' : 'hard'
  const fitted = (from, to, size, breadth, profile) =>
    span(from, to, size, 'join', alternate ? 1 : breadth, profile)
  const inlay = (on, color, along, lane, breadth, finish) => ({
    id: on + '-inlay', shape: capsule({ taper: .35, lean: 0, roundness: .20 }),
    color, outline: false, placement: panel(on, along, lane, breadth), ...finish
  })
  const stockingPlacement = (side) => {
    const joints = ['stocking-top-' + side, 'knee-' + side, 'ankle-' + side]
    if (alternate) return pinRibbonWidths(spaceRibbonByLength(ribbon(joints, 'limb', 'open-ended')),
      [{ left: .9, right: .9 }, { left: .8, right: .8 }, { left: .7, right: .7 }])
    const edges = side === 'left'
      ? { left: [.44, .47, .96, .27, .60], right: [1.2, 1.35, .94, .51, .8] }
      : { left: [1, .72, .34, 0, .84], right: [.80, .71, 1.06, .88, .44] }
    return spaceRibbonByLength(bowRibbonSegments(
      shapeRibbonBends(ribbon(joints, 'limb', 'open-ended', edges), side === 'left' ? .62 : .5),
      side === 'left' ? [-.02, 0] : [-.02, -.02]))
  }
  return {
    cols: 90, rows: 130, pitch: 6,
    edgeSampling: alternate ? 'area' : 'hard',
    proportion: alternate ? 'compact' : 'tall',
    bodyRatios: alternate ? { head: 1.08, shoulders: 1.12, legs: .95 } : { shoulders: 1.02 },
    fill: alternate ? .88 : .945,
    groundMargin: alternate ? .04 : .021,
    stance: alternate ? 'balanced' : 'relaxed',
    pose: alternate
      ? { weightShift: .5, shoulderTilt: .4, footSpread: .3, kneeSpread: -.2,
          headTilt: -.4, faceTilt: .15, headTurn: -.35, gazeHeight: .35, footTurn: .30,
          legs: { right: { kneeSpread: .48, footSpread: .6, kneeHeight: .28, landing: .18 } } }
      : { weightShift: -.2, shoulderTilt: -.9, footSpread: .5, kneeSpread: .4,
          headTilt: 1, headTurn: 1, gazeHeight: -.1, footTurn: -.70,
          legs: { left: { landing: -.35 }, right: { landing: -.35 } } },
    draping: alternate ? { right: { sweep: -.6, swing: -.4, drop: -.7, curl: -.8, tipDrop: -.35 } } : {
      left: { swing: -.1, drop: -.1, curl: -.7 },
      right: { sweep: -.02, swing: -.1, drop: -.54, curl: -.65, tipDrop: .50 }
    },
    hands: alternate
      ? { left: 'rest', right: { gesture: 'wave', reach: -.2, flare: .35, sleeve: .55 } }
      : { left: { gesture: 'touch-collar', reach: .9, sleeve: .82 },
          right: { gesture: 'rest', reach: .3, flare: -.3, sleeve: .62 } },
    palette: alternate ? 'graphite' : 'stage',
    stockingTop: alternate ? { left: .52, right: .38 } : { right: .46 },
    paletteShift: alternate ? undefined : {
      linen: [8.4, .102, 0], skin: [8.4, -.31, .018], iris: [-14, .17, .06],
      coral: [14, -.17, .06], ink: [-12, 0, 0]
    },
    pieces: [
      ...(alternate ? [{ id: 'scarf-tail', color: 'rose', lighting: 'satin', materialFlow: 'along-ribbon',
        placement: spaceRibbonByLength(bendRibbonTip(ribbon(['collar', 'tress-sweep-right', 'tress-turn-right', 'tress-right'],
          'narrow', 'tapered'), .45)) }] : []),
      ...(alternate ? [] : ['left', 'right']).flatMap((side) => [
        { id: side + '-tress', color: side === 'left' ? 'cyan' : 'turquoise',
          coveragePhase: 'center',
          outlineStrength: .32,
          placement: bowRibbonSegments(shapeRibbonBends(ribbon(['temple-' + side, 'tress-sweep-' + side, 'tress-turn-' + side, 'tress-' + side],
            'flowing', 'flowing',
            side === 'left'
              ? { left: [.252, .725, 1.12, .48, .05], right: [1.201, 1.301, .85, .299, .002] }
              : { left: [1.301, 1.31, .949, .55, .70], right: [2.17, 1.10, 1.15, .20, .67] },
            side === 'left' ? { depth: .24, spread: .25 } : undefined), side === 'right' ? .12 : .5),
            side === 'left' ? [0, 0, -.24] : [0, 0, 0]),
          lighting: side === 'left' ? 'lacquer' : materialLight('lacquer', -.30),
          tint: side === 'left' ? [-9, -.10, -.03] : [0, 0, .15],
          contrast: side === 'left' ? .6 : 1.25,
          toneAlong: side === 'left'
            ? { center: .12, radius: .12, tint: [0, 0, -.035] }
            : { center: .78, radius: .24, tint: [-7, 0, -.075] },
          tintField: side === 'left'
            ? { topLeft: [10.564, .064, .041], topRight: [9.11, .125, .017],
                bottomLeft: [2.426, -.109, .009], bottomRight: [-.457, -.09, -.087] }
            : { topLeft: [-1.899, -.003, -.006], topRight: [-2.101, .015, .013],
                bottomLeft: [8.557, -.034, -.026], bottomRight: [-10.731, -.049, -.009] },
          contour: silhouette(side === 'left' ? { left: -.03, right: .112, top: -.186, bottom: -.0625 }
            : { left: .11, bottom: -.11 }),
          materialFlow: side === 'right' ? 'along-ribbon' : undefined },
        ...(side === 'left' ? [{ id: 'left-middle-fringe', color: 'turquoise', outline: false,
          coveragePhase: 'center',
          tint: [0, -.12, .06], feather: .13, lighting: materialLight('lacquer', 0),
          placement: fringe('left-tress', [.38, .78], [.83, 1.25]) }] : []),
        ...(side === 'right' ? [{ id: 'right-tail-fringe', color: 'turquoise', outline: false,
          tint: [0, -.20, -.24], feather: attachedReturn ? undefined : .13, lighting: materialLight('lacquer', 0),
          placement: attachedReturn
            ? ribbon([attach('right-tress', { along: .9, side: 'right' }),
                between('tress-right', 'tress-turn-right', .18)], 'narrow', 'tapered')
            : fringe('right-tress', [.68, 1], [.83, 1.25]) }] : []),
        { id: side + '-tress-shadow', color: side === 'left' ? 'cyan' : 'turquoise',
          placement: band(side + '-tress', side === 'left' ? [.30, .90] : [.40, 1],
            side === 'left' ? [.78, 1] : { start: [.25, .86], middle: [.15, .83], end: [.48, 1] }),
          outline: false, feather: .22, opacity: side === 'left' ? .45 : .70,
          shadeHue: { shadow: -7, highlight: 0 },
          toneAlong: side === 'right' ? { center: .58, radius: .12, tint: [-7, 0, .035] } : undefined,
          tint: [0, 0, side === 'left' ? -.36 : -.12],
          materialFlow: 'along-ribbon',
          lighting: materialLight('lacquer', side === 'left' ? 0 : .65) },
        ...(side === 'right' ? [{ id: 'right-tress-glint', color: 'turquoise', outline: false,
          feather: .22, opacity: .2, tint: [0, -.1, .24], materialFlow: 'along-ribbon',
          placement: band('right-tress', [.47, .70], [.18, .41]), lighting: materialLight('lacquer', 0) },
        { id: 'right-tress-sweep-glint', color: 'turquoise', outline: false,
          feather: .22, opacity: .35, tint: [0, -.1, .24], materialFlow: 'along-ribbon',
          placement: band('right-tress', [.10, .30],
            { sections: [[.51, .59], [.30, .48], [.40, .70], [.63, .79], [.51, .59]] }),
          lighting: materialLight('lacquer', 0) }] : [])
      ]),
      ...['left', 'right'].flatMap((side) => [
        { id: side + '-thigh', shape: stocking, color: 'skin',
          shadeHue: alternate ? undefined : { shadow: 28, highlight: -28 },
          toneEdge: alternate ? undefined : { at: .65, slope: side === 'left' ? .32 : .65, softness: 0,
            tint: [-7, -.08, side === 'left' ? -.18 : .04] },
          tintField: alternate ? undefined : side === 'left'
            ? { topLeft: [-14, -.15, -.08], topRight: [-14, -.15, -.064] }
            : { topLeft: [14, -.15, .04], topRight: [14, -.15, .032] },
          placement: fitted('thigh-' + side, 'stocking-top-' + side, 'sleeve', .65), lighting: 'skin' },
        { id: side + '-stocking', color: 'ink', tint: darkFabric, contrast: alternate ? .75 : .6,
          tintField: alternate ? undefined : side === 'left' ? { topLeft: [0, .20, 0], bottomRight: [-11, 0, 0] }
            : { topLeft: [-11, 0, 0], topRight: [-11, 0, 0], bottomLeft: [0, 0, .08], bottomRight: [0, .20, 0] },
          placement: stockingPlacement(side),
          lighting: 'satin' },
        ...(!alternate && side === 'left' ? [{ id: 'left-stocking-detail', color: 'ink', outline: false, opacity: .55,
          placement: band('left-stocking', [.03, .18], [.15, .37]) }] : []),
        { id: side + '-boot', shape: !alternate && side === 'left' ? flare({ opening: .85, hem: 1, lean: .04 })
          : capsule({ lean: .24, taper: .52, roundness: .15 }), color: 'ink', tint: darkFabric,
          placement: cover(fitted(!alternate && side === 'left' ? between('ankle-left', 'knee-left', .15) : 'ankle-' + side,
            'floor-' + side, 'limb', side === 'left' ? .698 : .77,
            alternate ? undefined : [.65, .65, .8]), alternate ? [.08, 1] : side === 'left' ? [.11, 1.172] : [-.044, 1.1]),
          lighting: 'enamel' },
        { id: side + '-boot-toe', shape: capsule({ lean: 0, taper: .20, roundness: .25 }),
          color: 'ink', tint: darkFabric, outline: false, lighting: 'enamel',
          placement: cover(span('heel-' + side, 'toe-' + side, 'finger', 'join', alternate ? 1 : 1.2),
            alternate ? [0, 1] : [0, .70]) }
      ]),
      { id: 'skirt', shape: alternate ? flare({ opening: .55, hem: 1, slant: .10 }) : 'skirt',
        color: 'ink', tint: alternate ? undefined : [9, -.24, .13],
        outlineStrength: alternate ? .3 : 0,
        edgeSampling: 'area',
        tintField: { topLeft: [0, -.20, 0] },
        contrast: alternate ? undefined : .85,
        contour: silhouette(alternate ? { right: -.16, bottom: .20 } : { right: .32, top: -.162, bottom: -.268 }),
        placement: cover(fitted('waist', 'skirt-hem', 'skirt', 1.485, alternate ? undefined : [1.4, .95, .65]),
          alternate ? [0, 1] : [.10, .948]),
        lighting: materialLight('folds', alternate ? .55 : -.30) },
      ...(!alternate ? [inlay('skirt', 'cyan', [.50, .95], 'left', .24, { opacity: .25, tint: [0, 0, -.22] })] : []),
      { id: 'shoulder-yoke', shape: capsule({ lean: 0, taper: 0, roundness: .25 }), color: 'linen',
        placement: span('shoulder-left', 'shoulder-right', 'narrow'), outline: false },
      { id: 'vest', shape: garment, color: 'linen', tint: alternate ? undefined : [-12, .01, -.10],
        ...(!alternate ? { contactShadow: { from: 'tie', width: .16, strength: .23 } } : {}),
        toneEdge: alternate ? undefined : { at: .25, slope: -.32, softness: .12, tint: [0, 0, -.18] },
        contrast: fabricStudy ? .65 : alternate ? undefined : 0,
        ...(fabricStudy ? { materialSampling: 'area',
          folds: [{ at: .28, slope: .16, width: .19, depth: .65 },
            { at: .68, slope: -.26, width: .14, depth: -.55 }] } : {}),
        outlineStrength: alternate ? .3 : 0,
        contour: alternate ? undefined : silhouette({ left: -.35, top: -.058 }),
        placement: cover(fitted('collar', 'waist', 'torso', .85, alternate ? undefined : [1.55, 1.1, 1.1]),
          alternate ? [0, 1] : [-.044, 1]), lighting: 'folds' },
      ...(!alternate ? [{ id: 'left-lapel', color: 'cyan', outline: false,
        placement: region([between('collar', 'shoulder-left', .65), between('shoulder-left', 'thigh-left', .30),
          between('waist', 'thigh-left', .20), between('collar', 'waist', .20)], .12) }] : []),
      ...(!alternate ? [inlay('vest', 'linen', [.18, .80], 'center', .44, { opacity: .45 })] : []),
      ...(!alternate ? [{ id: 'front-panel', color: 'linen', outline: false, edgeSampling: 'area',
        tint: [-12, .01, -.23],
        placement: panelStrip('vest', [.16, .94], [.55, .65], [.45, .55]) }] : []),
      ...(alternate ? [{ id: 'sash', color: 'rose', outline: false, lighting: 'lacquer',
        placement: cutRibbon(ribbon(['shoulder-left', 'chest', 'waist', 'thigh-right'], 'limb', 'tapered',
          { left: [1, .7, 1], right: [1, 1.3, 1] }, { depth: .22, spread: .5 }), [.22, .75], [.18, .82]) },
      { id: 'sash-trim', color: 'pearl', outline: false, materialFlow: 'along-ribbon',
        placement: band('sash', [.36, .57], { start: [.40, .60], middle: [.50, .70], end: [.60, .80] }) }] : []),
      { id: 'tie', shape: capsule({ lean: -.36, taper: .32, roundness: .11 }), color: 'cyan',
        outlineStrength: alternate ? .3 : .45,
        placement: cover(fitted('collar', 'tie-tip', 'narrow', 1.35), alternate ? [0, 1] : [.20, 1.1]), lighting: 'enamel' },
      ...(!alternate ? [inlay('tie', 'turquoise', [.18, .80], 'left', .24)] : []),
      ...['left', 'right'].flatMap((side) => [
        { id: side + '-upper', shape: garment, color: 'skin',
          placement: cover(fitted('shoulder-' + side, 'sleeve-top-' + side, 'narrow', .65),
            alternate ? [0, 1] : [.35, 1.2]), lighting: 'skin' },
        { id: side + '-sleeve', shape: capsule({ lean: .02, taper: .12, roundness: .15 }), color: 'ink', tint: darkFabric,
          placement: cover(fitted('sleeve-top-' + side, 'elbow-' + side, 'limb', side === 'left' ? .4225 : .65),
            alternate ? [0, 1] : side === 'left' ? [.30, .65] : [0, .65]), lighting: 'enamel' },
        { id: side + '-cuff', shape: capsule({ lean: .09, taper: .98, roundness: .16 }), color: 'ink',
          tint: alternate ? undefined : [9, -.10, side === 'left' ? .015 : -.01], contrast: alternate ? undefined : 0,
          tintField: !alternate && side === 'right'
            ? { topLeft: [-4.5, .018, .013], topRight: [-4.5, .013, -.074],
                bottomLeft: [-4.5, -.171, -.004], bottomRight: [-2.902, .199, -.004] } : undefined,
          contour: alternate ? undefined : silhouette(side === 'left' ? { left: -.298, right: -.248, top: .072 }
            : { left: -.32, right: -.11, top: .32, bottom: .168 }),
          placement: cover(fitted('elbow-' + side, 'hand-' + side, 'sleeve', .75,
            alternate ? [.8, .9, 1.2] : side === 'left' ? [1, .95, 1.25] : [.95, 1.4, 1.25]),
            alternate ? [0, 1] : side === 'left' ? [.161, .9] : [0, 1.1]),
          lighting: 'enamel' },
        ...(side === 'right' ? [alternate
          ? inlay('right-cuff', 'rose', [.55, .82], 'right', .35, { opacity: .60 })
          : inlay('right-cuff', 'ink', [.18, .40], 'center', .44, { opacity: .25, tint: [0, 0, .06] })] : []),
        ...(!alternate && side === 'right' ? [{ id: 'right-cuff-detail', color: 'ink', outline: false, opacity: .55,
          shape: capsule({ lean: 0, taper: .17, roundness: .18 }),
          placement: panel('right-cuff', [.55, .86], 'right', .22) }] : []),
        { id: side + '-hand', shape: lens({ lift: .43, belly: .57, tilt: -.28, squareness: .38 }),
          color: 'skin',
          placement: alternate
            ? orientFrame(frame('hand-' + side, 'narrow', 'finger'), 'elbow-' + side)
            : side === 'left'
              ? orientFrame(resizeFrame(frame('hand-left', 'narrow', 'finger'), { width: 1.35, height: 1.15 }), 'elbow-left')
              : resizeFrame(frame('hand-right', 'narrow', 'finger'), { width: .65, height: .65 }),
          lighting: 'skin' }
      ]),
      { id: 'neck', shape: 'oval', color: 'skin', placement: span('head', 'collar', 'narrow'), lighting: 'skin' },
      { id: 'collar', shape: 'bow', color: 'linen', outlineStrength: alternate ? .3 : .45,
        placement: frame('collar', 'limb', 'finger') },
      ...(alternate ? [{ id: 'scarf-knot', color: 'rose',
        placement: region([between('collar', 'shoulder-left', .52), between('collar', 'neck', .55),
          between('collar', 'shoulder-right', .38), between('collar', 'chest', .22)], .17) }] : []),
      { id: 'hair-cap', shape: 'oval', color: 'cyan', contrast: alternate ? undefined : .3,
        tintField: alternate ? undefined : { topLeft: [0, -.20, 0], topRight: [11, 0, 0], bottomLeft: [0, -.20, 0] },
        contour: alternate ? undefined : silhouette({ left: -.11, right: .11, top: -.11, bottom: .34 }),
        ...(alternate ? {} : { edgeSampling: 'hard' }),
        placement: alternate ? frame('head', 'head', 'torso')
          : openFrame(frame('head', 'head', 'torso'), region([
              beside('eye-left', 'chin', .82, .15), beside('eye-right', 'chin', .82, -.35),
              beside('eye-right', 'chin', .98, -.50), beside('eye-left', 'chin', 1, -.72),
              beside('eye-left', 'chin', .99, .18)], .22)),
        lighting: 'satin' },
      { id: 'face', shape: lens({ lift: .42, belly: .58, tilt: -.13, squareness: .42 }), color: 'skin',
        shadeHue: alternate ? undefined : { shadow: 28, highlight: -28 },
        placement: resizeFrame(frame(alternate ? 'face' : between('face', 'eye-right', .26), 'face'),
          alternate ? { width: 1.1, height: .94 } : { width: .85 }),
        lighting: 'skin', tint: alternate ? undefined : [0, -.30, .04] },
      { id: 'bangs', shape: 'bangs', color: 'cyan', contrast: alternate ? undefined : .3,
        coveragePhase: alternate ? 'grid' : 'center',
        contour: alternate ? undefined : silhouette({ left: -.32, top: -.22 }),
        placement: frame('head', 'head', 'sleeve'), lighting: 'satin' },
      ...(!alternate ? [{ id: 'visible-cheek', color: 'skin', outline: false, edgeSampling: 'area',
        tint: [0, -.22, .025], lighting: 'skin',
        placement: region([beside('eye-left', 'chin', .48, .18), between('eye-right', 'chin', .45),
          beside('eye-right', 'chin', .46, -.58), beside('eye-right', 'chin', .90, -.50),
          beside('eye-left', 'chin', 1, -.70), beside('eye-left', 'chin', 1, .18),
          beside('eye-left', 'chin', .82, .099)], .23) }] : []),
      ...(alternate ? [{ id: 'face-lock', color: 'blue', outline: false, lighting: 'satin',
        placement: ribbon([between('crown', 'temple-left', .35), between('temple-left', 'eye-left', .45),
          between('eye-left', 'chin', .70)], 'narrow', 'tapered') }] : []),
      ...['left', 'right'].flatMap((side) => [
        { id: side + '-temple', shape: alternate ? arc({ curvature: -.25, thickness: .44, turn: -.5 })
          : flare({ opening: side === 'right' ? .85 : .6, hem: 1, lean: side === 'right' ? 0 : -.18 }), color: 'ink',
          placement: alternate ? frame(beyond('head', 'temple-' + side, .18), 'finger', 'narrow')
            : side === 'right' ? span('crown', 'temple-right', 'detail', 'none')
              : frame(beyond('head', 'temple-left', .40), 'detail'), mirror: side === 'right' },
        { id: side + '-eye', shape: lens({ lift: .61, belly: .39, tilt: side === 'left' ? .20 : -.18 }),
          color: 'linen', edgeSampling: eyeEdgeSampling(side),
          ...(!alternate ? { clipTo: 'face' } : {}),
          placement: resizeFrame(frame(eyeAnchor(side), 'finger', 'detail'), alternate ? {}
            : side === 'left' ? { height: 1.25 } : { width: 1.32 }) },
        { id: side + '-iris', shape: 'oval', color: 'iris', edgeSampling: eyeEdgeSampling(side),
          placement: resizeFrame(frame(eyeAnchor(side), 'detail'), !alternate && side === 'left' ? { height: 1.25 } : {}),
          clipTo: side + '-eye', lighting: 'enamel' }
      ]),
      { id: 'mouth', shape: lens({ lift: .38, belly: .62, tilt: .18 }), color: 'coral',
        placement: frame('mouth', 'detail'), outline: false },
      ...(!alternate ? [{ id: 'clasp-tip', color: 'ink', outline: false,
        shape: flare({ opening: .65, hem: 1, lean: .05 }),
        placement: resizeFrame(frame(beside('crown', 'temple-right', .18, -.5), 'detail'),
          { width: .75, height: 1.3 }) }] : [])
    ].map((piece) => ({ outlineStrength: alternate ? .3 : .1, ...piece }))
  }
}

export const portraitColorLighting = { across: -1, along: .45, strength: 12 }

export default {
  mount(el, { authoring, slots }) {
    const sketch = buildFigure(authoring.solve.pixelFigureTools,
      slots.label === 'alternate', slots.label === 'attached-return', slots.label === 'fabric-study')
    const pixels = authoring.solve.pixelFigure({
      ...sketch, colorLighting: slots.label === 'color-study' ? portraitColorLighting : undefined,
    })
    const canvas = document.createElement('canvas')
    canvas.width = pixels.width
    canvas.height = pixels.height
    canvas.getContext('2d').putImageData(new ImageData(pixels.pixels, pixels.width, pixels.height), 0, 0)
    el.appendChild(canvas)
  },
  drawAt() {}
}
