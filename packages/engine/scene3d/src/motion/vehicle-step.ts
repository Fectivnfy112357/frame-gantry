import type { VehicleSpec } from '../game-doc.ts'
import { fail } from '../validate.ts'
import {
  sampleHorizontalMotion,
  solveHorizontalContact,
  type HorizontalObstacle,
  type HorizontalConstraintSource
} from './horizontal-contact.ts'

export const VEHICLE_SOLVER_VERSION = 'vehicle-swept-contact-v9'

export interface VehicleMotionState {
  x: number
  y: number
  z: number
  heading: number
  /** Signed longitudinal velocity; the HUD displays its magnitude. */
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
  collisionCircles: readonly HorizontalObstacle[] | HorizontalConstraintSource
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

export function solveVehicleMotion(
  previous: Readonly<VehicleMotionState>,
  input: Readonly<VehicleStepInput>,
  model: Readonly<VehicleStepModel>
) {
  const { vehicle: v, dt, ground, collisionCircles } = model
  const { throttle, brake, steer, nitro: nitroInput } = input
  let { x, y, z, heading, speed, lateral, vy, wheelSpin, nitro } = previous
  if (!Number.isFinite(dt) || dt <= 0 || ![throttle, brake, steer, nitroInput].every(Number.isFinite))
    fail('E_GAME_STEP_STATE', '/game/vehicle', 'invalid fixed step or input')

  const boosting = nitroInput > 0 && nitro > 0
  const thrust = (v.engineForce / v.mass) * throttle
  const stopping = brake > 0 ? (v.brakeForce / v.mass) * brake : 0
  const boosted = boosting ? (v.engineForce / v.mass) * v.nitro.boost * nitroInput : 0
  if (speed >= 0) {
    const accel = thrust - (speed > 0 ? stopping : 0) + boosted - v.drag * speed
    speed = Math.max(0, speed + accel * dt)
  } else {
    // Contacts can send the vehicle backwards even though the controls
    // only drive forwards. Drag/brake oppose that adopted motion.
    speed = Math.min(0, speed + (stopping - v.drag * speed) * dt) + (thrust + boosted) * dt
  }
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
  const vx = fx * speed + rx * lateral
  const vz = fz * speed + rz * lateral
  // The constraint versions must survive not just the horizontal solve,
  // but everything else that contributes to the same committed step.
  const source = 'gather' in collisionCircles ? collisionCircles : undefined
  const snapshot = source?.openStep?.()
  const obstacles = snapshot ? { count: source!.count, gather: snapshot.gather } : collisionCircles
  const beforeFx = Math.sin(previous.heading)
  const beforeFz = Math.cos(previous.heading)
  const beforeVx = beforeFx * previous.speed + beforeFz * previous.lateral
  const beforeVz = beforeFz * previous.speed - beforeFx * previous.lateral
  const horizontal = solveHorizontalContact({ x, z, vx, vz }, dt, obstacles, 0.35, [beforeVx, beforeVz])
  const terminal = sampleHorizontalMotion(horizontal, dt)
  x = terminal.x
  z = terminal.z
  if (horizontal.affected) {
    wheelSpin += (horizontal.travelX * fx + horizontal.travelZ * fz) / v.wheelRadius
    speed = terminal.vx * fx + terminal.vz * fz
    lateral = terminal.vx * rx + terminal.vz * rz
  } else {
    wheelSpin += (speed * dt) / v.wheelRadius
  }

  // 四角高度采样 + 车身弹簧阻尼（悬挂的参数化口径，）
  const wb2 = v.wheelbase / 2
  const tr2 = v.track / 2
  const bodySupportAt = (px: number, pz: number) => {
    const sample = (ox: number, oz: number) => ground(px + rx * ox + fx * oz, pz + rz * ox + fz * oz)
    return (sample(-tr2, wb2) + sample(tr2, wb2) + sample(-tr2, -wb2) + sample(tr2, -wb2)) / 4 + v.rideHeight
  }
  const targetY = bodySupportAt(x, z)
  vy += (v.suspension.stiffness * (targetY - y) - v.suspension.damping * vy) * dt
  const segmentVy = vy
  const startY = y
  const startSpin = previous.wheelSpin
  const startNitro = nitro
  y += vy * dt
  if (y <= targetY) {
    y = targetY
    if (vy < 0) vy = 0
  }

  if (boosting) nitro = Math.max(0, nitro - dt / v.nitro.durationSec)
  else nitro = Math.min(1, nitro + dt / v.nitro.rechargeSec)

  const next = { x, y, z, heading, speed, lateral, vy, wheelSpin, nitro, steerNow: steer }
  if (!Object.values(next).every(Number.isFinite))
    fail('E_GAME_STEP_STATE', '/game/vehicle', 'step produced a non-finite state')
  snapshot?.check()
  let adopted = false
  return {
    end: next,
    adoptConstraints() {
      if (adopted) return
      snapshot?.validate()
      adopted = true
    },
    horizontalContacts: horizontal.contacts,
    atStart(): VehicleMotionState {
      if (!adopted) snapshot?.check()
      // A right-side boundary read shows instantaneous contact only, not
      // the regular speed/steering/suspension integration for the coming step.
      const point = horizontal.rightStart
      if (point.x === previous.x && point.z === previous.z && point.vx === beforeVx && point.vz === beforeVz)
        return { ...previous }
      return {
        ...previous,
        x: point.x,
        z: point.z,
        speed: point.vx * beforeFx + point.vz * beforeFz,
        lateral: point.vx * beforeFz - point.vz * beforeFx
      }
    },
    at(elapsed: number): VehicleMotionState {
      if (!adopted) snapshot?.check()
      if (elapsed === dt) return { ...next }
      if (!Number.isFinite(elapsed) || elapsed <= 0 || elapsed >= dt)
        return fail('E_GAME_SOURCE_CLOCK', '/game/clock', 'step has no supported interior pose')
      const point = sampleHorizontalMotion(horizontal, elapsed)
      let distance = 0
      for (const leg of horizontal.legs) {
        const span = Math.min(leg.to, elapsed) - leg.from
        if (span <= 0) break
        distance += (leg.state.vx * fx + leg.state.vz * fz) * span
      }
      // Sample the same bounded scalar ground model where the accepted
      // horizontal trajectory actually is, not at its future end position.
      const support = bodySupportAt(point.x, point.z)
      const yy = Math.max(support, startY + segmentVy * elapsed)
      const sample = {
        x: point.x,
        y: yy,
        z: point.z,
        heading,
        speed: point.vx * fx + point.vz * fz,
        lateral: point.vx * rx + point.vz * rz,
        vy: yy === support && segmentVy < 0 ? 0 : segmentVy,
        wheelSpin: startSpin + distance / v.wheelRadius,
        nitro: boosting
          ? Math.max(0, startNitro - elapsed / v.nitro.durationSec)
          : Math.min(1, startNitro + elapsed / v.nitro.rechargeSec),
        steerNow: steer
      }
      if (!Object.values(sample).every(Number.isFinite))
        return fail('E_GAME_SOURCE_CLOCK', '/game/clock', 'interior pose is not representable')
      return sample
    }
  }
}
