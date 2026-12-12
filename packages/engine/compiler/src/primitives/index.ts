/**
 * 原语入口（compiler 包内的纯运算层）。
 *
 * 两个消费方读同一份实现：
 *  - 页面侧：编译期打成 vendor/primitives.min.js，宿主经 ctx.prim 暴露给组件（无旁路能力）；
 *  - Node 侧：SDK 与后处理直接 import，用来把节拍/cue/增益换算成 ffmpeg 参数。
 * 因此这里不 import 任何 node: 模块，也不 import 浏览器全局。
 */
export * from './registry.ts'
export * from './draw.ts'
export * from './composite.ts'
export * from './audio.ts'
export * from './builtin.ts'

import { createPrimitiveNamespace, PrimitiveRegistry } from './registry.ts'
import type { PrimitiveFn } from './registry.ts'
import { BUILTIN_PRIMITIVES } from './builtin.ts'

/** 只含内置原语的注册表（页面首次加载与 Node 侧默认实例）。 */
export function createBuiltinRegistry(): PrimitiveRegistry {
  return new PrimitiveRegistry(BUILTIN_PRIMITIVES)
}

export function createPagePrimitives() {
  const ns = createPrimitiveNamespace(createBuiltinRegistry()) as Record<string, Record<string, PrimitiveFn>>
  for (const group of Object.values(ns)) Object.freeze(group)
  return { ns: Object.freeze(ns) }
}
