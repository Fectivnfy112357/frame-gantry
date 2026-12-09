#!/usr/bin/env node
// Blender 管线自检（设计 §7.6）。两层，CI 与本机同一套脚本：
//
//   默认（可移植层）：只读已提交的产物与清单。不需要 Blender。
//     - 锁定清单的形状（版本必须精确到补丁号、每平台有地址与校验和、导出参数显式枚举）
//     - 每个带 kind=model 的已提交资产：存在、sha256、字节数、GLB 结构
//   这不是「相信作者跑过」，而是资产门禁（G5）依赖的那份事实自己复核一遍。
//
//   --full（完整管线层）：需要 Blender。只在「资产再生成」这个显式入口上跑，不进默认流水线。
//     - 二进制存在、版本三元组逐字相等、导出算子可调
//     - 最小场景能导出非空 .glb，且结构与声明一致
//     - 导出脚本抛异常时确实非零退出（自己验证一次，不假设）
//     - 字节稳定性只作观测（设计 §7.6：可复现承诺落在「提交进仓库的产物哈希不变」）
//
// 用法：node src/tooling/scripts/blender/verify-pipeline.mjs [--full] [--root <dir>] [--json]

import { createHash } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { findComponentDir, listComponents } from '../../../../packages/engine/registry/src/loader.ts'
import { assertStructure, parseGlb } from './glb.mjs'
import { describeBlender } from './resolve.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = resolve(here, '../../../..')

function arg(name, fallback = null) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 ? (process.argv[i + 1] ?? '') : fallback
}
const full = process.argv.includes('--full')
const json = process.argv.includes('--json')
const root = resolve(arg('root', repoRoot))
const lockPath = resolve(arg('lock', join(root, 'src/tooling/scripts/blender/blender.lock.json')))
const sourcesPath = resolve(arg('sources', join(root, 'src/tooling/scripts/blender/blender.sources.json')))
const workDir = resolve(arg('work', join(root, 'out/blender-verify')))

const checks = []
function record(id, ok, detail) {
  checks.push({ id, ok, detail })
  return ok
}
function finish() {
  const failed = checks.filter((c) => !c.ok)
  if (json) process.stdout.write(JSON.stringify({ mode: full ? 'full' : 'portable', checks }, null, 2) + '\n')
  else
    for (const c of checks)
      process.stdout.write((c.ok ? 'PASS ' : 'FAIL ') + c.id + (c.detail ? ' :: ' + c.detail : '') + '\n')
  process.exit(failed.length === 0 ? 0 : 1)
}

const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
const spec = lock.blender || {}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

// —— 1. 锁定清单形状 ——
const versionOk = typeof spec.version === 'string' && /^\d+\.\d+\.\d+$/.test(spec.version)
record(
  'LOCK-VERSION-EXACT',
  versionOk,
  versionOk ? 'Blender ' + spec.version : 'version must be an exact x.y.z patch (no ranges): ' + String(spec.version)
)

const downloads = spec.downloads || {}
const platforms = ['linux-x64', 'darwin-arm64', 'win32-x64']
const downloadProblems = []
for (const p of platforms) {
  const d = downloads[p]
  if (!d) downloadProblems.push(p + ': missing')
  else {
    if (!/^https:\/\//.test(String(d.url))) downloadProblems.push(p + ': url must be https')
    if (!/^[0-9a-f]{64}$/.test(String(d.sha256))) downloadProblems.push(p + ': sha256 must be 64 lowercase hex')
  }
}
record(
  'LOCK-DOWNLOADS',
  downloadProblems.length === 0,
  downloadProblems.join('; ') || platforms.length + ' platforms pinned'
)

const params = spec.exportParams || {}
const requiredParams = ['format', 'embedTextures', 'applyModifiers', 'exportAnimations', 'samplingRate', 'exportYUp']
const missingParams = requiredParams.filter((k) => params[k] === undefined)
record(
  'LOCK-EXPORT-PARAMS',
  missingParams.length === 0,
  missingParams.length === 0 ? requiredParams.join(',') : 'missing: ' + missingParams.join(',')
)

record(
  'LOCK-ENV-VAR',
  spec.binary && typeof spec.binary.envVar === 'string' && spec.binary.envVar.length > 0,
  (spec.binary && spec.binary.envVar) || 'binary.envVar missing'
)

// —— 2. 已提交产物的可移植复核（清单哈希 + 字节数 + GLB 结构） ——
const components = listComponents(root)
const assetProblems = []
let modelAssets = 0
for (const c of components) {
  let manifest
  try {
    manifest = JSON.parse(readFileSync(join(c.dir, 'manifest.json'), 'utf8'))
  } catch {
    continue
  }
  for (const a of manifest.assets || []) {
    if (a.kind !== 'model') continue
    modelAssets++
    const file = join(c.dir, a.path)
    if (!existsSync(file)) {
      assetProblems.push(c.id + ':' + a.path + ' missing')
      continue
    }
    const buf = readFileSync(file)
    if (sha256(buf) !== a.sha256) assetProblems.push(c.id + ':' + a.path + ' sha256 mismatch')
    if (buf.length !== a.bytes) assetProblems.push(c.id + ':' + a.path + ' bytes mismatch')
    try {
      const parsed = parseGlb(buf)
      if (parsed.counts.meshes < 1) assetProblems.push(c.id + ':' + a.path + ' has no meshes')
    } catch (err) {
      assetProblems.push(c.id + ':' + a.path + ' glb parse failed: ' + String((err && err.message) || err))
    }
  }
}
record(
  'ASSET-PORTABLE',
  assetProblems.length === 0,
  assetProblems.length === 0 ? modelAssets + ' committed model asset(s) consistent' : assetProblems.join('; ')
)

// —— 3. 构建清单里的每一件产物 ——
const sources = JSON.parse(readFileSync(sourcesPath, 'utf8'))
const jobProblems = []
for (const job of sources.jobs || []) {
  const dir = findComponentDir(root, job.component)
  if (!dir) {
    jobProblems.push(job.id + ': component not found (' + job.component + ')')
    continue
  }
  const file = join(dir, job.out)
  if (!existsSync(file)) {
    jobProblems.push(job.id + ': artifact missing (' + job.out + ')')
    continue
  }
  try {
    jobProblems.push(...assertStructure(parseGlb(readFileSync(file)), job.expect || {}, job.id))
  } catch (err) {
    jobProblems.push(job.id + ': ' + String((err && err.message) || err))
  }
}
record(
  'JOBS-PORTABLE',
  jobProblems.length === 0,
  jobProblems.length === 0 ? (sources.jobs || []).length + ' declared job(s) consistent' : jobProblems.join('; ')
)

if (!full) finish()

// —— 4. 完整管线层（需要 Blender） ——
const blender = describeBlender({ lock })
if (!blender.ok) {
  process.stderr.write('[blender-verify] ' + blender.message + '\n')
  process.exit(2)
}
record('BLENDER-BINARY', true, blender.version + ' @ ' + blender.path + ' (source ' + blender.source + ')')

const exportPy = join(here, 'export.py')
function runExport(scene, out, extra = []) {
  return spawnSync(
    blender.path,
    [
      '-b',
      '--factory-startup',
      '--python',
      exportPy,
      '--',
      '--scene',
      scene,
      '--out',
      out,
      '--lock',
      lockPath,
      ...extra
    ],
    { cwd: root, encoding: 'utf8', timeout: 30 * 60 * 1000 }
  )
}

mkdirSync(workDir, { recursive: true })

const exporterProbe = spawnSync(
  blender.path,
  ['-b', '--factory-startup', '--python', exportPy, '--', '--check-exporter'],
  { cwd: root, encoding: 'utf8', timeout: 5 * 60 * 1000 }
)
const exporterInfo = (() => {
  try {
    return JSON.parse(
      String(exporterProbe.stdout || '')
        .trim()
        .split('\n')
        .pop()
    )
  } catch {
    return null
  }
})()
record(
  'EXPORTER-AVAILABLE',
  exporterProbe.status === 0 && exporterInfo && exporterInfo.ok === true,
  exporterProbe.status === 0 ? 'io_scene_gltf2 callable' : String((exporterProbe.stderr || '').slice(-400))
)

const minimalScene = join(here, 'scenes/minimal.py')
const runA = join(workDir, 'minimal-a.glb')
const runB = join(workDir, 'minimal-b.glb')
rmSync(runA, { force: true })
rmSync(runB, { force: true })
const a = runExport(minimalScene, runA, ['--report', join(workDir, 'minimal-a.json')])
let structureOk = false
let structureDetail = 'export failed (exit ' + String(a.status) + '): ' + String((a.stderr || '').slice(-400))
if (a.status === 0 && existsSync(runA)) {
  try {
    const parsed = parseGlb(readFileSync(runA))
    const problems = assertStructure(parsed, { meshes: 1, animations: 1 }, 'minimal')
    structureOk = problems.length === 0
    structureDetail = problems.length === 0 ? JSON.stringify(parsed.counts) : problems.join('; ')
  } catch (err) {
    structureDetail = String((err && err.message) || err)
  }
}
record('MINIMAL-SCENE-STRUCTURE', structureOk, structureDetail)

// 异常必须非零退出：自己造一个会抛错的场景验证一次（不假设 Python 默认行为）
const badScene = join(workDir, 'bad-scene.py')
writeFileSync(badScene, 'def build(api):\n    raise RuntimeError("selfcheck-boom")\n')
const bad = runExport(badScene, join(workDir, 'bad.glb'))
record(
  'FAILURE-NONZERO-EXIT',
  bad.status !== 0,
  bad.status !== 0 ? 'exit ' + String(bad.status) + ' as required' : 'a raising scene must not exit 0'
)

// 字节稳定性：只作观测。不稳定不判失败（设计 §7.6），但必须把读数记下来。
const b = runExport(minimalScene, runB)
let stability = 'second export failed (exit ' + String(b.status) + ')'
let stable = null
if (b.status === 0 && existsSync(runA) && existsSync(runB)) {
  const shaA = sha256(readFileSync(runA))
  const shaB = sha256(readFileSync(runB))
  stable = shaA === shaB
  stability = stable
    ? 'two exports byte-identical (observation only)'
    : 'two exports differ (' + shaA.slice(0, 12) + ' vs ' + shaB.slice(0, 12) + ') — observation only, not a failure'
}
record('BYTE-STABILITY-OBSERVED', true, stability)
record('EXPORTER-VERSION', true, 'blender ' + blender.version + ', ' + stability + (stable === null ? '' : ''))

finish()
