import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import {
  GradeError,
  type GradeScope,
  isIdentityLut,
  lutToCube,
  parseLut,
  resolveGradeChain,
  sampleLutTrilinear
} from '../../../packages/engine/compiler/src/color/grade.ts'

const LUTS = join(process.cwd(), 'tests/fixtures/color-pipeline/luts')
const hashes = JSON.parse(readFileSync(join(LUTS, 'luts.json'), 'utf8')) as Record<
  string,
  { sha256: string; dim: number }
>
const load = (name: string) => parseLut(readFileSync(join(LUTS, name + '.json'), 'utf8'), hashes[name]!.sha256)

// LUT 资产的版本/域/范围/哈希校验，三线性采样，作用链层序与「每域最多一次」
test('UT LUT 资产校验与三线性采样', () => {
  const identity = load('identity-2')
  assert.equal(isIdentityLut(identity), true)
  assert.deepEqual(sampleLutTrilinear(identity, [255, 0, 0]), [255, 0, 0])
  assert.deepEqual(sampleLutTrilinear(identity, [0, 255, 0]), [0, 255, 0])

  const swap = load('swap-rg-2')
  assert.equal(isIdentityLut(swap), false)
  assert.deepEqual(sampleLutTrilinear(swap, [255, 0, 0]), [0, 255, 0], 'r/g corners swap')
  assert.deepEqual(sampleLutTrilinear(swap, [0, 0, 255]), [0, 0, 255], 'blue untouched')
  // 中间值走到三线性：dim=2 的 r=128 是两角的中点
  const mid = sampleLutTrilinear(swap, [128, 0, 0])
  assert.ok(Math.abs(mid[1]! - 128) <= 1 && mid[0] === 0, 'midpoint blends to g=' + mid[1])

  const corner = load('red-corner-2')
  assert.deepEqual(sampleLutTrilinear(corner, [255, 0, 0]), [0, 0, 255], 'only the red corner is remapped')
  assert.deepEqual(sampleLutTrilinear(corner, [0, 255, 0]), [0, 255, 0])

  const desat = load('desat-half-8')
  assert.deepEqual(sampleLutTrilinear(desat, [255, 255, 255]), [255, 255, 255], 'white is a fixed point')

  // 哈希/版本/范围/条目数：四种坏资产分别有自己的码
  assert.throws(
    () => parseLut(readFileSync(join(LUTS, 'swap-rg-2.json'), 'utf8'), '0'.repeat(64)),
    /E_GRADE_LUT_DIGEST/
  )
  assert.throws(
    () => parseLut(readFileSync(join(LUTS, 'bad-limited-2.json'), 'utf8'), hashes['identity-2']!.sha256),
    /E_GRADE_LUT_RANGE/
  )
  const wrongVersion = JSON.parse(readFileSync(join(LUTS, 'identity-2.json'), 'utf8')) as Record<string, unknown>
  wrongVersion.lutVersion = 'fglut/0.9.0'
  assert.throws(() => parseLut(JSON.stringify(wrongVersion), hashes['identity-2']!.sha256), /E_GRADE_LUT_VERSION/)
  const shortEntries = JSON.parse(readFileSync(join(LUTS, 'identity-2.json'), 'utf8')) as Record<string, unknown>
  ;(shortEntries.entries as number[]).pop()
  assert.throws(() => parseLut(JSON.stringify(shortEntries), hashes['identity-2']!.sha256), /E_GRADE_LUT_ENTRIES/)
  assert.throws(() => parseLut('not json', '0'.repeat(64)), GradeError)
})

test('UT 作用链：仅场景、全片须声明、每域最多一次、同层不重复', () => {
  const identity = load('identity-2')
  const swap = load('swap-rg-2')
  const desat = load('desat-half-8')

  const sceneOnly = resolveGradeChain([{ lut: swap, scope: { kind: 'scene' }, order: 0 }])
  assert.equal(sceneOnly.scene?.id, swap.id)
  assert.equal(sceneOnly.film, null)

  const filmOk = resolveGradeChain([{ lut: desat, scope: { kind: 'film', includesDisplayReference: true }, order: 0 }])
  assert.equal(filmOk.film?.lut.id, desat.id)
  assert.equal(filmOk.scene, null)

  // 全片不声明会改到 UI → 拒绝
  assert.throws(
    () => resolveGradeChain([{ lut: desat, scope: { kind: 'film', includesDisplayReference: false }, order: 0 }]),
    /E_GRADE_FILM_UNDECLARED/
  )
  // 场景一次 + 全片一次 = 两次触碰 sRGB → 拒绝
  assert.throws(
    () =>
      resolveGradeChain([
        { lut: swap, scope: { kind: 'scene' }, order: 0 },
        { lut: desat, scope: { kind: 'film', includesDisplayReference: true }, order: 1 }
      ]),
    /E_GRADE_DOMAIN_TWICE/
  )
  // 恒等 LUT 不占预算：它本来就不改任何像素
  const identityPlusFilm = resolveGradeChain([
    { lut: identity, scope: { kind: 'scene' }, order: 0 },
    { lut: desat, scope: { kind: 'film', includesDisplayReference: true }, order: 1 }
  ])
  assert.equal(identityPlusFilm.scene, null)
  assert.equal(identityPlusFilm.film?.lut.id, desat.id)
  // 同一作用层两条声明：拒绝（不静默取第一条）
  assert.throws(
    () =>
      resolveGradeChain([
        { lut: swap, scope: { kind: 'scene' }, order: 0 },
        { lut: desat, scope: { kind: 'scene' }, order: 1 }
      ]),
    /E_GRADE_DUPLICATE/
  )
})

test('the same physical layer has one active LUT writer regardless of declaration order', () => {
  const identity = load('identity-2')
  const swap = load('swap-rg-2')
  const desat = load('desat-half-8')
  const scene = { kind: 'scene' } as const
  const film = { kind: 'film', includesDisplayReference: true } as const
  const layer = (id: 'three' | 'dom'): GradeScope => ({
    kind: 'layers',
    layers: [id],
    includesDisplayReference: id === 'dom'
  })
  const inBothOrders = (lut: typeof swap, scope: typeof scene | typeof film) =>
    Array.from([0, 1], (order) =>
      resolveGradeChain([
        { lut, scope, order },
        { lut: identity, scope, order: 1 - order }
      ])
    )
  for (const chain of inBothOrders(swap, scene)) assert.equal(chain.scene, swap)
  for (const chain of inBothOrders(swap, film)) assert.equal(chain.film?.lut, swap)
  for (const order of [0, 1]) {
    for (const [scope, code] of [
      [scene, 'E_GRADE_DUPLICATE'],
      [layer('three'), 'E_GRADE_DOMAIN_TWICE'],
      [film, 'E_GRADE_DOMAIN_TWICE']
    ] as const)
      assert.throws(
        () =>
          resolveGradeChain([
            { lut: swap, scope: scene, order },
            { lut: desat, scope, order: 1 - order }
          ]),
        (error) =>
          error instanceof GradeError &&
          error.code === code &&
          ['three', swap.id, desat.id].every((detail) => error.message.includes(detail))
      )
    const disjoint = resolveGradeChain([
      { lut: swap, scope: scene, order },
      { lut: desat, scope: layer('dom'), order: 1 - order }
    ])
    assert.equal(disjoint.scene, swap)
    assert.deepEqual(disjoint.layers, [{ lut: desat, layers: ['dom'] }])
  }
})

test('UT .cube 导出与资产逐格一致', () => {
  const swap = load('swap-rg-2')
  const cube = lutToCube(swap)
  const lines = cube.trim().split('\n')
  assert.equal(lines[0], 'LUT_3D_SIZE 2')
  assert.equal(lines[1], 'DOMAIN_MIN 0 0 0')
  assert.equal(lines[2], 'DOMAIN_MAX 1 1 1')
  assert.equal(lines.length, 3 + 8, 'dim=2 → 8 grid points')
  // 第 2 个格点（r=1,g=0,b=0）在 swap 下是 (0,1,0)
  assert.equal(lines[4], '0.000000 1.000000 0.000000')
})
