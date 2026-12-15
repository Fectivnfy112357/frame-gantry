import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { cameraAt, cueFrame, parseColor, transformOf, beatGrid, envelopeAt } from '@framegantry/compiler'
import { timeOf, jitter } from '@framegantry/det'
import { describe } from '@framegantry/sdk'
import { assertPrimitiveParameterLimit } from '../../../packages/sdk/api/src/catalog-source.ts'
import { BUILTIN_PRIMITIVES } from '@framegantry/compiler'
import { assertPrimitiveCatalogMatches } from '../../../packages/sdk/api/src/catalog-source.ts'

const root = join(process.cwd(), 'packages/sdk/api/examples/primitives')
const calls: Record<string, (args: unknown[]) => unknown> = {
  'draw.color': (args) => parseColor(args[0] as string),
  'composite.camera': (args) => cameraAt(args[0] as Parameters<typeof cameraAt>[0]),
  'audio.cue-frame': (args) => cueFrame(args[0] as number, args[1] as number),
  'det.time': (args) => timeOf(args[0] as number, args[1] as number)
}

test('UT-SDK-PRIMITIVE-EXAMPLES-01 all four primitive domains run and match counted observations', () => {
  const dirs = readdirSync(root, { withFileTypes: true })
    .filter((entry) => entry.isDirectory())
    .map((entry) => entry.name)
    .sort()
  assert.deepEqual(dirs, ['audio-basic', 'composite-basic', 'det-basic', 'draw-basic'])
  const observed = new Set<string>()
  for (const dir of dirs) {
    const path = join(root, dir)
    const call = JSON.parse(readFileSync(join(path, 'call.json'), 'utf8')) as { primitive: string; args: unknown[] }
    const expected = JSON.parse(readFileSync(join(path, 'expect.json'), 'utf8')) as unknown
    const execute = calls[call.primitive]
    assert.ok(execute, dir + ': unknown primitive ' + call.primitive)
    observed.add(call.primitive.split('.')[0] as string)
    assert.deepEqual(execute(call.args), expected, dir + ': output must match expect.json')
  }
  assert.deepEqual([...observed].sort(), ['audio', 'composite', 'det', 'draw'])
})

test('节拍网格与吸附共用时钟字段，长度和目标帧保持独立声明', () => {
  const entries = describe().namespaces
  function spec(name: string) {
    return (entries.find((e) => e.namespace === 'audio' && e.member === name)!.params.properties as any).spec
  }
  const grid = spec('beat-grid'),
    quantize = spec('beat-quantize')
  for (const key of ['bpm', 'fps', 'offsetFrames']) assert.deepEqual(grid.properties[key], quantize.properties[key])
  assert.deepEqual(grid.required, ['bpm', 'fps'])
  assert.deepEqual(quantize.required, ['bpm', 'fps', 'frame'])
  assert.ok('durationFrames' in grid.properties && !('frame' in grid.properties))
  assert.ok('frame' in quantize.properties && !('durationFrames' in quantize.properties))
})

test('UT-SDK-PRIMITIVE-DEFAULTS-01 described primitive defaults match implementation defaults', () => {
  const entries = new Map(describe().namespaces.map((entry) => [entry.namespace + '.' + entry.member, entry]))
  assert.deepEqual(entries.get('draw.transform')?.defaults, {
    spec: { x: 0, y: 0, scale: 1, rotation: 0, originX: 0, originY: 0 }
  })
  assert.deepEqual(transformOf({}), transformOf({ x: 0, y: 0, scale: 1, rotation: 0, originX: 0, originY: 0 }))
  assert.deepEqual(entries.get('composite.camera')?.defaults, { spec: { seed: 0, intensity: 1 } })
  assert.deepEqual(
    cameraAt({ move: 'shake', progress: 0, frame: 4 }),
    cameraAt({ move: 'shake', progress: 0, frame: 4, seed: 0, intensity: 1 })
  )
  assert.deepEqual(entries.get('audio.beat-grid')?.defaults, { spec: { offsetFrames: 0 } })
  assert.deepEqual(
    beatGrid({ bpm: 120, fps: 24, durationFrames: 48 }),
    beatGrid({ bpm: 120, fps: 24, offsetFrames: 0, durationFrames: 48 })
  )
  assert.deepEqual(entries.get('audio.envelope')?.defaults, { spec: { gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0 } })
  assert.equal(
    envelopeAt({ durationSeconds: 4, at: 2 }),
    envelopeAt({ durationSeconds: 4, at: 2, gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0 })
  )
  assert.deepEqual(entries.get('det.jitter')?.defaults, { amplitude: 1 })
  assert.equal(jitter(7, 'example', 2), jitter(7, 'example', 2, 1))
})

test('UT-PRIMITIVE-CATALOG-MISMATCH builtin.ts 新增未登记的原语必须让 catalog 构造失败', () => {
  const builtins = BUILTIN_PRIMITIVES.map((entry) => entry.name)
  const catalog = [...builtins]
  assert.doesNotThrow(() => assertPrimitiveCatalogMatches(builtins, catalog))
  assert.throws(
    () => assertPrimitiveCatalogMatches([...builtins, 'draw.unregistered'], catalog),
    (error: unknown) => (error as { code?: string }).code === 'E_PRIMITIVE_CATALOG_MISMATCH'
  )
})

test('UT-PRIM-PARAMS-01 14 个嵌套叶子参数必须报 E_PRIM_PARAM_BLOAT', () => {
  const properties: Record<string, unknown> = Object.fromEntries(
    Array.from({ length: 11 }, (_, index) => ['p' + index, { type: 'number' }])
  )
  properties.group = {
    type: 'object',
    properties: { a: { type: 'number' }, b: { type: 'number' }, c: { type: 'number' } }
  }
  assert.throws(
    () => assertPrimitiveParameterLimit('custom.large', { type: 'object', properties }),
    (error: unknown) => (error as { code?: string }).code === 'E_PRIM_PARAM_BLOAT'
  )
  assert.doesNotThrow(() =>
    assertPrimitiveParameterLimit('custom.within-limit', {
      type: 'object',
      properties: Object.fromEntries(Array.from({ length: 12 }, (_, index) => ['p' + index, { type: 'number' }]))
    })
  )
})
