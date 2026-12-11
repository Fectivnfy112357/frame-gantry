import { cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmpdir } from 'node:os'
import { build } from 'esbuild'

const root = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')
const destination = process.argv[2]
if (!destination) throw new Error('usage: node src/tooling/scripts/package-sdk.mjs <tarball-directory> [version]')
const version = process.argv[3] ?? '0.1.1-local.6'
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
    banner: {
      js: "import{createRequire as __fgCreateRequire}from'node:module';const require=__fgCreateRequire(import.meta.url);"
    }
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
        files: ['packages/sdk/api/src/index.js', 'packages/engine/**', 'components/**'],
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
