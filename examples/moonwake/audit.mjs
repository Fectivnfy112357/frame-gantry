import { queryWorld } from '@framegantry/runtime'
import { Matrix4, Vector3 } from 'three'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { samples as path, keys } from './track.mjs'
const root = process.argv[2]
if (!root) throw Error('请提供含 receipt.json 的整片目录')
const { runId, frames } = JSON.parse(readFileSync(root + '/receipt.json', 'utf8'))
const { samples } = queryWorld(root + '/capture', { runId, object: 'whale', view: 'tide' })
assert.equal(frames.count, 450)
assert.equal(samples.length, 450)
const records = samples.map(({ frame, states, reads, absoluteSample }, i) => {
  assert.equal(frame, i)
  assert.equal(absoluteSample, 1600 * i)
  const state = states[0],
    m = path[i]
  assert.equal(state.step, 4 * i)
  // JSON 归档会将 -0 规范成 0，按三个数值分量比较。
  assert.equal(state.position.length, 3)
  assert.ok(state.position.every((value, axis) => value === keys[i].position[axis]))
  assert.equal(reads[0].key, 'rider')
  const vp = new Matrix4().fromArray(reads[0].view.viewProjection)
  const origin = new Vector3(...state.position)
  const center = new Vector3(m.pan, m.look, 0).add(origin).applyMatrix4(vp)
  assert.ok(Math.hypot(center.x, center.y) < 1e-5)
  const bones = m.bones.map((a) => new Matrix4().fromArray(a))
  const point = (k, x, y, z) => new Vector3(x, y, z).applyMatrix4(bones[k])
  for (let j = 1; j < 9; j++) {
    const args = [21 * j, -89, 0]
    assert.ok(point(j - 1, ...args).distanceTo(point(j, ...args)) < 0.0001)
  }
  const tail = point(8, 168, -89, 0).add(origin)
  const pixel = tail.clone().applyMatrix4(vp)
  return {
    frame,
    position: state.position,
    aimError: Math.hypot(center.x, center.y),
    tailHeight: tail.y,
    tailPixel: [540 * (1 + pixel.x), 960 * (1 - pixel.y)]
  }
})
const elevations = records.slice(285, 391).map((r) => r.tailHeight)
const report = {
  runId,
  frames: records.length,
  maxAimError: Math.max(...records.map((r) => r.aimError)),
  tailHeightMetres: [Math.min(...elevations), Math.max(...elevations)]
}
console.log(report)
writeFileSync(root + '/audit.json', JSON.stringify({ report, records }, null, 2))
