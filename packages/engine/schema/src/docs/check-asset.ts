/**
 * 资产文档族的**语义**判据（D4）：结构由 zod 管，跨字段一致性在这里管。
 *
 * 单独成文件的理由与 check.ts 分结构/语义一样：check.ts 已经负责四类装配文档的闭包
 * （轮廓/色阶/弧长/层序），再塞七份资产文档的引用完整性会让「哪条判据属于哪类文档」
 * 在一张 400 行的文件里读不出来。
 *
 * 每条判据都给出**指针**：作者据此直接改到那一行，而不是拿到一句「文档不合法」。
 */
import type { DocIssue } from './check.ts'
import type { AudioScoreDoc, CameraDoc, CharacterDoc, MotionDoc, PlayDoc, StageDoc, TimelineDoc } from './types.ts'

function ptr(parts: Array<string | number>): string {
  return parts.length === 0 ? '/' : '/' + parts.join('/')
}

/** 骨图无环：环会让骨骼变换互相依赖，求解期必须猜一个起点（那是静默错误，不是取舍）。 */
function checkBoneGraph(doc: CharacterDoc): DocIssue[] {
  const out: DocIssue[] = []
  const parents = new Map<string, string | undefined>()
  doc.bones.forEach((bone, i) => {
    if (parents.has(bone.id)) {
      out.push({
        code: 'E_DOC_DANGLING',
        path: ptr(['bones', i, 'id']),
        message: 'duplicate bone id "' + bone.id + '"'
      })
      return
    }
    parents.set(bone.id, bone.parent)
  })
  doc.bones.forEach((bone, i) => {
    if (bone.parent !== undefined && !parents.has(bone.parent)) {
      out.push({
        code: 'E_DOC_DANGLING',
        path: ptr(['bones', i, 'parent']),
        message: 'bone "' + bone.id + '" references unknown parent "' + bone.parent + '"'
      })
    }
  })
  for (const bone of doc.bones) {
    const seen = new Set<string>([bone.id])
    let cursor = parents.get(bone.id)
    while (cursor !== undefined) {
      if (seen.has(cursor)) {
        out.push({ code: 'E_DOC_CYCLE', path: ptr(['bones']), message: 'bone cycle through "' + cursor + '"' })
        break
      }
      seen.add(cursor)
      cursor = parents.get(cursor)
    }
  }
  return out
}

export function checkCharacter(doc: CharacterDoc): DocIssue[] {
  const out: DocIssue[] = []
  const boneIds = new Set(doc.bones.map((b) => b.id))
  const slotIds = new Set<string>()
  const regionNames = new Set(doc.atlas.regions.map((r) => r.name))
  out.push(...checkBoneGraph(doc))

  const orders = new Set<number>()
  doc.slots.forEach((slot, i) => {
    if (slotIds.has(slot.id)) {
      out.push({
        code: 'E_DOC_DANGLING',
        path: ptr(['slots', i, 'id']),
        message: 'duplicate slot id "' + slot.id + '"'
      })
    }
    slotIds.add(slot.id)
    if (!boneIds.has(slot.bone)) {
      out.push({
        code: 'E_DOC_DANGLING',
        path: ptr(['slots', i, 'bone']),
        message: 'slot "' + slot.id + '" binds unknown bone "' + slot.bone + '"'
      })
    }
    if (orders.has(slot.order)) {
      out.push({
        code: 'E_DOC_LAYER_DUP',
        path: ptr(['slots', i, 'order']),
        message: 'slot order ' + slot.order + ' is used twice'
      })
    }
    orders.add(slot.order)
  })

  for (const [name, attachment] of Object.entries(doc.attachments ?? {})) {
    if (!regionNames.has(attachment.region)) {
      out.push({
        code: 'E_DOC_DANGLING',
        path: ptr(['attachments', name, 'region']),
        message: 'attachment "' + name + '" references unknown atlas region "' + attachment.region + '"'
      })
    }
  }
  const attachmentNames = new Set(Object.keys(doc.attachments ?? {}))

  for (const [skin, table] of Object.entries(doc.skins ?? {})) {
    for (const [slot, attachment] of Object.entries(table)) {
      if (!slotIds.has(slot)) {
        out.push({
          code: 'E_DOC_DANGLING',
          path: ptr(['skins', skin, slot]),
          message: 'skin binds unknown slot "' + slot + '"'
        })
      }
      if (attachment !== '' && !attachmentNames.has(attachment)) {
        out.push({
          code: 'E_DOC_DANGLING',
          path: ptr(['skins', skin, slot]),
          message: 'skin references unknown attachment "' + attachment + '"'
        })
      }
    }
  }

  for (const [animation, spec] of Object.entries(doc.animations ?? {})) {
    for (const bone of Object.keys(spec.bones ?? {})) {
      if (!boneIds.has(bone)) {
        out.push({
          code: 'E_DOC_DANGLING',
          path: ptr(['animations', animation, 'bones', bone]),
          message: 'animation drives unknown bone "' + bone + '"'
        })
      }
    }
    for (const [slot, keys] of Object.entries(spec.slots ?? {})) {
      if (!slotIds.has(slot)) {
        out.push({
          code: 'E_DOC_DANGLING',
          path: ptr(['animations', animation, 'slots', slot]),
          message: 'animation drives unknown slot "' + slot + '"'
        })
      }
      keys.forEach((key, k) => {
        if (key.attachment !== '' && !attachmentNames.has(key.attachment)) {
          out.push({
            code: 'E_DOC_DANGLING',
            path: ptr(['animations', animation, 'slots', slot, k, 'attachment']),
            message: 'slot key references unknown attachment "' + key.attachment + '"'
          })
        }
        if (key.t > spec.durationFrames) {
          out.push({
            code: 'E_DOC_CLIP_RANGE',
            path: ptr(['animations', animation, 'slots', slot, k, 't']),
            message: 'key at frame ' + key.t + ' is past durationFrames ' + spec.durationFrames
          })
        }
      })
    }
  }
  return out
}

export function checkTimeline(doc: TimelineDoc): DocIssue[] {
  const out: DocIssue[] = []
  const trackIds = new Set<string>()
  const binds = new Map<string, string>()
  doc.tracks.forEach((track, i) => {
    if (trackIds.has(track.id)) {
      out.push({
        code: 'E_DOC_DANGLING',
        path: ptr(['tracks', i, 'id']),
        message: 'duplicate track id "' + track.id + '"'
      })
    }
    trackIds.add(track.id)
    const prior = binds.get(track.bind)
    if (prior !== undefined) {
      out.push({
        code: 'E_DOC_SLOT_REBOUND',
        path: ptr(['tracks', i, 'bind']),
        message: 'slot "' + track.bind + '" is already bound by track "' + prior + '" (one slot, one track)'
      })
    }
    binds.set(track.bind, track.id)
    track.clips.forEach((clip, c) => {
      if (clip.to <= clip.from) {
        out.push({
          code: 'E_DOC_CLIP_RANGE',
          path: ptr(['tracks', i, 'clips', c]),
          message: 'clip must satisfy from < to, got [' + clip.from + ',' + clip.to + ')'
        })
      }
      if (clip.to > doc.durationFrames) {
        out.push({
          code: 'E_DOC_CLIP_RANGE',
          path: ptr(['tracks', i, 'clips', c, 'to']),
          message: 'clip ends at ' + clip.to + ' but durationFrames is ' + doc.durationFrames
        })
      }
      clip.keys.forEach((key, k) => {
        if (key.t < clip.from || key.t > clip.to) {
          out.push({
            code: 'E_DOC_CLIP_RANGE',
            path: ptr(['tracks', i, 'clips', c, 'keys', k, 't']),
            message: 'key at frame ' + key.t + ' is outside the clip [' + clip.from + ',' + clip.to + ']'
          })
        }
      })
    })
  })
  return out
}

export function checkCameraPlan(doc: CameraDoc): DocIssue[] {
  const out: DocIssue[] = []
  if (doc.fov[0] > doc.fov[1]) {
    out.push({ code: 'E_DOC_FOV_ORDER', path: '/fov', message: 'fov must be [from, to] with from <= to' })
  }
  if (doc.target.kind === 'entity' && doc.target.nodeId === undefined) {
    out.push({
      code: 'E_DOC_TARGET_MISSING',
      path: '/target/nodeId',
      message: 'target.kind=entity needs nodeId (the stable plan nodeId)'
    })
  }
  if (doc.span && doc.span[0] >= doc.span[1]) {
    out.push({ code: 'E_DOC_CLIP_RANGE', path: '/span', message: 'span must be [start, end) with start < end' })
  }
  return out
}

export function checkStage(doc: StageDoc): DocIssue[] {
  const out: DocIssue[] = []
  doc.instances?.forEach((inst, i) => {
    if (inst.kind === 'ring' && inst.radius === undefined) {
      out.push({ code: 'E_DOC_SHAPE', path: ptr(['instances', i, 'radius']), message: 'ring instances need a radius' })
    }
  })
  return out
}

export function checkMotion(doc: MotionDoc): DocIssue[] {
  const out: DocIssue[] = []
  const targets = new Set<string>()
  doc.tracks.forEach((track, i) => {
    if (targets.has(track.target)) {
      out.push({
        code: 'E_DOC_DANGLING',
        path: ptr(['tracks', i, 'target']),
        message: 'duplicate target "' + track.target + '"'
      })
    }
    targets.add(track.target)
    const seen = new Set<number>()
    track.keys.forEach((key, k) => {
      if (seen.has(key.at)) {
        out.push({
          code: 'E_DOC_DANGLING',
          path: ptr(['tracks', i, 'keys', k, 'at']),
          message: 'duplicate key at frame ' + key.at
        })
      }
      seen.add(key.at)
    })
  })
  return out
}

export function checkAudioScore(doc: AudioScoreDoc): DocIssue[] {
  const out: DocIssue[] = []
  if (doc.durationFrames === undefined) return out
  doc.cues.forEach((cue, i) => {
    if (cue.at >= (doc.durationFrames as number)) {
      out.push({
        code: 'E_DOC_CLIP_RANGE',
        path: ptr(['cues', i, 'at']),
        message: 'cue starts at frame ' + cue.at + ' but durationFrames is ' + doc.durationFrames
      })
    }
  })
  return out
}

export function checkPlay(doc: PlayDoc): DocIssue[] {
  const out: DocIssue[] = []
  if (doc.budget.entities < doc.spawn.count) {
    out.push({
      code: 'E_DOC_BUDGET',
      path: '/budget/entities',
      message: 'budget.entities ' + doc.budget.entities + ' is below spawn.count ' + doc.spawn.count
    })
  }
  return out
}
