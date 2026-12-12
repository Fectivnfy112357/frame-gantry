/**
 * 候选 SDK 的唯一入口（QP4-04 的破坏性替换）：装配契约 qpa/1.1.0 是唯一的组件表达。
 *
 * 这里不导出旧 Project 入口（defineProject / compile(project) / render / run）、
 * 不导出项目级原语、不导出作者 raw 通道；宿主元素与原生句柄由候选宿主移除。
 * QP5-01 提升后，这个入口就是正式入口。
 */
import { compileAssembly as compileAssemblyCore } from '@framegantry/compiler'
export type { AssemblyCompileOptions, AssemblyCompileResult } from '@framegantry/compiler'

/**
 * 候选 SDK 的唯一编译入口：强制 candidate 面（无作者 raw / 宿主元素 / 项目原语）。
 * 调用方即使不传 candidate，也拿不到生产面的能力；没有开关。
 */
export async function compileAssembly(
  input: unknown,
  opts: Parameters<typeof compileAssemblyCore>[1]
): ReturnType<typeof compileAssemblyCore> {
  return compileAssemblyCore(input, { ...opts, candidate: true })
}
export { renderArtifact } from './assembly-render.ts'
export { buildHyperframesArgv } from '@framegantry/runtime'
export { inspectFilm } from './inspect.ts'
export type { DiagnosticReport, InspectFilmOptions } from './inspect.ts'
export { describe } from './describe.ts'
export { checkDoc } from './check-doc.ts'
export { loadTheme } from './theme-load.ts'
export { SdkError, RefuseError, InternalError } from '@framegantry/schema'
