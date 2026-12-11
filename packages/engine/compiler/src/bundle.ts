import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { build } from 'esbuild'
import type { Plugin } from 'esbuild'
import { sha256Hex } from '@framegantry/schema'
import { extractInlineSourceMap } from './sourcemap.ts'

export interface BundleResult {
  text: string
  digest: string
  /** esbuild metafile 的输入清单：出现 node_modules/<宿主包> 即说明被内联 */
  inputs: string[]
  /** inline sourcemap 的原始 JSON 文本（供 ctx.raw 的调用点映射，§2.5 的 file:line） */
  sourceMap: string | null
}

/**
 * 每组件单文件 bundle。format=iife + globalName：宿主按「先挂全局、后截图」的顺序执行，
 * 避免 type=module 的异步加载把首帧抢在 mount 之前（这正是 SIL-01 那类静默失败的温床）。
 */
export async function bundleComponent(entry: string, globalName: string): Promise<BundleResult> {
  const result = await build({
    entryPoints: [entry],
    bundle: true,
    write: false,
    format: 'iife',
    globalName,
    platform: 'browser',
    target: 'es2022',
    // inline sourcemap：ctx.raw 的调用点要能从运行期栈帧映射回 src/index.ts:line。
    // 用 inline 而不是 external，避免多出一个被浏览器请求的 .map（only-a 的 0 请求判据会被打乱）。
    sourcemap: 'inline',
    legalComments: 'none',
    metafile: true,
    logLevel: 'silent'
  })
  const text = result.outputFiles[0]?.text ?? ''
  const inputs = Object.keys(result.metafile?.inputs ?? {}).sort()
  const map = extractInlineSourceMap(text)
  return { text, digest: moduleDigestOf(text), inputs, sourceMap: map ? JSON.stringify(map) : null }
}

/**
 * §2.4：范围定死为「该组件在 L3 输出的单文件 bundle 文本」。
 * inline sourcemap 也是这段文本的一部分（G4 会从落盘文件原样重算），
 * 因此这里必须对完整文本取摘要，不能剥掉 map，否则「从磁盘重算」与记录值必然不一致。
 */
export function moduleDigestOf(bundleText: string): string {
  return sha256Hex(bundleText)
}

/**
 * 宿主级 vendor 打包（three / three-adapter / game 原语）。
 * 与组件 bundle 的区别：不打 inline sourcemap（体积），并且允许 beminify。
 * 这些文件不是组件闭包的一部分，因此不进 G25⑦ 的 host 内联判定。
 */
export interface VendorBundleOptions {
  /** Optional installed toolchain package root; resolves workspace imports from the packaged engine tree. */
  toolchainRoot?: string
  /**
   * 把 'three' 解析到这份「全局 THREE 再导出」垫片（设计 §2.2 第 4 条）。
   * 能力包（scene3d 及其布尔库）因此不会在 vendor 里打进第二份 three。
   */
  aliasThree?: string
  /**
   * 把 '@pixi/core' / 'pixi.js' 解析到「全局 PIXI 再导出」垫片（设计 §8.2）。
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
    inputs: Object.keys(result.metafile?.inputs ?? {}).sort(),
    sourceMap: null
  }
}
