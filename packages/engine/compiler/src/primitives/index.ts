/**
 * 原语入口（compiler 包内的纯运算层）。
 *
 * 两个消费方读同一份实现：
 *  - 页面侧：编译期打成 vendor/primitives.min.js，宿主经 ctx.prim 暴露给组件（无旁路能力）；
 *  - Node 侧：SDK 与后处理直接 import，用来把节拍/cue/增益换算成 ffmpeg 参数。
 * 因此这里不 import 任何 node: 模块，也不 import 浏览器全局。
 */
export * from './registry.ts'
export * from './rng.ts'
export * from './ease.ts'
export * from './draw.ts'
export * from './composite.ts'
export * from './audio.ts'
export * from './builtin.ts'

import { createPrimitiveNamespace, PrimitiveRegistry } from './registry.ts'
import type { PrimitiveFn } from './registry.ts'
import { BUILTIN_PRIMITIVES } from './builtin.ts'

/** 只含内置原语的注册表（页面首次加载与 Node 侧默认实例）。 */
export function createBuiltinRegistry(): PrimitiveRegistry {
  return new PrimitiveRegistry(BUILTIN_PRIMITIVES, { allowReservedNamespace: true })
}

/** 页面侧入口：注册表 + 命名空间对象一起给，自定义原语注册后两边同步可见。 */
export function createPagePrimitives(): {
  registry: PrimitiveRegistry
  ns: Record<string, Record<string, PrimitiveFn>>
  register(spec: unknown): { ok: true; name: string } | { ok: false; code: string; message: string }
} {
  const registry = createBuiltinRegistry()
  const ns = createPrimitiveNamespace(registry) as Record<string, Record<string, PrimitiveFn>>
  return {
    registry,
    ns,
    /**
     * 自定义原语注册。失败返回结构化错误而不是抛给宿主——宿主把失败汇进 __ready，
     * 让「注册失败」表现为渲染前失败，而不是静默少一个原语。
     */
    register(spec: unknown) {
      try {
        registry.register(spec as never, { allowReservedNamespace: false })
        const s = spec as { name: string; fn: PrimitiveFn }
        const nsName = s.name.slice(0, s.name.indexOf('.'))
        const member = s.name.slice(s.name.indexOf('.') + 1)
        if (!ns[nsName]) ns[nsName] = {}
        ns[nsName][member] = s.fn
        return { ok: true as const, name: s.name }
      } catch (err) {
        const e = err as { code?: string; message?: string }
        return { ok: false as const, code: e.code ?? 'E_PRIM_REGISTER', message: e.message ?? String(err) }
      }
    }
  }
}
