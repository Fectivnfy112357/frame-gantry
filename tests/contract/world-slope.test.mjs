import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { queryArchivedRay } from '@framegantry/runtime'
import { capture, project } from '../fixtures/world-views/project.mjs'

const near = (value, expected) => assert.ok(Math.abs(value - expected) < 1e-9, value + ' expected ' + expected)

async function check(run, raised = false) {
  const sample = run.read({ frame: 24 }).samples[0]
  const image = PNG.sync.read(readFileSync(sample.evidence.image.path))
  const h = raised ? 1.1875 : 1.0625
  assert.equal(sample.rays.length, 2)
  const producer = sample.rays.find((ray) => ray.instancePath === 'tracking')
  assert.equal(sample.rays.filter((ray) => !!ray.support).length, 1)
  const { support } = producer
  assert.equal(sample.supports.length, 1)
  assert.deepEqual(sample.supports[0].tip, support.tip)
  assert.deepEqual(sample.reads.find((r) => r.instancePath === 'front').support, support)
  assert.deepEqual(sample.states[0].position, [0.25, 0, -0.5])
  for (const ray of sample.rays) {
    const { instancePath, rayKey } = ray
    assert.deepEqual(support.tip, [0.25, h, -0.5])
    assert.deepEqual(support.center, [0.25, h + 0.25, -0.5])
    assert.equal(support.residual, 0)
    assert.equal(support.travel, h)
    assert.equal(support.distance, 4 - h)
    if (!raised) for (const [i, n] of [-1, 4, 0].entries()) near(support.normal[i], n / Math.sqrt(17))
    const { view } = sample.reads.find((r) => r.instancePath === instancePath)
    const tracking = instancePath === 'tracking'
    const [x, y, z] = tracking ? [0.25, h + 1.25, 3.5] : [0, 2, 5]
    const dist = z + 0.5
    const scale = 90 / Math.tan(Math.PI / 8)
    const depth = (y - h + dist * dist) / Math.hypot(dist, 1)
    const px = (tracking ? 160 : 480) + (scale * (0.25 - x)) / depth
    const py = 90 - (scale * dist * (h - y + 1)) / Math.hypot(dist, 1) / depth
    // 机位是实际视图投影的光心，三条齐次分量都应为零。
    const m = view.viewProjection
    for (const i of [0, 1, 3]) near(x * m[i] + y * m[i + 4] + z * m[i + 8] + m[i + 12], 0)
    const p = 4 * (Math.floor(py) * image.width + Math.floor(px))
    assert.deepEqual([...image.data.subarray(p, p + 3)], [255, 73, 218])
    const query = (request) => queryArchivedRay(run.outDir, { runId: run.result.runId, rayKey, request })
    const request = { origin: [0.25, 4, -0.5], direction: [0, -1, 0], maxDistance: 4, surfaceId: 'hill' }
    assert.deepEqual((await query(request)).hits, ray.hits)
    assert.deepEqual((await query({ ...request, direction: [0, 1, 0] })).hits, [])
    const moved = await query({ ...request, origin: [1.5, 4, -0.5] })
    assert.equal(moved.stage, 'recomputed')
    near(moved.hits[0].distance, 2.625)
  }
  return sample.evidence.image.sha256
}

test('实测高程、三角数组、已挂载面驱动同一贴坡跟拍。直接定位、实帧标注和离线新射线与解析值一致', async (t) => {
  const input = project(process.cwd(), { slope: 'elevation' })
  const run = await capture(input, 0, 25)
  t.diagnostic(run.outDir)
  const digest = await check(run)
  for (const slope of ['elevation', 'triangles', 'mounted']) {
    const direct = await capture(project(process.cwd(), { slope }), 24, 24)
    t.diagnostic(direct.outDir)
    assert.equal(await check(direct), digest)
    assert.throws(() => direct.read({ rayKey: run.read({ frame: 24 }).rays[0].rayKey }), /ray not recorded/)
  }
  const changed = await capture(project(process.cwd(), { slope: 'elevation', raise: 0.5 }), 24, 24)
  t.diagnostic(changed.outDir)
  assert.notEqual(await check(changed, true), digest)
  await assert.rejects(capture(project(process.cwd(), { slope: 'elevation', limit: 1 }), 24, 24), /residual 0.0625/)
})

test('一个世界对象只接受生产者在当前样本提交的关节，拒绝错坡、换父、相机覆盖与重复求解', async () => {
  for (const [fault, error] of [
    ['wrong', /local surface differs/],
    ['stale', /wrong state/],
    ['camera', /camera ownership/],
    ['parent', /adopted pose changed/],
    ['writer', /invalid support writer/]
  ])
    await assert.rejects(capture(project(process.cwd(), { slope: 'elevation', fault }), 24, 25), (failure) => {
      const trace = failure.message.match(/E_ASSEMBLY_CAPTURE: exit 1 (.+trace\.log)$/)
      assert.match(trace ? readFileSync(trace[1], 'utf8') : failure.message, error)
      return true
    })
})
