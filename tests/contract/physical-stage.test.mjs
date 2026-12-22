import assert from 'node:assert/strict'
import { readFileSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import test from 'node:test'
import { PNG } from 'pngjs'
import { studio } from '../fixtures/world-views/optical.mjs'
import { capture } from '../fixtures/world-views/project.mjs'

const frame = (r) => PNG.sync.read(readFileSync(r.evidence.image.path))
const pixel = (image, x, y, c = 0) => image.data[4 * (image.width * y + x) + c]
function strip(image, lo = 123, hi = 197, y = 90) {
  return Array.from({ length: hi - lo }, (_, i) => pixel(image, i + lo, y))
}
function contrast(image) {
  const row = strip(image)
  return row.reduce((s, v, i) => s + Math.abs(v - row[i - 1] || 0), 0)
}
async function take(t, options, end = 2) {
  const run = await capture(studio(options), 0, end)
  const { samples } = run.read()
  const trace = readFileSync(join(dirname(samples[0].evidence.file.path), 'trace.log'), 'utf8')
  assert.doesNotMatch(trace, /Shader Error|INVALID_(ENUM|OPERATION)|GL_INVALID/)
  t.diagnostic(run.outDir)
  const lamps = trace
    .split('\n')
    .filter((l) => l.includes('__renderSdk:lamps '))
    .map((l) => JSON.parse(l.split('__renderSdk:lamps ')[1]))
  return { samples, trace, lamps, frames: samples.map(frame) }
}
test('斜窗的原模型仍是 Standard 并报告历史告警，显式物理槽、主题和屏幕磨砂各自读取真实后景', async (t) => {
  const pane = (style, options = {}) => take(t, { style, kind: 'studio', shape: 'plane', tilt: 25, ...options })
  const legacy = await pane('legacy')
  const physical = await pane('modelGlass')
  const theme = await pane('theme')
  const diffuse = await pane('screen', { diffusion: 0.8 })
  const clear = await pane('screen', { diffusion: 0 })
  assert.match(legacy.trace, /'transmission' is not a property of THREE.MeshStandardMaterial/)
  assert.doesNotMatch(theme.trace, /is not a property/)
  for (const [i, image] of legacy.frames.entries()) {
    assert.ok(contrast(image) < contrast(physical.frames[i]))
    assert.ok(contrast(image) < contrast(theme.frames[i]))
    assert.ok(contrast(diffuse.frames[i]) < contrast(clear.frames[i]))
    for (const y of [40, 90, 135])
      assert.deepEqual(strip(clear.frames[i], 0, 96, y), strip(diffuse.frames[i], 0, 96, y))
  }
  assert.notDeepEqual(strip(physical.frames[0]), strip(physical.frames[2]))
  assert.notDeepEqual(strip(theme.frames[0]), strip(physical.frames[0]))
  assert.match(diffuse.trace, /"radius":8/)
  assert.match(diffuse.trace, /"coverage":[1-9]/)
})

test('隐藏祖先、被遮玻璃、无后景、错阴影投射和混合介质不能冒充可见参与', async () => {
  for (const [kind, code, reason] of [
    ['studio', 'const hidden=new T.Group();hidden.visible=false;scene.add(hidden);hidden.add(mesh)', /hidden/],
    ['studio', 'mesh.position.z=-2', /no visible screen coverage/],
    ['studio', 'el.wall.visible=false', /no visible screen coverage/],
    ['shaft', 'mesh.castShadow=false', /missing caster/],
    ['shaft', 'mesh.layers.set(2)', /invisible target/]
  ]) {
    const input = studio({ kind, shape: 'plane', style: kind === 'shaft' ? 'plain' : 'screen' })
    const source = join(input.root, 'components/shots/optical/src/index.ts')
    const initial = readFileSync(source, 'utf8')
    const split = initial.lastIndexOf('},\n  drawAt')
    assert.ok(split > 0)
    writeFileSync(source, initial.slice(0, split) + code + '\n' + initial.slice(split))
    await assert.rejects(capture(input, 0, 0), reason)
  }
  await assert.rejects(capture(studio({ kind: 'shaft', style: 'glass' }), 0, 0), /incompatible glass/)
})

test('实际三点灯单改补光比保留主灯，矩形反射卡没有直射重复，曲面高光随光轴移动', async (t) => {
  const left = await take(t, { kind: 'studio', fill: 0.1 })
  const right = await take(t, { kind: 'studio', fill: 1 })
  const byName = (r, name) => r.lamps[0].lights.find((l) => l.name === 'main/' + name)
  assert.deepEqual(byName(left, 'key'), byName(right, 'key'))
  assert.deepEqual(byName(left, 'rim'), byName(right, 'rim'))
  assert.deepEqual(byName(left, 'key').position, [3, 1.5, 3])
  assert.ok(Math.abs(byName(left, 'fill').gain * 10 - byName(right, 'fill').gain) < 1e-10)
  assert.notDeepEqual(left.frames[0].data, right.frames[0].data)
  const roll = await take(t, { kind: 'sweep', cardWidth: 1, gain: 6 }, 23)
  const centers = []
  for (const [frame, im] of roll.frames.entries()) {
    const lamp = roll.lamps.find((l) => l.frame === frame)
    assert.equal(lamp.lights.length, 0)
    const expected = 4 * Math.sin(((frame / 24 - 0.5) * 70 * Math.PI) / 180)
    assert.ok(Math.abs(lamp.cards[0].center[0] - expected) < 1e-9)
    const band = strip(im, 108, 212)
    const light = band.reduce((a, v) => a + v, 0)
    assert.ok(light > 0)
    centers.push(band.reduce((s, v, i) => s + v * (i + 108.5), 0) / light)
  }
  assert.ok(centers[0] < centers[12] && centers[12] < centers[23])
  assert.ok(Math.abs(centers[12] - 160) < 1)
})

test('同一阴影光源的体积路径接受实深度，密度归零恢复原底图，边界外不增亮且预算不足时拒绝', async (t) => {
  const source = { style: 'plain', kind: 'shaft', shape: 'sphere' }
  const normal = await take(t, { ...source, density: 0 })
  const fog = await take(t, { ...source, density: 0.2 })
  const twice = await take(t, { ...source, density: 0.2, steps: 32 })
  const [image] = fog.frames
  const [zero] = normal.frames
  assert.ok(pixel(image, 65, 90) > pixel(zero, 65, 90))
  for (let y = 0; y < image.height; y++) {
    assert.deepEqual(strip(image, 0, 8, y), strip(zero, 0, 8, y))
    assert.deepEqual(strip(image, 312, 320, y), strip(zero, 312, 320, y))
  }
  // 右侧无阻挡，均匀段中点采样加倍时解析透射率相同。
  assert.equal(pixel(image, 245, 90), pixel(twice.frames[0], 245, 90))
  // 屏外挡板的中心在 z=1.8，沿 (1,.5,1) 从世界 (1.575,0,0) 朝光源看正好命中。
  const blocked = await take(t, { ...source, density: 0.2, shadow: 'yes' }, 23)
  const ray = blocked.frames.map((im) => pixel(im, 245, 90))
  assert.ok(ray[0] < ray[23], JSON.stringify(ray))
  assert.equal(ray[23], pixel(image, 245, 90))
  assert.equal(pixel(blocked.frames[0], 60, 90), pixel(image, 60, 90))
  const unobstructed = await take(t, { ...source, density: 0, shadow: 'yes' }, 0)
  assert.equal(pixel(unobstructed.frames[0], 245, 90), pixel(zero, 245, 90))
  const input = studio(source)
  input.shotEffects.limits.residentBytes = 8
  await assert.rejects(capture(input, 0, 0), /E_OPTICAL_MEDIUM|E_SHOT_CAPACITY|budget/)
})
