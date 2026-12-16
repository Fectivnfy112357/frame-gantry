import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { checkDoc, describe } from '@framegantry/sdk'
import { authoring } from '@framegantry/authoring'

const root = join(process.cwd(), 'packages/sdk/api/examples')
test('连杆目录示例可执行，正逆解与部件附着共用同一个目标点', () => {
  const members = describe('linkage').namespaces
  assert.deepEqual(members.map((m) => m.member).sort(), ['attach', 'fk', 'ik', 'rig'])
  const dir = members[0]!.examples[0]
  assert.ok(dir)
  for (const entry of members) assert.deepEqual(entry.examples, [dir])
  const sample = JSON.parse(readFileSync(join(dir, 'call.json'), 'utf8'))
  const rig = authoring['linkage.rig'](sample['linkage.rig'])
  assert.deepEqual(rig, sample['linkage.fk'].rig)
  const frames = authoring['linkage.fk'](sample['linkage.fk'])
  const ik = authoring['linkage.ik'](sample['linkage.ik'])
  assert.ok(ik.reachable)
  assert.ok(Math.hypot(ik.mid.x - frames.base!.end.x, ik.mid.y - frames.base!.end.y) < 1e-10)
  const point = authoring['linkage.attach'](sample['linkage.attach']).polygon[0]!
  assert.deepEqual([point.x, point.y], sample['linkage.ik'].target)
  assert.ok(Math.hypot(point.x - frames.arm!.end.x, point.y - frames.arm!.end.y) < 1e-10)
})

function exampleDirs(dir: string): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name)
    return entry.isDirectory() ? (readdirSync(path).includes('doc.json') ? [path] : exampleDirs(path)) : []
  })
}
function observe(doc: Record<string, unknown>): Record<string, unknown> {
  if (doc.kind === 'shape') {
    const parts = doc.parts as Array<{ contour: unknown[] }>
    return {
      kind: doc.kind,
      partCount: parts.length,
      pointCount: parts.reduce((n, p) => n + p.contour.length, 0),
      closed: parts.every((p) => {
        const first = p.contour[0] as { x: number; y: number }
        const last = p.contour[p.contour.length - 1] as { x: number; y: number }
        return first.x === last.x && first.y === last.y
      })
    }
  }
  if (doc.kind === 'figure')
    return {
      kind: doc.kind,
      partCount: (doc.parts as unknown[]).length,
      shapeCount: (doc.shapes as unknown[]).length,
      layerCount: (doc.layers as unknown[]).length
    }
  if (doc.kind === 'type')
    return {
      kind: doc.kind,
      textLength: [...String(doc.text)].length,
      rampCount: (doc.ramp as unknown[]).length,
      levels: doc.levels
    }
  if (doc.kind === 'raster-chain') {
    const ops = (doc.ops as Array<{ op: string }>).map((item) => item.op)
    return {
      kind: doc.kind,
      operationCount: ops.length,
      hasQuantize: ops.includes('quantize'),
      hasDither: ops.includes('dither')
    }
  }
  if (doc.kind === 'motion') {
    const tracks = doc.tracks as Array<{ keys: Array<{ at: number; value: number }> }>
    const lastKey = tracks
      .flatMap((track) => track.keys)
      .sort((a, b) => a.at - b.at)
      .at(-1)
    return {
      kind: doc.kind,
      trackCount: tracks.length,
      keyCount: tracks.reduce((sum, track) => sum + track.keys.length, 0),
      lastKeyFrame: lastKey?.at,
      terminalValue: lastKey?.value
    }
  }
  throw new Error('example has no observation implementation for kind=' + String(doc.kind))
}

test('UT-SDK-EXAMPLES-01 every example validates and matches counted observations', () => {
  const dirs = exampleDirs(root).sort()
  assert.ok(dirs.length > 0, 'at least one executable example is required')
  for (const dir of dirs) {
    const doc = JSON.parse(readFileSync(join(dir, 'doc.json'), 'utf8')) as Record<string, unknown>
    const expected = JSON.parse(readFileSync(join(dir, 'expect.json'), 'utf8')) as Record<string, unknown>
    const result = checkDoc(doc)
    assert.equal(result.ok, true, dir + ': ' + JSON.stringify(result))
    assert.deepEqual(observe(doc), expected, dir + ': observable values must match expect.json')
  }
})
