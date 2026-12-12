export * from './sprite.ts'
export * from './tilemap.ts'
export * from './particles.ts'
export * from './sim.ts'
export * from './collide.ts'
export * from './input.ts'
export * from './actor.ts'
export * from './trail.ts'
// 唯一时钟随 game 一起进页侧 bundle：组件用 ctx.primitives.motionPhase 构造同一个相位，
// 不自己算一套（粒子与本链共用同一时钟与预算）。
export { motionPhase } from '@framegantry/det'
export type { MotionPhaseSpec } from '@framegantry/det'
export * from './errors.ts'
