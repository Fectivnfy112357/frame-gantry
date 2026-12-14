import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  gradeDeclsFrom,
  isIdentityLut,
  lutToCube,
  parseLutDeclaration,
  resolveGradeChain,
  resolveGradeDeclarations
} from '../../../packages/engine/compiler/src/color/grade.ts'
import { muxArgs } from '../../../packages/engine/postprocess/src/mux.ts'

// UT-受控调色的五臂对账（恒等／非恒等／仅场景／全片；指定层组臂按计划降级为 blocked）。
// 口径：作用层必须显式声明，缺声明就拒；每域最多一次；全片必须承认会改到显示参考层。

function lutText(opts: { scope?: string; includesDisplayReference?: boolean; swap?: boolean }): {
  text: string
  sha256: string
} {
  const dim = 2
  const entries: number[] = []
  for (let b = 0; b < dim; b++)
    for (let g = 0; g < dim; g++)
      for (let r = 0; r < dim; r++) {
        if (opts.swap) entries.push(g * 255, r * 255, b * 255)
        else entries.push(r * 255, g * 255, b * 255)
      }
  const raw: Record<string, unknown> = {
    lutVersion: 'fglut/1.1.0',
    id: 'lut-grade',
    version: '1.0.0',
    dim,
    domain: 'srgb',
    range: 'full',
    entries
  }
  if (opts.scope !== undefined) raw.scope = opts.scope
  if (opts.includesDisplayReference !== undefined) raw.includesDisplayReference = opts.includesDisplayReference
  const text = JSON.stringify(raw)
  return { text, sha256: createHash('sha256').update(Buffer.from(entries)).digest('hex') }
}

test('统一的 LUT 格式拒绝旧版本、无效作用域和跨作用域图层声明', () => {
  const { text, sha256 } = lutText({ scope: 'scene' })
  const parse = (over: Record<string, unknown>) =>
    parseLutDeclaration(JSON.stringify({ ...JSON.parse(text), ...over }), sha256)
  assert.throws(() => parse({ lutVersion: 'fglut/1.0.0' }), /E_GRADE_LUT_VERSION/)
  assert.throws(() => parse({ scope: 'invalid' }), /E_GRADE_SCOPE_UNDECLARED/)
  assert.throws(() => parse({ layers: ['dom'] }), /E_GRADE_SCOPE_UNDECLARED/)
  assert.throws(() => parseLutDeclaration('{', sha256), /E_GRADE_LUT_JSON/)
  assert.throws(() => parseLutDeclaration(text, '0'.repeat(64)), /E_GRADE_LUT_DIGEST/)
})

test('UT 恒等 LUT：不改色（作用链里没有这一档）', () => {
  const { text, sha256 } = lutText({ scope: 'scene' })
  const decl = parseLutDeclaration(text, sha256)
  assert.equal(isIdentityLut(decl.lut), true)
  const chain = resolveGradeChain(gradeDeclsFrom([decl]))
  assert.equal(chain.scene, null, '恒等 LUT 不进作用链（不改色）')
  assert.equal(chain.film, null)
})

test('UT 非恒等 LUT + scene 作用域：进「仅场景」臂', () => {
  const { text, sha256 } = lutText({ scope: 'scene', swap: true })
  const decl = parseLutDeclaration(text, sha256)
  assert.equal(isIdentityLut(decl.lut), false)
  const chain = resolveGradeChain(gradeDeclsFrom([decl]))
  assert.ok(chain.scene, '非恒等的场景 LUT 必须进作用链')
  assert.equal(chain.film, null, '仅场景臂不得顺带碰全片')
  assert.equal(chain.scene!.dim, 2)
})

test('UT 全片臂：必须显式承认会改到显示参考层', () => {
  const ok = lutText({ scope: 'film', includesDisplayReference: true, swap: true })
  const chain = resolveGradeChain(gradeDeclsFrom([parseLutDeclaration(ok.text, ok.sha256)]))
  assert.ok(chain.film, '全片臂成立')
  assert.equal(chain.film!.includesDisplayReference, true)
  assert.equal(chain.scene, null)

  const bad = lutText({ scope: 'film', swap: true })
  assert.throws(() => parseLutDeclaration(bad.text, bad.sha256), /E_GRADE_FILM_UNDECLARED/)
})

test('UT 限色冲突：场景与全片各碰一次 sRGB 域即拒绝', () => {
  const scene = lutText({ scope: 'scene', swap: true })
  const film = lutText({ scope: 'film', includesDisplayReference: true, swap: true })
  assert.throws(
    () =>
      resolveGradeChain(
        gradeDeclsFrom([parseLutDeclaration(scene.text, scene.sha256), parseLutDeclaration(film.text, film.sha256)])
      ),
    /E_GRADE_DOMAIN_TWICE/
  )
})

test('UT 缺作用层声明就拒绝（不允许「顺手给所有帧调一下色」）', () => {
  const none = lutText({})
  assert.throws(() => parseLutDeclaration(none.text, none.sha256), /E_GRADE_SCOPE_UNDECLARED/)
})

test('UT 资产解析：只有带 LUT 标记的资产进声明，其它资产跳过', () => {
  const root = mkdtempSync(join(tmpdir(), 'fg-grade-'))
  const dir = join(root, 'shots', 'demo')
  mkdirSync(dir, { recursive: true })
  const { text } = lutText({ scope: 'scene', swap: true })
  writeFileSync(join(dir, 'lut.json'), text)
  writeFileSync(join(dir, 'other.json'), JSON.stringify({ hello: 'world' }))
  // 清单里的资产哈希是**文件字节**哈希（清单契约 + G5 同一口径）；条目字节哈希由
  // LUT 文件内自报的 entriesSha256 承担（口径见 UT-）。
  const fileSha = createHash('sha256').update(Buffer.from(text, 'utf8')).digest('hex')
  const decls = resolveGradeDeclarations(
    [
      { componentId: 'shot.demo', logicalPath: 'lut.json', sha256: fileSha },
      { componentId: 'shot.demo', logicalPath: 'other.json', sha256: '0'.repeat(64) }
    ],
    (id) => (id === 'shot.demo' ? dir : undefined)
  )
  assert.equal(decls.length, 1, '只有 LUT 资产进声明')
  assert.equal(decls[0]!.scope, 'scene')
  assert.ok(lutToCube(decls[0]!.lut).startsWith('LUT_3D_SIZE 2'))
})

test('UT 全片臂的执行侧：给了 .cube 就在编码滤镜链里加 lut3d', () => {
  const encodeSpec = {
    codec: 'h264',
    pix_fmt: 'yuv420p',
    colorPrimaries: 'bt709',
    colorTransfer: 'bt709',
    colorMatrix: 'bt709',
    streamLayout: 'video'
  } as never
  const plain = muxArgs({ framesDir: '/tmp/f', fps: 24, audio: null, encodeSpec, outFile: '/tmp/o.mp4' })
  assert.ok(!plain.includes('lut3d'), '没声明调色就不许出现 lut3d')
  const graded = muxArgs({
    framesDir: '/tmp/f',
    fps: 24,
    audio: null,
    encodeSpec,
    outFile: '/tmp/o.mp4',
    lutCube: '/tmp/g.cube'
  })
  assert.ok(graded.includes('lut3d=/tmp/g.cube'))
})
