/**
 * 分层捕获绑定（EXT-04 的内部记录）。
 *
 * 它回答一个问题：**这次编译为「指定层组调色」准备了哪几页合成、每页的字节身份是什么。**
 *
 * 边界：
 *  - 只挂在构建产物上（不可枚举），不序列化进 run-manifest / fingerprint / 报告；
 *  - 不进捕获凭据（`qpc/1.0.0` 是冻结契约，加字段属于契约变更），
 *    所以分层页的字节身份由这里单独承担：runtime 在起浏览器前按本绑定重算摘要，
 *    不一致就拒绝，不靠「凭据没报错」推断。
 *  - 层序是**固定的 z 序**（backdrop < three < pixi < dom），与宿主页的 z-index 同源；
 *    这里的顺序是合成顺序的唯一产源，postprocess 不再自己排。
 */
import { sha256Hex } from '../digest.ts'
import type { CaptureLayerId } from './layer-ids.ts'

export type { CaptureLayerId } from './layer-ids.ts'
export { CAPTURE_LAYER_ORDER, DISPLAY_REFERENCE_LAYERS } from './layer-ids.ts'

export const LAYER_CAPTURE_VERSION = 'qpl/1.0.0'

export interface LayerCaptureEntry {
  /** 该层的合成页绝对路径（位于 artifact.entry 旁的 capture-pages 子目录，命名 index.layer-<id>.html） */
  file: string
  /** 合成页文件字节的 sha256：runtime 起浏览器前重算，不符即拒绝 */
  digest: string
  /**
   * 该层是否按透明底捕获（EXT-04 独立调色）。只用于**捕获后校验**：声明了透明底，
   * 交回的 PNG 就必须带 alpha 通道，否则合成会把「印在不透明底上的图」当成覆盖——
   * 这正是「只改 WebGL alpha 就假定正确」会漏掉的一步。缺省 = 不透明，行为不变。
   */
  captureAlpha?: boolean
  /**
   * 该层**没有任何实例活动**的绝对帧区间（闭区间）。透明捕获的证明只落在这里：
   * 空窗口里画面必须是全透明，出现不透明像素就说明宿主把底色烘进了截图。
   *
   * 为什么不用「某些帧有不透明以下的覆盖」当证明：几何体确实可能铺满画幅（合法遮挡），
   * 那种帧全不透明是对的；而空窗口的不透明没有第二种解释。
   */
  emptyWindows?: Array<{ start: number; end: number }>
}

export interface LayerCaptureBinding {
  version: typeof LAYER_CAPTURE_VERSION
  /** 需要分层捕获的层（z 序，含 backdrop） */
  layers: CaptureLayerId[]
  entries: Partial<Record<CaptureLayerId, LayerCaptureEntry>>
  /** 层集合 + 每页摘要的稳定摘要：分段续用与错配拒绝都以它为准 */
  layerPlanDigest: string
}

const BINDING_PROP = 'layerCaptureBinding'

/** 层集合 + 每页摘要的稳定摘要（不含时间戳、不含生成顺序）。 */
export function layerPlanDigestOf(input: {
  layers: readonly CaptureLayerId[]
  entries: Partial<Record<CaptureLayerId, { digest: string }>>
}): string {
  const parts = input.layers.map((id) => id + ':' + (input.entries[id]?.digest ?? 'MISSING'))
  return sha256Hex(parts.join('|'))
}

/**
 * 挂到构建产物上：**不可枚举**，因此任何 JSON 序列化（run-manifest / fingerprint / 报告）
 * 都不会多出字段。它不是对外契约。
 */
export function attachLayerCaptureBinding(artifact: object, binding: LayerCaptureBinding): void {
  Object.defineProperty(artifact, BINDING_PROP, {
    value: binding,
    enumerable: false,
    writable: false,
    configurable: false
  })
}

/** 读回绑定：版本不符视为没有（不做「按旧版本尽力解析」）。 */
export function readLayerCaptureBinding(artifact: object): LayerCaptureBinding | undefined {
  const value = (artifact as Record<string, unknown>)[BINDING_PROP]
  if (!value || typeof value !== 'object') return undefined
  const binding = value as LayerCaptureBinding
  return binding.version === LAYER_CAPTURE_VERSION ? binding : undefined
}
