/**
 * CharacterDoc 的 2D 骨骼解释器（D4；设计 §2.8.2 / §2.8.3 的 `solveCharacter`）。
 *
 * 只做 **2D 骨骼**：3D 蒙皮（glTF skins）与 clip 裁剪留 v1.1（用户 2026-12-10 定）。
 * 输入是一份纯数据的 CharacterDoc（`schema/src/docs/character.ts`），输出 `RigState`：
 * 每根骨的世界端点 + 每个槽位的最终附件。不进 Project、不读资产文件——atlas 只是名字表。
 *
 * 分级（D5）：
 *  - 给 `durationFrames` → **L2 有界烘焙**：整片槽位变换表过 `bakeBounded`，
 *    超预算要么报 `degraded`（带误差上限）要么明确拒绝，不静默插值。
 *  - 不给 → **L1 逐帧纯查询**：O(骨数 + 槽数)、无跨帧状态；乱序 seek 与顺序出帧同值。
 */
import type { CharacterDoc } from '@framegantry/schema'
import { fail } from '../errors.ts'
import { bakeBounded, checkL1Budget, type AuthoringDegrade } from '../levels.ts'

export interface CharacterQuery {
  frame: number
  /** 动画名；缺省取 `animations` 的第一个键（声明顺序即优先级，稳定） */
  animation?: string
  /** 皮肤名；缺省取 `skins` 的第一个键 */
  skin?: string
  /** 给了就按 L2 烘整片并做预算裁决 */
  durationFrames?: number
  maxTableBytes?: number
}

export interface BoneState {
  id: string
  /** 起点（世界，设计空间 px） */
  x: number
  y: number
  /** 终点（世界） */
  endX: number
  endY: number
  /** 累计角（度） */
  rotation: number
}

export interface SlotState {
  id: string
  bone: string
  order: number
  /** 本帧的附件名；空字符串 = 隐藏 */
  attachment: string
  /** 附件在 atlas 里的区域名（查不到就是 null，交给组件决定画什么） */
  region: string | null
}

export interface RigState {
  frame: number
  animation: string | null
  bones: BoneState[]
  slots: SlotState[]
  storageMode: 'baked' | 'keyframes' | 'query'
  degraded: AuthoringDegrade[]
}

interface BoneKey {
  t: number
  rotation?: number
  x?: number
  y?: number
}

/**
 * 骨轨求值：两端外**保持端点值**，中间线性。
 * 不外推——外推会让片尾动作跑飞，而作者没有写「之后继续转」。
 */
function boneDeltaAt(keys: readonly BoneKey[], frame: number): { rotation: number; x: number; y: number } {
  if (keys.length === 0) return { rotation: 0, x: 0, y: 0 }
  const sorted = [...keys].sort((a, b) => a.t - b.t)
  const read = (k: BoneKey): { rotation: number; x: number; y: number } => ({
    rotation: k.rotation ?? 0,
    x: k.x ?? 0,
    y: k.y ?? 0
  })
  const first = sorted[0] as BoneKey
  if (frame <= first.t) return read(first)
  const last = sorted[sorted.length - 1] as BoneKey
  if (frame >= last.t) return read(last)
  for (let i = 1; i < sorted.length; i++) {
    const b = sorted[i] as BoneKey
    if (frame > b.t) continue
    const a = sorted[i - 1] as BoneKey
    const span = b.t - a.t
    const t = span === 0 ? 0 : (frame - a.t) / span
    const va = read(a)
    const vb = read(b)
    return {
      rotation: va.rotation + (vb.rotation - va.rotation) * t,
      x: va.x + (vb.x - va.x) * t,
      y: va.y + (vb.y - va.y) * t
    }
  }
  return read(last)
}

/** 槽位轨是**阶跃**（换附件不是插值）：取最后一个 `t ≤ frame` 的键。 */
function slotAttachmentAt(keys: ReadonlyArray<{ t: number; attachment: string }>, frame: number): string | null {
  let picked: string | null = null
  for (const key of [...keys].sort((a, b) => a.t - b.t)) {
    if (key.t <= frame) picked = key.attachment
    else break
  }
  return picked
}

/** 单帧求解：先解父骨（自顶向下），子骨起点 = 父骨末端；静止位移按父骨角旋转（Spine 语义）。 */
function solveFrame(doc: CharacterDoc, frame: number, animation: string | null, skin: string | null): RigState {
  const toRad = Math.PI / 180
  const byId = new Map(doc.bones.map((b) => [b.id, b]))
  const animSpec = animation !== null ? (doc.animations ?? {})[animation] : undefined
  const done = new Map<string, BoneState>()

  const resolve = (id: string, depth: number): BoneState => {
    const cached = done.get(id)
    if (cached) return cached
    const bone = byId.get(id)
    if (!bone) fail('E_AUTHORING_CHARACTER_BONE', '/bones', 'unknown bone "' + id + '"')
    if (depth > doc.bones.length + 1) {
      fail('E_AUTHORING_CHARACTER_CYCLE', '/bones/' + id, 'bone graph has a cycle; cannot resolve a root')
    }
    const parent = bone.parent !== undefined ? resolve(bone.parent, depth + 1) : null
    const delta = boneDeltaAt(animSpec?.bones?.[id] ?? [], frame)
    const parentAngle = parent ? parent.rotation : 0
    const rotation = parentAngle + (bone.rotation ?? 0) + delta.rotation
    const originX = parent ? parent.endX : 0
    const originY = parent ? parent.endY : 0
    const offsetX = bone.x ?? 0
    const offsetY = bone.y ?? 0
    const cosP = Math.cos(parentAngle * toRad)
    const sinP = Math.sin(parentAngle * toRad)
    const x = originX + offsetX * cosP - offsetY * sinP + delta.x
    const y = originY + offsetX * sinP + offsetY * cosP + delta.y
    const state: BoneState = {
      id,
      x,
      y,
      endX: x + bone.length * Math.cos(rotation * toRad),
      endY: y + bone.length * Math.sin(rotation * toRad),
      rotation
    }
    done.set(id, state)
    return state
  }

  const bones = doc.bones.map((bone) => resolve(bone.id, 0))
  const skinTable = skin !== null ? ((doc.skins ?? {})[skin] ?? {}) : undefined
  const slots: SlotState[] = [...doc.slots]
    .sort((a, b) => a.order - b.order)
    .map((slot) => {
      const keyed = animSpec?.slots?.[slot.id]
      const fromAnimation = keyed ? slotAttachmentAt(keyed, frame) : null
      const fromSkin = skinTable ? skinTable[slot.id] : undefined
      const attachment = fromAnimation ?? fromSkin ?? slot.attachment ?? ''
      const region = attachment === '' ? null : ((doc.attachments ?? {})[attachment]?.region ?? null)
      return { id: slot.id, bone: slot.bone, order: slot.order, attachment, region }
    })

  return { frame, animation, bones, slots, storageMode: 'query', degraded: [] }
}

function pickName(
  available: Record<string, unknown> | undefined,
  name: string | undefined,
  what: string
): string | null {
  const names = Object.keys(available ?? {})
  if (names.length === 0) return null
  const key = name ?? (names[0] as string)
  if (!(key in (available ?? {})))
    fail('E_AUTHORING_CHARACTER_' + what.toUpperCase(), '/' + what, 'unknown ' + what + ' "' + key + '"')
  return key
}

/**
 * 求解入口：`durationFrames` 给了走 L2 烘焙，否则走 L1 单帧查询。
 *
 * 烘焙表的口径：每帧 × 每槽位 4 个数值（绑定骨的 x/y/endX/endY），逐槽位顺序稳定。
 */
export function solveCharacter(doc: CharacterDoc, q: CharacterQuery): RigState {
  if (typeof doc !== 'object' || doc === null || doc.kind !== 'character') {
    fail('E_AUTHORING_CHARACTER_DOC', '/', 'expected a character doc (kind: "character")')
  }
  if (!Number.isFinite(q?.frame) || q.frame < 0) fail('E_AUTHORING_CHARACTER_FRAME', '/frame', 'frame must be >= 0')
  if (!Array.isArray(doc.bones) || doc.bones.length === 0) {
    fail('E_AUTHORING_CHARACTER_BONES', '/bones', 'bones[] is empty')
  }
  if (!Array.isArray(doc.slots) || doc.slots.length === 0) {
    fail('E_AUTHORING_CHARACTER_SLOTS', '/slots', 'slots[] is empty')
  }
  const animation = pickName(doc.animations, q.animation, 'animation')
  const skin = pickName(doc.skins, q.skin, 'skin')

  if (q.durationFrames === undefined) {
    return checkL1Budget('characters/' + doc.id, () => solveFrame(doc, q.frame, animation, skin))
  }
  if (!Number.isInteger(q.durationFrames) || q.durationFrames <= 0) {
    fail('E_AUTHORING_CHARACTER_FRAME', '/durationFrames', 'durationFrames must be a positive integer')
  }
  const values: number[][] = []
  for (let f = 0; f < q.durationFrames; f++) {
    const state = solveFrame(doc, f, animation, skin)
    const row: number[] = []
    for (const slot of state.slots) {
      const bone = state.bones.find((b) => b.id === slot.bone)
      row.push(bone ? bone.x : 0, bone ? bone.y : 0, bone ? bone.endX : 0, bone ? bone.endY : 0)
    }
    values.push(row)
  }
  const baked = bakeBounded({
    id: doc.id,
    values,
    ...(q.maxTableBytes !== undefined ? { maxTableBytes: q.maxTableBytes } : {})
  })
  const state = solveFrame(doc, q.frame, animation, skin)
  return { ...state, storageMode: baked.storageMode, degraded: baked.degraded }
}
