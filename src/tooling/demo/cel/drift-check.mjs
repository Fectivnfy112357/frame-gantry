import { readFileSync, writeFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import assert from 'node:assert/strict'
import { compositeMaterials } from '../../../../packages/engine/raster/src/material.ts'
import { portrait, tiles, submerge } from '../../../../packages/engine/authoring/src/figure/portrait.ts'
import { portraits } from './drift.mjs'
const out = 'out/cel/tide/'
const base = (k) => 'out/cel/tide-' + k + '/'
const read = (k, f) => JSON.parse(readFileSync(base(k) + f + '.json'))
const image = (k) => PNG.sync.read(readFileSync(base(k) + 'chrome.png'))
const primary = image('native')
const report = {}
const compare = (a, b) => {
  assert.equal(a.length, b.length)
  let diff = 0
  for (let i = 0; i < a.length; i += 4)
    if (a[i] !== b[i] || a[i + 1] !== b[i + 1] || a[i + 2] !== b[i + 2] || a[i + 3] !== b[i + 3]) diff++
  return diff
}
const joint = read('native', 'rig').joints
for (const k of ['sparse', 'native', 'intricate', 'limit', 'reach', 'quiet', 'surface', 'large', 'max', 'legacy']) {
  const receipt = read(k, 'receipt')
  assert.ok([0, 12].includes(receipt.cli))
  assert.equal(receipt.delta, 0)
  const client = readFileSync(base(k) + 'components/hud/local-badge/src/index.ts', 'utf8')
  assert.match(client, /authoring\.solve\.illustrate\(el, raster, design\)/)
  assert.doesNotMatch(client, /contour|canvas|getContext|ImageData|<svg|\.png|data:image|curveTo/i)
  const verdicts = read(k, 'browser/verdicts')
  report[k] = {
    ...receipt,
    checks: verdicts.length,
    nonPass: verdicts.filter((v) => v.status !== 'pass').map((v) => v.ruleId)
  }
  if (k === 'legacy') {
    assert.equal(compare(image(k).data, PNG.sync.read(readFileSync('out/cel/field-jade-balance/chrome.png')).data), 0)
    continue
  }
  Object.assign(report[k], read(k, 'timing'))
  const pose = read(k, 'rig').joints
  if (k !== 'quiet' && k !== 'reach') assert.deepEqual(pose, joint)
  for (const { shoulder, elbow, wrist } of pose.arms) {
    const length = (a, b) => Math.hypot(b[0] - a[0], b[1] - a[1])
    assert.ok(Math.abs(length(shoulder, elbow) - 34) < 1e-8 && Math.abs(length(wrist, elbow) - 33) < 1e-8)
  }
  if (k === 'reach') {
    assert.deepEqual({ ...read(k, 'design'), reach: portraits.drift.reach }, read('native', 'design'))
    assert.notDeepEqual(pose.arms, joint.arms)
  }
}
const sheet = (name, keys) => {
  const strip = new PNG({ width: 392 * keys.length + (keys.length - 1) * 8, height: 234 })
  strip.data.fill(255)
  keys.forEach((k, i) => PNG.bitblt(image(k), strip, 0, 0, 392, 234, i * 400, 0))
  writeFileSync(out + name + '.png', PNG.sync.write(strip))
}
sheet('density', ['sparse', 'native', 'intricate', 'limit'])
sheet('variation', ['native', 'reach', 'quiet'])
sheet('water', ['surface', 'native'])
// 同样的透明输入，仅改变合成区域。对完整栅格和非整除的小块分别对照。
const s = portrait(read('native', 'design'))
const bench = (fn) => {
  const start = performance.now(),
    data = fn()
  return { data, ms: performance.now() - start }
}
const direct = bench(() => compositeMaterials(s).data)
const grid = bench(() => tiles(s, compositeMaterials))
const odd = bench(() => tiles(s, compositeMaterials, 47))
report.grid = {
  wholeMs: direct.ms,
  tilesMs: grid.ms,
  anotherGridMs: odd.ms,
  delta: compare(direct.data, grid.data),
  oddDelta: compare(direct.data, odd.data),
  nativeDelta: compare(submerge(s, grid.data), primary.data)
}
const big = portrait(read('large', 'design'))
assert.throws(
  () => compositeMaterials(big),
  (e) => {
    report.wholeLarge = e.message
    return e.code === 'E_RASTER_MEMORY'
  }
)
writeFileSync(out + 'checks.json', JSON.stringify(report, null, 2))
console.log(report.grid, report.wholeLarge)
assert.equal(report.grid.nativeDelta, 0)
assert.equal(report.grid.delta, 0)
assert.equal(report.grid.oddDelta, 0)
