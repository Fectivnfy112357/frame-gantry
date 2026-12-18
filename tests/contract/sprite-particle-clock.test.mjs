import assert from 'node:assert/strict'
import test from 'node:test'
import * as game from '@framegantry/game'
import { api as raster } from '../../packages/engine/compiler/src/adapters/raster-page.ts'
import storm from '../../components/shots/particle-storm/src/index.ts'
import runner from '../../components/shots/sprite-runner/src/index.ts'

const theme = { 'color.surface': '#101820', 'color.accent': '#f25150', 'color.text': '#ffffff' }

function mount(fps, seed, colors = theme) {
  const el = {}
  const rect = { x: 0, y: 0, w: 320, h: 180 }
  const clock = (seconds) => ({
    fps,
    projectSeconds: 1 + seconds,
    instanceStartFrame: fps,
    localFrame: seconds * fps,
    validFrames: fps * 3
  })
  let pixels
  storm.mount(el, {
    clock: clock(0),
    instanceSeed: seed,
    rect,
    composition: { width: 320, height: 180 },
    pixi: {
      color: (token) => colors[token],
      texture: () => ({ commit: (buffer) => (pixels = Buffer.from(buffer.data)) })
    },
    raster,
    primitives: game,
    dom: { tree() {} }
  })
  return (seconds) => {
    storm.drawAt({ el, clock: clock(seconds), raster, primitives: game })
    return pixels
  }
}

function coverage(pixels) {
  const used = []
  for (let i = 0; i < pixels.length; i += 4)
    if (pixels[i] !== pixels[0] || pixels[i + 1] !== pixels[1] || pixels[i + 2] !== pixels[2]) used.push(i / 4)
  return used
}

test('mounted planar particles and comet read the same elapsed time and seed despite delivery rate or seek order', () => {
  const control = mount(24, 17)
  const times = [0.5, 0.375, 0.5]
  const expected = times.map(control)
  for (const rate of [30, 60, 120]) {
    const paint = mount(rate, 17)
    for (const [i, t] of times.entries()) assert.equal(Buffer.compare(paint(t), expected[i]), 0, rate + ' @ ' + t)
  }
  const recolored = mount(60, 17, { ...theme, 'color.accent': '#50f281' })(times[0])
  assert.notEqual(Buffer.compare(recolored, expected[0]), 0)
  assert.deepEqual(coverage(recolored), coverage(expected[0]))
  assert.notDeepEqual(coverage(mount(60, 18)(times[0])), coverage(expected[0]))
})

test('sprite atlas frame and its mirrored visible mask are reproduced on an out-of-order seek', () => {
  const el = {}
  const fps = 24
  const w = 320
  let bytes
  const accent = [242, 81, 80, 255]
  const colors = { ...theme, 'color.muted': '#666666' }
  const clock = (frame) => ({
    fps,
    localFrame: frame,
    validFrames: 24,
    instanceStartFrame: 7,
    projectSeconds: (7 + frame) / fps
  })
  runner.mount(el, {
    clock: clock(0),
    rect: { x: 0, y: 0, w, h: 180 },
    composition: { width: w, height: 180 },
    pixi: {
      color: (token) => colors[token],
      texture: () => ({ commit: (image) => (bytes = Buffer.from(image.data)) })
    },
    raster,
    primitives: game,
    dom: { tree() {} }
  })
  const sample = (frame, reverse) => {
    let mask
    runner.drawAt({
      el,
      clock: clock(frame),
      primitives: game,
      localPreviewReverse: reverse,
      localPreviewTarget(result) {
        if (result.objectId === 'player') mask = result.visible
      }
    })
    return { bytes, mask }
  }
  const pixel = (sample, x, y) => [...sample.bytes.subarray((y * w + x) * 4, (y * w + x) * 4 + 4)]
  const a = sample(0, false)
  const moved = sample(4, false)
  const reverse = sample(4, true)
  const second = sample(5, false)
  assert.deepEqual(sample(4, true), reverse)
  assert.deepEqual(sample(0, false), a)
  assert.notDeepEqual(second.bytes, moved.bytes)
  assert.deepEqual(
    a.mask.map(([x, y, ww, h]) => [x + 16, y, ww, h]),
    moved.mask
  )
  assert.deepEqual(
    moved.mask.map(([x, y, ww, h]) => [w - x - ww, y, ww, h]),
    reverse.mask
  )
  for (const [x, y, ww, h] of moved.mask)
    for (let yy = y; yy < y + h; yy++)
      for (let xx = x; xx < x + ww; xx++) {
        assert.deepEqual(pixel(moved, xx, yy), accent)
        assert.deepEqual(pixel(reverse, w - 1 - xx, yy), accent)
      }
  assert.notDeepEqual(pixel(second, ...second.mask[0]), accent)
})
