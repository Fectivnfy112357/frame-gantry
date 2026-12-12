import assert from 'node:assert/strict'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { PNG } from 'pngjs'
import { illustration, renderCel } from '../../../../packages/engine/authoring/src/figure/illustration.ts'
import { compositeMaterials } from '../../../../packages/engine/raster/src/material.ts'
import { dist, rig, shoeProfile } from '../../../../packages/engine/authoring/src/figure/study-rig.ts'
import { people, settings, studies } from './studies.mjs'

const base = 'out/cel/field/'
mkdirSync(base, { recursive: true })
const read = (key, file) => readFileSync('out/cel/field-' + key + '/' + file)
const chrome = (key) => PNG.sync.read(read(key, 'chrome.png'))
const list = [...Object.keys(studies), 'sing']
for (const key of list) {
  const check = JSON.parse(read(key, 'receipt.json'))
  assert.equal(check.delta, 0)
  assert.ok(check.cli === 0 || check.cli === 12)
  const source = read(key, 'components/hud/local-badge/src/index.ts').toString()
  assert.match(source, /authoring\.solve\.illustrate/)
  assert.doesNotMatch(source, /data:image|<svg|putImageData|getContext|contour|\.png|\.svg|curveTo/i)
}
assert.deepEqual(chrome('sing').data, PNG.sync.read(readFileSync('out/cel/sing/chrome.png')).data)
const measure = (a, b) => {
  const x = chrome(a),
    y = chrome(b)
  let n = 0
  for (let i = 0; i < x.data.length; i += 4) if (x.data.readUInt32LE(i) !== y.data.readUInt32LE(i)) n++
  assert.ok(n > 0)
  return n
}
const controls = {}
for (const [a, b, k] of [
  ['amber-dash', 'change', 'clothes'],
  ['jade-balance', 'clean', 'finish'],
  ['dusk-stroll', 'step', 'energy'],
  ['jade-balance', 'fold', 'energy'],
  ['amber-dash', 'slow', 'energy']
]) {
  assert.deepEqual({ ...studies[a], [k]: studies[b][k] }, studies[b])
  const first = JSON.parse(read(a, 'rig.json')),
    next = JSON.parse(read(b, 'rig.json'))
  if (k !== 'energy') assert.deepEqual(first.joints, next.joints)
  if (k === 'finish') assert.deepEqual(first.bounds, next.bounds)
  controls[b] = { a, k, changedPixels: measure(a, b) }
}
function sheet(name, images, cols, step) {
  const w = images[0].width / step,
    h = images[0].height / step
  const out = new PNG({ width: (w + 8) * cols - 8, height: (h + 8) * Math.ceil(images.length / cols) - 8 })
  out.data.fill(255)
  images.forEach((im, j) => {
    assert.equal(im.width, w * step)
    assert.equal(im.height, h * step)
    const left = (j % cols) * (w + 8),
      top = Math.floor(j / cols) * (h + 8)
    for (let y = 0; y < h; y++)
      for (let x = 0; x < w; x++)
        for (let c = 0; c < 3; c++) {
          let v = 0
          for (let r = 0; r < step; r++)
            for (let s = 0; s < step; s++) v += im.data[((y * step + r) * im.width + x * step + s) * 4 + c]
          out.data[((top + y) * out.width + left + x) * 4 + c] = Math.round(v / step ** 2)
        }
  })
  writeFileSync(base + name + '.png', PNG.sync.write(out))
}
const ordered = Object.keys(people).flatMap((p) => Object.keys(settings).map((s) => p + '-' + s))
sheet('cast', ordered.map(chrome), 3, 2)
sheet('triptych', ['amber-dash', 'jade-balance', 'dusk-stroll'].map(chrome), 3, 1)
sheet('gestures', ['slow', 'fold', 'step', 'amber-dash', 'jade-balance', 'dusk-stroll'].map(chrome), 3, 2)
sheet('finish', ['clean', 'jade-balance'].map(chrome), 2, 1)
sheet('wardrobe', ['amber-dash', 'change', 'jade-stroll', 'old', 'dusk-balance', 'cross'].map(chrome), 2, 2)
const full = []
let maxLengthError = 0,
  maxGroundDifference = 0,
  checks = 0
for (const name of ordered) {
  const baseline = studies[name]
  for (const clothes of ['track', 'silk', 'coat']) {
    const d = { ...baseline, clothes, width: 308, height: 310 }
    const scene = illustration(d)
    assert.deepEqual(scene.joints, rig({ ...baseline, width: d.width, height: d.height }))
    assert.ok(scene.bounds.left > -154 && scene.bounds.right < 154 && scene.bounds.top > 0 && scene.bounds.bottom < 310)
    const data = renderCel(scene, { compositeMaterials })
    full.push({ width: d.width, height: d.height, data })
    for (const energy of [0, 0.25, 0.5, 0.75, 1]) {
      const r = rig({ ...d, energy })
      for (const [chain, a, b] of [
        [r.nearLeg, r.thigh, r.shin],
        [r.farLeg, r.thigh, r.shin],
        [r.nearArm, r.arm, r.fore],
        [r.farArm, r.arm, r.fore]
      ]) {
        maxLengthError = Math.max(
          maxLengthError,
          Math.abs(dist(chain[0], chain[1]) - a),
          Math.abs(dist(chain[1], chain[2]) - b)
        )
      }
      if (d.pose === 'stroll') {
        const delta = r.nearLeg[2][1] + shoeProfile(d, true).drop - (r.farLeg[2][1] + shoeProfile(d, false).drop)
        maxGroundDifference = Math.max(maxGroundDifference, Math.abs(delta))
        assert.ok(dist(r.grip, r.nearArm[2]) < 5)
      }
      checks++
    }
  }
}
assert.ok(maxLengthError < 1e-8 && maxGroundDifference < 1e-8)
sheet('cross', full, 3, 1)
const stats = {
  chrome: list.length,
  combinations: full.length,
  legacyPixelsUnchanged: true,
  checks,
  maxLengthError,
  maxGroundDifference,
  controls
}
writeFileSync(base + 'checks.json', JSON.stringify(stats, null, 2))
console.log(stats)
