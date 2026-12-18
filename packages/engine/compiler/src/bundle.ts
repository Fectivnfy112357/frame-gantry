import { existsSync, readFileSync, realpathSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { build, buildSync } from 'esbuild'
import type { Plugin } from 'esbuild'
import { sha256Hex } from '@framegantry/schema'
import { SCENE_INPUT_BINDING, SCENE_PRODUCER_EXPORT } from './scene-input-binding.ts'

export interface BundleResult {
  text: string
  digest: string
  /** esbuild metafile 的输入清单：出现 node_modules/<宿主包> 即说明被内联 */
  inputs: string[]
}

/**
 * 每组件单文件 bundle。format=iife + globalName：宿主按「先挂全局、后截图」的顺序执行，
 * 避免 type=module 的异步加载把首帧抢在 mount 之前（这正是 SIL-01 那类静默失败的温床）。
 */
export async function bundleComponent(
  entry: string,
  globalName: string
): Promise<BundleResult & { sceneBinding?: string }> {
  const sceneBinding = readSceneProducerDeclaration(entry)
  const bindingFile = resolve(dirname(entry), SCENE_INPUT_BINDING)
  const result = await build({
    ...componentOptions(entry, globalName),
    ...(sceneBinding === undefined
      ? {}
      : {
          // The release metadata and the emitted IIFE must use the same bytes.
          plugins: [
            {
              name: 'scene-producer-snapshot',
              setup(program) {
                program.onLoad({ filter: /scene-inputs\.json$/ }, ({ path }) => {
                  if (path === bindingFile) return { contents: sceneBinding, loader: 'json', resolveDir: dirname(path) }
                })
              }
            }
          ]
        })
  })
  if (sceneBinding !== undefined && !emitsBinding(result.metafile, bindingFile))
    throw new Error('E_SCENE_PREPARATION: producer declaration is not in the component bundle')
  return { ...componentResult(result, globalName), ...(sceneBinding === undefined ? {} : { sceneBinding }) }
}

function emitsBinding(metafile: import('esbuild').Metafile | undefined, file: string, named = false) {
  return Object.values(metafile?.outputs ?? {}).some(
    ({ exports: names, inputs }) =>
      (!named || names.includes(SCENE_PRODUCER_EXPORT)) &&
      Object.entries(inputs).some(([path, { bytesInOutput }]) => bytesInOutput > 0 && resolve(path) === file)
  )
}

/** The reserved export is a producer registration, not an inference from
 * possible source calls. esbuild reports only linked exports and emitted inputs. */
export function readSceneProducerDeclaration(entry: string): string | undefined {
  const bindingFile = resolve(dirname(entry), SCENE_INPUT_BINDING)
  if (!existsSync(bindingFile)) return
  const { globalName: _name, ...options } = componentOptions(entry, '')
  const result = buildSync({ ...options, format: 'esm' })
  const exports = Object.values(result.metafile?.outputs ?? {}).flatMap((row) => row.exports)
  if (!exports.includes(SCENE_PRODUCER_EXPORT)) return
  if (
    realpathSync(bindingFile) !== resolve(realpathSync(dirname(entry)), SCENE_INPUT_BINDING) ||
    !emitsBinding(result.metafile, bindingFile, true)
  )
    throw new Error('E_SCENE_PREPARATION: producer must export its local ' + SCENE_INPUT_BINDING)
  return readFileSync(bindingFile, 'utf8')
}

function componentOptions(entry: string, globalName: string) {
  return {
    entryPoints: [entry] as string[],
    bundle: true,
    write: false,
    format: 'iife',
    globalName,
    platform: 'browser',
    target: 'es2022',
    legalComments: 'none',
    metafile: true,
    logLevel: 'silent'
  } as const satisfies import('esbuild').BuildOptions
}

export function currentComponentDigest(dir: string) {
  const ts = resolve(dir, 'src/index.ts')
  const entry = existsSync(ts) ? ts : resolve(dir, 'src/index.js')
  // 矩阵把受测组件放在第一位，与编译器使用同一个全局符号规则。
  const name = globalNameFor(0)
  return componentResult(buildSync(componentOptions(entry, name)), name).digest
}
export function globalNameFor(index: number) {
  return '__rc_' + index
}

function componentResult(result: import('esbuild').BuildResult, globalName: string): BundleResult {
  const body = result.outputFiles![0]!.text
  // 从正在执行的函数还原单文件字节，独立于计划和磁盘摘要。
  const text = `(function fgModule(){
${body}
globalThis[${JSON.stringify(globalName)}] = ${globalName};
const src = document.currentScript.getAttribute("src");
const bytes = new TextEncoder().encode("(" + Function.prototype.toString.call(fgModule) + ")();");
crypto.subtle.digest("SHA-256", bytes).then(buf => console.info("__renderSdk:loaded " + JSON.stringify({src,digest:Array.from(new Uint8Array(buf), n => n.toString(16).padStart(2,"0")).join("")})));
})();`
  const inputs = Object.keys(result.metafile?.inputs ?? {}).sort()
  return { text, digest: moduleDigestOf(text), inputs }
}

/**
 * 摘要范围为「该组件在编译时输出的单文件 bundle 文本」。
 */
export function moduleDigestOf(bundleText: string): string {
  return sha256Hex(bundleText)
}

/**
 * 宿主级 vendor 打包（three / three-adapter / game 原语）。
 * 允许压缩浏览器依赖。
 * 这些文件不是组件闭包的一部分，因此不进 G25⑦ 的 host 内联判定。
 */
export interface VendorBundleOptions {
  /** Optional installed toolchain package root; resolves workspace imports from the packaged engine tree. */
  toolchainRoot?: string
  /**
   * 把 'three' 解析到这份「全局 THREE 再导出」垫片（第 4 条）。
   * 能力包（scene3d 及其布尔库）因此不会在 vendor 里打进第二份 three。
   */
  aliasThree?: string
  /**
   * 把 '@pixi/core' / 'pixi.js' 解析到「全局 PIXI 再导出」垫片。
   * 选中滤镜因此与 vendor/pixi.min.js 共用同一份 Filter 类，不会打进第二份 pixi。
   */
  aliasPixiCore?: string
}

/** Resolve internal workspace exports from a packaged toolchain tree without caller tsconfig aliases. */
function toolchainPackageAlias(toolchainRoot: string): Plugin {
  return {
    name: 'framegantry-toolchain-packages',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /@framegantry/ }, (args) => {
        if (!args.path.startsWith('@framegantry/')) return
        const parts = args.path.slice('@framegantry/'.length).split('/')
        const packageName = parts.shift() as string
        const subpath = parts.length > 0 ? './' + parts.join('/') : '.'
        const packageRoot = resolve(toolchainRoot, 'packages/engine', packageName)
        const manifestPath = resolve(packageRoot, 'package.json')
        if (!existsSync(manifestPath)) return { errors: [{ text: 'toolchain package missing: ' + args.path }] }
        const manifest = JSON.parse(readFileSync(manifestPath, 'utf8')) as { exports?: Record<string, string> }
        const target = manifest.exports?.[subpath]
        if (!target) return { errors: [{ text: 'toolchain package export missing: ' + args.path }] }
        return { path: resolve(packageRoot, target) }
      })
    }
  }
}

/** three 的 webgpu/tsl 子路径只被布尔库的可选 WebGPU 分支引用；本项目保持 WebGL，映射成空模块。 */
function threeGlobalAlias(shimPath: string): Plugin {
  return {
    name: 'three-global-alias',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^three$/ }, () => ({ path: shimPath }))
      pluginBuild.onResolve({ filter: /^three\/(tsl|webgpu)$/ }, () => ({ path: 'empty', namespace: 'three-stub' }))
      pluginBuild.onLoad({ filter: /.*/, namespace: 'three-stub' }, () => ({
        contents: 'export default {}',
        loader: 'js'
      }))
    }
  }
}

/** 只映射选中滤镜实际 import 的模块；出现新名字时 esbuild 在打包期报 "No matching export"（响失败）。 */
function pixiCoreAlias(shimPath: string): import('esbuild').Plugin {
  return {
    name: 'pixi-core-global-alias',
    setup(pluginBuild) {
      pluginBuild.onResolve({ filter: /^(pixi\.js|@pixi\/core)$/ }, () => ({ path: shimPath }))
    }
  }
}

export async function bundleVendor(
  entry: string | { contents: string; resolveDir: string },
  globalName: string,
  opts: VendorBundleOptions = {}
): Promise<BundleResult> {
  const plugins = [
    ...(opts.toolchainRoot ? [toolchainPackageAlias(opts.toolchainRoot)] : []),
    ...(opts.aliasThree ? [threeGlobalAlias(opts.aliasThree)] : []),
    ...(opts.aliasPixiCore ? [pixiCoreAlias(opts.aliasPixiCore)] : [])
  ]
  const result = await build({
    ...(plugins.length > 0 ? { plugins } : {}),
    ...(typeof entry === 'string'
      ? { entryPoints: [entry] }
      : { stdin: { contents: entry.contents, resolveDir: entry.resolveDir, loader: 'ts' as const } }),
    bundle: true,
    write: false,
    format: 'iife',
    globalName,
    platform: 'browser',
    target: 'es2022',
    minify: true,
    legalComments: 'none',
    metafile: true,
    logLevel: 'silent'
  })
  const text = result.outputFiles[0]?.text ?? ''
  return {
    text,
    digest: moduleDigestOf(text),
    inputs: Object.keys(result.metafile?.inputs ?? {}).sort()
  }
}
