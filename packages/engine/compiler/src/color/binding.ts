import { RefuseError } from '@framegantry/schema'
import type { RenderPlan } from '@framegantry/schema'
import type { LayerCaptureBinding } from '@framegantry/schema/internal/layers'
import { gradeDeclsFrom, resolveGradeChain, resolveGradeDeclarations } from './grade.ts'
import type { GradeChain } from './grade.ts'

/**
 * 作用链的产物绑定（EXT-04）。
 *
 * 为什么把它挂在构建产物上：作用链只应解算**一次**。编译期已经解算过，
 * 编码期再解一次就会产生「判的声明 ≠ 用的声明」的第二条链。这里的是同一条链的引用，
 * 与捕获凭据一样**不可枚举**（不进 run-manifest / fingerprint / 报告）。
 */
const CHAIN_PROP = 'gradeChain'
const CHAIN_VERSION = 'qpg/1.0.0'

interface AttachedChain {
  version: typeof CHAIN_VERSION
  chain: GradeChain
}

export function attachGradeChain(artifact: object, chain: GradeChain): void {
  Object.defineProperty(artifact, CHAIN_PROP, {
    value: { version: CHAIN_VERSION, chain } satisfies AttachedChain,
    enumerable: false,
    writable: false,
    configurable: false
  })
}

/** 读回作用链：版本不符视为没有（不做尽力解析）。 */
export function readGradeChain(artifact: object): GradeChain | undefined {
  const value = (artifact as Record<string, unknown>)[CHAIN_PROP]
  if (!value || typeof value !== 'object') return undefined
  const attached = value as AttachedChain
  return attached.version === CHAIN_VERSION ? attached.chain : undefined
}

/**
 * 同一用途只解一次：优先读产物上的链；没有时按**同一份输入**重算（结果相同，不构成第二条语义）。
 * run() 与 renderFilm 共用这一处，避免各自写一份解算。
 */
export function gradeChainOf(
  artifact: object,
  plan: RenderPlan,
  dirOf: (componentId: string) => string | undefined
): GradeChain {
  const attached = readGradeChain(artifact)
  if (attached) return attached
  return resolveGradeChain(gradeDeclsFrom(resolveGradeDeclarations(plan.assets ?? [], dirOf)))
}

/**
 * 绑定与链必须同时成立或同时缺席：一份有一份无时不能静默走「无调色」路径。
 *
 * 三种不一致都具名拒绝：
 *  - 有分层绑定、没有作用链 → 不知道这些层该不该调、调哪条 LUT；
 *  - 有层组声明、没有分层绑定 → 编码期拿不到分层产物；
 *  - 声明了某层、绑定里没有该层 → 声明会静默不生效。
 */
export function assertGradeBindingConsistency(
  chain: GradeChain | undefined,
  binding: LayerCaptureBinding | undefined
): void {
  const layerDecls = chain?.layers ?? []
  if (!chain && binding)
    throw new RefuseError('E_GRADE_LAYERS_CHAIN_MISSING', {
      what: '产物带分层捕获绑定，却没有作用链',
      why: '没有作用链就无法判断这些层是否要调色、用哪条 LUT；按无调色继续会静默丢掉声明',
      alternatives: ['用 compile/compileAssembly 重新产出产物', '删除该产物的分层绑定后再使用']
    })
  if (binding && layerDecls.length === 0)
    throw new RefuseError('E_GRADE_LAYERS_BINDING_INCONSISTENT', {
      what: '产物带分层捕获绑定，但作用链里没有任何层组声明',
      why: '绑定只能由层组声明产出；两者不一致说明产物被替换或手工拼装过，按无调色继续会静默丢掉分层产物',
      alternatives: ['用 compile/compileAssembly 重新产出产物']
    })
  if (layerDecls.length > 0 && !binding)
    throw new RefuseError('E_GRADE_LAYERS_BINDING_MISSING', {
      what: '声明的层组调色没有对应的分层捕获绑定',
      why: '编码期需要逐层产物；缺失时只能产出未调色的画面',
      alternatives: ['用 compile/compileAssembly 重新产出产物', '去掉 LUT 资产的 layers 声明']
    })
  if (binding) {
    const declared = new Set(layerDecls.flatMap((l) => l.layers))
    const captured = new Set(binding.layers)
    const missing = [...declared].filter((id) => !captured.has(id))
    if (missing.length > 0)
      throw new RefuseError('E_GRADE_LAYERS_BINDING_INCOMPLETE', {
        what: '层组声明包含未被捕获的层：' + missing.join(', '),
        why: '没有该层的分层产物，这条声明会静默不生效',
        alternatives: ['重新编译以产出该层的合成页', '从 layers 声明里移除这些层']
      })
  }
}
