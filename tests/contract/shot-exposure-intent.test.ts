import assert from 'node:assert/strict'
import test from 'node:test'
import { ASSEMBLY_VERSION, parseAssembly } from '@framegantry/schema'
import { shotExposureAt, shotExposureIntents } from '../../packages/engine/compiler/src/shot-exposure.ts'

const shot = { from: 0, to: 3, subject: 'paint', reference: { stage: 'three' as const } }

test('authored exposure is a single positive normal GPU float or is omitted', () => {
  for (const gain of [undefined, 1, 2.7, 2 ** -126, 3e38, 0, -1, Infinity, NaN, 1e100, Number.MIN_VALUE, 1e-40, '2']) {
    const input = {
      assemblyVersion: ASSEMBLY_VERSION,
      composition: { id: 'proof', width: 192, height: 108, fps: 24, durationFrames: 12, seed: 4 },
      theme: { base: 'dark-grid' },
      camera: { shots: [{ ...shot, ...(gain !== undefined ? { exposureGain: gain } : {}) }] },
      components: [{ path: 'paint', stage: 'three', component: { id: 'shot.terrain-flyover', version: '1.0.0' } }]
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
  const exposures = shotExposureIntents([
    { ...shot, exposureGain: 2 },
    { ...shot, from: 4, to: 7 },
    { ...shot, from: 8, to: 11, exposureGain: 1 }
  ])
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
