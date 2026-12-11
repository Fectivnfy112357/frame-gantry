import assert from 'node:assert/strict'
import { test } from 'node:test'
import { ASSET_KINDS } from '../../../packages/engine/schema/src/manifest.ts'
import {
  ASSET_SUPPORT,
  assertAssetUsable,
  assertDistributable,
  classifyAsset
} from '../../../packages/engine/compiler/src/asset-support.ts'

const bytes = (s: string) => new TextEncoder().encode(s)

// UT-QC-06：13 个 kind 全覆盖、脚本/扩展/未声明三类拒绝，分发判据与「能不能读」分开
test('UT-QC-06 支持表覆盖全部 kind，模式与扩展名可判', () => {
  for (const kind of ASSET_KINDS) assert.ok(ASSET_SUPPORT[kind], 'support table covers ' + kind)
  assert.equal(ASSET_SUPPORT.font.mode, 'undeclared', 'font scope awaits U-A: no silent support claim')
  assert.equal(ASSET_SUPPORT.other.mode, 'undeclared')
  assert.equal(ASSET_SUPPORT.model.mode, 'data-only')
  assert.equal(ASSET_SUPPORT.texture.mode, 'loaded')

  const model = classifyAsset({ kind: 'model', logicalPath: 'assets/a.glb', bytes: bytes('glTF\u0000') })
  assert.equal(model.status, 'limited', 'model is data-only, not "loaded"')
  const tex = classifyAsset({ kind: 'texture', logicalPath: 'assets/a.png', bytes: new Uint8Array([137, 80, 78, 71]) })
  assert.equal(tex.status, 'supported')
  const font = classifyAsset({ kind: 'font', logicalPath: 'assets/a.ttf', bytes: new Uint8Array([0, 1, 0, 0]) })
  assert.equal(font.status, 'undeclared')
})

test('UT-QC-06 可执行内容与越界扩展名在加载前拒绝', () => {
  const svg = classifyAsset({
    kind: 'scene',
    logicalPath: 'assets/s.json',
    bytes: bytes('{"x":"<script>alert(1)</script>"}')
  })
  assert.equal(svg.status, 'unsupported')
  assert.ok(
    svg.violations.some((v) => v.includes('<script>')),
    'script marker reported'
  )

  const handler = classifyAsset({ kind: 'scene', logicalPath: 'assets/s.json', bytes: bytes('{"a":"onload=\'x()\'"}') })
  assert.equal(handler.status, 'unsupported')

  const gltf = classifyAsset({
    kind: 'model',
    logicalPath: 'assets/a.gltf',
    bytes: bytes('{"asset":{},"extensionsRequired":["KHR_draco_mesh_compression"]}')
  })
  assert.equal(gltf.status, 'unsupported')
  assert.ok(
    gltf.violations.some((v) => v.includes('extensionsRequired')),
    'extension hook reported'
  )

  const wrongExt = classifyAsset({ kind: 'texture', logicalPath: 'assets/a.svg', bytes: bytes('<svg/>') })
  assert.equal(wrongExt.status, 'unsupported')
  assert.throws(
    () => assertAssetUsable({ kind: 'font', logicalPath: 'assets/a.ttf', bytes: new Uint8Array([0]) }),
    /E_ASSET_UNDECLARED/
  )
  // other 是 schema 的合法枚举：只走通用判据（未声明 ≠ 硬拒），但脚本仍然拒
  const otherOk = assertAssetUsable({ kind: 'other', logicalPath: 'assets/blob.bin', bytes: new Uint8Array([1, 2, 3]) })
  assert.equal(otherOk.status, 'undeclared', 'other stays unclaimed')
  assert.throws(
    () =>
      assertAssetUsable({ kind: 'other', logicalPath: 'assets/x.json', bytes: bytes('{"a":"<script>x</script>"}') }),
    /E_ASSET_UNSUPPORTED/
  )
  assert.throws(
    () => assertAssetUsable({ kind: 'scene', logicalPath: 'assets/s.json', bytes: bytes('{"x":"javascript:1"}') }),
    /E_ASSET_UNSUPPORTED/
  )
  // 字节级扫描不看扩展名：.js 里的脚本同样拒，干净的 .js 仍可用
  assert.throws(
    () =>
      assertAssetUsable({
        kind: 'other',
        logicalPath: 'assets/evil.js',
        bytes: bytes('location="javascript:alert(1)"')
      }),
    /E_ASSET_UNSUPPORTED/
  )
  assert.doesNotThrow(() =>
    assertAssetUsable({ kind: 'other', logicalPath: 'assets/mod.js', bytes: bytes('export const x = 1\n') })
  )
  // 标签名与 scheme 大小写不敏感：大写变体同样拒（第三轮复核实测过的回退）
  assert.throws(
    () =>
      assertAssetUsable({ kind: 'scene', logicalPath: 'assets/s.json', bytes: bytes('{"x":"<SCRIPT>x</SCRIPT>"}') }),
    /E_ASSET_UNSUPPORTED/
  )
  assert.throws(
    () =>
      assertAssetUsable({ kind: 'scene', logicalPath: 'assets/s.json', bytes: bytes('{"x":"JaVaScRiPt:alert(1)"}') }),
    /E_ASSET_UNSUPPORTED/
  )
})

test('UT-QC-06 分发判据独立：缺许可或声明不可分发都拒绝', () => {
  assert.throws(
    () => assertDistributable([{ logicalPath: 'a.png', license: 'CC0', redistributable: false }]),
    /E_ASSET_NOT_DISTRIBUTABLE/
  )
  assert.throws(
    () => assertDistributable([{ logicalPath: 'a.png', license: null, redistributable: true }]),
    /E_ASSET_LICENSE_MISSING/
  )
  assert.throws(
    () => assertDistributable([{ logicalPath: 'a.png', license: '  ', redistributable: true }]),
    /E_ASSET_LICENSE_MISSING/
  )
  assert.doesNotThrow(() => assertDistributable([{ logicalPath: 'a.png', license: 'CC0-1.0', redistributable: true }]))
})
