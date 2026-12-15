import { motionPhase, type MotionPhaseSpec } from '@framegantry/det'

export interface ParticleFieldSpec {
  count: number
  originX: number
  originY: number
  /** 每帧位移（帧是唯一时间单位，；不做逐帧累加） */
  velocityX: number
  velocityY: number
  /** 每帧平方的重力项 */
  gravity: number
  /** 生命周期（帧）；life 从 1 线性衰减到 0 */
  lifeFrames: number
  /** 每粒子速度抖动幅度；0 = 关闭（便于手算期望值） */
  jitter: number
  seed: number
}

export interface ParticleSample {
  index: number
  x: number
  y: number
  life: number
}

/** 线性同余，与宿主 rng 同族；只用于由 (seed, index) 派生抖动，因此与调用顺序无关。 */
function seeded(seed: number, salt: number): number {
  let s = (seed ^ (salt * 2654435761)) >>> 0
  s = (s * 1664525 + 1013904223) >>> 0
  return s / 4294967296
}

/**
 * 粒子采样：位置 = 初速 * 时间 + 重力项，时间由帧号算（DET-008：禁止 v += dv 型累加）。
 * 期望值可手算的依据：jitter=0 时 x = originX + velocityX * f，y = originY + velocityY*f + g*f²/2。
 */
export function particlesAt(spec: ParticleFieldSpec, frameIndex: number): ParticleSample[] {
  const out: ParticleSample[] = []
  const t = frameIndex
  const lifeFrames = Math.max(1, spec.lifeFrames)
  for (let i = 0; i < spec.count; i++) {
    const jx = spec.jitter === 0 ? 0 : (seeded(spec.seed, i * 2 + 1) - 0.5) * 2 * spec.jitter
    const jy = spec.jitter === 0 ? 0 : (seeded(spec.seed, i * 2 + 2) - 0.5) * 2 * spec.jitter
    out.push({
      index: i,
      x: spec.originX + (spec.velocityX + jx) * t,
      y: spec.originY + (spec.velocityY + jy) * t + (spec.gravity * t * t) / 2,
      life: Math.max(0, 1 - t / lifeFrames)
    })
  }
  return out
}

/** 全链共用的粒子预算上限（页侧与 node 侧同一个数，不各写一份）。 */
export const PARTICLE_BUDGET = 4096

/**
 * 使用统一 motionPhase 时钟采样；预算与 game 的粒子预算共用，不累计跨帧状态。
 *
 * 归一化相位由 `motionPhase`（det 的唯一时钟）给出：hold=0 时
 * `phase * (frames - 1) === frame`，逐帧读数与直接按帧号采样一致；
 * hold>0 时整条链共用同一个片头停留，不另起一套时钟。
 */
export function particlesAtPhase(
  spec: ParticleFieldSpec,
  clock: MotionPhaseSpec,
  frame: number,
  maxParticles: number = PARTICLE_BUDGET
): ParticleSample[] {
  if (!Number.isSafeInteger(maxParticles) || maxParticles < 0 || spec.count > maxParticles) {
    throw new Error('E_GAME_PARTICLE_BUDGET: particle count exceeds shared budget')
  }
  if (clock.frames === 1 && clock.holdSeconds === 0 && frame >= 0 && frame < 1) return particlesAt(spec, 0)
  const phase = motionPhase(clock, frame)
  return particlesAt(spec, clock.holdSeconds === 0 ? Math.min(frame, clock.frames - 1) : phase * (clock.frames - 1))
}
