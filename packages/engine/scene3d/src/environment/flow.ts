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
  return {
    sampleAt(seconds: number) {
      const samples: { index: number; age: number; position: Vec3; velocity: Vec3 }[] = []
      lifetime.forEachAt(seconds, (index, age) => {
        const v = min + (max - min) * random.at(index)
        const [x, y, z] = direction
        const [ax, ay, az] = acceleration
        const position: Vec3 = [
          mouth[0] + x * v * age + 0.5 * ax * age * age,
          mouth[1] + y * v * age + 0.5 * ay * age * age,
          mouth[2] + z * v * age + 0.5 * az * age * age
        ]
        const velocity: Vec3 = [x * v + ax * age, y * v + ay * age, z * v + az * age]
        if (![...position, ...velocity].every(Number.isFinite)) throw new Error('E_FLOW_SAMPLE: unrepresentable result')
        samples.push({ index, age, position, velocity })
      })
      return samples
    }
  }
}
