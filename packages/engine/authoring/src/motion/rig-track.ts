/**
 * 按文档给出的任意骨架与槽位采样，不推断主体、比例或动作。
 *
 * 只求解二维骨骼，不处理三维蒙皮和动画裁剪。
 * 输入是一份纯数据的 CharacterDoc（`schema/src/docs/character.ts`），输出 `RigState`：
 * 每根骨的世界端点 + 每个槽位的最终附件。不进 Project、不读资产文件——atlas 只是名字表。
 *
 * 分级：
 *  - 给 `durationFrames` → **L2 有界烘焙**：保存骨姿和槽位附件的紧凑表，超预算拒绝。
 *  - 不给 → **L1 逐帧纯查询**：O(骨数 + 槽数)、无跨帧状态；乱序 seek 与顺序出帧同值。
 */
import { segmentFrame } from '../linkage/frame.ts'
import type { CharacterDoc } from '@framegantry/schema'
import { fail } from '../errors.ts'
import { bakeCapacity, BYTES_PER_VALUE, checkL1Budget, interpolateFrames, type AuthoringDegrade } from '../levels.ts'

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
      rotation: interpolateFrames(va.rotation, vb.rotation, t),
      x: interpolateFrames(va.x, vb.x, t),
      y: interpolateFrames(va.y, vb.y, t)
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
    const { root, end, angle } = segmentFrame(
      { x: parent?.endX ?? 0, y: parent?.endY ?? 0 },
      parent?.rotation ?? 0,
      bone.length,
      bone.rotation ?? 0,
      { offsetX: bone.x ?? 0, offsetY: bone.y ?? 0, deltaX: delta.x, deltaY: delta.y, deltaAngle: delta.rotation }
    )
    const state: BoneState = { id, x: root.x, y: root.y, endX: end.x, endY: end.y, rotation: angle }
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

function selection(doc: CharacterDoc, q: Pick<CharacterQuery, 'animation' | 'skin'>) {
  if (typeof doc !== 'object' || doc === null || doc.kind !== 'character')
    fail('E_AUTHORING_CHARACTER_DOC', '/', 'expected a character doc (kind: "character")')
  if (!Array.isArray(doc.bones) || !doc.bones.length) fail('E_AUTHORING_CHARACTER_BONES', '/bones', 'bones[] is empty')
  if (!Array.isArray(doc.slots) || !doc.slots.length) fail('E_AUTHORING_CHARACTER_SLOTS', '/slots', 'slots[] is empty')
  return { animation: pickName(doc.animations, q.animation, 'animation'), skin: pickName(doc.skins, q.skin, 'skin') }
}

/** 准备对象独占表，同一输入只需构造一次。槽位附件用首次出现时的字典索引保存。 */
export function prepareCharacter(
  doc: CharacterDoc,
  q: Omit<CharacterQuery, 'frame' | 'durationFrames'> & { durationFrames: number }
) {
  const { animation, skin } = selection(doc, q)
  const length = q.durationFrames
  if (!Number.isSafeInteger(length) || length <= 0)
    fail('E_AUTHORING_CHARACTER_FRAME', '/durationFrames', 'durationFrames must be a positive integer')
  const ids = doc.bones.map((b) => b.id)
  const stride = 5 * ids.length + doc.slots.length
  // 每个骨与槽位独立应用单实体限制，整表计入全部姿态值和附件索引。
  const { bytes } = bakeCapacity({ id: doc.id, maxTableBytes: q.maxTableBytes }, length, stride, 5)
  const table = new Float64Array(length * stride)
  const slots: SlotState[][] = doc.slots.map(() => [])
  const indices = doc.slots.map(() => new Map<string, number>())
  for (let frame = 0; frame < length; frame++) {
    const state = solveFrame(doc, frame, animation, skin)
    let offset = frame * stride
    for (const bone of state.bones) {
      for (const value of [bone.x, bone.y, bone.endX, bone.endY, bone.rotation]) {
        if (!Number.isFinite(value)) fail('E_AUTHORING_CHARACTER_BONE', '/bones/' + bone.id, 'non-finite pose')
        table[offset++] = value
      }
    }
    for (const [i, slot] of state.slots.entries()) {
      const index = indices[i]!
      if (!index.has(slot.attachment)) {
        index.set(slot.attachment, slots[i]!.length)
        slots[i]!.push(slot)
      }
      table[offset++] = index.get(slot.attachment)!
    }
  }
  return {
    bytes,
    attachmentBytes: length * slots.length * BYTES_PER_VALUE,
    at(frame: number): RigState {
      if (!Number.isSafeInteger(frame) || frame < 0 || frame >= length)
        fail('E_AUTHORING_CHARACTER_FRAME', '/frame', 'expected an integer frame in the prepared range')
      let offset = frame * stride
      const bones = ids.map((id) => ({
        id,
        x: table[offset++]!,
        y: table[offset++]!,
        endX: table[offset++]!,
        endY: table[offset++]!,
        rotation: table[offset++]!
      }))
      return {
        frame,
        animation,
        bones,
        slots: slots.map((list) => ({ ...list[table[offset++]!]! })),
        storageMode: 'baked',
        degraded: []
      }
    }
  }
}

export function solveCharacter(doc: CharacterDoc, q: CharacterQuery): RigState {
  if (!Number.isFinite(q?.frame) || q.frame < 0) fail('E_AUTHORING_CHARACTER_FRAME', '/frame', 'frame must be >= 0')
  if (q.durationFrames !== undefined)
    return prepareCharacter(doc, { ...q, durationFrames: q.durationFrames }).at(q.frame)
  const { animation, skin } = selection(doc, q)
  return checkL1Budget('characters/' + doc.id, () => solveFrame(doc, q.frame, animation, skin))
}
