/**
 * 检查安装后的组件根优先级与拒绝场景：默认随包根、项目根覆盖、额外根、断点拒绝。
 *
 * 每例都只用**安装后的** CLI 与包内组件；工程目录里没有仓库源码。
 * 判据不是「跑通了」，而是「哪个根赢了、拒绝落在哪一段、退出码是多少」都能从输出里读出来。
 *
 * 用法：node src/tooling/scripts/installed-roots.mjs --project <installed-dir> --out <dir>
 */
import { spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'

const args = process.argv.slice(2)
const opt = (name, fallback) => {
  const i = args.indexOf('--' + name)
  return i >= 0 && args[i + 1] !== undefined ? args[i + 1] : fallback
}
const projectDir = resolve(opt('project', ''))
const outDir = resolve(opt('out', 'out/installed-sdk/roots'))
const pkgDir = join(projectDir, 'node_modules/@framegantry/sdk')
const bin = join(projectDir, 'node_modules/.bin/framegantry')
if (!existsSync(bin)) throw new Error('no installed CLI at ' + bin)
mkdirSync(outDir, { recursive: true })

const BASE = {
  assemblyVersion: 'qpa/1.1.0',
  composition: { id: 'installed-roots', width: 320, height: 180, fps: 24, durationFrames: 3, seed: 9 },
  theme: { base: 'dark-grid' }
}

function run(name, doc) {
  const dir = join(outDir, name)
  rmSync(dir, { recursive: true, force: true })
  mkdirSync(dir, { recursive: true })
  const docPath = join(dir, 'assembly.json')
  writeFileSync(docPath, JSON.stringify(doc, null, 2) + '\n')
  const proc = spawnSync(bin, ['render', '--assembly', docPath, '--json', '--out', join(dir, 'run')], {
    cwd: projectDir,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    timeout: 600000
  })
  const line = (proc.stdout ?? '').split('\n').find((l) => l.trim().startsWith('{'))
  const payload = line ? JSON.parse(line) : null
  return {
    name,
    exitCode: proc.status,
    frames: payload?.frames ?? 0,
    credentialDigest: payload?.credentialDigest ?? null,
    outDir: payload?.outDir ?? null,
    stderr: (proc.stderr ?? '').trim().slice(0, 1200),
    stdout: (proc.stdout ?? '').trim().slice(0, 1200)
  }
}

const results = []

// ① 默认随包根：工程里没有 components/，组件来自安装包。
results.push({
  ...run('default-packaged-root', {
    ...BASE,
    components: [
      {
        path: 'a',
        component: { id: 'layout.title-card', version: '1.0.0' },
        stage: 'dom',
        startFrame: 0,
        durationFrames: 3
      }
    ]
  }),
  expect: 'exit 12 + frames 3（随包根可用）'
})

// ② 项目根覆盖：工程里放一份**故意写坏**的同 id 组件。若项目根优先，编译会指向工程内的路径并拒绝。
const projComponents = join(projectDir, 'components')
rmSync(projComponents, { recursive: true, force: true })
mkdirSync(join(projComponents, 'layouts/title-card'), { recursive: true })
const brokenDir = join(projComponents, 'layouts/title-card')
cpSync(join(pkgDir, 'components/layouts/title-card/src'), join(brokenDir, 'src'), { recursive: true })
const manifest = JSON.parse(readFileSync(join(pkgDir, 'components/layouts/title-card/manifest.json'), 'utf8'))
writeFileSync(join(brokenDir, 'manifest.json'), JSON.stringify({ ...manifest, version: '9.9.9' }, null, 2) + '\n')
results.push({
  ...run('project-root-shadows', {
    ...BASE,
    components: [
      {
        path: 'a',
        component: { id: 'layout.title-card', version: '1.0.0' },
        stage: 'dom',
        startFrame: 0,
        durationFrames: 3
      }
    ]
  }),
  expect: '拒绝并指向工程内 components/layouts/title-card（项目根优先，且版本不回落）'
})
rmSync(projComponents, { recursive: true, force: true })

// ③ 额外根：额外根里的组件只有额外根有（随包没有），用 roots.extras 声明。
const extraRoot = join(projectDir, 'extra-components')
rmSync(extraRoot, { recursive: true, force: true })
mkdirSync(join(extraRoot, 'layouts/installed-extra'), { recursive: true })
cpSync(join(pkgDir, 'components/layouts/title-card/src'), join(extraRoot, 'layouts/installed-extra/src'), {
  recursive: true
})
const extraManifest = JSON.parse(readFileSync(join(pkgDir, 'components/layouts/title-card/manifest.json'), 'utf8'))
writeFileSync(
  join(extraRoot, 'layouts/installed-extra/manifest.json'),
  JSON.stringify({ ...extraManifest, id: 'layout.installed-extra', version: '1.0.0' }, null, 2) + '\n'
)
results.push({
  ...run('extra-root', {
    ...BASE,
    roots: { extras: [extraRoot] },
    components: [
      {
        path: 'a',
        component: { id: 'layout.installed-extra', version: '1.0.0' },
        stage: 'dom',
        startFrame: 0,
        durationFrames: 3
      }
    ]
  }),
  expect: 'exit 12 + frames 3（额外根参与解析）'
})
rmSync(extraRoot, { recursive: true, force: true })

// ④ 断点拒绝：引用不存在的组件 → 编译拒绝（CLI 11），且不产生帧。
results.push({
  ...run('unknown-component', {
    ...BASE,
    components: [
      {
        path: 'a',
        component: { id: 'layout.does-not-exist', version: '1.0.0' },
        stage: 'dom',
        startFrame: 0,
        durationFrames: 3
      }
    ]
  }),
  expect: 'exit 11（F3 拒绝）+ 无帧 + 失败码与指针'
})

// ⑤ 断点拒绝：版本不符（包里有 1.0.0，声明 2.0.0）→ 同样在编译期拒绝，不回落。
results.push({
  ...run('version-mismatch', {
    ...BASE,
    components: [
      {
        path: 'a',
        component: { id: 'layout.title-card', version: '2.0.0' },
        stage: 'dom',
        startFrame: 0,
        durationFrames: 3
      }
    ]
  }),
  expect: 'exit 11 + 无帧（版本不回落）'
})

writeFileSync(
  join(outDir, 'roots.json'),
  JSON.stringify({ generatedAt: new Date().toISOString(), projectDir, cases: results }, null, 2) + '\n'
)
for (const r of results) {
  console.log(r.name, 'exit=' + r.exitCode, 'frames=' + r.frames)
  if (r.stderr) console.log('  stderr:', r.stderr.split('\n')[0].slice(0, 220))
}
