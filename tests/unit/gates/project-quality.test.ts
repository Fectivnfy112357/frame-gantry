import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { parseQuality, checkBudget, type SampleRegion } from '@framegantry/schema'
import { snapScreenAngle } from '@framegantry/raster'
import { projectColor } from '@framegantry/validator'
import { regionColorsGate } from '@framegantry/gates/post/region-colors'

test('UT-PROJECT-QUALITY 预算边界和网点策略', () => {
  const instances = [
    { id: 'a', instancePath: 'main' },
    { id: 'a', instancePath: 'next' }
  ]
  checkBudget({ maxInstances: 2, maxPixelFrames: 60, maxPerComponent: { a: 2 } }, instances, 60)
  for (const q of [{ maxPerComponent: { a: 1 } }, { maxPixelFrames: 59 }, { isolatePath: 'unknown' }])
    assert.throws(() => checkBudget(q, instances, 60))
  assert.throws(() => parseQuality({ screenStep: 7 }))
  assert.throws(() => parseQuality({ maxInstance: 1 }))
  assert.equal(snapScreenAngle(17, 'free').degrees, 17)
  assert.equal(snapScreenAngle(17, 10).degrees, 20)
})

test('GT-G20-PROJECT 渐变及限色取最差帧，不把空像素当证据', async () => {
  const dir = 'out/gates/project-colors/frames'
  mkdirSync(dir, { recursive: true })
  const region: SampleRegion = {
    id: 'sample',
    rect: { x: 0, y: 0, width: 3, height: 1 },
    frames: 'all',
    expect: { kind: 'ramp', from: 'a', to: 'b' }
  }
  const tokens = { a: '#000000', b: '#ffffff', c: '#808080' }
  const config = { axis: 'x' as const, maxDelta: 0, maxOutlierRatio: 0 }
  const check = () => projectColor(dir, region, tokens, config, 0, 2)
  const png = new PNG({ width: 3, height: 1 })
  const save = (n: number) => writeFileSync(dir + '/frame_00000' + n + '.png', PNG.sync.write(png))
  for (const side of ['pass', 'fail']) {
    const samples: number[] = JSON.parse(
      readFileSync('tests/fixtures/gates/region-colors/must-' + side + '/samples.json', 'utf8')
    )
    png.data.set(samples.flatMap((x) => [x, x, x, 255]))
    if (side === 'pass') save(1)
    save(2)
    const ramp = region.expect
    assert.equal(check().status, side === 'pass' ? 'pass' : 'block')
    region.expect = { kind: 'palette', tokens: ['a', 'b', 'c'] }
    assert.equal(check().status, side === 'pass' ? 'pass' : 'block')
    region.expect = ramp
  }
  png.data.fill(0)
  save(2)
  assert.equal(check().status, 'needs-evidence')
  region.expect = { kind: 'palette', tokens: ['color.surface'] }
  const run = () =>
    regionColorsGate.run({
      root: process.cwd(),
      workDir: 'out/gates/project-colors',
      quality: { colors: { 'shot.x@1#sample': config } },
      project: { id: 'p', theme: { base: 'dark-grid' } },
      manifestSet: new Map([['shot.x@1', { acceptance: { colorDeviation: { sampleRegions: [region] } } }]]),
      plan: { components: [{ id: 'shot.x', instancePath: 'main', version: '1', startFrame: 0, endFrame: 1 }] }
    } as never)
  assert.equal((await run())[0]?.status, 'block')
  png.data.set(Array(3).fill([15, 23, 42, 255]).flat())
  save(1)
  assert.equal((await run())[0]?.status, 'pass')

  region.expect = { kind: 'solid', token: 'color.surface' }
  const partial = await regionColorsGate.run({
    root: process.cwd(),
    workDir: 'out/gates/project-colors',
    project: { id: 'p', theme: { base: 'dark-grid' } },
    manifestSet: new Map([['shot.x@1', { acceptance: { colorDeviation: { sampleRegions: [region] } } }]]),
    plan: {
      components: [{ id: 'shot.x', version: '1', startFrame: 0, endFrame: 3 }],
      thresholds: { colorMaxDelta: 1 }
    },
    frameStats: [{ frame: 0 }],
    regionStats: [
      { key: JSON.stringify(['main', 'sample']), framesJudged: 1, worstRatio: 0, worstFrame: 0, worstMeanDelta: 0 }
    ]
  } as never)
  assert.equal(partial[0]?.status, 'needs-evidence')
})
