import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import {
  appendSourceEvents,
  EMPTY_SOURCE_EVENTS,
  relateTimeGrids,
  sourceEventSecond,
  validSourceEventPrefix,
  type SourceEventPrefix
} from '@framegantry/det'
import { encodeCheckpointJson } from '@framegantry/authoring/internal'
import { sha256Hex, type BuildArtifact } from '@framegantry/schema'

const SLOT = '<script type="application/json" id="__fgVehicleCapture"></script>'
const PREFIX = '__renderSdk:vehicle-prepared '

interface PrivateSourceClock {
  authoredFps: number
  physicsFps: number
  maxStepsPerOutputFrame: number
}

export interface VehicleRenderCheckpoint {
  owner: { instancePath: string; objectId: string }
  state: { nextFrame: number; source: string; inputPrefix: string; contactPrefix?: SourceEventPrefix }
}

interface VehicleStepContact {
  step: number
  order: number
  seconds: number
  contact: {
    kind: 'enter' | 'initial-correction'
    seconds: number
    ownerId: string
    proxySurfaceXZ: [number, number]
    centreAtContact: [number, number]
    normal: [number, number]
    incoming: [number, number]
    outgoing: [number, number]
  }
}

function validContactSequence(
  entries: unknown,
  first: number,
  end: number,
  physicsFps?: number
): entries is VehicleStepContact[] {
  if (!Array.isArray(entries)) return false
  let step = -1,
    order = -1,
    seconds = -Infinity
  const vec2 = (candidate: unknown): boolean =>
    Array.isArray(candidate) && candidate.length === 2 && candidate.every(Number.isFinite)
  for (const entry of entries) {
    const c = entry?.contact
    if (
      !Number.isSafeInteger(entry?.step) ||
      entry.step < first ||
      entry.step >= end ||
      entry.step < step ||
      entry.order !== (entry.step === step ? order + 1 : 0) ||
      !Number.isFinite(entry.seconds) ||
      entry.seconds < 0 ||
      entry.seconds < seconds ||
      !c ||
      (c.kind !== 'enter' && c.kind !== 'initial-correction') ||
      !Number.isFinite(c.seconds) ||
      c.seconds < 0 ||
      (c.kind === 'initial-correction' && c.seconds !== 0) ||
      (physicsFps !== undefined && entry.seconds !== sourceEventSecond(entry.step, c.seconds, physicsFps)) ||
      typeof c.ownerId !== 'string' ||
      !c.ownerId ||
      ![c.proxySurfaceXZ, c.centreAtContact, c.normal, c.incoming, c.outgoing].every(vec2)
    )
      return false
    step = entry.step
    order = entry.order
    seconds = entry.seconds
  }
  return true
}

type VehicleRenderReceipt = { checkpoint: VehicleRenderCheckpoint; contacts: readonly VehicleStepContact[] }

/** Derive one owned page from the admitted page. Callers do not supply a replacement path. */
export function vehicleCapturePage(
  artifact: BuildArtifact,
  from: number,
  to: number,
  previous?: VehicleRenderCheckpoint,
  sourceClock?: PrivateSourceClock
) {
  const html = readFileSync(artifact.entry, 'utf8')
  if (sha256Hex(html) !== artifact.hostHtmlDigest)
    throw new Error('E_DOMAIN_VEHICLE_CAPTURE: original page identity changed')
  if (html.split(SLOT).length !== 2) return undefined
  const nonce = randomBytes(16).toString('hex')
  const payload = encodeCheckpointJson({
    from,
    to,
    checkpoints: previous ? [previous] : [],
    nonce,
    ...(sourceClock ? { sourceClock } : {})
  })
  const page = join(dirname(artifact.entry), 'vehicle-capture-' + nonce + '.html')
  const contents = html.replace(SLOT, () =>
    SLOT.replace('</script>', () => payload.replace(/</g, '\\u003c') + '</script>')
  )
  writeFileSync(page, contents, { flag: 'wx' })
  return { page, nonce, dispose: () => rmSync(page, { force: true }) }
}

/** A checked capture log belongs to one segment, one room-independent nonce and one compiled owner. */
export function vehicleReceiptIn(
  log: string,
  nonce: string,
  from: number,
  to: number,
  instancePath: string,
  expectedClock?: {
    outputFps: number
    sourceClock?: PrivateSourceClock
    instance?: { startFrame: number; endFrame: number }
    previous?: VehicleRenderCheckpoint
  }
): VehicleRenderReceipt | undefined {
  if (
    !/^[a-f0-9]{32}$/.test(nonce) ||
    (expectedClock && (!Number.isFinite(expectedClock.outputFps) || expectedClock.outputFps <= 0))
  )
    return undefined
  let count: number | undefined
  const chunks = new Map<number, string>()
  for (const line of log.split('\n')) {
    const at = line.indexOf(PREFIX)
    if (at < 0) continue
    try {
      const item = JSON.parse(line.slice(at + PREFIX.length))
      if (item?.nonce !== nonce) continue
      if (
        !Number.isSafeInteger(item.count) ||
        item.count < 1 ||
        !Number.isSafeInteger(item.index) ||
        item.index < 0 ||
        item.index >= item.count ||
        (count !== undefined && count !== item.count) ||
        typeof item.data !== 'string' ||
        item.data.length > 684 ||
        !/^[A-Za-z0-9+/]+={0,2}$/.test(item.data) ||
        (chunks.has(item.index) && chunks.get(item.index) !== item.data)
      )
        return undefined
      count = item.count
      chunks.set(item.index, item.data)
    } catch {
      return undefined
    }
  }
  if (count === undefined || chunks.size !== count) return undefined
  try {
    const data = [...chunks].sort(([a], [b]) => a - b).map(([, value]) => Buffer.from(value, 'base64'))
    const record = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(data)))
    if (
      record?.nonce !== nonce ||
      record.from !== from ||
      record.to !== to ||
      !Array.isArray(record.receipts) ||
      record.receipts.length !== 1
    )
      return undefined
    const profile = expectedClock?.sourceClock
    const actual = record.sourceClock
    if (
      profile
        ? !actual ||
          actual.authoredFps !== profile.authoredFps ||
          actual.physicsFps !== profile.physicsFps ||
          actual.maxStepsPerOutputFrame !== profile.maxStepsPerOutputFrame
        : actual !== undefined
    )
      return undefined
    const localFrom = expectedClock?.instance
      ? Math.max(from, expectedClock.instance.startFrame) - expectedClock.instance.startFrame
      : from
    const localTo = expectedClock?.instance
      ? Math.min(to, expectedClock.instance.endFrame) - expectedClock.instance.startFrame
      : to
    if (![localFrom, localTo].every(Number.isSafeInteger) || localFrom < 0 || localTo <= localFrom) return undefined
    const grid = expectedClock && profile && relateTimeGrids(expectedClock.outputFps, profile.physicsFps)
    const coldSteps = grid ? grid.floor(localTo - 1) + 1 : localTo - 1
    const lastPrefix = Math.max(0, localFrom - 1)
    const suffixSteps = coldSteps - (grid?.floor(lastPrefix) ?? lastPrefix)
    const { checkpoint, steps, contacts } = record.receipts[0]
    const firstOwnedStep = grid?.floor(lastPrefix) ?? lastPrefix
    const committedEnd = grid?.floor(localTo - 1) ?? localTo - 1
    if (
      !Number.isSafeInteger(steps) ||
      steps < suffixSteps ||
      steps > coldSteps ||
      checkpoint?.owner?.instancePath !== instancePath ||
      !checkpoint.owner.objectId ||
      checkpoint?.state?.nextFrame !== localTo ||
      typeof checkpoint.state.source !== 'string' ||
      typeof checkpoint.state.inputPrefix !== 'string' ||
      !validContactSequence(contacts, firstOwnedStep, committedEnd, profile?.physicsFps ?? expectedClock?.outputFps)
    )
      return undefined
    // Every production receipt carries the cumulative journal. A true
    // adjacent continuation lets us recompute it without replaying motion.
    // If an earlier or cold prefix was rebuilt, only the new window is
    // transported, so the cumulative checksum cannot be independently folded here.
    if (expectedClock) {
      const prefix = checkpoint.state.contactPrefix
      if (!validSourceEventPrefix(prefix) || prefix.count < contacts.length) return undefined
      const previous = expectedClock.previous
      let verified =
        localFrom === 0
          ? EMPTY_SOURCE_EVENTS
          : steps === suffixSteps &&
              previous?.state.nextFrame === localFrom &&
              previous.owner.instancePath === checkpoint.owner.instancePath &&
              previous.owner.objectId === checkpoint.owner.objectId &&
              previous.state.source === checkpoint.state.source &&
              validSourceEventPrefix(previous.state.contactPrefix)
            ? previous.state.contactPrefix
            : undefined
      if (verified) {
        const encoder = new TextEncoder()
        for (let i = 0; i < contacts.length;) {
          const step = contacts[i]!.step
          let end = i + 1
          while (contacts[end]?.step === step) end++
          verified = appendSourceEvents(
            verified,
            step,
            contacts.slice(i, end).map(({ contact }) => contact),
            encoder
          )
          if (!verified) return undefined
          i = end
        }
        if (verified.count !== prefix.count || verified.digest !== prefix.digest) return undefined
      }
    }
    return { checkpoint, contacts }
  } catch {
    return undefined
  }
}
