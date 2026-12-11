export function buildCourier(draw, fabricStudy = false) {
  const { frame, span, ribbon, attach, shapeRibbonBends, band, fringe, panel, panelStrip, between, region,
    capsule, lens, flare, cover, resizeFrame, orientFrame } = draw
  const rounded = capsule({ lean: 0, taper: .1, roundness: .3 })
  const boot = flare({ opening: .72, hem: 1, slant: .08 })
  const bagAnchor = between('thigh-left', 'waist', .24)
  return {
    cols: 90, rows: 130, pitch: 6,
    proportion: 'tall',
    stance: 'balanced',
    fill: .89,
    groundMargin: .06,
    palette: 'graphite',
    paletteShift: { rose: [-12, .12, -.03], linen: [28, .12, .03], cuff: [10, .10, .01] },
    edgeSampling: 'area',
    coveragePhase: 'center',
    pose: { weightShift: .45, shoulderTilt: .4, headTilt: -.25, footTurn: .4,
      legs: { right: { footSpread: .65, kneeSpread: .45, kneeHeight: -.25 } } },
    hands: { left: { gesture: 'wave', flare: .5, sleeve: .20 }, right: 'rest' },
    pieces: [
      { id: 'coat-back', shape: flare({ opening: .61, hem: 1, slant: -.16 }), color: 'lash',
        placement: span('chest', 'skirt-hem', 'skirt'), lighting: 'folds' },
      ...['left', 'right'].flatMap((side) => [
        { id: side + '-trouser', color: 'blue', lighting: 'folds',
          placement: ribbon(['thigh-' + side, 'knee-' + side, 'ankle-' + side], 'limb', 'open-ended',
            { left: [1.05, .87, .75], right: [1.05, .87, .75] }) },
        { id: side + '-boot', color: 'ink', shape: boot,
          placement: span(between('ankle-' + side, 'knee-' + side, .20), 'floor-' + side, 'limb') },
        { id: side + '-sole', color: 'cuff', shape: rounded,
          placement: span('heel-' + side, 'toe-' + side, 'finger') }
      ]),
      { id: 'coat', shape: flare({ opening: .90, hem: 1, lean: .12 }), color: 'rose',
        shadeHue: { shadow: -18, highlight: 16 },
        ...(fabricStudy ? { materialSampling: 'area', contactShadow: { from: 'satchel-strap', width: .12, strength: .33 },
          folds: [{ at: .22, slope: .26, width: .16, depth: .7 },
            { at: .78, slope: -.25, width: .19, depth: -.65 }] } : {}),
        placement: cover(span('collar', 'skirt-hem', 'torso', 'join', 1.16, [.95, .82, 1.10]), [0, .92]),
        lighting: 'satin', tint: [-14, -.13, -.17], contrast: { shadow: 1.25, highlight: .45 },
        toneEdge: { at: .28, slope: .32, softness: .08, tint: [-9, -.12, -.09] },
        tintField: { center: [10, .05, .09] } },
      { id: 'coat-seam', shape: rounded, color: 'lash', outline: false,
        placement: panel('coat', [.15, .90], 'center', .12) },
      ...(fabricStudy ? [{ id: 'coat-facing', color: 'rose', outline: false, edgeSampling: 'area',
        tint: [-8, -.12, -.15], placement: panelStrip('coat', [.10, .92], [.26, .42], [.36, .48]) }] : []),
      ...['left', 'right'].flatMap((side) => [
        { id: side + '-sleeve', color: 'rose', tint: [-14, -.13, -.17], lighting: 'satin',
          placement: shapeRibbonBends(ribbon(['shoulder-' + side, 'elbow-' + side, between('elbow-' + side, 'hand-' + side, .85)],
            'limb', 'open-ended', { left: [1.15, .90, .82], right: [1.15, .90, .82] }), .72) },
        { id: side + '-glove', shape: rounded, color: 'ink',
          placement: orientFrame(frame('hand-' + side, 'narrow', 'finger'), 'elbow-' + side) }
      ]),
      { id: 'satchel-strap', color: 'pleat', outline: false,
        placement: ribbon(['shoulder-right', 'chest', 'waist', bagAnchor], 'finger', 'open-ended') },
      { id: 'satchel', color: 'pleat', shape: flare({ opening: .82, hem: 1, lean: .06 }),
        placement: resizeFrame(frame(bagAnchor, 'sleeve', 'limb'), { width: 1.12 }), lighting: 'enamel' },
      { id: 'satchel-buckle', color: 'cuff', shape: 'oval', placement: frame(bagAnchor, 'detail') },
      { id: 'breeze-scarf', color: 'linen', outline: false, lighting: 'satin', materialFlow: 'along-ribbon',
        placement: ribbon(['collar', between('shoulder-right', 'elbow-right', .42),
          between('elbow-right', 'tress-sweep-right', .48)], 'narrow', 'flowing') },
      { id: 'scarf-border', color: 'cuff', outline: false, materialFlow: 'along-ribbon',
        placement: band('breeze-scarf', [.1, .9], [.69, .9]) },
      { id: 'scarf-fringe', color: 'cuff', outline: false,
        placement: fringe('breeze-scarf', [.52, .96], [.87, 1.30]) },
      { id: 'scarf-return', color: 'linen', outline: false, lighting: 'satin', materialFlow: 'along-ribbon',
        placement: ribbon([attach('breeze-scarf', { along: .56, side: 'right' }),
          between('elbow-right', 'hand-right', .45)], 'finger', 'tapered') },
      { id: 'scarf-return-glint', color: 'cuff', outline: false, materialFlow: 'along-ribbon',
        placement: band('scarf-return', [.28, .75], [.55, .85]) },
      { id: 'neck', shape: rounded, color: 'skin', outline: false,
        placement: span('face', 'collar', 'narrow'), lighting: 'skin' },
      { id: 'head', shape: 'oval', color: 'skin', placement: frame('face', 'face'), lighting: 'skin' },
      { id: 'hair', color: 'ink', outline: false,
        placement: region(['temple-left', 'crown', between('crown', 'temple-right', .75),
          between('temple-right', 'eye-right', .60), between('eye-left', 'crown', .29)], .18) },
      ...['left', 'right'].map((side) => ({ id: side + '-eye', color: 'ink', outline: false, edgeSampling: 'hard',
        shape: lens({ lift: .35, belly: .38 }), placement: frame('eye-' + side, 'detail', 'detail') })),
      { id: 'scarf-knot', shape: rounded, color: 'linen',
        placement: frame('collar', 'narrow', 'finger') }
    ]
  }
}

export const courierColorLighting = { across: -.65, along: 1, strength: 12 }

export default {
  mount(el, { authoring, slots }) {
    const sketch = buildCourier(authoring.solve.pixelFigureTools, slots.label === 'courier-fabric')
    const pixels = authoring.solve.pixelFigure({
      ...sketch, colorLighting: slots.label === 'courier-color' ? courierColorLighting : undefined,
    })
    const canvas = document.createElement('canvas')
    canvas.width = pixels.width
    canvas.height = pixels.height
    canvas.getContext('2d').putImageData(new ImageData(pixels.pixels, pixels.width, pixels.height), 0, 0)
    el.appendChild(canvas)
  },
  drawAt() {}
}
