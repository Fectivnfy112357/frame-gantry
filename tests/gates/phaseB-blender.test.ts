import test from 'node:test'
import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { manifestKey } from '@framegantry/schema'
import type { ComponentManifest, GateVerdict } from '@framegantry/schema'
import { g05 } from '@framegantry/gates/pre/g05-asset'
import { parseGlb } from '../../src/tooling/scripts/blender/glb.mjs'
import { pooledSpawnSync } from '../helpers/render-lock.ts'

const root = fileURLToPath(new URL('../../', import.meta.url))
const work = join(root, 'out/gates/phaseB')
const scripts = join(root, 'src/tooling/scripts/blender')
const lockPath = join(scripts, 'blender.lock.json')
const emptySources = join(work, 'sources-empty.json')

const sha256 = (buf: Buffer) => createHash('sha256').update(buf).digest('hex')
// 构建/自检入口：连 PATH 也清掉，保证本机真装了 Blender 时也不会被解析到
const withoutBlender = { ...process.env, BLENDER_BIN: '/nonexistent/blender-4.5.17', PATH: '/nonexistent' }
// 渲染入口：只把环境变量指错。清掉 PATH 会连带影响 Chrome 发现，那是另一件事，不该混进这条判据
const bogusBlenderOnly = { ...process.env, BLENDER_BIN: '/nonexistent/blender-4.5.17' }

/** 造一份结构合法的最小 GLB（与 export.py 无关，只为驱动「产物 → 结构校验 → 哈希登记」这条链）。 */
function minimalGlb(): Buffer {
  const json = {
    asset: { version: '2.0', generator: 'framegantry-test-stub' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'probe' }],
    meshes: [{ name: 'probe', primitives: [{ attributes: { POSITION: 0 }, mode: 4 }] }],
    animations: [{ channels: [], samplers: [] }]
  }
  const jsonBytes = Buffer.from(JSON.stringify(json), 'utf8')
  const jsonPadded = Buffer.alloc((jsonBytes.length + 3) & ~3, 0x20)
  jsonBytes.copy(jsonPadded)
  const total = 12 + 8 + jsonPadded.length
  const glb = Buffer.alloc(total)
  glb.writeUInt32LE(0x46546c67, 0)
  glb.writeUInt32LE(2, 4)
  glb.writeUInt32LE(total, 8)
  glb.writeUInt32LE(jsonPadded.length, 12)
  glb.writeUInt32LE(0x4e4f534a, 16)
  jsonPadded.copy(glb, 20)
  return glb
}

const probeManifest = (): ComponentManifest =>
  ({
    manifestVersion: '1.1.0',
    id: 'shot.blenderprobe',
    version: '1.0.0',
    granularity: 'shot',
    modality: 'dom',
    inputs: [],
    children: null,
    themeTokens: { consumes: [], optional: [] },
    assets: [],
    license: null,
    timing: { durationFrames: 2, cutPointsDeclared: [] },
    randomness: { usesSeed: false },
    acceptance: {
      maxStillFrames: 0,
      colorDeviation: {
        space: 'srgb',
        metric: 'maxChannelDelta',
        maxDelta: 6,
        sampleRegions: [
          {
            id: 'r',
            frames: 'all',
            rect: { x: 0, y: 0, width: 8, height: 8 },
            expect: { kind: 'notJudged', reason: 'probe' }
          }
        ]
      }
    },
    capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
    drawContract: { perFrameRender: false, awaitReady: true, deterministic: true },
    failureHints: {}
  }) as unknown as ComponentManifest

/** 临时根：只有一件组件 + 一份构建清单 + 一个「假 Blender」导出器。 */
function prepareRoot(name: string): { dir: string; sources: string; exporter: string; componentDir: string } {
  const dir = join(work, name)
  rmSync(dir, { recursive: true, force: true })
  const componentDir = join(dir, 'components/shots/blenderprobe')
  mkdirSync(join(componentDir, 'assets'), { recursive: true })
  writeFileSync(join(componentDir, 'manifest.json'), JSON.stringify(probeManifest(), null, 2) + '\n')
  writeFileSync(join(componentDir, 'src-index.txt'), 'fixture only\n')

  // 假 Blender：接受与真 Blender 相同的调用形状（-b --python export.py -- --scene/--out），写一份最小 GLB。
  const exporter = join(dir, 'fake-blender.mjs')
  writeFileSync(
    exporter,
    [
      "import { writeFileSync, readFileSync } from 'node:fs'",
      'const argv = process.argv.slice(2)',
      'const pick = (name) => argv[argv.indexOf(name) + 1]',
      "const out = pick('--out')",
      'if (!out) { process.stderr.write("fake blender: no --out\\n"); process.exit(2) }',
      'const glb = Buffer.from(' + JSON.stringify(minimalGlb().toString('base64')) + ", 'base64')",
      'writeFileSync(out, glb)',
      "process.stdout.write(JSON.stringify({ ok: true, out, bytes: glb.length }) + '\\n')",
      ''
    ].join('\n')
  )

  const sources = join(dir, 'sources.json')
  writeFileSync(
    sources,
    JSON.stringify(
      {
        schemaVersion: '1.0.0',
        jobs: [
          {
            id: 'probe',
            component: 'shot.blenderprobe',
            script: join(scripts, 'scenes/minimal.py'),
            out: 'assets/probe.glb',
            kind: 'model',
            required: true,
            expect: { nodes: 1, meshes: 1, animations: 1 }
          }
        ]
      },
      null,
      2
    ) + '\n'
  )
  return { dir, sources, exporter, componentDir }
}

function runScript(script: string, args: string[], env: NodeJS.ProcessEnv = process.env) {
  return spawnSync(process.execPath, ['--experimental-strip-types', join(scripts, script), ...args], {
    cwd: root,
    encoding: 'utf8',
    timeout: 600000,
    env
  })
}

mkdirSync(work, { recursive: true })
writeFileSync(emptySources, JSON.stringify({ schemaVersion: '1.0.0', jobs: [] }, null, 2) + '\n')

// CT-BLENDER-01：锁定清单的形状（版本精确到补丁号、平台地址与校验和、导出参数显式枚举）
test('CT-BLENDER-01 锁定清单：版本精确到补丁号、三平台地址与 sha256、导出参数显式枚举', () => {
  const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
  const spec = lock.blender
  assert.match(spec.version, /^\d+\.\d+\.\d+$/, 'version must be an exact patch version, not a range')
  assert.equal(spec.exporter.plugin, 'io_scene_gltf2')
  assert.equal(spec.exporter.bundled, true)
  for (const p of ['linux-x64', 'darwin-arm64', 'win32-x64']) {
    assert.match(spec.downloads[p].url, /^https:\/\//, p + ' must pin an https url')
    assert.match(spec.downloads[p].sha256, /^[0-9a-f]{64}$/, p + ' must pin a sha256')
  }
  for (const k of ['format', 'embedTextures', 'applyModifiers', 'exportAnimations', 'samplingRate', 'exportYUp'])
    assert.notEqual(spec.exportParams[k], undefined, 'exportParams must enumerate ' + k)
  assert.equal(spec.binary.envVar, 'BLENDER_BIN')
  assert.deepEqual(spec.resolutionOrder, ['BLENDER_BIN', 'binary.byPlatform[<platform>]', 'PATH (<pathFallback>)'])
})

// CT-BLENDER-02：缺 Blender 的资产构建入口 fail-closed，且一个文件都不落盘
test('CT-BLENDER-02 缺 Blender 时构建入口明确拒绝：报期望版本与已查位置，且不产出半成品', () => {
  const { dir, sources, componentDir } = prepareRoot('missing-blender')
  const res = runScript(
    'build-assets.mjs',
    ['--root', dir, '--lock', lockPath, '--sources', sources, '--out', join(dir, 'out')],
    withoutBlender
  )
  assert.notEqual(res.status, 0, 'missing Blender must fail the build entry')
  const stderr = res.stderr || ''
  assert.match(stderr, /E_BLENDER_NOT_FOUND/)
  assert.match(stderr, /4\.5\.17/)
  assert.match(stderr, /BLENDER_BIN/)
  assert.match(stderr, /PATH \(blender\)/)
  assert.equal(existsSync(join(componentDir, 'assets/probe.glb')), false, 'refuse to leave a half-built artifact')
  const manifest = JSON.parse(readFileSync(join(componentDir, 'manifest.json'), 'utf8'))
  assert.deepEqual(manifest.assets, [], 'refuse to touch the manifest when the build did not run')
})

// CT-BLENDER-03：完整管线自检缺 Blender 时非零退出；可移植自检不需要 Blender
test('CT-BLENDER-03 完整管线自检缺 Blender 时非零退出，可移植自检照常通过', () => {
  const { dir, sources } = prepareRoot('pipeline-full')
  const portable = runScript(
    'verify-pipeline.mjs',
    ['--root', dir, '--lock', lockPath, '--sources', sources],
    withoutBlender
  )
  assert.equal(portable.status, 1, 'the declared job has no artifact yet → portable check must fail, not skip')
  assert.match(portable.stdout || '', /FAIL JOBS-PORTABLE/)

  const empty = runScript(
    'verify-pipeline.mjs',
    ['--root', dir, '--lock', lockPath, '--sources', emptySources],
    withoutBlender
  )
  assert.equal(empty.status, 0, 'portable self-check must pass without Blender: ' + empty.stdout + empty.stderr)

  const full = runScript(
    'verify-pipeline.mjs',
    ['--root', dir, '--lock', lockPath, '--sources', sources, '--full'],
    withoutBlender
  )
  assert.equal(full.status, 2, 'full self-check must exit non-zero without Blender')
  assert.match(full.stderr || '', /E_BLENDER_NOT_FOUND/)
  assert.doesNotMatch(full.stdout || '', /PASS MINIMAL-SCENE-STRUCTURE/, 'must not claim the pipeline works')
})

// CT-BLENDER-04：构建 → 结构校验 → sha256/bytes 写回 manifest → 资产门禁（G5）认这份登记
test('CT-BLENDER-04 构建写回登记：sha256/bytes 与落盘一致，G5 通过；篡改字节后 G5 阻断', () => {
  const { dir, sources, exporter, componentDir } = prepareRoot('build')
  const res = runScript('build-assets.mjs', [
    '--root',
    dir,
    '--lock',
    lockPath,
    '--sources',
    sources,
    '--exporter',
    exporter,
    '--out',
    join(dir, 'out')
  ])
  assert.equal(res.status, 0, res.stdout + res.stderr)
  const file = join(componentDir, 'assets/probe.glb')
  assert.ok(existsSync(file), 'artifact must be copied into the component assets dir')
  const buf = readFileSync(file)
  const parsed = parseGlb(buf)
  assert.deepEqual(parsed.counts, { nodes: 1, meshes: 1, materials: 0, animations: 1 })

  const manifest = JSON.parse(readFileSync(join(componentDir, 'manifest.json'), 'utf8')) as ComponentManifest
  const entry = manifest.assets.find((a) => a.path === 'assets/probe.glb')
  assert.ok(entry, 'manifest.assets[] must record the artifact')
  assert.equal(entry!.sha256, sha256(buf))
  assert.equal(entry!.bytes, buf.length)
  assert.equal(entry!.kind, 'model')

  const ctx = {
    project: { id: 'phaseB-probe' },
    plan: { components: [{ id: 'shot.blenderprobe', version: '1.0.0' }] },
    manifestSet: new Map([[manifestKey('shot.blenderprobe', '1.0.0'), manifest]]),
    componentDirs: { 'shot.blenderprobe': componentDir }
  }
  const clean = g05.run(ctx as never) as GateVerdict[]
  assert.equal(clean.filter((v) => v.status === 'block').length, 0, JSON.stringify(clean))

  // 篡改一个字节：登记与落盘不再一致 → G5 必须阻断（证明「登记」真的被门禁重算，不是自证）
  const tampered = Buffer.from(buf)
  tampered[tampered.length - 1] = (tampered[tampered.length - 1] as number) ^ 0xff
  writeFileSync(file, tampered)
  const blocked = g05.run(ctx as never) as GateVerdict[]
  assert.ok(
    blocked.some((v) => v.status === 'block'),
    'G5 must block after tampering'
  )
})

// CT-BLENDER-05：可移植自检读的是已提交产物本身（篡改副本会失败）
test('CT-BLENDER-05 可移植自检对已提交模型资产做哈希与结构复核，篡改后失败', () => {
  const dir = join(work, 'portable-assets')
  rmSync(dir, { recursive: true, force: true })
  const src = join(root, 'components/shots/asset3d')
  const dst = join(dir, 'components/shots/asset3d')
  mkdirSync(join(dst, 'assets'), { recursive: true })
  copyFileSync(join(src, 'manifest.json'), join(dst, 'manifest.json'))
  for (const a of JSON.parse(readFileSync(join(src, 'manifest.json'), 'utf8')).assets)
    copyFileSync(join(src, a.path), join(dst, a.path))

  const ok = runScript('verify-pipeline.mjs', ['--root', dir, '--lock', lockPath, '--sources', emptySources])
  assert.equal(ok.status, 0, ok.stdout + ok.stderr)
  assert.match(ok.stdout || '', /PASS ASSET-PORTABLE :: 1 committed model asset\(s\) consistent/)

  const glb = join(dst, 'assets/knot-metal.glb')
  const buf = readFileSync(glb)
  buf[buf.length - 1] = (buf[buf.length - 1] as number) ^ 0xff
  writeFileSync(glb, buf)
  const bad = runScript('verify-pipeline.mjs', ['--root', dir, '--lock', lockPath, '--sources', emptySources])
  assert.equal(bad.status, 1, 'tampered artifact must fail the portable check')
  assert.match(bad.stdout || '', /FAIL ASSET-PORTABLE/)
})

// CT-BLENDER-06：渲染/校验/门禁路径不探测 Blender——把 BLENDER_BIN 指到不存在的路径，出片照样成立
test('CT-BLENDER-06 渲染路径不探测 Blender：BLENDER_BIN 无效时仍出片且资产/就绪/帧门不阻断', () => {
  const out = 'out/gates/phaseB/render-without-asset-tool'
  rmSync(join(root, out), { recursive: true, force: true })
  const res = pooledSpawnSync(
    process.execPath,
    [
      '--experimental-strip-types',
      'packages/sdk/cli/src/index.ts',
      'full',
      '--project',
      'tests/fixtures/projects/p1-shader-dark.json',
      '--out',
      out,
      '--json'
    ],
    { cwd: root, encoding: 'utf8', timeout: 600000, env: { ...bogusBlenderOnly, NODE_ENV: 'test' } }
  )
  const line = (res.stdout || '')
    .trim()
    .split('\n')
    .find((l) => l.startsWith('{'))
  assert.ok(line, (res.stdout || '') + (res.stderr || ''))
  const payload = JSON.parse(line) as { frames: number; verdicts: GateVerdict[] }
  assert.equal(payload.frames, 2, 'rendering must not depend on Blender')
  for (const gate of ['G5', 'G8', 'G14', 'G18']) {
    const hits = payload.verdicts.filter((v) => v.gateId === gate)
    assert.ok(hits.length > 0, gate + ' must run')
    assert.equal(hits.filter((v) => v.status === 'block').length, 0, gate + ' must not block: ' + JSON.stringify(hits))
  }
  const log = existsSync(join(root, out, 'hyperframes.log'))
    ? readFileSync(join(root, out, 'hyperframes.log'), 'utf8')
    : ''
  assert.doesNotMatch(log, /E_BLENDER|\[blender-(?:build|verify|export)\]/, 'the render path must not probe Blender')
})
