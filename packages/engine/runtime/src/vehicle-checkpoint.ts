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

export interface PrivateSourceClock {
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

type VehicleRenderReceipt = Readonly<{
  checkpoint: VehicleRenderCheckpoint
  contacts: readonly VehicleStepContact[]
}>
interface VehicleReceiptOwner {
  instancePath: string
  startFrame: number
  endFrame: number
  previous?: VehicleRenderCheckpoint
}
/** Runtime-only launch configuration; never comes from component, schema or the delivered plan. */
export function configuredVehicleSourceClock(
  value: string | undefined,
  outputFps: number
): PrivateSourceClock | undefined {
  if (value === undefined) return undefined
  const invalid = () => new Error('E_DOMAIN_VEHICLE_CAPTURE: invalid private source clock configuration')
  let profile: PrivateSourceClock
  try {
    profile = JSON.parse(value)
  } catch {
    throw invalid()
  }
  if (
    !profile ||
    Object.keys(profile).length !== 3 ||
    ![profile.authoredFps, profile.physicsFps, outputFps].every((rate) => Number.isFinite(rate) && rate > 0) ||
    !Number.isSafeInteger(profile.maxStepsPerOutputFrame) ||
    profile.maxStepsPerOutputFrame < 1 ||
    relateTimeGrids(outputFps, profile.physicsFps).ceil(1) > profile.maxStepsPerOutputFrame
  )
    throw invalid()
  return Object.freeze({
    authoredFps: profile.authoredFps,
    physicsFps: profile.physicsFps,
    maxStepsPerOutputFrame: profile.maxStepsPerOutputFrame
  })
}

interface ReceiptClock {
  outputFps: number
  sourceClock?: PrivateSourceClock
}

/** Derive one owned page from the admitted page. Callers do not supply a replacement path. */
export function vehicleCapturePage(
  artifact: BuildArtifact,
  from: number,
  to: number,
  checkpoints: readonly VehicleRenderCheckpoint[] = [],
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
    checkpoints,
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

/** The entire owner set belongs to this segment, compiled page and nonce. */
export function vehicleReceiptsIn(
  log: string,
  nonce: string,
  from: number,
  to: number,
  expectedClock: ReceiptClock,
  owners: readonly VehicleReceiptOwner[]
): readonly VehicleRenderReceipt[] | undefined {
  if (
    !/^[a-f0-9]{32}$/.test(nonce) ||
    !Number.isFinite(expectedClock.outputFps) ||
    expectedClock.outputFps <= 0 ||
    !Number.isSafeInteger(from) ||
    !Number.isSafeInteger(to) ||
    from < 0 ||
    to <= from ||
    !owners.length ||
    new Set(owners.map(({ instancePath }) => instancePath)).size !== owners.length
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
      record.receipts.length !== owners.length
    )
      return undefined
    const profile = expectedClock.sourceClock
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
    const byInstance = new Map<string, (typeof record.receipts)[number]>()
    for (const row of record.receipts) {
      const instancePath = row?.checkpoint?.owner?.instancePath
      if (typeof instancePath !== 'string' || byInstance.has(instancePath)) return undefined
      byInstance.set(instancePath, row)
    }
    const grid = profile && relateTimeGrids(expectedClock.outputFps, profile.physicsFps)
    const rate = profile?.physicsFps ?? expectedClock.outputFps
    const at = (frame: number) => (grid ? grid.floor(frame) : frame)
    const receipts: VehicleRenderReceipt[] = []
    for (const { instancePath, startFrame, endFrame, previous } of owners) {
      const row = byInstance.get(instancePath)
      if (
        !row ||
        ![startFrame, endFrame].every(Number.isSafeInteger) ||
        startFrame < 0 ||
        endFrame <= startFrame ||
        startFrame >= to ||
        endFrame <= from
      )
        return undefined
      const localFrom = Math.max(from, startFrame) - startFrame
      const localTo = Math.min(to, endFrame) - startFrame
      const committedEnd = at(localTo - 1)
      const coldSteps = committedEnd + (grid ? 1 : 0)
      const firstOwnedStep = at(Math.max(0, localFrom - 1))
      const suffixSteps = coldSteps - firstOwnedStep
      const { checkpoint, steps, contacts } = row
      if (
        !Number.isSafeInteger(steps) ||
        steps < suffixSteps ||
        steps > coldSteps ||
        typeof checkpoint?.owner?.objectId !== 'string' ||
        !checkpoint.owner.objectId ||
        (previous && previous.owner.objectId !== checkpoint.owner.objectId) ||
        checkpoint?.state?.nextFrame !== localTo ||
        typeof checkpoint.state.source !== 'string' ||
        typeof checkpoint.state.inputPrefix !== 'string' ||
        !validContactSequence(contacts, firstOwnedStep, committedEnd, rate)
      )
        return undefined
      // Each available adjacent prefix authorizes only its owner's next
      // checksum. A cold/older prefix can be rebuilt without transporting
      // the earlier contacts again, but that history isn't reverified here.
      const prefix = checkpoint.state.contactPrefix
      if (!validSourceEventPrefix(prefix) || prefix.count < contacts.length) return undefined
      let verified =
        localFrom === 0
          ? EMPTY_SOURCE_EVENTS
          : steps === suffixSteps &&
              previous?.state.nextFrame === localFrom &&
              previous.owner.instancePath === instancePath &&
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
      receipts.push({ checkpoint, contacts })
    }
    return receipts
  } catch {
    return undefined
  }
}
