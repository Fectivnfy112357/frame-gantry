/**
 * 全局 PIXI 的再导出垫片（设计 §8.2：selected filters only, no second copy of pixi）。
 *
 * 四个选中滤镜（@pixi/filter-dot / -pixelate / -rgb-split / -crt）的源码只 import { Filter } from '@pixi/core'。
 * esbuild 用别名把 '@pixi/core' 解析到本文件，这里从全局 window.PIXI 取值再导出，
 * 于是 vendor/pixi-filters.min.js 里没有第二份 pixi，滤镜类与核心的 Filter 是同一个类（instanceof 成立）。
 *
 * 升级 pixi-filters 时必须重跑清单：若某个滤镜开始 import 别的名字，esbuild 会在打包期报
 * "No matching export"（响失败），而不是静默打进第二份 pixi。
 */
const P: any = (globalThis as any).PIXI

export const Filter = P.Filter
