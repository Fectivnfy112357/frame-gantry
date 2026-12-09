import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg'
import { createModelDoc } from './model-doc.ts'
import { createSceneDoc } from './scene-doc.ts'

/**
 * scene3d 的 vendor 入口（设计 §2.2）：宿主以 <script src="./vendor/scene3d.min.js"> 注入，
 * 由宿主 bootstrap 调 install(window) —— 此时 three.min.js 已执行，window.THREE 可用。
 *
 * 这里 import three-bvh-csg：esbuild 把它打进本包（不是组件包），
 * 其内部的 'three' 由别名指向 three-global-shim.ts，因此不会出现第二份 three。
 *
 * 两个能力共用同一份 three 与同一套 token 解析器：
 *  - build/validate（模型描述，P2）
 *  - buildScene/validateScene（场景描述，P3）
 * bind(theme) 为每个实例返回一套「解析器绑到该实例的 token guard」的入口：
 * 场景与模型描述里写的 token 名因此走与 ctx.theme 相同的越权读登记，不再是一条无声通道。
 */
export const SCENE3D_GLOBAL = '__renderSdkScene3d'

interface CsgAdapter {
  Brush: unknown
  Evaluator: unknown
  ops: { union: unknown; subtract: unknown; intersect: unknown }
}

export function install(win: any, options: { resolveToken?: (token: string) => string | number | null } = {}): any {
  if (win && win[SCENE3D_GLOBAL]) return win[SCENE3D_GLOBAL]
  const THREE = win && win.THREE
  if (!THREE) throw new Error('E_SCENE3D_NO_THREE: vendor/three.min.js must run before vendor/scene3d.min.js')
  const csg: CsgAdapter = {
    Brush,
    Evaluator,
    ops: { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION }
  }

  function makeApi(resolveToken?: (token: string) => string | number | null) {
    const modelApi = createModelDoc({ THREE, resolveToken, csg: csg as any })
    const sceneApi = createSceneDoc({ THREE, resolveToken, buildModel: modelApi.build })
    return {
      build: modelApi.build,
      validate: modelApi.validate,
      isClosedManifold: modelApi.isClosedManifold,
      buildScene: sceneApi.build,
      validateScene: sceneApi.validate,
      heightAt: sceneApi.heightAt,
      modelApi
    }
  }

  const base = makeApi(options.resolveToken)
  const global = {
    install,
    /** 组件实例级入口：token 解析绑到该实例的 guard（未声明 token 会被记为越权读） */
    bind: (theme: Record<string, string> | undefined) =>
      makeApi((t: string) =>
        theme && Object.prototype.hasOwnProperty.call(theme, t) ? ((theme[t] ?? null) as string | null) : null
      ),
    build: base.build,
    validate: base.validate,
    buildScene: base.buildScene,
    validateScene: base.validateScene,
    heightAt: base.heightAt,
    api: base.modelApi
  }
  win[SCENE3D_GLOBAL] = global
  return global
}
