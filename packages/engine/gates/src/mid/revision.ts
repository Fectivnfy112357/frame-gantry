import { mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { digestOf } from '@framegantry/schema'
import { issueRevisionChecks, type RevisionChecks } from '@framegantry/schema/internal'
import { restoreSlotRevision, type SlotRevision } from '@framegantry/compiler'
import { queryWorld, queryDelivery } from '@framegantry/runtime'
import { checkMarkerMovement, type PixelBox } from '@framegantry/validator'
import { verdictFile } from '../evidence-file.ts'

type Capture = { outDir: string; runId: string; deliveryId: string }
type RevisionProtection = {
  before: Capture
  after: Capture
  object: string
  view: string
  marker: readonly [number, number, number]
  protectedBoxes: readonly PixelBox[]
}

/** 验证的是调用方指定的这段原帧及声音预定，不能据此宣称片外或有损解码后的像素保持。 */
export function verifyRevision(revision: SlotRevision, scope: RevisionProtection): RevisionChecks {
  const { before, after, object, view, marker, protectedBoxes } = scope
  const { instance, instancePath, beforeDigest, afterDigest } = revision
  const dir = mkdtempSync(join(after.outDir, 'revision-check-'))
  const identity = {
    beforeDigest,
    afterDigest,
    beforeRunId: before.runId,
    afterRunId: after.runId,
    protectionDigest: digestOf(scope),
    revisionDigest: digestOf(revision)
  }
  const a = queryWorld(before.outDir, { runId: before.runId })
  const b = queryWorld(after.outDir, { runId: after.runId })
  const verdicts: RevisionChecks['verdicts'] = []
  const protectedFiles: RevisionChecks['protectedFiles'] = []
  function check(rule: string, measure: () => unknown) {
    try {
      verdicts.push(verdictFile(dir, identity, rule, measure()))
    } catch (error) {
      verdicts.push(verdictFile(dir, identity, rule, null, error))
    }
  }
  check('revision-pixels', () => {
    if (!instance.reads.includes(object) || !a.samples.length || a.samples.length !== b.samples.length)
      throw Error('missing scope or observation')
    return a.samples.map((old, i) => {
      const current = b.samples[i]!
      const frame = old.frame
      try {
        if (frame !== current.frame) throw Error('wrong frame')
        for (const sample of [old, current]) {
          const matches = sample.states.flatMap((s, index) => (s.object === object ? [index] : []))
          if (
            matches.length !== 1 ||
            ![instancePath, view].every((path) =>
              sample.reads.some(
                (r) => r.instancePath === path && r.indices.includes(matches[0]!) && (path !== view || !!r.view)
              )
            )
          )
            throw Error('missing view, ambiguous playback or unread source')
        }
        const left = old.evidence.image,
          right = current.evidence.image
        protectedFiles.push(left, right)
        const result = checkMarkerMovement(
          left.path,
          right.path,
          marker,
          revision.to - revision.from,
          instance.rect,
          protectedBoxes
        )
        return { frame, left, right, ...result }
      } catch (error) {
        throw Error('frame ' + frame + ' ' + String(error), { cause: error })
      }
    })
  })
  check('revision-source', () => {
    // 在签发前反向应用，核对恢复后的整份装配摘要。
    restoreSlotRevision(revision.candidate, revision)
    if (a.identity.assembly !== beforeDigest || b.identity.assembly !== afterDigest) throw Error('unrelated document')
    for (const key of ['modules', 'registry', 'theme', 'assets', 'world', 'inputs', 'audio'] as const)
      if (a.identity[key] !== b.identity[key]) throw Error('changed ' + key)
    if (digestOf(a.events) !== digestOf(b.events) || digestOf(a.window) !== digestOf(b.window))
      throw Error('changed events or audio window')
    for (const [index, old] of a.samples.entries()) {
      const current = b.samples[index]
      if (
        !current ||
        digestOf(old.states) !== digestOf(current.states) ||
        digestOf(old.reads) !== digestOf(current.reads)
      )
        throw Error('changed scene at frame ' + old.frame)
    }
    return { scope, before: a.identity, after: b.identity, patch: revision.patch, inverse: revision.inverse }
  })
  check('revision-sound', () => {
    const captures = [before, after].map(({ outDir, runId, deliveryId }) => {
      if (!deliveryId) throw Error('missing delivery')
      const candidate = queryDelivery(outDir, { runId, deliveryId })[0]
      if (candidate?.status !== 'accepted') throw Error('unverified delivery ' + deliveryId)
      const { mix, muxInput, decodedAudio, media, clock, decodedFrames } = candidate.accepted.receipt
      for (const file of [mix, muxInput, decodedAudio, media, clock, decodedFrames]) if (file) protectedFiles.push(file)
      return { mix, muxInput, decodedAudio }
    })
    for (const key of ['mix', 'muxInput', 'decodedAudio'] as const) {
      if (captures[0]![key]?.sha256 !== captures[1]![key]?.sha256) throw Error('changed ' + key)
    }
    return captures
  })
  return issueRevisionChecks({ ...identity, verdicts, protectedFiles })
}
