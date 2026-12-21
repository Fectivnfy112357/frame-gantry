import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { runInNewContext } from 'node:vm'
import { captureSessionSource } from '../../../packages/engine/compiler/src/capture-session.ts'
import { readCommits } from '../../../packages/engine/runtime/src/capture-archive.ts'
import { binaryReceiver, readArray } from '../../../packages/engine/runtime/src/surface-data.ts'
import { sha256Hex } from '@framegantry/schema'

test('同一时刻只按实际请求记账，长中文与转义字符逐块校验，截断、漏提交与混页均拒绝', async () => {
  const lines: string[] = []
  const binding = { mode: 'capture' as const, launch: '0'.repeat(36), start: 0, end: 2 }
  const source = captureSessionSource().replace('/*FG_CAPTURE_SESSION*/{"mode":"preview"}', JSON.stringify(binding))
  const observation = { events: [], value: '测试\\"😀'.repeat(1800) }
  const drawn: number[] = []
  const events = new Map<string, (e: unknown) => void>()
  const host = { addEventListener: (type: string, listener: (e: unknown) => void) => events.set(type, listener) }
  runInNewContext(source + 'createCaptureSession(settings)', {
    Blob,
    URL,
    TextEncoder,
    btoa,
    crypto,
    window: host,
    document: host,
    console: { info: (line: string) => lines.push('[Browser] ' + line) },
    settings: {
      fps: 24,
      prepare: async () => true,
      draw: (frame: number) => drawn.push(frame),
      collect: () => observation
    }
  })
  const tasks: Promise<void>[] = []
  for (const time of [0, 0, 1 / 24])
    events.get('hf-seek')!({ detail: { time, waitUntil: (p: Promise<void>) => tasks.push(p) } })
  assert.equal(tasks.length, 3)
  await Promise.all(tasks)
  assert.deepEqual(drawn, [0, 0, 1])
  const page = lines.shift()!.split(' ')[3]!
  assert.ok(lines.length > 20)
  assert.ok(lines.every((line) => line.length <= 2000))
  const base = join(process.cwd(), 'out/capture')
  mkdirSync(base, { recursive: true })
  const path = join(mkdtempSync(join(base, 'chunks-')), 'raw.log')
  function parse(rows: string[]) {
    writeFileSync(path, rows.join('\n') + '\n')
    return readCommits(path, binding, page, 24, true)
  }
  assert.deepEqual(
    parse(lines).map((c) => c.frame),
    [0, 0, 1]
  )
  for (const rows of [
    lines.slice(0, -1),
    lines.filter((_, i) => i !== 2),
    lines.filter((s) => !s.includes(' 3 ')),
    lines.map((s, i) => (i === 2 ? s.slice(0, -1) : s)),
    lines.map((s, i) => (i === 1 ? s.replace(page, 'other') : s)),
    lines.map((s, i) => (i === 2 ? lines[1]! : s)),
    lines.map((s) => s.replace(' end ', ' error '))
  ])
    assert.throws(() => parse(rows), /E_CAPTURE_RECORD/)
})

test('几何分块要求当代实收和引用，断写、错序、坏摘要、旧代孤块与类型混淆都拒绝', () => {
  const root = join(process.cwd(), 'out/capture')
  mkdirSync(root, { recursive: true })
  const dir = mkdtempSync(join(root, 'arrays-'))
  const file = () => join(mkdtempSync(join(dir, 'page-')), 'raw.log')
  const data = Buffer.from(new Float32Array([1, 2, 3]).buffer)
  const hash = sha256Hex(data)
  const ref = { sha256: hash, bytes: data.length, type: 'f32' as const, length: 3, endian: 'le' as const }
  const observation = { reads: [{ rays: [{ surfaces: [{ position: ref, normal: ref, index: null }] }] }] }
  const line = ['1', 'blob', hash, '0', data.toString('base64')]
  const end = ['1', 'sealed', hash, '1', String(data.length)]
  const path = file()
  const received = binaryReceiver(path, false)
  received.receive(line)
  received.receive(end)
  received.complete(observation)
  received.complete(observation)
  assert.deepEqual(readArray(path, ref), data)
  assert.throws(() => received.receive(line), /E_CAPTURE_BINARY/)
  assert.throws(() => binaryReceiver(file(), false).complete(observation), /E_CAPTURE_BINARY/)
  for (const chunks of [
    [line],
    [line, line],
    [line, end.slice(0, 4)],
    [line, [...end.slice(0, 4), '10']],
    [line, [...end.slice(0, 3), '2', '12']],
    [line, [...end.slice(0, 2), '0'.repeat(64), '1', '12']]
  ]) {
    assert.throws(() => {
      const failed = binaryReceiver(file(), false)
      for (const chunk of chunks) failed.receive(chunk)
      failed.complete(observation)
    }, /E_CAPTURE_BINARY/)
  }
  const missing = binaryReceiver(file(), false)
  missing.receive(line)
  missing.receive(end)
  assert.throws(() => missing.complete(null), /E_CAPTURE_BINARY/)
  const malformed = structuredClone(observation)
  malformed.reads[0]!.rays[0]!.surfaces[0]!.position.length = 6
  assert.throws(() => received.complete(malformed), /E_CAPTURE_BINARY_FORMAT/)
  writeFileSync(join(dir, 'arrays', hash + '.bin'), Buffer.alloc(12))
  assert.throws(() => readArray(path, ref), /E_CAPTURE_BINARY_DAMAGED/)
  for (const verify of [true, false]) {
    const stale = binaryReceiver(file(), verify)
    stale.receive(line)
    assert.throws(() => stale.receive(end), /E_CAPTURE_BINARY/)
  }
})
