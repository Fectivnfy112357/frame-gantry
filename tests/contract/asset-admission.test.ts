import assert from 'node:assert/strict'
import { mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { sha256Hex } from '../../packages/engine/schema/src/digest.ts'
import { collectVariantSelections } from '@framegantry/schema'
import { planAssets } from '../../packages/engine/compiler/src/assets.ts'
import type { RenderPlan } from '../../packages/engine/schema/src/index.ts'

/**
 * 素材一等输入的**最小范围**（真文件、真哈希）。
 * U-A 未到，所以这里只证 kind/哈希/缺失/锁定/拒绝脚本与未就绪口径，
 * 不证明首版真实素材范围，也不把「表里有这一行」当运行证据。
 */
const root = join(process.env.COLOR_TEST_OUTPUT ?? join(process.cwd(), 'out/color-pipeline'), 'assets')

function planOf(assets: RenderPlan['assets']): RenderPlan {
  return { assets } as unknown as RenderPlan
}
function entry(path: string, body: Buffer, kind: RenderPlan['assets'][number]['kind'], bytes = body.length) {
  return {
    componentId: 'shot.assets',
    logicalPath: path,
    kind,
    required: true,
    sha256: sha256Hex(body),
    bytes
  }
}
function makeDir(name: string, files: Record<string, Buffer>): string {
  const dir = join(root, name)
  rmSync(dir, { recursive: true, force: true })
  for (const [rel, body] of Object.entries(files)) {
    const abs = join(dir, rel)
    mkdirSync(join(abs, '..'), { recursive: true })
    writeFileSync(abs, body)
  }
  return dir
}

test('CT 素材：哈希/缺失/字节数锁定，脚本与扩展名越界在规划期拒绝', () => {
  const glb = Buffer.from([0x67, 0x6c, 0x54, 0x46, 1, 2, 3, 4])
  const scene = Buffer.from('{"id":"scene","nodes":[]}')
  const png = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10, 0, 0, 0, 0])
  const dir = makeDir('happy', {
    'assets/a.glb': glb,
    'assets/scene.json': scene,
    'assets/tex.png': png
  })
  const planned = planAssets(
    planOf([
      entry('assets/a.glb', glb, 'model'),
      entry('assets/scene.json', scene, 'scene'),
      entry('assets/tex.png', png, 'texture')
    ]),
    { 'shot.assets': dir }
  )
  assert.equal(planned.length, 3)
  assert.equal(planned[0]!.url, './assets/shot.assets/assets/a.glb')

  // kind: other 是 schema 的合法枚举：只走通用判据，不因「未分类」被硬拒（G5 的合法基线正是它）
  const blob = Buffer.from([1, 2, 3, 4, 5])
  const dirOther = makeDir('other', { 'assets/blob.bin': blob })
  const plannedOther = planAssets(planOf([entry('assets/blob.bin', blob, 'other')]), { 'shot.assets': dirOther })
  assert.equal(plannedOther.length, 1, 'an unclassified asset still plans under the generic checks')
  // 可执行文本不以扩展名为准：.js 也要扫（第二轮复核的实测反例）
  const cleanJs = Buffer.from('export const x = 1\n')
  const dirJs = makeDir('other-js', { 'assets/mod.js': cleanJs })
  assert.equal(
    planAssets(planOf([entry('assets/mod.js', cleanJs, 'other')]), { 'shot.assets': dirJs }).length,
    1,
    'a clean .js is still just data on disk'
  )
  const evilJs = Buffer.from('location="javascript:alert(1)"; <script>x</script>')
  const dirEvilJs = makeDir('other-evil-js', { 'assets/evil.js': evilJs })
  assert.throws(
    () => planAssets(planOf([entry('assets/evil.js', evilJs, 'other')]), { 'shot.assets': dirEvilJs }),
    /E_ASSET_UNSUPPORTED/
  )
  const scriptedOther = Buffer.from('{"note":"javascript:alert(1)"}')
  const dirOtherBad = makeDir('other-script', { 'assets/x.json': scriptedOther })
  assert.throws(
    () => planAssets(planOf([entry('assets/x.json', scriptedOther, 'other')]), { 'shot.assets': dirOtherBad }),
    /E_ASSET_UNSUPPORTED/
  )

  // 缺文件 / 哈希不符 / 字节不符：三种都在渲染前拒绝
  assert.throws(
    () => planAssets(planOf([entry('assets/missing.glb', glb, 'model')]), { 'shot.assets': dir }),
    /E_ASSET_MISSING/
  )
  assert.throws(
    () =>
      planAssets(planOf([{ ...entry('assets/a.glb', glb, 'model'), sha256: '0'.repeat(64) }]), { 'shot.assets': dir }),
    /E_ASSET_DIGEST/
  )
  assert.throws(
    () => planAssets(planOf([entry('assets/a.glb', glb, 'model', 999)]), { 'shot.assets': dir }),
    /E_ASSET_BYTES/
  )

  // 带脚本的「数据资产」：规划期拒绝（不是等到浏览器执行）
  const scripted = Buffer.from('{"note":"<script>alert(1)</script>"}')
  const dir2 = makeDir('scripted', { 'assets/s.json': scripted })
  assert.throws(
    () => planAssets(planOf([entry('assets/s.json', scripted, 'scene')]), { 'shot.assets': dir2 }),
    /E_ASSET_UNSUPPORTED/
  )

  // kind 与扩展名不自洽：拒绝
  const dir3 = makeDir('wrong-ext', { 'assets/pic.svg': Buffer.from('<svg/>') })
  assert.throws(
    () => planAssets(planOf([entry('assets/pic.svg', Buffer.from('<svg/>'), 'texture')]), { 'shot.assets': dir3 }),
    /E_ASSET_UNSUPPORTED/
  )

  // 字体：免许可口径（用户已定）——合法字体字节按数据加载，不因许可/声明拒绝；
  // 扩展名越界与可执行内容仍然拒（安全边界不随免许可放宽）。
  const ttf = Buffer.from([0, 1, 0, 0, 0, 0])
  const dir4 = makeDir('font', { 'assets/a.ttf': ttf })
  assert.doesNotThrow(() => planAssets(planOf([entry('assets/a.ttf', ttf, 'font')]), { 'shot.assets': dir4 }))
  const scriptedTtf = Buffer.from('<script>x</script>')
  const dir4b = makeDir('font-script', { 'assets/a.ttf': scriptedTtf })
  assert.throws(
    () => planAssets(planOf([entry('assets/a.ttf', scriptedTtf, 'font')]), { 'shot.assets': dir4b }),
    /E_ASSET_UNSUPPORTED/
  )

  // glTF 需要扩展才能跑：拒绝（自定义 loader / 运行入口）
  const gltf = Buffer.from('{"asset":{"version":"2.0"},"extensionsRequired":["KHR_draco_mesh_compression"]}')
  const dir5 = makeDir('ext', { 'assets/a.gltf': gltf })
  assert.throws(
    () => planAssets(planOf([entry('assets/a.gltf', gltf, 'model')]), { 'shot.assets': dir5 }),
    /E_ASSET_UNSUPPORTED/
  )
})

test('资产字节保留显式变体与默认选择，非法选择不写成空集合', () => {
  function asset(select: string) {
    const body = Buffer.from(
      JSON.stringify({
        id: 'vehicle',
        variants: { paint: { options: ['red', 'green'], select }, trim: { options: ['black'] } }
      })
    )
    const path = 'assets/car.json'
    const dir = makeDir('variants', { [path]: body })
    return planAssets(planOf([entry(path, body, 'model-doc')]), { 'shot.assets': dir })[0]!
  }
  assert.deepEqual(collectVariantSelections([asset('green').variantDoc!]), {
    'vehicle#paint': 'green',
    'vehicle#trim': 'black'
  })
  assert.throws(() => asset('blue'), /E_ASSET_DOCUMENT/)
})
