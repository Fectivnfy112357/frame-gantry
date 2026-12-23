import { queryWorld } from '@framegantry/runtime'
import { rootSampleAt, solveLocalPose } from '@framegantry/scene3d'
import * as T from 'three'
import { Matrix4, Vector3 } from 'three'
import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { samples as path, joints, keys, exposures } from './track.mjs'
const root = process.argv[2]
if (!root) throw Error('请提供含 receipt.json 的整片目录')
const { runId, frames } = JSON.parse(readFileSync(root + '/receipt.json', 'utf8'))
const { samples } = queryWorld(root + '/capture', { runId, object: 'whale', view: 'tide' })
assert.equal(exposures.length, 450)
assert.equal(frames.count, path.length)
assert.equal(samples.length, path.length)
// 从交付用的快门计划反查真实世界记录，避免将同一整数帧重复曝光。
const plan = JSON.parse(readFileSync(root + '/exposures.json', 'utf8'))
assert.deepEqual(plan, exposures)
const instants = plan.flatMap(({ frame, times, weights }, i) => {
  assert.equal(i, frame)
  assert.equal(times.length, weights.length)
  assert.ok(Math.abs(weights.reduce((sum, w) => sum + w, 0) - 1) < 1e-9)
  return times.map((time) => ({ frame, time }))
})
assert.equal(instants.length, frames.count)
const records = samples.map(({ frame, states, reads, absoluteSample }, i) => {
  assert.equal(frame, i)
  assert.equal(path[i].time, instants[i].time / 30)
  assert.equal(absoluteSample, 1600 * i)
  const state = states[0],
    m = path[i]
  assert.equal(state.step, 4 * i)
  // JSON 归档会将 -0 规范成 0，按三个数值分量比较。
  assert.equal(state.position.length, 3)
  assert.ok(state.position.every((value, axis) => value === keys[i].position[axis]))
  if (i > 0) assert.ok(instants[i].time > instants[i - 1].time)
  if (i > 0 && instants[i].frame === instants[i - 1].frame) {
    assert.notDeepEqual(state.position, samples[i - 1].states[0].position)
    assert.notEqual(frames.frameFileSha256[i], frames.frameFileSha256[i - 1])
  }
  assert.equal(reads[0].key, 'rider')
  const vp = new Matrix4().fromArray(reads[0].view.viewProjection)
  const origin = new Vector3(...state.position)
  const center = new Vector3(m.pan, m.look, 0).add(origin).applyMatrix4(vp)
  assert.ok(Math.hypot(center.x, center.y) < 1e-5)
  const zero = [0, 0, 0]
  const rootPose = rootSampleAt(
    'whale',
    m.time,
    () => ({ position: state.position, velocity: [-24, 0, 0] }),
    [0, 0, 0, 1]
  )
  const bones = joints.map(({ id, parent, position }, k) => ({
    id,
    parent: parent ?? null,
    localPosition: new Vector3(...position)
      .sub(new Vector3(...(joints.find((j) => j.id === parent)?.position ?? zero)))
      .toArray(),
    localRotation: m.rotations[k],
    localVelocity: zero,
    angularVelocity: zero
  }))
  const witnesses = bones.slice(1, 9).flatMap(({ id, parent, localPosition }) => [
    { id: id + '-prev', joint: parent, localPosition, localVelocity: zero },
    { id: id + '-current', joint: id, localPosition: zero, localVelocity: zero }
  ])
  const { endpoints } = solveLocalPose(T, rootPose, zero, bones, witnesses)
  const points = endpoints.map((e) => new Vector3(...e.worldPoint))
  for (let n = 0; n < points.length; n += 2) assert.ok(points[n].distanceTo(points[n + 1]) < 0.0001)
  const tail = points.at(-1)
  const pixel = tail.clone().applyMatrix4(vp)
  return {
    frame,
    filmFrame: instants[i].frame,
    filmSeconds: m.time,
    position: state.position,
    aimError: Math.hypot(center.x, center.y),
    tailHeight: tail.y,
    tailPixel: [540 * (1 + pixel.x), 960 * (1 - pixel.y)]
  }
})
const elevations = records.filter((r) => r.filmSeconds >= 9.5 && r.filmSeconds <= 13).map((r) => r.tailHeight)
const report = {
  runId,
  frames: exposures.length,
  captures: records.length,
  multiSampleFrames: plan.filter((p) => p.times.length > 1).length,
  maxAimError: Math.max(...records.map((r) => r.aimError)),
  tailHeightMetres: [Math.min(...elevations), Math.max(...elevations)]
}
console.log(report)
writeFileSync(root + '/audit.json', JSON.stringify({ report, records }, null, 2))
