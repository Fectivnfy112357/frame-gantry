/**
 * cel.ramp —— 从 baseRole 派生明度/彩度阶梯：只产出档号，不产出具体色。
 *
 * 「档号」而不是「颜色」是这套设计能换题材的原因：同一份 ramp 在任何主题下都成立，
 * 换主题只换 palette，不改文档也不改求解器。
 */
import { FormError } from '../geometry/bezier.ts'

export interface RampSpec {
  /** 语义角色，palette 资产里的键前缀（例如 'skin'） */
  baseRole: string
  /** 档数：2（平涂）… 5（细分），闭集 */
  levels: 2 | 3 | 4 | 5
  /** 明度曲线：linear 等距，ease 偏亮 */
  curve?: 'linear' | 'ease'
}

export interface RampRoll {
  baseRole: string
  levels: number
  /** 每档的语义角色名，index = 档号 */
  roles: string[]
  /** 档号相对「基档」的偏移（基档 = floor(levels/2)，0 号是阴影、末号是高光） */
  bias: number[]
}

const SUFFIX = ['shadow', 'base', 'light', 'highlight', 'deep']

export function celRamp(spec: RampSpec): RampRoll {
  const { baseRole, levels } = spec
  if (typeof baseRole !== 'string' || baseRole.length === 0) {
    throw new FormError('E_CEL_RAMP', 'baseRole must be a non-empty string')
  }
  if (![2, 3, 4, 5].includes(levels)) {
    throw new FormError('E_CEL_RAMP', 'levels must be one of 2|3|4|5, got ' + String(levels))
  }
  const base = Math.floor(levels / 2)
  const roles: string[] = []
  const bias: number[] = []
  for (let i = 0; i < levels; i++) {
    roles.push(baseRole + '.' + (SUFFIX[Math.min(i, SUFFIX.length - 1)] as string))
    bias.push(i - base)
  }
  return { baseRole, levels, roles, bias }
}

/** 档位闭包：把任意偏置夹进 [0, levels-1]，并报告是否被夹过（判据「档位闭包」的输入）。 */
export function clampLevel(roll: RampRoll, level: number): { level: number; clamped: boolean } {
  const raw = Math.round(level)
  const clamped = Math.min(roll.levels - 1, Math.max(0, raw))
  return { level: clamped, clamped: clamped !== raw }
}
