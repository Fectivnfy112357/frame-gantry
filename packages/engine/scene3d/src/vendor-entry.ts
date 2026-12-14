import { createArchitecture } from './architecture.ts'
import { createPerformers } from './performers.ts'
import { createDirection } from './direction.ts'
import { createStaging } from './staging.ts'
import { createScenery } from './scenery.ts'
import { beamPose, dropletAt, waterTrack, routeSamples } from './motion.ts'
import type { ReflectionHooks } from './scene-doc.ts'
import { Brush, Evaluator, ADDITION, SUBTRACTION, INTERSECTION } from 'three-bvh-csg'
import { createModelDoc } from './model-doc.ts'
import { createSceneDoc } from './scene-doc.ts'
import { bakeGame, estimateTable, validateGameSpec } from './game-doc.ts'

/**
 * scene3d 的 vendor 入口：宿主以 <script src="./vendor/scene3d.min.js"> 注入，
 * 由宿主 bootstrap 调 install(window) —— 此时 three.min.js 已执行，window.THREE 可用。
 *
 * 这里 import three-bvh-csg：esbuild 把它打进本包（不是组件包），
 * 其内部的 'three' 由别名指向 three-global-shim.ts，因此不会出现第二份 three。
 *
 * 两个能力共用同一份 three 与同一套 token 解析器：
 *  - build/validate（模型描述，）
 *  - buildScene/validateScene（场景描述，）
 * bind(theme) 为每个实例返回一套「解析器绑到该实例的 token guard」的入口：
 * 场景与模型描述里写的 token 名因此走与 ctx.theme 相同的越权读登记，不再是一条无声通道。
 */
export const SCENE3D_GLOBAL = '__renderSdkScene3d'

interface CsgAdapter {
  Brush: unknown
  Evaluator: unknown
  ops: { union: unknown; subtract: unknown; intersect: unknown }
}

export function install(
  win: any,
  options: { resolveToken?: (token: string) => string | number | null; toolNames?: readonly string[] } = {}
): any {
  if (win && win[SCENE3D_GLOBAL]) return win[SCENE3D_GLOBAL]
  const THREE = win && win.THREE
  if (!THREE) throw new Error('E_SCENE3D_NO_THREE: vendor/three.min.js must run before vendor/scene3d.min.js')
  const csg: CsgAdapter = {
    Brush,
    Evaluator,
    ops: { union: ADDITION, subtract: SUBTRACTION, intersect: INTERSECTION }
  }

  function makeApi(resolveToken?: (token: string) => string | number | null, graphics?: ReflectionHooks) {
    const modelApi = createModelDoc({ THREE, resolveToken, toolNames: options.toolNames, csg: csg as any })
    const sceneApi = createSceneDoc({ THREE, graphics, resolveToken, buildModel: modelApi.build })
    /**
     * 带游戏层时在这里烘焙：fps 的唯一来源是项目计划（宿主 ctx.fps），
     * 拿不到就明确拒绝——猜一个默认帧率会让同一份文档在别人机器上跑出另一条轨迹。
     * heightAt 取 built.terrain.heightAt：渲染网格与物理读的是同一份 heights 数组。
     */
    function buildScene(doc: unknown, input: any = {}) {
      const built = sceneApi.build(doc, input)
      if (built.gameSpec) {
        if (typeof input.fps !== 'number' || !(input.fps > 0))
          throw new Error(
            'E_GAME_FPS: buildScene needs input.fps when the scene carries a game block; take it from plan.fps'
          )
        built.game = {
          spec: built.gameSpec,
          table: bakeGame({
            spec: built.gameSpec,
            entities: built.entities.map((e: any) => ({
              id: e.id,
              position: [e.object.position.x, e.object.position.y, e.object.position.z],
              rotation: [e.object.rotation.x, e.object.rotation.y, e.object.rotation.z],
              motion: e.physics.motion,
              collider: e.physics.collider
            })),
            ...(built.terrain ? { heightAt: built.terrain.heightAt } : {}),
            fps: input.fps,
            durationFrames: built.durationFrames,
            ...(typeof input.maxTableFloats === 'number' ? { maxTableFloats: input.maxTableFloats } : {})
          })
        }
      }
      return built
    }
    const scenery = createScenery(THREE, resolveToken)
    const kit = {
      ...scenery,
      ...createStaging(THREE, scenery.staticGroup, graphics),
      beamPose: (
        from: Parameters<typeof beamPose>[1],
        to: Parameters<typeof beamPose>[2],
        section: Parameters<typeof beamPose>[3],
        reference?: Parameters<typeof beamPose>[4]
      ) => beamPose(THREE, from, to, section, reference),
      routeSamples,
      dropletAt,
      waterTrack,
      build: modelApi.build,
      validate: modelApi.validate,
      isClosedManifold: modelApi.isClosedManifold,
      buildScene,
      validateScene: sceneApi.validate,
      heightAt: sceneApi.heightAt,
      validateGame: validateGameSpec,
      bakeGame,
      estimateTable,
      modelApi
    }
    const stage = { ...kit, ...createArchitecture(THREE, kit), ...createPerformers(THREE, kit) }
    return { ...stage, ...createDirection(THREE, stage, resolveToken) }
  }

  const base = makeApi(options.resolveToken)

  /**
   * 实例级入口：token 解析绑到该实例的 guard，并把**布尔降级**转给宿主的 authoring 通道。
   *
   * 为什么在这里转：`build()` 的 `degraded[]` 是给调用方看的返回值，而「报告里有那个节点」
   * 要走页面的 `__renderSdk:authoring-degraded` 通道（「降级必须可见」）。
   * 让每个组件自己转发等于把这条判据交给作者——漏一次就少一条证据。所以注入时就绑好：
   * 谁调 `build()`，降级就自动进通道。
   */
  const bindFor = (
    theme: Record<string, string> | undefined,
    hooks?: { onDegraded?: (rec: unknown) => void } & Partial<ReflectionHooks>
  ) => {
    const api = makeApi(
      (t: string) =>
        theme && Object.prototype.hasOwnProperty.call(theme, t) ? ((theme[t] ?? null) as string | null) : null,
      hooks?.shader && hooks?.planarReflection
        ? { shader: hooks.shader, planarReflection: hooks.planarReflection }
        : undefined
    )
    if (!hooks || typeof hooks.onDegraded !== 'function') return api
    const note = hooks.onDegraded
    const withNote = (built: any): any => {
      for (const d of built?.degraded ?? []) {
        note({ node: d.node, level: 'L0', reason: d.reason })
      }
      return built
    }
    return {
      ...api,
      build: (doc: unknown) => withNote(api.build(doc)),
      // SceneDoc 的 `BuiltScene` 没有 degraded[]（它的构造不跑布尔）：转发只覆盖模型侧，
      // 结构化降级目前只有 `build()` 会产出，因此这里不造一个空数组假装「场景也降级了」。
      buildScene: (doc: unknown, input: any = {}) => api.buildScene(doc, input)
    }
  }

  const global = {
    install,
    /** 组件实例级入口：token 解析绑到该实例的 guard（未声明 token 会被记为越权读） */
    bind: bindFor,
    build: base.build,
    validate: base.validate,
    buildScene: base.buildScene,
    validateScene: base.validateScene,
    heightAt: base.heightAt,
    validateGame: base.validateGame,
    bakeGame: base.bakeGame,
    estimateTable: base.estimateTable,
    api: base.modelApi
  }
  win[SCENE3D_GLOBAL] = global
  return global
}
