import { rngStream } from '@framegantry/det'
import type { Vec3 } from '@framegantry/schema'
import { createParticleWindow } from './particles.ts'

export function createFlowEmitter(input: {
  id: string
  seed: number
  mouth: Readonly<Vec3>
  direction: Readonly<Vec3>
  initialSpeed: readonly [number, number]
  acceleration: Readonly<Vec3>
  startSeconds: number
  stopSeconds: number
  ratePerSecond: number
  lifeSeconds: number
  transport?: { stepsPerSecond: number; sampleAt: (position: Vec3, seconds: number) => Vec3 }
}) {
  const mouth = [...input.mouth] as Vec3
  const acceleration = [...input.acceleration] as Vec3
  const length = Math.hypot(...input.direction)
  const [min, max] = input.initialSpeed
  if (
    !input.id ||
    input.direction.length !== 3 ||
    mouth.length !== 3 ||
    acceleration.length !== 3 ||
    ![length, ...mouth, ...acceleration, min, max].every(Number.isFinite) ||
    length <= 0 ||
    min < 0 ||
    max < min
  )
    throw new Error('E_FLOW_EMITTER: invalid mouth, direction, acceleration or initial speed')
  const direction = input.direction.map((component) => component / length) as unknown as Vec3
  const random = rngStream(input.seed, JSON.stringify(['flow', input.id]))
  const lifetime = createParticleWindow(input)
  const transport = input.transport && { ...input.transport }
  if (transport && (!(transport.stepsPerSecond > 0) || !Number.isFinite(transport.stepsPerSecond)))
    throw Error('E_FLOW_TRANSPORT')
  return {
    sampleAt(seconds: number) {
      const samples: { index: number; age: number; position: Vec3; velocity: Vec3 }[] = []
      lifetime.forEachAt(seconds, (index, age, birth) => {
        const v = min + (max - min) * random.at(index)
        const [x, y, z] = direction
        const [ax, ay, az] = acceleration
        const position: Vec3 = [
          mouth[0] + x * v * age + 0.5 * ax * age * age,
          mouth[1] + y * v * age + 0.5 * ay * age * age,
          mouth[2] + z * v * age + 0.5 * az * age * age
        ]
        const velocity: Vec3 = [x * v + ax * age, y * v + ay * age, z * v + az * age]
        if (transport) {
          // 仅风场依赖历史。弹道位移解析计算，风速由出生时起逐定步取样，余步只用于本次观测。
          const { stepsPerSecond: fps, sampleAt } = transport
          const drift: Vec3 = [0, 0, 0]
          if (!Number.isSafeInteger(Math.ceil(age * fps))) throw Error('E_FLOW_TRANSPORT')
          for (let step = 0; step / fps < age; step++) {
            const t = step / fps,
              dt = Math.min(age, (step + 1) / fps) - t
            const point = mouth.map(
              (p, i) => p + direction[i]! * v * t + 0.5 * acceleration[i]! * t * t + drift[i]!
            ) as Vec3
            const wind = sampleAt(point, birth + t)
            for (const i of [0, 1, 2] as const) drift[i] += wind[i] * dt
          }
          for (const i of [0, 1, 2] as const) position[i] += drift[i]
          const speed = sampleAt(position, seconds)
          for (const i of [0, 1, 2] as const) velocity[i] += speed[i]
        }
        if (![...position, ...velocity].every(Number.isFinite)) throw new Error('E_FLOW_SAMPLE: unrepresentable result')
        samples.push({ index, age, position, velocity })
      })
      return samples
    }
  }
}
