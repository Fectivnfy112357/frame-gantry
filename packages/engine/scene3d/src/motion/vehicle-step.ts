import type { VehicleSpec } from '../game-doc.ts'
import { fail } from '../validate.ts'

export interface VehicleMotionState {
  x: number
  y: number
  z: number
  heading: number
  speed: number
  lateral: number
  vy: number
  wheelSpin: number
  nitro: number
  steerNow: number
}

interface VehicleStepInput {
  throttle: number
  brake: number
  steer: number
  nitro: number
}

interface VehicleStepModel {
  vehicle: VehicleSpec
  dt: number
  ground: (x: number, z: number) => number
  collisionCircles: readonly { x: number; z: number; radius: number }[]
}

export function initialVehicleMotion(v: VehicleSpec): VehicleMotionState {
  return {
    x: v.start.position[0],
    y: v.start.position[1],
    z: v.start.position[2],
    heading: (v.start.heading * Math.PI) / 180,
    speed: 0,
    lateral: 0,
    vy: 0,
    wheelSpin: 0,
    nitro: 1,
    steerNow: 0
  }
}

/** A fixed step calculates into private local values and returns only a valid completed state. */
export function advanceVehicleMotion(
  previous: Readonly<VehicleMotionState>,
  input: Readonly<VehicleStepInput>,
  model: Readonly<VehicleStepModel>
): VehicleMotionState {
  const { vehicle: v, dt, ground, collisionCircles } = model
  const { throttle, brake, steer, nitro: nitroInput } = input
  let { x, y, z, heading, speed, lateral, vy, wheelSpin, nitro } = previous
  if (!Number.isFinite(dt) || dt <= 0 || ![throttle, brake, steer, nitroInput].every(Number.isFinite))
    fail('E_GAME_STEP_STATE', '/game/vehicle', 'invalid fixed step or input')

  const boosting = nitroInput > 0 && nitro > 0
  let accel = (v.engineForce / v.mass) * throttle
  if (brake > 0 && speed > 0) accel -= (v.brakeForce / v.mass) * brake
  if (boosting) accel += (v.engineForce / v.mass) * v.nitro.boost * nitroInput
  accel -= v.drag * speed
  speed = Math.max(0, speed + accel * dt)
  const cap = v.maxSpeed * (boosting ? 1 + v.nitro.boost : 1)
  if (speed > cap) speed = cap

  const steerAngle = ((v.steerMax * Math.PI) / 180) * steer
  const yawRate = (speed * steerAngle) / v.wheelbase
  heading += yawRate * dt
  // 侧滑：转向时产生，按抓地衰减；grip = 1 时不产生
  lateral += speed * yawRate * (1 - v.grip) * dt
  lateral *= Math.max(0, 1 - v.grip * 4 * dt)

  const fx = Math.sin(heading)
  const fz = Math.cos(heading)
  const rx = Math.cos(heading)
  const rz = -Math.sin(heading)
  x += (fx * speed + rx * lateral) * dt
  z += (fz * speed + rz * lateral) * dt

  // 四角高度采样 + 车身弹簧阻尼（悬挂的参数化口径，）
  const wb2 = v.wheelbase / 2
  const tr2 = v.track / 2
  const sample = (ox: number, oz: number): number => ground(x + rx * ox + fx * oz, z + rz * ox + fz * oz)
  const fl = sample(-tr2, wb2)
  const fr = sample(tr2, wb2)
  const rl = sample(-tr2, -wb2)
  const rr = sample(tr2, -wb2)
  const avg = (fl + fr + rl + rr) / 4
  const targetY = avg + v.rideHeight
  vy += (v.suspension.stiffness * (targetY - y) - v.suspension.damping * vy) * dt
  y += vy * dt
  if (y <= targetY) {
    y = targetY
    if (vy < 0) vy = 0
  }

  let correctedContact = false
  for (const o of collisionCircles) {
    const r = o.radius
    if (r <= 0) continue
    const dx = x - o.x
    const dz = z - o.z
    const d = Math.hypot(dx, dz)
    if (d >= r) continue
    const nx = d > 1e-6 ? dx / d : 1
    const nz = d > 1e-6 ? dz / d : 0
    x = o.x + nx * r
    z = o.z + nz * r
    // 撞击：纵向速度按比例衰减、侧滑清零（简化但确定；切向力不入模型）
    speed *= 0.35
    lateral = 0
    correctedContact = true
  }

  if (correctedContact) {
    for (const { x: obstacleX, z: obstacleZ, radius } of collisionCircles) {
      const distance = Math.hypot(x - obstacleX, z - obstacleZ)
      // Projection can round by a few representable increments. This only
      // bounds arithmetic error, not a configurable physical penetration.
      const scale = Math.max(Math.abs(x), Math.abs(z), Math.abs(obstacleX), Math.abs(obstacleZ), radius)
      const roundoff = scale * Number.EPSILON * 8
      if (radius - distance > roundoff)
        fail('E_GAME_STEP_CONTACT_CONFLICT', '/game/vehicle', 'contact correction leaves overlapping constraints')
    }
  }

  wheelSpin += (speed * dt) / v.wheelRadius
  if (boosting) nitro = Math.max(0, nitro - dt / v.nitro.durationSec)
  else nitro = Math.min(1, nitro + dt / v.nitro.rechargeSec)

  const next = { x, y, z, heading, speed, lateral, vy, wheelSpin, nitro, steerNow: steer }
  if (!Object.values(next).every(Number.isFinite))
    fail('E_GAME_STEP_STATE', '/game/vehicle', 'step produced a non-finite state')
  return next
}
