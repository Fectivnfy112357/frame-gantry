import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { PNG } from 'pngjs'
import { illustration, renderCel } from '../../../../packages/engine/authoring/src/figure/illustration.ts'
import { compositeMaterials } from '../../../../packages/engine/raster/src/material.ts'
import { design } from './design.mjs'
const spec = { ...design, width: 171, height: 241 }
const scene = illustration(spec)
const tiled = renderCel(scene, { compositeMaterials })
const whole = compositeMaterials(scene)
assert.deepEqual(whole.data, tiled, 'strip seams or shifted material')
assert.throws(() => illustration({ ...spec, tilt: 19 }), /E_AUTHORING_FIGURE_RANGE/)
const load = (label, name) => readFileSync('out/cel/' + label + '/' + name)
const read = (label, name) => JSON.parse(load(label, name + '.json'))
const original = read('sing', 'design')
const rest = read('rest', 'design')
assert.deepEqual(rest, { ...original, gesture: 'rest' })
const decode = (label) => PNG.sync.read(load(label, 'chrome.png'))
const base = decode('sing')
const changed = decode('rest')
let changedPixels = 0
let outside = 0
for (let y = 0; y < base.height; y++)
  for (let x = 0; x < base.width; x++) {
    const i = (y * base.width + x) * 4
    if (base.data.readUInt32LE(i) === changed.data.readUInt32LE(i)) continue
    changedPixels++
    if (y < 55 * 4 || y > 177 * 4 || x > 95 * 4) outside++
  }
assert.ok(changedPixels > 0)
assert.equal(outside, 0)
const a = read('sing', 'rig').joints,
  b = read('rest', 'rig').joints
assert.notDeepEqual(a.wrist, b.wrist)
assert.notDeepEqual(a.elbow, b.elbow)
for (const k of Object.keys(a)) if (k !== 'wrist' && k !== 'elbow') assert.deepEqual(a[k], b[k])
const changes = {}
for (const [key, value] of Object.entries({
  tilt: 8,
  waist: 0.81,
  flare: 1.2,
  locks: 0.75,
  sleeves: 0.82,
  wind: -0.8,
  stance: -0.5,
  sway: -0.5,
  eyes: 'open',
  hair: 'bob',
  sleeveCut: 'fitted',
  gesture: 'rest'
})) {
  const next = renderCel(illustration({ ...spec, [key]: value }), { compositeMaterials })
  let n = 0
  for (let i = 0; i < next.length; i += 4)
    if (next[i] !== tiled[i] || next[i + 1] !== tiled[i + 1] || next[i + 2] !== tiled[i + 2]) n++
  assert.ok(n > 0, key)
  changes[key] = { value, changedPixels: n }
}
console.log(
  JSON.stringify(
    { wholeFrameMatchesStrips: true, gestureChrome: { changedPixels, outside }, singleParameterNode: changes },
    null,
    2
  )
)
