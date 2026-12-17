import { randomBytes } from 'node:crypto'
import { readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { relateTimeGrids } from '@framegantry/det'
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
  state: { nextFrame: number; source: string; inputPrefix: string }
}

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
export function vehicleCheckpointIn(
  log: string,
  nonce: string,
  from: number,
  to: number,
  instancePath: string,
  expectedClock?: { outputFps: number; sourceClock: PrivateSourceClock }
): VehicleRenderCheckpoint | undefined {
  if (!/^[a-f0-9]{32}$/.test(nonce)) return undefined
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
    const grid = expectedClock && relateTimeGrids(expectedClock.outputFps, expectedClock.sourceClock.physicsFps)
    const coldSteps = grid ? grid.floor(to - 1) + 1 : to - 1
    const lastPrefix = Math.max(0, from - 1)
    const suffixSteps = coldSteps - (grid?.floor(lastPrefix) ?? lastPrefix)
    const { checkpoint, steps } = record.receipts[0]
    if (
      !Number.isSafeInteger(steps) ||
      steps < suffixSteps ||
      steps > coldSteps ||
      checkpoint?.owner?.instancePath !== instancePath ||
      !checkpoint.owner.objectId ||
      checkpoint?.state?.nextFrame !== to ||
      typeof checkpoint.state.source !== 'string' ||
      typeof checkpoint.state.inputPrefix !== 'string'
    )
      return undefined
    return checkpoint
  } catch {
    return undefined
  }
}
