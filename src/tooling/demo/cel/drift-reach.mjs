import { readFileSync, writeFileSync } from 'node:fs'
import assert from 'node:assert/strict'
import { portrait } from '../../../../packages/engine/authoring/src/figure/portrait.ts'
import { portraits } from './drift.mjs'
const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])
let error = 0,
  step = 0,
  prev
const base = { ...portraits.drift, width: 392, height: 234 }
for (let i = 0; i <= 100; i++) {
  const {
    joints: { arms }
  } = portrait({ ...base, reach: i / 100 })
  for (const [j, { shoulder, elbow, wrist }] of arms.entries()) {
    error = Math.max(error, Math.abs(length(shoulder, elbow) - 34), Math.abs(length(elbow, wrist) - 33))
    if (prev) step = Math.max(step, length(elbow, prev[j].elbow))
  }
  prev = arms
}
assert.ok(error < 1e-8)
const unchanged = ['native', 'sparse', 'intricate', 'limit', 'reach', 'quiet', 'surface', 'large', 'max']
for (const k of [...unchanged, 'folded']) {
  const base = 'out/cel/tide-' + k + '/'
  const { joints, layers } = portrait(JSON.parse(readFileSync(base + 'design.json')))
  assert.deepEqual({ joints, layers: layers.length }, JSON.parse(readFileSync(base + 'rig.json')))
}
const result = { steps: 101, maxError: error, maxElbowStep: step, unchanged }
writeFileSync('out/cel/tide/reach.json', JSON.stringify(result, null, 2))
console.log(result)
