import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg'
import { createModelDoc } from './model-doc.ts'

/**
 * scene3d 的 vendor 入口（设计 §2.2）：宿主以 <script src="./vendor/scene3d.min.js"> 注入，
 * 由宿主 bootstrap 调 install(window) —— 此时 three.min.js 已执行，window.THREE 可用。
 *
 * 这里 import three-bvh-csg：esbuild 把它打进本包（不是组件包），
 * 其内部的 'three' 由别名指向 three-global-shim.ts，因此不会出现第二份 three。
 */
export const SCENE3D_GLOBAL = '__renderSdkScene3d'

export function install(win: any, options: { resolveToken?: (token: string) => string | number | null } = {}): any {
  if (win && win[SCENE3D_GLOBAL]) return win[SCENE3D_GLOBAL]
  const THREE = win && win.THREE
  if (!THREE) throw new Error('E_SCENE3D_NO_THREE: vendor/three.min.js must run before vendor/scene3d.min.js')
  const api = createModelDoc({
    THREE,
    resolveToken: options.resolveToken,
    csg: {
      Brush,
      Evaluator,
      ops: { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION }
    }
  })
  const global = { install, build: api.build, validate: api.validate, api }
  win[SCENE3D_GLOBAL] = global
  return global
}
