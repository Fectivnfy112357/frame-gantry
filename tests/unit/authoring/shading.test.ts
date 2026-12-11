import test from 'node:test'
import assert from 'node:assert/strict'
import { authoring } from '@framegantry/authoring'
import { square, hueSpanOf } from './helpers.ts'

/** shading/ 的 7 个求解成员（4 个 §7.2 候选 + material/light 三个）。 */

test('UT-AUTHORING-011 cel.ramp：档号阶梯与 curve，levels 越界具名报错', () => {
  const linear = authoring['cel.ramp']({ baseRole: 'skin', levels: 4 })
  assert.equal(linear.levels, 4)
  assert.deepEqual(linear.steps, [0, 0.333333, 0.666667, 1])
  const easeIn = authoring['cel.ramp']({ baseRole: 'skin', levels: 4, curve: 'ease-in' })
  assert.equal(easeIn.steps[1], 0.111111, 'ease-in 的 t² 在第 2 档')
  assert.throws(() => authoring['cel.ramp']({ baseRole: 'nope' as never, levels: 4 }), /E_AUTHORING_RAMP_ROLE/)
  assert.throws(() => authoring['cel.ramp']({ baseRole: 'skin', levels: 1 }), /E_AUTHORING_RAMP_LEVELS/)
  assert.throws(
    () => authoring['cel.ramp']({ baseRole: 'skin', levels: 4, curve: 'bounce' as never }),
    /E_AUTHORING_RAMP_CURVE/
  )
})

test('UT-AUTHORING-012 cel.shade：区域档位、外部色场直通、越界具名报错', () => {
  const ramp = [0, 0.25, 0.5, 0.75, 1]
  const top = authoring['cel.shade']({
    ramp,
    regions: [{ poly: square(0, 0, 10, 10), light: { dir: [0, -1], intensity: 1, ambient: 0.2 }, step: 1 }]
  })
  assert.equal(top.regions[0]?.cells.length, 100, '10×10 格')
  // 方框左右上下对称，整块均值对「光从上还是从下」不敏感；判据要落在**受光面 vs 背光面**上
  const meanOf = (cells: Array<{ y: number; level: number }>, pick: (y: number) => boolean): number => {
    const part = cells.filter((c) => pick(c.y))
    return part.reduce((sum, c) => sum + c.level, 0) / part.length
  }
  const cells = (top.regions[0]?.cells ?? []) as Array<{ y: number; level: number }>
  assert.ok(meanOf(cells, (y) => y < 2) > meanOf(cells, (y) => y > 8) + 0.2, '光从上照：上缘明显比下缘亮')
  assert.ok((top.regions[0]?.distinct as number) > 1, '同一区域内有档位变化')

  const field = { cols: 2, rows: 2, colors: ['#000000', '#111111', '#222222', '#333333'] }
  const passed = authoring['cel.shade']({ ramp, regions: [], field })
  assert.deepEqual(passed.field?.colors, field.colors, '外部色场不改色、不重量化')
  assert.deepEqual(passed.regions, [])

  assert.throws(
    () => authoring['cel.shade']({ ramp, regions: [], field: { cols: 2, rows: 2, colors: ['#000000'] } }),
    /E_AUTHORING_SHADE_FIELD/
  )
  assert.throws(
    () => authoring['cel.shade']({ ramp: [0], regions: [{ poly: square(0, 0, 1, 1) }] }),
    /E_AUTHORING_SHADE_RAMP/
  )
  assert.throws(() => authoring['cel.shade']({ ramp, regions: [{}] }), /E_AUTHORING_SHADE_REGION/)
  assert.throws(
    () => authoring['cel.shade']({ ramp, regions: [{ samples: [{ x: 0, y: 0, normal: [0, -1] }], step: 0 }] }),
    /E_AUTHORING_SHADE_REGION|E_AUTHORING_SHADE_STEP/
  )
})

test('UT-AUTHORING-013 palette.ramp：色带展开、samples 插值、按区域分色相、必须声明 derivesFrom', () => {
  const three = authoring['palette.ramp']({ from: '#000000', to: '#ffffff', steps: 3, derivesFrom: 'theme.color.base' })
  assert.deepEqual(three.levels, ['#000000', '#808080', '#ffffff'])
  const dense = authoring['palette.ramp']({
    from: '#000000',
    to: '#ffffff',
    steps: 3,
    samples: 101,
    derivesFrom: 'theme.color.base'
  })
  assert.equal(dense.levels.length, 101)
  assert.ok(new Set(dense.levels).size > 3, '插值后颜色多于档数')
  assert.equal(dense.levels[Math.round(0.5 * 100)], '#808080', '整数档仍落在声明色标上')

  const warm = square(0, 0, 10, 10)
  const cool = square(0, 10, 10, 10)
  const regionBands = authoring['palette.ramp']({
    from: '#7c2d12',
    to: '#f59e0b',
    steps: 5,
    derivesFrom: 'theme.color.warm',
    bands: [
      {
        axis: 'region',
        region: warm,
        stops: [
          { at: 0, color: '#7c2d12' },
          { at: 1, color: '#f59e0b' }
        ]
      },
      {
        axis: 'region',
        region: cool,
        stops: [
          { at: 0, color: '#1e3a8a' },
          { at: 1, color: '#38bdf8' }
        ]
      }
    ]
  })
  assert.equal(regionBands.bands.length, 2)
  const mids = regionBands.bands.map((b) => b.colors[Math.floor(b.colors.length / 2)] as string)
  assert.ok(hueSpanOf(mids) >= 25, '区域间色相跨度 ≥ 25°：' + hueSpanOf(mids).toFixed(1))

  assert.throws(
    () => authoring['palette.ramp']({ from: '#000000', to: '#ffffff', steps: 3 } as never),
    /E_AUTHORING_PALETTE_DERIVE/
  )
  assert.throws(
    () => authoring['palette.ramp']({ from: '#000000', to: '#ffffff', steps: 1, derivesFrom: 'x' }),
    /E_AUTHORING_PALETTE_STEPS/
  )
  assert.throws(
    () =>
      authoring['palette.ramp']({
        from: '#000000',
        to: '#ffffff',
        steps: 3,
        derivesFrom: 'x',
        bands: [{ axis: 'region', stops: [{ at: 0, color: '#000000' }] }]
      }),
    /E_AUTHORING_PALETTE_REGION/
  )
  assert.throws(
    () => authoring['palette.ramp']({ from: '#zzzzzz', to: '#ffffff', steps: 3, derivesFrom: 'x' }),
    /E_AUTHORING_COLOR_HEX/
  )
})

test('UT-AUTHORING-014 palette.lock：越界计数与最近色', () => {
  const r = authoring['palette.lock']({
    palette: ['#000000', '#ffffff'],
    maxOutOfPalette: 1,
    colors: ['#000000', '#ffffff', '#808080']
  })
  assert.equal(r.outOfPalette, 1)
  assert.equal(r.ok, true)
  assert.deepEqual(r.nearest.slice(0, 2), ['#000000', '#ffffff'])
  assert.ok(['#000000', '#ffffff'].includes(r.nearest[2] as string))
  const strict = authoring['palette.lock']({ palette: ['#000000'], maxOutOfPalette: 0, colors: ['#ffffff'] })
  assert.equal(strict.ok, false)
  assert.throws(
    () => authoring['palette.lock']({ palette: [], maxOutOfPalette: 0, colors: [] }),
    /E_AUTHORING_PALETTE_EMPTY/
  )
  assert.throws(
    () => authoring['palette.lock']({ palette: ['#000000'], maxOutOfPalette: -1, colors: [] }),
    /E_AUTHORING_PALETTE_LIMIT/
  )
})

test('UT-AUTHORING-015 material.grade：闭集档位与 unlit 归一', () => {
  const unlit = authoring['material.grade']({ grade: 'unlit', base: 'paper', roughness: 0.2 })
  assert.deepEqual(unlit.params, { base: 'paper', roughness: 1, metalness: 0 })
  const basic = authoring['material.grade']({ grade: 'pbr-basic', base: 'paper', roughness: 0.2 })
  assert.equal(basic.params.roughness, 0.2)
  assert.throws(() => authoring['material.grade']({ grade: 'toon' as never, base: 'x' }), /E_AUTHORING_MATERIAL_GRADE/)
  assert.throws(() => authoring['material.grade']({ grade: 'flat', base: '' }), /E_AUTHORING_MATERIAL_BASE/)
  assert.throws(
    () => authoring['material.grade']({ grade: 'flat', base: 'x', roughness: 2 }),
    /E_AUTHORING_MATERIAL_RANGE/
  )
})

test('UT-AUTHORING-016 material.surface：同 seed 同样本、amount 0 归零', () => {
  const a = authoring['material.surface']({ noise: 'fbm', scale: 1, amount: 0.5, seed: 3 })
  const b = authoring['material.surface']({ noise: 'fbm', scale: 1, amount: 0.5, seed: 3 })
  assert.deepEqual(a.samples, b.samples)
  assert.equal(a.samples.length, 16)
  assert.ok(a.samples.every((v) => Math.abs(v) <= 0.5))
  const zero = authoring['material.surface']({ noise: 'value', scale: 1, amount: 0, seed: 3 })
  assert.ok(zero.samples.every((v) => v === 0))
  assert.throws(
    () => authoring['material.surface']({ noise: 'perlin' as never, scale: 1, amount: 0.5, seed: 1 }),
    /E_AUTHORING_SURFACE_NOISE/
  )
  assert.throws(
    () => authoring['material.surface']({ noise: 'value', scale: 0, amount: 0.5, seed: 1 }),
    /E_AUTHORING_SURFACE_SCALE/
  )
})

test('UT-AUTHORING-017 light.rig：骨架预设与覆盖', () => {
  const three = authoring['light.rig']({ kind: 'three-point' })
  assert.equal(three.lights.length, 3)
  assert.deepEqual(
    three.lights.map((l) => l.kind),
    ['key', 'fill', 'rim']
  )
  const overridden = authoring['light.rig']({ kind: 'daylight', key: { dir: [0, -2, 0], role: 'sun', intensity: 2 } })
  const key = overridden.lights.find((l) => l.kind === 'key')
  assert.deepEqual(key?.dir, [0, -1, 0], '方向被归一')
  assert.equal(key?.role, 'sun')
  assert.equal(key?.intensity, 2)
  assert.throws(() => authoring['light.rig']({ kind: 'studio' as never }), /E_AUTHORING_LIGHT_KIND/)
  assert.throws(
    () => authoring['light.rig']({ kind: 'rim', key: { dir: [0, 0, 0], role: 'k', intensity: 1 } }),
    /E_AUTHORING_LIGHT_DIR/
  )
})
