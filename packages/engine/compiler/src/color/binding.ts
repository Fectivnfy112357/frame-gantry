import type { GradeChain } from './grade.ts'

/**
 * 作用链的产物绑定（EXT-04）。
 *
 * 为什么把它挂在构建产物上：作用链只应解算**一次**。编译期已经为场景臂解过一次，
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
