export interface ParticleFieldSpec {
  count: number
  originX: number
  originY: number
  /** 每帧位移（帧是唯一时间单位，§4.1；不做逐帧累加） */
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
  const t = Math.trunc(frameIndex)
  const lifeFrames = Math.max(1, spec.lifeFrames)
  for (let i = 0; i < spec.count; i++) {
    const jx = spec.jitter === 0 ? 0 : (seeded(spec.seed, i * 2 + 1) - 0.5) * 2 * spec.jitter
    const jy = spec.jitter === 0 ? 0 : (seeded(spec.seed, i * 2 + 2) - 0.5) * 2 * spec.jitter
    out.push({
      index: i,
      x: spec.originX + (spec.velocityX + jx) * t,
      y: spec.originY + (spec.velocityY + jy) * t + (spec.gravity * t * t) / 2,
      life: Math.max(0, 1 - Math.trunc(frameIndex) / lifeFrames)
    })
  }
  return out
}
