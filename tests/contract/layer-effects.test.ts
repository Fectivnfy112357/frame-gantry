import test from 'node:test'
import assert from 'node:assert/strict'
import { bindRasterPage } from '../../packages/engine/compiler/src/adapters/raster-page.ts'
import {
  planLayerEffects,
  prepareVectorEffects,
  type ReadableOutput,
  type LayerEffect
} from '../../packages/engine/compiler/src/adapters/layer-effects.ts'

const input: ReadableOutput = {
  id: 'view/smoke',
  kind: 'raster',
  size: { width: 64, height: 32, pixelRatio: 2 },
  localToOutput: [1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1, 0, 0, 0, 0, 1],
  colorSpace: 'linear-bt709',
  alpha: 'premultiplied',
  bounds: { x: 5, y: 5, width: 10, height: 5 },
  owner: 'actual drawable'
}
const blur = { kind: 'blur', footprintPx: 4, order: 1 } as const
const crop = { kind: 'crop', order: 0, clip: { x: 7, y: 5, width: 6, height: 5 } } as const

test('four readable source descriptors retain pixel ratio and filter extent; crop is a persistent output clip', () => {
  for (const kind of ['vector', 'raster', 'pixi', 'three-target'] as const) {
    const cropped = planLayerEffects({ ...input, kind }, [blur, crop], new Set(), () => true)
    assert.deepEqual(cropped.passes[1]?.inputBounds, crop.clip)
    assert.deepEqual(cropped.outputBounds, crop.clip)
    assert.deepEqual(cropped.passes[1]?.textureSize, { width: 12, height: 10, pixelRatio: 2 })
    const reverse = planLayerEffects(
      { ...input, kind },
      [
        { ...blur, order: 0 },
        { ...crop, order: 1 }
      ],
      new Set(),
      () => true
    )
    assert.deepEqual(reverse.passes[0]?.inputBounds, input.bounds)
    assert.deepEqual(reverse.passes[0]?.outputBounds, { x: 3, y: 3, width: 14, height: 9 })
    assert.deepEqual(reverse.passes[0]?.textureSize, { width: 28, height: 18, pixelRatio: 2 })
    assert.deepEqual(reverse.outputBounds, crop.clip)
  }
})

test('no effect needs no budget or texture; missing producer, DOM effects, footprint limits and ordering fail explicitly', () => {
  const fits = () => {
    throw new Error('no allocation expected')
  }
  assert.deepEqual(planLayerEffects(input, [], new Set(), fits).passes, [])
  assert.equal(planLayerEffects({ ...input, kind: 'dom' }, [crop], new Set(), fits).passes[0]?.textureSize, null)
  assert.throws(
    () => planLayerEffects({ ...input, kind: 'dom' }, [blur], new Set(), fits),
    /view\/smoke: blur requires a readable texture/
  )
  assert.throws(() => planLayerEffects(input, [{ ...blur, needsDepth: true }], new Set(), fits), /requires depth/)
  const glow: LayerEffect = { ...blur, kind: 'glow' }
  assert.throws(() => planLayerEffects(input, [glow], new Set(), fits), /glow requires source emissive/)
  assert.throws(
    () => planLayerEffects(input, [glow], new Set(['emissive']), () => false),
    /footprint 4 does not fit 28x18/
  )
  assert.throws(() => planLayerEffects(input, [blur, blur], new Set(), fits), /duplicate order/)
})

test('owned vector geometry distinguishes a fully clipped layer from an unbounded one', () => {
  const vector = { ...input, kind: 'vector' } as const
  assert.equal(prepareVectorEffects(vector, undefined, true), undefined)
  assert.deepEqual(prepareVectorEffects(vector, [4, 3, 4, 4], true), [5, 5, 3, 2])
  assert.equal(prepareVectorEffects(vector, [15, 6, 3, 3], false), null)
  assert.equal(prepareVectorEffects(vector, [6, 7, 0, 3], true), null)
  assert.throws(() => prepareVectorEffects(vector, [6, 7, 4, -1], true), /view\/smoke: invalid crop rectangle/)
})

test('the native raster effect consumes only its live mount output and crops actual straight RGBA', () => {
  const a = bindRasterPage('pixelate-a')
  const b = bindRasterPage('dither-b')
  const sameName = bindRasterPage('pixelate-a')
  const source = a.api.create(3, 2, [73, 16, 95, 255])
  a.api.setPixel(source, 1, 0, [255, 40, 3, 128])
  a.api.setPixel(source, 1, 1, [9, 30, 77, 0])
  const output = a.api.crop(source, { x: 1, y: 0, w: 1, h: 2 })
  assert.deepEqual([...a.api.bytes(output)], [255, 40, 3, 128, 9, 30, 77, 0])
  assert.equal(a.api.isImage(output), true)
  assert.deepEqual(a.api.pixelAt(source, 0, 0), [73, 16, 95, 255])
  assert.deepEqual([...a.api.bytes(a.api.crop(output, { x: 0, y: 1, w: 1, h: 1 }))], [9, 30, 77, 0])
  const moved = a.api.crop(a.api.upscale(source, 2), { x: 2, y: 0, w: 2, h: 2 })
  for (let y = 0; y < 2; y++)
    for (let x = 0; x < 2; x++) assert.deepEqual(a.api.pixelAt(moved, x, y), [255, 40, 3, 128])
  for (const rect of [
    { x: -1, y: 0, w: 2, h: 2 },
    { x: 0.5, y: 0, w: 2, h: 2 },
    { x: 0, y: 0, w: 4, h: 2 }
  ])
    assert.throws(() => a.api.crop(source, rect), { code: 'E_RASTER_RECT' })
  const foreignCrop = { x: 0, y: 0, w: 1, h: 1 }
  assert.throws(() => b.api.crop(source, foreignCrop), /dither-b\/raster\/crop: source has no readable output/)
  assert.throws(() => sameName.api.crop(output, foreignCrop), { code: 'E_DOMAIN_LAYER_EFFECT' })
  assert.throws(() => a.api.crop({ width: 1, height: 1, data: new Uint8ClampedArray(4) }, foreignCrop), {
    code: 'E_RASTER_NOT_IMAGE'
  })
  a.dispose()
  assert.throws(() => a.api.crop(output, foreignCrop), /pixelate-a\/raster: readable layer owner has been disposed/)
  assert.throws(() => a.api.create(1, 1), { code: 'E_DOMAIN_LAYER_EFFECT' })
  const own = b.api.create(1, 1, [12, 9, 8, 127])
  assert.deepEqual([...b.api.bytes(b.api.crop(own, foreignCrop))], [12, 9, 8, 127])
})

test('raster executes ordered linear premultiplied effects on the live owner’s signed output', () => {
  const a = bindRasterPage('target')
  const b = bindRasterPage('target')
  const src = a.api.create(12, 8, [0, 255, 0, 0])
  for (let y = 1; y < 7; y++) for (let x = 2; x < 6; x++) a.api.setPixel(src, x, y, [255, 0, 0, 128])
  const crop = { kind: 'crop', rect: [5, 0, 6, 8] } as const
  const blur = { kind: 'blur', footprintPx: 4 } as const
  assert.equal(a.applyEffects(src, []).image, src)
  assert.equal(a.applyEffects(src, [{ ...blur, footprintPx: 0 }]).image, src)
  const before = a.applyEffects(src, [crop, blur])
  const after = a.applyEffects(src, [blur, crop])
  assert.deepEqual([before.x, before.y, before.image!.width, before.image!.height], [5, 0, 6, 8])
  assert.deepEqual([after.x, after.y, after.image!.width, after.image!.height], [5, 0, 6, 8])
  // y=3 sees three vertical kernel weights (4 + 6 + 4), and
  // x=5 sees 6 horizontally after crop or 4+6 before crop.
  assert.deepEqual(a.api.pixelAt(before.image!, 0, 3), [255, 0, 0, 42])
  assert.deepEqual(a.api.pixelAt(after.image!, 0, 3), [255, 0, 0, 70])
  assert.equal(a.applyEffects(src, [{ kind: 'crop', rect: [25, 0, 3, 8] }, blur]).image, null)
  assert.throws(() => b.applyEffects(src, [blur]), /source has no readable output/)
  const glow = { kind: 'glow', footprintPx: 4, gain: 1 } as const
  assert.throws(() => a.applyEffects(src, [glow]), /glow requires source emissive/)
  assert.throws(() => a.applyEffects(src, [{ ...glow, gain: Number.MAX_VALUE }]), /representable by its native shader/)
  assert.throws(() => a.applyEffects(src, [glow], b.api.create(12, 8)), /source has no readable output/)
  const emitter = a.api.create(12, 8)
  a.api.setPixel(emitter, 9, 3, [0, 255, 0, 255])
  const lit = a.applyEffects(src, [glow], emitter).image!
  assert.deepEqual(a.api.pixelAt(lit, 7, 3), [0, 255, 0, 24])
  assert.deepEqual(a.api.pixelAt(lit, 0, 3), [0, 0, 0, 0])
  const bright = a.applyEffects(src, [{ ...glow, gain: 3e38 }], emitter).image!
  assert.deepEqual(a.api.pixelAt(bright, 7, 3), [0, 255, 0, 255])
  assert.deepEqual(a.api.pixelAt(bright, 0, 3), [0, 0, 0, 0])
  assert.deepEqual(a.api.pixelAt(src, 2, 3), [255, 0, 0, 128])
  a.dispose()
  assert.throws(() => a.applyEffects(lit, [blur]), /owner has been disposed/)
})
