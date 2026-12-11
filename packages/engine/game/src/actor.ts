import { gameFail } from './errors.ts'

export type ActorFacing = 'left' | 'right'

export interface SpriteActorSpec {
  /** 世界 / 画布锚点；缺省不提供，避免组件间猜坐标。 */
  anchor: [number, number]
  /** 精灵表帧序列；帧号只由参数 frameIndex 查得，不存跨调用游标。 */
  sequence: readonly number[]
  /** 朝向：缺省 right。 */
  facing?: ActorFacing
  /** 朝向旋转角（度）：缺省 0。 */
  heading?: number
  /** 动画状态标识；未提供时结果不带 state。 */
  state?: string
  /** 每个图集帧持续帧数：缺省 1。 */
  frameDuration?: number
  /** 序列末尾是否回绕：缺省 true；false 时停在末帧。 */
  loop?: boolean
}

export interface SpriteActorTransform {
  x: number
  y: number
  rotation: number
  scaleX: 1 | -1
  frameIndex: number
  state?: string
}

/**
 * sprite.actor：从锚点、帧序列、朝向与状态纯查询一个变换。
 * 同一个 frameIndex 可任意顺序查询；函数不维护动画游标，也不推进物理。
 */
export function spriteActor(spec: SpriteActorSpec, frameIndex: number): SpriteActorTransform {
  if (typeof spec !== 'object' || spec === null) gameFail('E_GAME_ACTOR_SPEC', '/', 'expected an actor spec')
  if (!Array.isArray(spec.anchor) || spec.anchor.length !== 2 || !spec.anchor.every(Number.isFinite)) {
    gameFail('E_GAME_ACTOR_ANCHOR', '/anchor', 'anchor must be a finite [x,y] tuple')
  }
  if (!Array.isArray(spec.sequence) || spec.sequence.length === 0) {
    gameFail('E_GAME_ACTOR_SEQUENCE', '/sequence', 'sequence must contain at least one sprite frame')
  }
  for (const [i, value] of spec.sequence.entries()) {
    if (!Number.isInteger(value) || value < 0) {
      gameFail('E_GAME_ACTOR_SEQUENCE', '/sequence/' + i, 'sprite frame must be a non-negative integer')
    }
  }
  if (!Number.isInteger(frameIndex) || frameIndex < 0) {
    gameFail('E_GAME_ACTOR_FRAME', '/frameIndex', 'frameIndex must be a non-negative integer')
  }
  const facing = spec.facing ?? 'right'
  if (facing !== 'left' && facing !== 'right') {
    gameFail('E_GAME_ACTOR_FACING', '/facing', 'facing must be left or right')
  }
  const heading = spec.heading ?? 0
  if (!Number.isFinite(heading)) gameFail('E_GAME_ACTOR_HEADING', '/heading', 'heading must be finite')
  const frameDuration = spec.frameDuration ?? 1
  if (!Number.isInteger(frameDuration) || frameDuration < 1) {
    gameFail('E_GAME_ACTOR_DURATION', '/frameDuration', 'frameDuration must be a positive integer')
  }
  if (spec.loop !== undefined && typeof spec.loop !== 'boolean') {
    gameFail('E_GAME_ACTOR_LOOP', '/loop', 'loop must be a boolean')
  }
  if (spec.state !== undefined && (typeof spec.state !== 'string' || spec.state.length === 0)) {
    gameFail('E_GAME_ACTOR_STATE', '/state', 'state must be a non-empty string when provided')
  }

  const sequenceFrame = Math.floor(frameIndex / frameDuration)
  const selected = spec.loop === false
    ? Math.min(sequenceFrame, spec.sequence.length - 1)
    : sequenceFrame % spec.sequence.length
  return {
    x: spec.anchor[0],
    y: spec.anchor[1],
    rotation: heading,
    scaleX: facing === 'left' ? -1 : 1,
    frameIndex: spec.sequence[selected] as number,
    ...(spec.state !== undefined ? { state: spec.state } : {})
  }
}

/** 命名空间形态与设计名 sprite.actor 一致，和具名函数共用同一实现。 */
export const sprite = { actor: spriteActor }
