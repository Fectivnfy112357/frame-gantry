import assert from 'node:assert/strict'
import test from 'node:test'
import { api as raster } from '../../../packages/engine/compiler/src/adapters/raster-page.ts'
import * as primitives from '@framegantry/game'

test('the production particle shot removes expired raster marks without allocating another sample table', async () => {
  const { default: storm } = await import(
    new URL('../../../components/shots/particle-storm/src/index.ts', import.meta.url).href
  )
  const instance = {}
  const frames: Uint8ClampedArray[] = []
  const composition = { width: 640, height: 400 }
  const clock = (localFrame: number) => ({
    fps: 24,
    projectSeconds: (7 + localFrame) / 24,
    localFrame,
    instanceStartFrame: 7,
    validFrames: 76
  })
  let requests = 0
  const controls = {
    ...primitives,
    particlesAtPhase(...args: Parameters<typeof primitives.particlesAtPhase>) {
      requests++
      return primitives.particlesAtPhase(...args)
    }
  }
  storm.mount(instance, {
    pixi: {
      texture: () => ({ commit: ({ data }: { data: Uint8ClampedArray }) => frames.push(data.slice()) }),
      color: (token: string) => (token === 'color.surface' ? '#000000' : '#ffffff')
    },
    dom: { tree() {} },
    raster,
    slots: {},
    rect: null,
    composition,
    instanceSeed: 4,
    clock: clock(0),
    primitives: controls
  })
  const capture = (frame: number) => {
    storm.drawAt({ el: instance, clock: clock(frame), primitives: controls })
    return frames.at(-1)!
  }
  // At this viewport the comet has exited before frame 47; both paths still
  // use the identical production raster and particle seed.
  const live = capture(47.5)
  assert.ok(live.some((sample, index) => index % 4 !== 3 && sample > 0))
  const before = requests
  for (const frame of [48, 75, 65, 48.01]) {
    assert.equal(
      capture(frame).some((sample, index) => index % 4 !== 3 && sample > 0),
      false
    )
  }
  assert.equal(requests, before)
  assert.deepEqual(capture(47.5), live)
  assert.equal(requests, before + 1)
})
