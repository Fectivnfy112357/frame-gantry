import { playDocSchema } from '@framegantry/schema'
import type { PlayDoc } from '@framegantry/schema'
import { playBake } from '@framegantry/scene3d'
import type { PlayBakeResult, PlayParticleRequest } from '@framegantry/scene3d'

export interface PlayParticleRequestInput extends PlayParticleRequest {
  playDocId: string
}

function gameError(code: string, message: string): Error & { code: string } {
  const error = new Error(code + ': ' + message) as Error & { code: string }
  error.code = code
  return error
}

/**
 * 在 run() 的 S4 编译前装配 PlayDoc；粒子请求由调用方按 PlayDoc id 显式归属。
 * 没有请求项表示该文档本次编译请求 0 个粒子；PlayDoc schema 与冻结契约不扩字段。
 */
export function compilePlayDocuments(
  documents: readonly unknown[],
  requests: readonly PlayParticleRequestInput[] = []
): PlayBakeResult[] {
  if (!Array.isArray(documents)) throw gameError('E_GAME_PLAY_DOCS_SHAPE', 'documents must be an array')
  if (!Array.isArray(requests)) throw gameError('E_GAME_PARTICLE_REQUESTS_SHAPE', 'particleRequests must be an array')
  const docs: PlayDoc[] = []
  const byId = new Map<string, PlayDoc>()
  for (const raw of documents) {
    if (typeof raw !== 'object' || raw === null || !('kind' in raw) || raw.kind !== 'play') continue
    const parsed = playDocSchema.safeParse(raw)
    if (!parsed.success) {
      const detail = parsed.error.issues.map((issue) => issue.path.join('/') + ': ' + issue.message).join('; ')
      throw gameError('E_GAME_PLAY_DOC_SHAPE', detail)
    }
    const doc = parsed.data
    if (byId.has(doc.id)) throw gameError('E_GAME_PLAY_DOC_DUPLICATE', 'duplicate PlayDoc id ' + doc.id)
    byId.set(doc.id, doc)
    docs.push(doc)
  }

  const particlesByDoc = new Map<string, PlayParticleRequest[]>()
  for (const raw of requests) {
    if (typeof raw !== 'object' || raw === null) {
      throw gameError('E_GAME_PARTICLE_REQUEST', 'particle request must be an object')
    }
    const request = raw as PlayParticleRequestInput
    if (typeof request.playDocId !== 'string' || !byId.has(request.playDocId)) {
      throw gameError(
        'E_GAME_PARTICLE_DOC_REF',
        'particle request must reference a PlayDoc id; got ' + String(request.playDocId)
      )
    }
    if (request.id !== undefined && typeof request.id !== 'string') {
      throw gameError('E_GAME_PARTICLE_ID', 'particle request id must be a string when provided')
    }
    const list = particlesByDoc.get(request.playDocId) ?? []
    list.push({ ...(request.id !== undefined ? { id: request.id } : {}), count: request.count })
    particlesByDoc.set(request.playDocId, list)
  }

  return docs.map((doc) => playBake(doc, { particles: particlesByDoc.get(doc.id) ?? [] }))
}
