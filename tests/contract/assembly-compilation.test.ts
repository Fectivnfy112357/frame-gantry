import test from 'node:test'
import assert from 'node:assert/strict'
import { appendFileSync, existsSync, mkdirSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { ASSEMBLY_VERSION, RefuseError, readCaptureCredential } from '@framegantry/schema'
import type { AssemblyDoc, ComponentManifest } from '@framegantry/schema'
import type { AssemblyResolution } from '@framegantry/registry'
import { compileAssembly, interpretAssembly } from '@framegantry/compiler'
import { admitCapture, assertCaptureArgv, renderArtifact } from '@framegantry/runtime'
import { engineComponentRoot, fixtureTheme } from '../helpers/engine-fixtures.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const scratch = join(root, 'out/assembly')

function doc(over: Partial<AssemblyDoc> = {}): AssemblyDoc {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'assembly-contract', width: 320, height: 180, fps: 30, durationFrames: 10, seed: 11 },
    theme: { base: 'dark-grid' },
    components: [{ path: 'pulse', component: { id: 'effect.engine-probe', version: '1.0.0' }, stage: 'dom' }],
    ...over
  } as AssemblyDoc
}

async function compileInto(name: string, d: AssemblyDoc) {
  const outDir = join(scratch, name)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  return compileAssembly(d, {
    root,
    outDir,
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme(d.theme.base),
    themeId: d.theme.base
  })
}

test('装配在打包前拒绝不存在的规范实例路径和跨实例引用环，列出结果链', async () => {
  const edge = (path: string, instancePath: string) => ({
    ...doc().components[0]!,
    path,
    resultRefs: { anchor: { instancePath, objectId: 'actor', resultName: 'screen' } }
  })
  await assert.rejects(
    compileInto('missing-result', doc({ components: [edge('hud', 'absent')] })),
    (err: unknown) => err instanceof RefuseError && /E_DOMAIN_MISSING.*hud.*absent.*actor.*screen/.test(err.message)
  )
  await assert.rejects(
    compileInto('cyclic-result', doc({ components: [edge('source', 'hud'), edge('hud', 'source')] })),
    /E_DOMAIN_CYCLE.*hud.*screen.*source/
  )
})

test('CT 显式求解声明传入宿主，挂载后检查实际候选', async () => {
  const input = doc({
    components: [
      {
        path: 'pulse',
        component: { id: 'effect.engine-probe', version: '1.0.0' },
        stage: 'dom',
        solve: { level: 'L1', errorBound: 0.1 }
      }
    ]
  })
  const compiled = await compileInto('solver-unbound', input)
  const html = readFileSync(compiled.artifact.entry, 'utf8')
  assert.match(html, /SOLVE_REQUIREMENTS.*pulse.*L1/)
  assert.match(html, /domain-mount\.min\.js/)
})

test('CT 候选编译链：凭据封存可复算，篡改 bundle 后在接纳处拒绝且不出帧', async () => {
  const compiled = await compileInto('ct01', doc())
  const credential = readCaptureCredential(compiled.artifact)
  assert.ok(credential, 'compile must seal a credential')
  assert.equal(credential.contract, 'qpc/1.0.0')
  assert.equal(credential.sealed.source, 'assembly')
  assert.equal(credential.sealed.assemblyVersion, ASSEMBLY_VERSION)
  assert.equal(credential.sealed.constraints.durationFrames, 10)
  assert.equal(credential.sealed.atoms[0]!.stage, 'dom')
  assert.equal(credential.sealed.atoms[0]!.atom, 'dom.surface')

  // 合法产物在接纳处通过（不动任何文件）
  const admitted = admitCapture(compiled.artifact, compiled.plan)
  assert.equal(admitted.digest, credential.digest)

  // 捕获要素绑定（verifier F1）：同一份凭据不能换一页去抓；正反两侧都断言
  const otherPage = join(compiled.artifact.workDir, 'other-page.html')
  writeFileSync(otherPage, '<html><body>not this composition</body></html>')
  assert.throws(
    () => assertCaptureArgv(compiled.artifact, ['--composition=' + otherPage]),
    (err: unknown) => err instanceof RefuseError && (err as RefuseError).reason === 'E_CAPTURE_COMPOSITION_MISMATCH'
  )
  assert.throws(
    () => assertCaptureArgv(compiled.artifact, ['--output=/tmp/x']),
    (err: unknown) => err instanceof RefuseError && (err as RefuseError).reason === 'E_CAPTURE_COMPOSITION_UNBOUND'
  )
  assert.doesNotThrow(() => assertCaptureArgv(compiled.artifact, ['--composition=' + compiled.artifact.entry]))
  // 重复旗标：宿主若取最后一次，只查第一处就是旁路——两处都必须指回产物
  const dupGoodLast = ['--composition=' + compiled.artifact.entry, '--composition=' + otherPage]
  const dupGoodFirst = ['--composition=' + otherPage, '--composition=' + compiled.artifact.entry]
  for (const argv of [dupGoodLast, dupGoodFirst]) {
    assert.throws(
      () => assertCaptureArgv(compiled.artifact, argv),
      (err: unknown) => err instanceof RefuseError && (err as RefuseError).reason === 'E_CAPTURE_COMPOSITION_MISMATCH'
    )
  }

  // 分片旁路（第二轮复核的阻断项）：真正 spawn 的 argv 来自 buildArgv，也必须被绑住
  const bypassFrames = join(compiled.artifact.workDir, 'frames-bypass')
  await assert.rejects(
    () =>
      renderArtifact(compiled.artifact, compiled.plan, {
        root,
        outDir: compiled.artifact.workDir,
        framesDir: bypassFrames,
        workers: 1,
        envDrift: false,
        argv: ['--composition=' + compiled.artifact.entry, '--output=' + bypassFrames],
        segments: [
          { index: 0, start: 0, end: 4, frames: 5 },
          { index: 1, start: 5, end: 9, frames: 5 }
        ],
        buildArgv: () => ['--composition=' + otherPage, '--output=' + bypassFrames]
      }),
    (err: unknown) => err instanceof RefuseError && (err as RefuseError).reason === 'E_CAPTURE_COMPOSITION_MISMATCH'
  )
  // 目录本身会在接纳后先建出来；判据是「没有新帧」，不是「目录不存在」
  const bypassFrameFiles = existsSync(bypassFrames) ? readdirSync(bypassFrames).filter((n) => n.endsWith('.png')) : []
  assert.deepEqual(bypassFrameFiles, [], 'bind failure must not produce any frame')

  // 篡改：往同一个 bundle 里追加一段（同名替换资源/改产物的最简形式）
  const bundle = credential.sealed.components[0]!.bundleFile
  appendFileSync(join(compiled.artifact.workDir, bundle), '\n/* tampered */\n')
  assert.throws(
    () => admitCapture(compiled.artifact, compiled.plan),
    (err: unknown) => err instanceof RefuseError && (err as RefuseError).reason === 'E_CAPTURE_CREDENTIAL_MISMATCH'
  )

  // SDK 的 renderFrames/renderFilm 都走 renderArtifact：要有帧就先过接纳，因此这里必须抛且不落 frames
  const framesDir = join(compiled.artifact.workDir, 'frames-probe')
  await assert.rejects(
    () =>
      renderArtifact(compiled.artifact, compiled.plan, {
        root,
        outDir: compiled.artifact.workDir,
        framesDir,
        workers: 1,
        envDrift: false,
        argv: ['--output=' + framesDir]
      }),
    (err: unknown) => err instanceof RefuseError && (err as RefuseError).reason === 'E_CAPTURE_CREDENTIAL_MISMATCH'
  )
  assert.equal(existsSync(framesDir), false, 'refused capture must not create a frames dir')
})

test('CT 安装态来源与覆盖：项目根覆盖随包根，凭据记下真实来源', async () => {
  const projectRoot = join(scratch, 'ct02-project')
  rmSync(projectRoot, { recursive: true, force: true })
  const dir = join(projectRoot, 'components', 'effects', 'engine-probe')
  mkdirSync(join(dir, 'src'), { recursive: true })
  const manifest = JSON.parse(
    readFileSync(join(engineComponentRoot, 'effects', 'engine-probe', 'manifest.json'), 'utf8')
  ) as ComponentManifest
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest, null, 2) + '\n')
  writeFileSync(join(dir, 'src', 'index.ts'), 'export default { mount() {}, drawAt() {}, unmount() {} }\n')
  // 无关且未被引用的项目脚本：不得被拉进闭包，也不得让编译失败（「不误伤」）
  writeFileSync(join(projectRoot, 'stray-script.ts'), 'export const neverImported = 1\n')
  const outDir = join(scratch, 'ct02-out')
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  const compiled = await compileAssembly(doc({ theme: { base: 'dark-grid' } }), {
    root: projectRoot,
    outDir,
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme('dark-grid'),
    themeId: 'dark-grid'
  })
  const credential = readCaptureCredential(compiled.artifact)
  assert.ok(credential)
  assert.equal(credential.sealed.components[0]!.rootKind, 'project', '项目根提供时必须记 project')
  assert.ok(
    credential.sealed.roots.some((r) => r.kind === 'project' && r.path === join(projectRoot, 'components')),
    JSON.stringify(credential.sealed.roots)
  )
  assert.ok(credential.sealed.roots.some((r) => r.kind === 'packaged'))
  // 未被引用的脚本不进闭包，也不进宿主页（否定面要有正向夹具：被引用的组件确实注入了）
  assert.equal(
    credential.sealed.components.some((c) => c.bundleFile.includes('stray-script')),
    false
  )
  const html = readFileSync(compiled.artifact.entry, 'utf8')
  assert.equal(html.includes('stray-script'), false)
  assert.equal(html.includes('components/engine-probe@'), true, '被引用的组件必须仍然注入，否则上面的断言是空操作')
  // 生产解析器选的目录与解释器一致（不是两套各自的判断）
  assert.equal(compiled.resolved.componentDirs.get('effect.engine-probe'), dir)
})

function resolutionFor(paths: string[]): AssemblyResolution {
  const manifest = JSON.parse(
    readFileSync(join(engineComponentRoot, 'effects', 'engine-probe', 'manifest.json'), 'utf8')
  ) as ComponentManifest
  return {
    ok: true,
    faults: [],
    components: paths.map((p) => ({
      declaredPath: p,
      instancePath: p,
      id: 'effect.engine-probe',
      version: '1.0.0',
      stage: 'dom',
      dir: join(engineComponentRoot, 'effects/engine-probe'),
      rootKind: 'project' as const,
      manifest
    })),
    roots: [{ kind: 'project', path: engineComponentRoot }],
    extras: []
  }
}

const baseNodes = (extra: Record<string, unknown> = {}) => [
  { path: 'trigger', component: { id: 'effect.engine-probe', version: '1.0.0' }, stage: 'dom', ...extra },
  { path: 'result', component: { id: 'effect.engine-probe', version: '1.0.0' }, stage: 'dom' }
]

test('CT 操作装配：缺证据与回因果都被拒，合法因果链通过', () => {
  const good = interpretAssembly(
    doc({
      components: baseNodes() as never,
      operations: [
        {
          id: 'op1',
          trigger: { frame: 0 },
          source: { path: 'trigger', frame: 0 },
          intermediate: { path: 'trigger', frame: 2 },
          state: { path: 'result', frame: 4 },
          visible: ['trigger', 'result']
        }
      ]
    }),
    resolutionFor(['trigger', 'result'])
  )
  assert.deepEqual(good.faults, [], JSON.stringify(good.faults))

  const missingEvidence = interpretAssembly(
    doc({
      components: baseNodes() as never,
      operations: [
        {
          id: 'op1',
          trigger: { frame: 0 },
          source: { path: 'ghost' },
          state: { path: 'result', frame: 3 },
          visible: ['result']
        }
      ]
    }),
    resolutionFor(['trigger', 'result'])
  )
  assert.equal(missingEvidence.faults[0]!.code, 'E_ASM_R1_UNKNOWN_REF')

  const causeAfterEffect = interpretAssembly(
    doc({
      components: baseNodes() as never,
      operations: [
        {
          id: 'op1',
          trigger: { frame: 5 },
          source: { path: 'trigger', frame: 5 },
          state: { path: 'result', frame: 2 },
          visible: ['result']
        }
      ]
    }),
    resolutionFor(['trigger', 'result'])
  )
  assert.equal(causeAfterEffect.faults[0]!.code, 'E_ASM_R1_CAUSE_AFTER_EFFECT')
})

test('CT 实体装配：同名不同实体被拒，绑定到既有实例路径', () => {
  const good = interpretAssembly(
    doc({
      components: baseNodes() as never,
      entities: [{ name: 'hero', instance: 'trigger', appearance: { tokens: ['color.surface'] } }]
    }),
    resolutionFor(['trigger', 'result'])
  )
  assert.deepEqual(good.faults, [])

  const ambiguous = interpretAssembly(
    doc({
      components: baseNodes() as never,
      entities: [
        { name: 'hero', instance: 'trigger', appearance: {} },
        { name: 'hero', instance: 'result', appearance: {} }
      ]
    }),
    resolutionFor(['trigger', 'result'])
  )
  assert.equal(ambiguous.faults[0]!.code, 'E_ASM_R2_ENTITY_DUPLICATE')

  const unbound = interpretAssembly(
    doc({ components: baseNodes() as never, entities: [{ name: 'hero', instance: 'ghost', appearance: {} }] }),
    resolutionFor(['trigger', 'result'])
  )
  assert.equal(unbound.faults[0]!.code, 'E_ASM_R2_UNBOUND')
})

test('CT 相机装配：镜内响应通过，跨硬切响应与重叠镜头被拒', () => {
  const good = interpretAssembly(
    doc({
      components: baseNodes() as never,
      camera: {
        shots: [
          {
            from: 0,
            to: 6,
            subject: 'trigger',
            reference: { instance: 'result' },
            response: { stage: 'dom', from: 1, to: 4 }
          },
          { from: 7, to: 9, subject: 'result', reference: { stage: 'dom' } }
        ]
      }
    }),
    resolutionFor(['trigger', 'result'])
  )
  assert.deepEqual(good.faults, [])

  const acrossCut = interpretAssembly(
    doc({
      components: baseNodes() as never,
      camera: {
        shots: [
          {
            from: 0,
            to: 4,
            subject: 'trigger',
            reference: { stage: 'dom' },
            response: { stage: 'dom', from: 2, to: 8 }
          }
        ]
      }
    }),
    resolutionFor(['trigger', 'result'])
  )
  assert.equal(acrossCut.faults[0]!.code, 'E_ASM_R3_RESPONSE_ACROSS_CUT')

  const overlapping = interpretAssembly(
    doc({
      components: baseNodes() as never,
      camera: {
        shots: [
          { from: 0, to: 5, subject: 'trigger', reference: { stage: 'dom' } },
          { from: 5, to: 9, subject: 'result', reference: { stage: 'dom' } }
        ]
      }
    }),
    resolutionFor(['trigger', 'result'])
  )
  assert.equal(overlapping.faults[0]!.code, 'E_ASM_R3_SHOT_ORDER')
})
