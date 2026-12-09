#!/usr/bin/env node
// Blender 资产批量构建（设计 §7.3）：扫构建清单 → 调 export.py → 校验产物结构 → 写回登记。
//
// 三条规则（缺一条这套管线就会变成「看起来成功」）：
//  1. fail-closed：缺 Blender / 版本不符 / 导出失败 / 产物结构不符 → 非零退出，且**一个文件都不写**；
//     绝不拿旧产物冒充构建成功，也绝不回退到程序化几何（要换来源必须作者显式改清单）。
//  2. 导出与构建分离：export.py 只做「一份场景脚本 → 一个 .glb」；批量、校验、登记都在这里。
//  3. 只登记哈希与字节数：产物来源不进门禁（设计 §7.4），所以这里也不写 provenance 字段。
//
// 用法：
//   node src/tooling/scripts/blender/build-assets.mjs                # 按清单重建全部资产
//   node src/tooling/scripts/blender/build-assets.mjs --only <id>    # 只重建一个
//   node src/tooling/scripts/blender/build-assets.mjs --portable     # 不调 Blender，只复核已提交产物
//   node ... --root <dir> --sources <file> --exporter <path>         # 夹具/自检用

import { createHash } from 'node:crypto'
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { spawnSync } from 'node:child_process'
import { findComponentDir } from '../../../../packages/engine/registry/src/loader.ts'
import { assertStructure, parseGlb } from './glb.mjs'
import { describeBlender } from './resolve.mjs'

const here = fileURLToPath(new URL('.', import.meta.url))
const repoRoot = resolve(here, '../../../..')

function arg(name, fallback = null) {
  const i = process.argv.indexOf('--' + name)
  return i >= 0 ? (process.argv[i + 1] ?? '') : fallback
}
function flag(name) {
  return process.argv.includes('--' + name)
}
function die(message, code = 1) {
  process.stderr.write('[blender-build] ' + message + '\n')
  process.exit(code)
}
const sha256 = (buf) => createHash('sha256').update(buf).digest('hex')

const root = resolve(arg('root', repoRoot))
const lockPath = resolve(arg('lock', join(root, 'src/tooling/scripts/blender/blender.lock.json')))
const sourcesPath = resolve(arg('sources', join(root, 'src/tooling/scripts/blender/blender.sources.json')))
const outDir = resolve(arg('out', join(root, 'out/blender-build')))
const only = arg('only')
const portable = flag('portable')
const json = flag('json')

const lock = JSON.parse(readFileSync(lockPath, 'utf8'))
const sources = JSON.parse(readFileSync(sourcesPath, 'utf8'))
const jobs = (sources.jobs || []).filter((j) => !only || j.id === only)
if (only && jobs.length === 0) die('E_BLENDER_JOB_UNKNOWN: no job with id ' + only, 2)

// 多根解析（生产根优先、测试根兜底），与编译期用的是同一个函数：
// 目录名不等于组件 id（components/shots/asset3d 的 id 是 shot.asset3d），按 manifest.id 找。
function componentDir(id) {
  return findComponentDir(root, id)
}

/** 已提交产物的复核：存在性 + 哈希 + 字节数 + GLB 结构。可移植层与构建后都跑同一段。 */
function verifyArtifact(job, dir) {
  const file = join(dir, job.out)
  const problems = []
  if (!existsSync(file)) return { id: job.id, ok: false, problems: ['artifact missing: ' + job.out] }
  const buf = readFileSync(file)
  const manifest = JSON.parse(readFileSync(join(dir, 'manifest.json'), 'utf8'))
  const entry = (manifest.assets || []).find((a) => a.path === job.out)
  if (!entry) problems.push('manifest.assets[] has no entry for ' + job.out)
  else {
    if (entry.sha256 !== sha256(buf)) problems.push('sha256 mismatch for ' + job.out)
    if (entry.bytes !== buf.length)
      problems.push('bytes mismatch for ' + job.out + ' (manifest ' + entry.bytes + ', disk ' + buf.length + ')')
  }
  let parsed = null
  try {
    parsed = parseGlb(buf)
    problems.push(...assertStructure(parsed, job.expect || {}, job.id))
  } catch (err) {
    problems.push('glb parse failed: ' + String(err && err.message ? err.message : err))
  }
  return { id: job.id, ok: problems.length === 0, problems, parsed }
}

if (portable) {
  const results = []
  for (const job of jobs) {
    const dir = componentDir(job.component)
    results.push(
      dir ? verifyArtifact(job, dir) : { id: job.id, ok: false, problems: ['component not found: ' + job.component] }
    )
  }
  const failed = results.filter((r) => !r.ok)
  if (json) process.stdout.write(JSON.stringify({ mode: 'portable', jobs: results }, null, 2) + '\n')
  else
    for (const r of results)
      process.stdout.write((r.ok ? 'PASS ' : 'FAIL ') + r.id + (r.ok ? '' : ' :: ' + r.problems.join('; ')) + '\n')
  process.exit(failed.length === 0 ? 0 : 1)
}

// —— 完整构建 ——
// --exporter 是自检/夹具用的显式覆盖（假导出器没有版本可断言）；
// 正常路径仍然走「环境变量 → 锁定清单路径 → PATH」并做版本三元组断言。
const exporterOverride = arg('exporter')
const blender = exporterOverride
  ? { ok: true, path: exporterOverride, source: 'cli:--exporter', version: 'override' }
  : describeBlender({ lock })
if (!blender.ok) die(blender.message, 2)
if (jobs.length === 0) {
  process.stdout.write('[blender-build] no jobs declared in ' + sourcesPath + ' (portable self-check still applies)\n')
  process.exit(0)
}

const exportPy = join(here, 'export.py')
const exporterArg = blender.path
const isScript = /\.(mjs|js)$/.test(exporterArg)
mkdirSync(outDir, { recursive: true })

// 第一阶段：全部导出到临时目录并校验结构。任何一件失败就中止，仓库里一个字节都没动。
const staged = []
for (const job of jobs) {
  const dir = componentDir(job.component)
  if (!dir) die('E_BLENDER_COMPONENT_UNKNOWN: ' + job.component, 2)
  const scriptPath = resolve(root, job.script)
  if (!existsSync(scriptPath)) die('E_BLENDER_SCENE_MISSING: ' + job.script, 2)
  const stagedFile = join(outDir, job.id + '.glb')
  const cmd = isScript ? process.execPath : exporterArg
  const args = isScript ? [exporterArg] : []
  args.push(
    '-b',
    '--factory-startup',
    '--python',
    exportPy,
    '--',
    '--scene',
    scriptPath,
    '--out',
    stagedFile,
    '--lock',
    lockPath
  )
  const res = spawnSync(cmd, args, { cwd: root, encoding: 'utf8', timeout: 30 * 60 * 1000 })
  if (res.error || res.status !== 0) {
    die(
      'E_BLENDER_EXPORT_FAILED: job ' +
        job.id +
        ' (exit ' +
        String(res.status) +
        ')\n' +
        String((res.stderr || '') + (res.stdout || '')).slice(-2000),
      1
    )
  }
  const buf = readFileSync(stagedFile)
  const parsed = parseGlb(buf)
  const problems = assertStructure(parsed, job.expect || {}, job.id)
  if (problems.length > 0) die('E_BLENDER_STRUCTURE: ' + problems.join('; '), 1)
  staged.push({ job, dir, stagedFile, bytes: buf.length, sha256: sha256(buf), parsed })
}

// 第二阶段：产物入库 + 写回清单登记（只改 path 命中的那一条的 sha256/bytes，其余字段不动）。
// 先登记计划全部算完再落盘，避免「清单写了一半」的中间态。
const plans = staged.map((s) => {
  const manifestPath = join(s.dir, 'manifest.json')
  const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
  const assets = Array.isArray(manifest.assets) ? manifest.assets.slice() : []
  const idx = assets.findIndex((a) => a.path === s.job.out)
  const entry = {
    path: s.job.out,
    sha256: s.sha256,
    bytes: s.bytes,
    required: s.job.required !== false,
    kind: s.job.kind || 'model'
  }
  if (idx >= 0) assets[idx] = { ...assets[idx], ...entry }
  else assets.push(entry)
  return { ...s, manifestPath, manifest: { ...manifest, assets } }
})
for (const p of plans) {
  copyFileSync(p.stagedFile, join(p.dir, p.job.out))
  writeFileSync(p.manifestPath, JSON.stringify(p.manifest, null, 2) + '\n')
}

const report = plans.map((p) => ({
  id: p.job.id,
  component: p.job.component,
  out: p.job.out,
  bytes: p.bytes,
  sha256: p.sha256,
  counts: p.parsed.counts
}))
if (json)
  process.stdout.write(JSON.stringify({ mode: 'build', blender: blender.version, jobs: report }, null, 2) + '\n')
else
  for (const r of report)
    process.stdout.write(
      'PASS ' + r.id + ' -> ' + r.out + ' (' + r.bytes + ' bytes, sha256 ' + r.sha256.slice(0, 12) + ')\n'
    )
process.stdout.write('[blender-build] done with Blender ' + blender.version + '\n')
