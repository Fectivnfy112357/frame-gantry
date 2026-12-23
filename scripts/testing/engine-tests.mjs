import { spawnSync } from 'node:child_process'
import { globSync, readFileSync } from 'node:fs'
import { dirname, resolve, relative, sep } from 'node:path'
import { preProcessFile } from 'typescript'

// 捕获共享 render.lock。角色和摄影机逐帧求解用墙钟计时，抢占也会消耗原有 4 ms 预算。
// 沿测试目录的静态依赖找到这些调用者，保留产品预算和测试断言。
process.env.NODE_COMPILE_CACHE ??= resolve('out/.node-cache')
const files = new Map()
const portable = (path) => path.split(sep).join('/')
function needsIsolation(file, includeCapture = file.startsWith('tests/contract/'), ancestors = new Set()) {
  if (ancestors.has(file)) return false
  if (!files.has(file)) {
    const source = readFileSync(file, 'utf8')
    files.set(file, {
      captures: /\b(renderArtifact|renderFrames|buildHyperframesArgv)\b/.test(source),
      timedSolver: /\b(solveCharacter|solveCamera(?:Doc)?)\b|\[\s*['"]doc\.(character|camera)['"]\s*\]/.test(source),
      deps: preProcessFile(source, true, true)
        .importedFiles.map(({ fileName }) => fileName)
        .filter((name) => name.startsWith('.') && /\.(ts|mjs)$/.test(name))
        .map((name) => portable(relative(process.cwd(), resolve(dirname(file), name))))
        .filter((path) => path.startsWith('tests/'))
    })
  }
  const { captures, timedSolver, deps } = files.get(file)
  ancestors.add(file)
  return (
    timedSolver || (includeCapture && captures) || deps.some((dep) => needsIsolation(dep, includeCapture, ancestors))
  )
}
const args = process.argv.slice(2)
const patterns = ['tests/contract/**/*.test.ts', 'tests/contract/**/*.test.mjs']
if (!args.includes('--contract')) patterns.push('tests/unit/**/*.test.ts')
const selected = globSync(patterns).map(portable).sort()
if (!selected.length) throw Error('no engine tests discovered')
const concurrent = [],
  exclusive = []
for (const file of selected) (needsIsolation(file) ? exclusive : concurrent).push(file)
if (args.includes('--list')) {
  console.log(JSON.stringify({ concurrent, exclusive }, null, 2))
} else {
  const options = args.filter((arg) => arg !== '--contract')
  for (const [group, flags] of [
    [concurrent, []],
    [exclusive, ['--test-concurrency=1']]
  ]) {
    if (!group.length) continue
    const run = spawnSync(process.execPath, ['--test', '--experimental-strip-types', ...options, ...flags, ...group], {
      stdio: 'inherit'
    })
    if (run.error) throw run.error
    if (run.signal) throw Error('engine tests interrupted by ' + run.signal)
    if (run.status) process.exitCode = run.status
  }
}
