import test from 'node:test'
import assert from 'node:assert/strict'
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
