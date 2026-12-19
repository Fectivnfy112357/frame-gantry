import assert from 'node:assert/strict'
import test from 'node:test'
import { ASSEMBLY_VERSION, parseAssembly } from '@framegantry/schema'
import { shotExposureAt, shotExposureIntents } from '../../packages/engine/compiler/src/shot-exposure.ts'

const shot = { from: 0, to: 3, subject: 'paint', reference: { stage: 'three' as const } }
const basicDoc = {
  assemblyVersion: ASSEMBLY_VERSION,
  composition: { id: 'proof', width: 192, height: 108, fps: 24, durationFrames: 12, seed: 4 },
  theme: { base: 'dark-grid' },
  components: [{ path: 'paint', stage: 'three', component: { id: 'shot.terrain-flyover', version: '1.0.0' } }]
}
const noLayers = { components: [], compositionWidth: 192, compositionHeight: 108 }

test('authored exposure is a single positive normal GPU float or is omitted', () => {
  for (const gain of [undefined, 1, 2.7, 2 ** -126, 3e38, 0, -1, Infinity, NaN, 1e100, Number.MIN_VALUE, 1e-40, '2']) {
    const input = {
      ...basicDoc,
      camera: { shots: [{ ...shot, ...(gain !== undefined ? { exposureGain: gain } : {}) }] }
    }
    const parsed = parseAssembly(input)
    if (gain === undefined || gain === 1 || gain === 2.7 || gain === 2 ** -126 || gain === 3e38) {
      assert.equal(parsed.ok, true, JSON.stringify(parsed))
    } else {
      assert.ok(!parsed.ok && parsed.faults.some(({ pointer }) => pointer === '/camera/shots/0/exposureGain'))
    }
  }
})

test('shot exposure keeps inclusive integer endpoints, neutral gaps, and deterministic reverse cuts', () => {
  const exposures = shotExposureIntents(
    [
      { ...shot, exposureGain: 2 },
      { ...shot, from: 4, to: 7 },
      { ...shot, from: 8, to: 11, exposureGain: 1 }
    ],
    noLayers
  )
  for (const [frame, gain] of [
    [4, undefined],
    [0, 2],
    [3.875, 2],
    [8, 1],
    [12, undefined],
    [7.975, undefined],
    [0, 2]
  ] as const)
    assert.equal(shotExposureAt(exposures, frame)?.gain, gain)
})

test('local exposure validates pixel rectangles and cannot overlap a shot gain, including neutral gain', () => {
  const base = { instance: 'paint', gain: 3, region: { x: 191, y: 107, w: 1, h: 1 } }
  const result = (layerExposure: unknown, global = {}) =>
    parseAssembly({ ...basicDoc, camera: { shots: [{ ...shot, ...global, layerExposure }] } })
  assert.ok(result(base).ok)
  assert.ok(result({ ...base, gain: 1 }).ok)
  for (const patch of [{ x: -1 }, { y: 0.25 }, { w: 0 }, { h: -2 }])
    assert.equal(result({ ...base, region: { ...base.region, ...patch } }).ok, false)
  for (const exposureGain of [1, 3]) {
    const failure = result(base, { exposureGain })
    assert.ok(
      !failure.ok &&
        failure.faults.some(
          ({ pointer, what }) =>
            pointer === '/camera/shots/0/layerExposure' &&
            /E_SHOT_EXPOSURE_OVERLAP.*shot\[0,3\]\.exposureGain \(scope:scene.*shot\[0,3\]\.layerExposure \(scope:region, instance:paint\)/.test(
              what
            )
        )
    )
  }
})

test('only an adopted Three output owning the entire interval may receive the exposure', () => {
  type Components = Parameters<typeof shotExposureIntents>[1]['components']
  const output = (path: string, stage: string, from = 0, end = 4) =>
    ({
      instancePath: path,
      modality: stage,
      capabilities: { requiresThree: stage === 'three' },
      startFrame: from,
      endFrame: end
    }) as Components[number]
  const plan = {
    ...noLayers,
    components: [
      output('paint', 'three'),
      output('title', 'html'),
      output('next-shot', 'three', 4, 8),
      output('partial', 'three', 0, 3)
    ]
  }
  const region = { x: 191, y: 107, w: 1, h: 1 }
  const make = (instance: string) => ({ ...shot, layerExposure: { instance, gain: 3, region } })
  const written = shotExposureIntents([make('paint')], plan)
  assert.deepEqual(shotExposureAt(written, 3.75), { from: 0, end: 4, instance: 'paint', gain: 3, region })
  assert.equal(shotExposureAt(written, 4), undefined)
  for (const path of ['missing', 'title', 'next-shot', 'partial'])
    assert.throws(() => shotExposureIntents([make(path)], plan), new RegExp('E_SHOT_EXPOSURE_TARGET.*' + path))
  assert.throws(
    () =>
      shotExposureIntents(
        [
          {
            ...shot,
            layerExposure: { instance: 'paint', gain: 1, region: { ...region, w: 2 } }
          }
        ],
        plan
      ),
    /E_SHOT_EXPOSURE_REGION.*paint/
  )
})
