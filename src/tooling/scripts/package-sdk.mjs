import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const destination = process.argv[2]
if (!destination) throw new Error('usage: node src/tooling/scripts/package-sdk.mjs <tarball-directory> [version]')
const version = process.argv[3] ?? '0.1.1-local.11'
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
    entryPoints: [join(root, 'packages/sdk/api/src/index.ts')],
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
    entryPoints: [join(root, 'packages/sdk/cli/src/index.ts')],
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
  await cp(join(root, 'components'), join(stage, 'components'), { recursive: true })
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
          'components/**'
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
