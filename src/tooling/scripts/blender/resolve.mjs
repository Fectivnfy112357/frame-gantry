// Blender 二进制的解析与版本断言（设计 §7.2）。
//
// 解析顺序固定三步：环境变量 → 锁定清单里的平台默认路径 → 系统 PATH。
// 找到后必须跑 --version 并逐字比对完整版本三元组（不能用「包含」判断）：
// 同一台机器并存多个版本时，「系统路径里那个」未必是锁定的那个。
//
// 这个模块只被资产构建入口（build-assets / verify-pipeline）import。
// 渲染、校验、门禁路径不得 import 它，也不得探测 Blender（设计 §7.5）。

import { existsSync, statSync } from 'node:fs'
import { delimiter, join } from 'node:path'
import { spawnSync } from 'node:child_process'

const PLATFORM_KEYS = {
  'linux-x64': 'linux-x64',
  'linux-arm64': 'linux-arm64',
  'darwin-arm64': 'darwin-arm64',
  'darwin-x64': 'darwin-x64',
  'win32-x64': 'win32-x64'
}

export function platformKey(platform = process.platform, arch = process.arch) {
  return PLATFORM_KEYS[platform + '-' + arch] ?? platform + '-' + arch
}

/** 从 `Blender 4.5.17` / `4.5.17 LTS` 这类输出里取完整三元组；取不到返回 null。 */
export function parseVersionTriple(text) {
  const m = String(text || '').match(/(\d+)\.(\d+)\.(\d+)/)
  return m ? m[1] + '.' + m[2] + '.' + m[3] : null
}

function isExecutableFile(path) {
  try {
    if (!existsSync(path)) return false
    const st = statSync(path)
    if (!st.isFile()) return false
    return true
  } catch {
    return false
  }
}

function findOnPath(binName, env) {
  const dirs = String(env.PATH || '')
    .split(delimiter)
    .filter(Boolean)
  for (const dir of dirs) {
    const candidate = join(dir, binName)
    if (isExecutableFile(candidate)) return candidate
  }
  return null
}

/** 跑 `--version`；命令不存在/不可执行时返回 null（不抛：由调用方给统一错误）。 */
export function probeVersion(bin) {
  const res = spawnSync(bin, ['--version'], { encoding: 'utf8', timeout: 60000 })
  if (res.error) return null
  return parseVersionTriple((res.stdout || '') + (res.stderr || ''))
}

/**
 * 解析并断言。
 * @returns {{ok:true,path:string,source:string,version:string} | {ok:false,code:string,expected:string,checked:string[],actual?:string,path?:string,message:string}}
 */
export function describeBlender({
  lock,
  env = process.env,
  platform = process.platform,
  arch = process.arch,
  isExecutable = isExecutableFile,
  versionOf = probeVersion
}) {
  const spec = (lock && lock.blender) || {}
  const expected = spec.version
  const checked = []
  const key = platformKey(platform, arch)
  const envVar = (spec.binary && spec.binary.envVar) || 'BLENDER_BIN'

  const candidates = []
  if (env[envVar]) {
    candidates.push({ path: env[envVar], source: 'env:' + envVar })
    checked.push(envVar + '=' + env[envVar])
  } else {
    checked.push(envVar + ' (unset)')
  }
  const byPlatform = (spec.binary && spec.binary.byPlatform && spec.binary.byPlatform[key]) || []
  for (const p of byPlatform) {
    candidates.push({ path: p, source: 'lock:' + key })
    checked.push(p)
  }
  const fallback = findOnPath((spec.binary && spec.binary.pathFallback) || 'blender', env)
  if (fallback) {
    candidates.push({ path: fallback, source: 'PATH' })
    checked.push('PATH:' + fallback)
  } else {
    checked.push('PATH (' + ((spec.binary && spec.binary.pathFallback) || 'blender') + ')')
  }

  const executable = candidates.filter((c) => isExecutable(c.path))
  if (executable.length === 0) {
    return {
      ok: false,
      code: 'E_BLENDER_NOT_FOUND',
      expected,
      checked,
      message:
        'E_BLENDER_NOT_FOUND: Blender ' +
        expected +
        ' not found. Checked: ' +
        checked.join(' | ') +
        '. Install ' +
        expected +
        ' (see src/tooling/scripts/blender/blender.lock.json downloads) or set ' +
        envVar +
        ', then re-run. Refusing to continue: a build that silently keeps the old artifacts is worse than a failed build.'
    }
  }

  const versions = executable.map((c) => ({ ...c, version: versionOf(c.path) }))
  const match = versions.find((v) => v.version === expected)
  if (!match) {
    const actual = versions.map((v) => (v.version || 'unknown') + ' @ ' + v.path).join(' | ')
    return {
      ok: false,
      code: 'E_BLENDER_VERSION_MISMATCH',
      expected,
      actual,
      path: executable[0].path,
      checked,
      message:
        'E_BLENDER_VERSION_MISMATCH: expected Blender ' +
        expected +
        ' exactly, found ' +
        actual +
        '. Checked: ' +
        checked.join(' | ') +
        '. Install the locked patch version (a range is not accepted: exporter defaults change between patches).'
    }
  }
  return { ok: true, path: match.path, source: match.source, version: match.version }
}
