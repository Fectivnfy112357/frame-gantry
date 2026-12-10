/**
 * 人体尺度表：米。它有两个用途——装配时给默认尺寸，诊断时判断「这个尺寸是不是人能用的」。
 *
 * 只有一份：装配默认值与诊断判据都读这里，避免「门 2.05 米」在代码里出现两次而漂移。
 */
export interface HumanScale {
  name: string
  /** 站立身高（米） */
  stature: number
  /** 眼高 */
  eye: number
  /** 肩宽 */
  shoulder: number
}

export const HUMANS: Record<string, HumanScale> = {
  'adult-1.72': { name: 'adult-1.72', stature: 1.72, eye: 1.62, shoulder: 0.44 },
  'adult-1.60': { name: 'adult-1.60', stature: 1.6, eye: 1.5, shoulder: 0.41 },
  'child-1.25': { name: 'child-1.25', stature: 1.25, eye: 1.18, shoulder: 0.32 }
}

/** 与人相关的净空与常用尺寸（米）。判据与默认值共用。 */
export const ERGONOMICS = {
  /** 门洞净高下限 / 上限 */
  doorHeight: [1.9, 2.3] as [number, number],
  doorWidth: [0.75, 2.4] as [number, number],
  /** 过道净宽 */
  aisleWidth: [0.75, 3.0] as [number, number],
  /** 台面高 */
  counterHeight: [0.85, 1.12] as [number, number],
  /** 货架高（伸手可及） */
  shelfReach: [1.2, 1.9] as [number, number],
  /** 招牌下沿离地（不碰头） */
  signClearance: [2.1, 6.0] as [number, number],
  /** 路锥、护柱这类路边件的高度 */
  streetFurniture: [0.5, 1.2] as [number, number],
  /** 台阶高差 */
  stepRise: [0.09, 0.18] as [number, number]
}

export function human(name: string): HumanScale {
  const h = HUMANS[name]
  if (!h) throw new Error('E_SCALE_HUMAN: unknown human scale "' + name + '", known: ' + Object.keys(HUMANS).join(', '))
  return h
}
