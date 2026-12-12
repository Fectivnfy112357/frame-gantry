import { cp, mkdir, mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const destination = process.argv[2]
if (!destination) throw new Error('usage: node src/tooling/scripts/package-sdk.mjs <tarball-directory> [version]')
const version = process.argv[3] ?? '0.1.1-local.11'
// 候选面（QP4-04）：只打装配唯一入口、过滤掉手写宿主 DOM 的旧组件、随包携带自述/升级稿。
const candidate = process.argv[4] === 'candidate'
// 打包后的 ESM 里，个别被内联的依赖仍按 CJS 读 __filename/__dirname。
// 不能声明成 const（会与依赖里已声明的同名标识符冲突），挂到 globalThis：
// ESM 里未声明的名字会回落到全局对象，读得到就够，不抢别人的声明。
const CJS_SHIM =
  "import{createRequire as __fgCreateRequire}from'node:module';" +
  "import{fileURLToPath as __fgFileURLToPath}from'node:url';" +
  "import{dirname as __fgDirname}from'node:path';" +
  'const require=__fgCreateRequire(import.meta.url);' +
  'globalThis.__filename=globalThis.__filename??__fgFileURLToPath(import.meta.url);' +
  'globalThis.__dirname=globalThis.__dirname??__fgDirname(globalThis.__filename);'
const stage = await mkdtemp(join(tmpdir(), 'framegantry-sdk-pack-'))
const packDestination = resolve(destination)
await mkdir(packDestination, { recursive: true })
try {
  const apiDir = join(stage, 'packages/sdk/api/src')
  await mkdir(apiDir, { recursive: true })
  await build({
    entryPoints: [join(root, candidate ? 'packages/sdk/api/src/assembly-entry.ts' : 'packages/sdk/api/src/index.ts')],
    outfile: join(apiDir, 'index.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    external: ['esbuild'],
    banner: { js: CJS_SHIM }
  })
  // CLI 的实际分发单元（QP4-04〔R3〕）：不是「仓库里的 CLI 路径」，而是装完之后能跑的 bin。
  // 落点刻意与仓库同深度（packages/sdk/cli/src/index.js）：CLI 用 `new URL('../../../../', import.meta.url)`
  // 求 toolchainRoot，深度变了它就会指到包外——这里不改 CLI 的求根逻辑，改打包落点。
  const cliDir = join(stage, 'packages/sdk/cli/src')
  await mkdir(cliDir, { recursive: true })
  await build({
    entryPoints: [join(root, candidate ? 'packages/sdk/cli/src/assembly-entry.ts' : 'packages/sdk/cli/src/index.ts')],
    outfile: join(cliDir, 'index.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    // esbuild 的 JS API 不能在被打包的文件里跑（它自己会拒绝）；与 API bundle 同口径外置。
    external: ['esbuild'],
    // shebang 必须在第一行，否则 npm 的 bin shim 会用 sh 去跑 ESM。
    banner: { js: '#!/usr/bin/env node\n' + CJS_SHIM }
  })
  await cp(join(root, 'packages/engine'), join(stage, 'packages/engine'), { recursive: true })
  if (!candidate) {
    await cp(join(root, 'components'), join(stage, 'components'), { recursive: true })
  } else {
    // 逐枚组件判定：写宿主元素/自建 canvas 的旧组件不随包；按 K1 明确拒绝并记录缺的原子与归属。
    await cp(join(root, 'components/themes'), join(stage, 'components/themes'), { recursive: true })
    const groups = (await readdir(join(root, 'components'), { withFileTypes: true })).filter(
      (d) => d.isDirectory() && d.name !== 'themes' && d.name !== 'registry'
    )
    const allowed = new Set()
    const rejected = {}
    for (const g of groups) {
      const names = (await readdir(join(root, 'components', g.name), { withFileTypes: true })).filter((d) =>
        d.isDirectory()
      )
      for (const n of names) {
        const dir = join(root, 'components', g.name, n.name)
        let manifest
        try {
          manifest = JSON.parse(await readFile(join(dir, 'manifest.json'), 'utf8'))
        } catch {
          continue
        }
        let src = ''
        for (const rel of ['src/index.ts', 'src/index.js']) {
          try {
            src = await readFile(join(dir, rel), 'utf8')
            break
          } catch {
            // 组件可能只有 .ts 或只有 .js：两种都试，取存在的那个
          }
        }
        const ownCanvas = /createElement\(\s*['"]canvas['"]\s*\)/.test(src)
        // 与候选宿主的 blocked 表同一能力面：任何写宿主 DOM 的方法/属性都算手画
        const hostWrite =
          /el\.(?:innerHTML|outerHTML|innerText|textContent|style|classList|dataset|appendChild|insertAdjacentHTML|insertAdjacentText|insertBefore|removeChild|replaceChild|querySelector|querySelectorAll|getContext|getBoundingClientRect|setAttribute|getAttribute|removeAttribute|addEventListener|removeEventListener|append|prepend|after|before|remove|children|firstChild|parentNode|clientWidth|clientHeight|offsetWidth|offsetHeight)\b/.test(
            src
          )
        if (ownCanvas || hostWrite) {
          rejected[manifest.id] = ownCanvas
            ? {
                reason:
                  'legacy component builds its own canvas and draws with a 2D context; candidate allows only engine atoms',
                missingAtom: 'pixi.texture-source',
                ...(hostWrite
                  ? {
                      missingAtoms: ['pixi.texture-source', 'dom.declared-tree'],
                      workItems: ['QP3 (design D2/D7)', 'QP1-02 (design D2)']
                    }
                  : {}),
                workItem: 'QP3 (design D2/D7)',
                source: 'components/' + g.name + '/' + n.name + '/src'
              }
            : {
                reason: 'legacy component writes the host element; candidate allows only engine atoms',
                missingAtom: 'dom.declared-tree',
                workItem: 'QP1-02 (design D2)',
                source: 'components/' + g.name + '/' + n.name + '/src'
              }
          if (ownCanvas && hostWrite && rejected[manifest.id] && !rejected[manifest.id].missingAtoms) {
            rejected[manifest.id].missingAtoms = ['pixi.texture-source', 'dom.declared-tree']
            rejected[manifest.id].workItems = ['QP3 (design D2/D7)', 'QP1-02 (design D2)']
          }
          continue
        }
        allowed.add(manifest.id)
        const dst = join(stage, 'components', g.name, n.name)
        await mkdir(dst, { recursive: true })
        await cp(dir, dst, { recursive: true })
      }
    }
    const repoIndex = JSON.parse(await readFile(join(root, 'components/registry/index.json'), 'utf8'))
    await mkdir(join(stage, 'components/registry'), { recursive: true })
    await writeFile(
      join(stage, 'components/registry/index.json'),
      JSON.stringify(
        {
          indexVersion: repoIndex.indexVersion,
          generatedAt: new Date().toISOString(),
          entries: repoIndex.entries.filter((e) => allowed.has(e.id))
        },
        null,
        2
      ) + '\n'
    )
    await writeFile(join(stage, 'components/registry/rejected.json'), JSON.stringify(rejected, null, 2) + '\n')
    await cp(join(root, 'packages/sdk/api/docs/assembly-sdk.md'), join(stage, 'SDK.md'))
    await cp(join(root, 'packages/sdk/api/docs/upgrade-1.0.md'), join(stage, 'UPGRADE.md'))
    // 引擎事实从同一份 describe() 导出，升级稿/自述只引用不复制。
    const describeJson = execFileSync(
      process.execPath,
      [
        '--experimental-strip-types',
        '-e',
        'import { describe } from ' +
          JSON.stringify(join(root, 'packages/sdk/api/src/describe.ts')) +
          '; process.stdout.write(JSON.stringify(describe(), null, 2))'
      ],
      { cwd: root, encoding: 'utf8' }
    )
    await writeFile(join(stage, 'DESCRIBE.json'), describeJson + '\n')
  }
  const rootManifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
  const dev = rootManifest.devDependencies
  const runtimeDependencies = Object.fromEntries(
    [
      'esbuild',
      'gsap',
      'hyperframes',
      'pixi-filters',
      'pixi.js',
      'puppeteer-core',
      'three',
      'three-bvh-csg',
      'three-mesh-bvh'
    ].map((name) => [name, lock.packages['node_modules/' + name]?.version ?? dev[name]])
  )
  await writeFile(
    join(stage, 'package.json'),
    JSON.stringify(
      {
        name: '@framegantry/sdk',
        version,
        description: 'Self-contained FrameGantry SDK with its engine toolchain and built-in component registry',
        type: 'module',
        exports: { '.': './packages/sdk/api/src/index.js' },
        // 唯一 CLI 入口：安装后直接 `framegantry`，不靠 postinstall 复制、不软链。
        bin: { framegantry: './packages/sdk/cli/src/index.js' },
        files: [
          'packages/sdk/api/src/index.js',
          'packages/sdk/cli/src/index.js',
          'packages/engine/**',
          'components/**',
          ...(candidate ? ['SDK.md', 'UPGRADE.md', 'DESCRIBE.json'] : [])
        ],
        dependencies: runtimeDependencies,
        engines: { node: '>=22.18.0' }
      },
      null,
      2
    ) + '\n'
  )
  execFileSync('npm', ['pack', '--pack-destination', packDestination, '--silent'], { cwd: stage, stdio: 'inherit' })
} finally {
  await rm(stage, { recursive: true, force: true })
}
