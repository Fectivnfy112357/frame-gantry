import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { PNG } from 'pngjs'
import { ASSEMBLY_VERSION, sha256Hex } from '../../packages/engine/schema/src/index.ts'
import type { AssemblyDoc } from '../../packages/engine/schema/src/index.ts'
import { compileAssembly } from '../../packages/engine/compiler/src/assembly.ts'
import { admitCapture } from '../../packages/engine/runtime/src/credential.ts'
import { loadTheme } from '../../packages/sdk/api/src/theme-load.ts'

/**
 * CT-QC-01（扩展判据主题：捕获绑定 / 资产面）：两个组件声明**同一条逻辑资产路径**但字节不同时，
 * 捕获凭据必须按「多重集」核对，而不是按 logicalPath 取第一条。
 *
 * 背景（QP4-04 实测）：落盘、URL 与 __renderSdkAssets 的键早就按 componentId 隔离
 * （assets/<componentId>/<path>、<componentId>#<logicalPath>），但封存面只存
 * {logicalPath, sha256, bytes}。旧校验用 find(logicalPath) 取第一条，于是「同名不同字节」
 * 被误判成「被替换」，整片拒绝出片（shot.modeldoc + shot.game-race 的 assets/kart.model.json）。
 *
 * 这里不渲染（不需要浏览器）：直接断言接纳与篡改两条。
 */
const root = fileURLToPath(new URL('../../', import.meta.url))
const scratch = join(root, 'out/quality-qp4/ct-capture-assets')

function pngBytes(r: number, g: number, b: number): Buffer {
  const png = new PNG({ width: 4, height: 4 })
  for (let i = 0; i < 16; i++) {
    png.data[i * 4] = r
    png.data[i * 4 + 1] = g
    png.data[i * 4 + 2] = b
    png.data[i * 4 + 3] = 255
  }
  return PNG.sync.write(png)
}

/** 造一枚只声明一条 texture 资产的最小 dom 组件。 */
function makeComponent(dir: string, id: string, bytes: Buffer): void {
  const name = id.split('.')[1] as string
  const compDir = join(dir, 'hud', name)
  mkdirSync(join(compDir, 'assets'), { recursive: true })
  mkdirSync(join(compDir, 'src'), { recursive: true })
  writeFileSync(join(compDir, 'assets/same.png'), bytes)
  writeFileSync(
    join(compDir, 'src/index.ts'),
    [
      'export default function draw(ctx: any): void {',
      "  ctx.fillStyle = ctx.style('color.surface')",
      '  const asset = ctx.asset(' + JSON.stringify('assets/same.png') + ')',
      '  ctx.fillRect(0, 0, 4, 4)',
      '  void asset',
      '}'
    ].join('\n') + '\n'
  )
  // 以仓库既有夹具的清单为模板（字段闭集由 MANIFEST_FIELDS 决定，手写容易缺 capabilities 之类）。
  const template = JSON.parse(
    readFileSync(join(root, 'tests/fixtures/component-roots/root-a/hud/local-badge/manifest.json'), 'utf8')
  ) as Record<string, unknown>
  const manifest = {
    ...template,
    manifestVersion: '1.2.0',
    id,
    version: '1.0.0',
    inputs: [],
    assets: [
      {
        kind: 'texture',
        path: 'assets/same.png',
        sha256: sha256Hex(bytes),
        bytes: bytes.length,
        required: true
      }
    ]
  }
  writeFileSync(join(compDir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
}

function assemblyDoc(rootA: string, rootB: string): AssemblyDoc {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'qp4-capture-assets', width: 32, height: 18, fps: 24, durationFrames: 2, seed: 3 },
    theme: { base: 'dark-grid' },
    roots: { extras: [rootA, rootB] },
    components: [
      {
        path: 'a',
        component: { id: 'hud.qa-asset-a', version: '1.0.0' },
        stage: 'dom',
        startFrame: 0,
        durationFrames: 1
      },
      {
        path: 'b',
        component: { id: 'hud.qa-asset-b', version: '1.0.0' },
        stage: 'dom',
        startFrame: 1,
        durationFrames: 1
      }
    ]
  } as AssemblyDoc
}

test('CT-QC-01 同名逻辑路径、不同字节：可按捕获凭据接纳（不是「被替换」）', async () => {
  rmSync(scratch, { recursive: true, force: true })
  const rootA = join(scratch, 'root-a')
  const rootB = join(scratch, 'root-b')
  makeComponent(rootA, 'hud.qa-asset-a', pngBytes(255, 0, 0))
  makeComponent(rootB, 'hud.qa-asset-b', pngBytes(0, 0, 255))
  const outDir = join(scratch, 'out')
  mkdirSync(outDir, { recursive: true })
  const compiled = await compileAssembly(assemblyDoc(rootA, rootB), {
    root,
    outDir,
    packagedComponentRoot: join(root, 'components'),
    toolchainRoot: root,
    theme: loadTheme(root, 'dark-grid', root),
    themeId: 'dark-grid'
  })
  // 两个组件各落一份（不同 componentId 目录），清单里 logicalPath 相同。
  const logical = compiled.artifact.assetFiles.map((a) => a.logicalPath)
  assert.deepEqual(logical, ['assets/same.png', 'assets/same.png'], '两份同名逻辑路径都在清单里')
  assert.notEqual(
    compiled.artifact.assetFiles[0]?.diskPath,
    compiled.artifact.assetFiles[1]?.diskPath,
    '落盘位置按 componentId 隔离'
  )
  // 接纳：不抛。修复前这里会抛 E_CAPTURE_CREDENTIAL_MISMATCH。
  assert.doesNotThrow(() => admitCapture(compiled.artifact, compiled.plan))
})

test('CT-QC-01 同名路径里被替换一份：仍然拒绝（修复没有放宽判据）', async () => {
  const rootA = join(scratch, 'root-a')
  const rootB = join(scratch, 'root-b')
  const outDir = join(scratch, 'out2')
  mkdirSync(outDir, { recursive: true })
  const compiled = await compileAssembly(assemblyDoc(rootA, rootB), {
    root,
    outDir,
    packagedComponentRoot: join(root, 'components'),
    toolchainRoot: root,
    theme: loadTheme(root, 'dark-grid', root),
    themeId: 'dark-grid'
  })
  const victim = compiled.artifact.assetFiles[1]
  assert.ok(victim)
  const original = readFileSync(victim.diskPath)
  writeFileSync(victim.diskPath, Buffer.concat([original, Buffer.from('tampered')]))
  assert.throws(
    () => admitCapture(compiled.artifact, compiled.plan),
    (err: unknown) => {
      const e = err as { reason?: string; detail?: { what?: string } }
      return e.reason === 'E_CAPTURE_CREDENTIAL_MISMATCH' || (e.detail?.what ?? '').includes('assets/same.png')
    },
    '被替换的资产必须被拒'
  )
})
