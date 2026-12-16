import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { encodeCheckpointJson } from '../../packages/engine/authoring/src/levels.ts'
import { sha256Hex, type BuildArtifact } from '@framegantry/schema'
import { vehicleCapturePage, vehicleCheckpointIn } from '../../packages/engine/runtime/src/vehicle-checkpoint.ts'

const nonce = '0123456789abcdef0123456789abcdef'
const checkpoint = {
  owner: { instancePath: 'race', objectId: 'kart' },
  state: { nextFrame: 16, source: 'test', inputPrefix: 'test-controls', motion: { steerNow: -0 } }
}
const record = {
  nonce,
  from: 7,
  to: 16,
  receipts: [{ checkpoint, steps: 9 }]
}
const line = (value: unknown) => '[Browser] __renderSdk:vehicle-prepared ' + encodeCheckpointJson(value)

test('只复用实际捕获同一边界与拥有者的检查点；完整步数和有符号零必须保留', () => {
  const duplicate = line(record) + '\n' + line(record)
  const revived = vehicleCheckpointIn(duplicate, nonce, 7, 16, 'race')
  assert.ok(revived)
  assert.deepEqual(revived, checkpoint)
  assert.equal(vehicleCheckpointIn(duplicate, nonce, 7, 16, 'other'), undefined)
  assert.equal(vehicleCheckpointIn(duplicate, nonce, 7, 17, 'race'), undefined)
  assert.equal(vehicleCheckpointIn(duplicate, 'f'.repeat(32), 7, 16, 'race'), undefined)
  assert.equal(
    vehicleCheckpointIn(line({ ...record, receipts: [{ checkpoint, steps: 16 }] }), nonce, 7, 16, 'race'),
    undefined
  )
  assert.equal(
    vehicleCheckpointIn(
      duplicate +
        '\n' +
        line({
          ...record,
          receipts: [
            { checkpoint: { ...checkpoint, state: { ...checkpoint.state, motion: { steerNow: 0 } } }, steps: 9 }
          ]
        }),
      nonce,
      7,
      16,
      'race'
    ),
    undefined
  )
})

test('派生捕获页仅填入已校验模板的数据槽，并且清理时不改原始编译产物', () => {
  const dir = mkdtempSync(join(tmpdir(), 'fg-vehicle-capture-'))
  try {
    const entry = join(dir, 'index.html')
    const html = '<head></head><script type="application/json" id="__fgVehicleCapture"></script>'
    writeFileSync(entry, html)
    const artifact = { entry, hostHtmlDigest: sha256Hex(html) } as BuildArtifact
    const special = '<' + '/script>'
    const job = vehicleCapturePage(artifact, 16, 20, {
      ...checkpoint,
      state: { ...checkpoint.state, inputPrefix: special }
    })
    assert.ok(job)
    assert.equal(dirname(job.page), dir)
    assert.notEqual(job.page, entry)
    const derived = readFileSync(job.page, 'utf8')
    assert.ok(derived.includes('\\u003c/script>'))
    assert.equal(derived.split('</script>').length, 2)
    assert.equal(
      JSON.parse(derived.split('id="__fgVehicleCapture">')[1]!.split('</script>')[0]!).checkpoints[0].state.inputPrefix,
      special
    )
    assert.equal(readFileSync(entry, 'utf8'), html)
    job.dispose()
    assert.deepEqual(readdirSync(dir), ['index.html'])
    writeFileSync(entry, html + '<!-- changed -->')
    assert.throws(() => vehicleCapturePage(artifact, 0, 10), /original page identity changed/)
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
})
