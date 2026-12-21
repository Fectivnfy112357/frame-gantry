import { fileURLToPath } from 'node:url'
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { parseQuality, checkBudget, type SampleRegion } from '@framegantry/schema'
import { snapScreenAngle } from '@framegantry/raster'
import { projectColorSample, scanSequence, openFrameSource, regionSampleKey } from '@framegantry/validator'
import { regionColorsGate } from '@framegantry/gates/post/region-colors'

const colorThemeRoot = fileURLToPath(new URL('../../fixtures/gates/region-colors/theme-root/', import.meta.url))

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
  const check = () => {
    const sample = projectColorSample(region, tokens, config, 0, 2)
    scanSequence(openFrameSource(dir).consume(), { projectSamples: [sample] })
    return sample.result()
  }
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
  const run = (surface = '#0f172a') => {
    const sample = projectColorSample(region, { 'color.surface': surface }, config, 0, 1)
    scanSequence(openFrameSource(dir).consume(), { projectSamples: [sample] })
    return regionColorsGate.run({
      projectSamples: new Map([[regionSampleKey('main', region.id), sample]]),
      root: process.cwd(),
      packagedComponentRoot: colorThemeRoot,
      workDir: 'out/gates/project-colors',
      quality: { colors: { 'shot.x@1#sample': config } },
      project: { id: 'p', theme: { base: 'g20-fixture' } },
      manifestSet: new Map([['shot.x@1', { acceptance: { colorDeviation: { sampleRegions: [region] } } }]]),
      plan: { components: [{ id: 'shot.x', instancePath: 'main', version: '1', startFrame: 0, endFrame: 1 }] }
    } as never)
  }
  assert.equal((await run())[0]?.status, 'block')
  png.data.set(Array(3).fill([15, 23, 42, 255]).flat())
  save(1)
  assert.equal((await run())[0]?.status, 'pass')
  assert.equal((await run('#000000'))[0]?.status, 'block')

  region.expect = { kind: 'solid', token: 'color.surface' }
  const partial = await regionColorsGate.run({
    root: process.cwd(),
    packagedComponentRoot: colorThemeRoot,
    workDir: 'out/gates/project-colors',
    project: { id: 'p', theme: { base: 'g20-fixture' } },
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
test('两个不同要求的采样区共用一遍帧读取，缺帧保留未完成状态', () => {
  const config = { maxDelta: 0, maxOutlierRatio: 0 }
  const region: SampleRegion = {
    id: 'r',
    rect: { x: 0, y: 0, width: 1, height: 1 },
    expect: { kind: 'solid', token: 'c' },
    frames: 'all'
  }
  const dir = 'out/gates/shared-color'
  mkdirSync(dir, { recursive: true })
  const png = new PNG({ width: 1, height: 1 })
  png.data.set([0, 0, 0, 255])
  writeFileSync(dir + '/frame_000001.png', PNG.sync.write(png))
  const samples = ['#000000', '#ffffff', '#ffffff'].map((c, i) =>
    projectColorSample(region, { c }, config, 0, i === 2 ? 2 : 1)
  )
  const source = openFrameSource(dir)
  const result = scanSequence(source.consume(), { projectSamples: samples })
  assert.equal(result.frames.length, 1)
  assert.deepEqual(
    samples.map((s) => s.result().status),
    ['pass', 'block', 'needs-evidence']
  )
  assert.throws(() => source.consume(), /E_RESCAN/)
})
