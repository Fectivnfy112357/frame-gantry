import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'
import { generateCapabilities } from './capabilities.mjs'
import { verifyBrowserPackageSources } from './browser-package-sources.mjs'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const destination = process.argv[2]
if (!destination) throw new Error('usage: node src/tooling/scripts/package-sdk.mjs <tarball-directory> [version]')
if (process.argv.length > 4) throw new Error('unexpected packaging argument')
const rootManifest = JSON.parse(await readFile(join(root, 'package.json'), 'utf8'))
const version = process.argv[3] ?? rootManifest.version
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
if (generateCapabilities(root) !== (await readFile(join(root, 'components/registry/capabilities.json'), 'utf8')))
  throw new Error('E_DOMAIN_CATALOG: run npm run registry:index')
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
  const standalone = await build({
    entryPoints: [join(root, 'packages/sdk/api/src/illustrate.ts')],
    outfile: join(apiDir, 'illustrate.js'),
    bundle: true,
    platform: 'node',
    format: 'esm',
    target: 'node22',
    metafile: true,
    banner: { js: CJS_SHIM }
  })
  for (const file of Object.keys(standalone.metafile.inputs)) {
    if (
      /(?:packages\/engine\/(?:scene3d|compiler)|node_modules\/(?:three(?:\/|-)|playwright|puppeteer|hyperframes))/.test(
        file
      )
    )
      throw new Error('E_SDK_STATIC_DEPENDENCY: ' + file)
  }
  // CLI 的实际分发单元（〔〕）：不是「仓库里的 CLI 路径」，而是装完之后能跑的 bin。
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
  // Node 端已打包。只有浏览器动态构建的入口及其依赖需要源码。
  const browser = await build({
    absWorkingDir: root,
    entryPoints: [
      'compiler/src/primitives/index.ts',
      'compiler/src/domain-mount.ts',
      'schema/src/results.ts',
      'schema/src/internal/errors.ts',
      // 安装态适配器直接消费这两个独立模块，页面入口不会传递引入。
      'authoring/src/geometry/boolean.ts',
      'authoring/src/typography/glyphs.ts',
      'compiler/src/adapters/vector-lanes.ts',
      'compiler/src/adapters/vector-page.ts',
      'compiler/src/adapters/three-page.ts',
      'compiler/src/adapters/pixi-page.ts',
      'compiler/src/adapters/pixi-core-shim.ts',
      'compiler/src/adapters/raster-page.ts',
      'scene3d/src/vendor-entry.ts',
      'scene3d/src/three-global-shim.ts',
      'scene3d/src/geometry/drawn-bounds.ts',
      'scene3d/src/lighting/shadow-binding.ts',
      'scene3d/src/lighting/studio.ts',
      'authoring/src/vendor-entry.ts',
      'authoring/src/internal.ts',
      'raster/src/browser.ts',
      'det/src/index.ts',
      'game/src/index.ts',
      'game/src/preview-page.ts'
    ].map((file) => join('packages/engine', file)),
    bundle: true,
    platform: 'browser',
    packages: 'external',
    metafile: true,
    write: false,
    outdir: stage
  })
  const sources = Object.keys(browser.metafile.inputs)
  for (const path of sources) {
    if (!path.startsWith('packages/engine/')) throw new Error('unexpected browser input: ' + path)
    await cp(join(root, path), join(stage, path))
  }
  for (const name of ['authoring', 'raster', 'det', 'game', 'schema', 'scene3d']) {
    const path = join('packages/engine', name, 'package.json')
    await cp(join(root, path), join(stage, path))
  }
  await verifyBrowserPackageSources(stage, browser.metafile)
  await cp(join(root, 'components'), join(stage, 'components'), {
    recursive: true,
    filter: (path) =>
      !path.includes('/components/registry/') || path.endsWith('/index.json') || path.endsWith('/capabilities.json')
  })
  await cp(
    join(root, 'packages/sdk/api/examples/authoring/part-pattern'),
    join(stage, 'examples/authoring/part-pattern'),
    {
      recursive: true
    }
  )
  await cp(join(root, 'packages/sdk/api/examples/scenery'), join(stage, 'examples/scenery'), { recursive: true })
  await cp(join(root, 'packages/sdk/api/docs/assembly-sdk.md'), join(stage, 'SDK.md'))
  // describe() 动态读取这些数据，esbuild 的浏览器依赖图不包含文件系统读取。
  for (const path of ['packages/engine/authoring/catalog.json', 'packages/engine/schema/src/json-schema/docs']) {
    await cp(join(root, path), join(stage, path), { recursive: true })
  }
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
  // 保持 describe() 的示例路径在源码和安装包中都能直接解析。
  const examples = new Set(JSON.parse(describeJson).namespaces.flatMap((entry) => entry.examples))
  for (const path of examples) {
    if (!/^packages\/sdk\/api\/examples\/(authoring|primitives)\/[a-z0-9-]+$/.test(path))
      throw new Error('Invalid SDK example directory: ' + path)
    await cp(join(root, path), join(stage, path), { recursive: true })
  }
  const lock = JSON.parse(await readFile(join(root, 'package-lock.json'), 'utf8'))
  const dev = rootManifest.devDependencies
  const runtimeDependencies = Object.fromEntries(
    [
      '@thi.ng/pixel-dither',
      '@thi.ng/rasterize',
      'esbuild',
      'fontkit',
      'gsap',
      'hyperframes',
      'pixi-filters',
      'pixi.js',
      'puppeteer-core',
      'three',
      'three-bvh-csg',
      'three-mesh-bvh',
      'zod'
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
        exports: { '.': './packages/sdk/api/src/index.js', './illustrate': './packages/sdk/api/src/illustrate.js' },
        // 唯一 CLI 入口：安装后直接 `framegantry`，不靠 postinstall 复制、不软链。
        bin: { framegantry: './packages/sdk/cli/src/index.js' },
        files: [
          'packages/sdk/api/src/index.js',
          'packages/sdk/api/src/illustrate.js',
          'packages/sdk/api/examples/**',
          'packages/sdk/cli/src/index.js',
          'packages/engine/**',
          'components/**',
          'examples/scenery/**',
          'examples/authoring/part-pattern/**',
          'SDK.md',
          'DESCRIBE.json'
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
