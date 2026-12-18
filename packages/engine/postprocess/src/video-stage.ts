import { createHash } from 'node:crypto'
import {
  createReadStream,
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  renameSync,
  rmSync,
  writeFileSync
} from 'node:fs'
import { join } from 'node:path'
import { type EncodeSpec, digestOf } from '@framegantry/schema'
import { mustRun } from './ffmpeg.ts'
import { encoderArgs, mux, verifyFinalClock } from './mux.ts'

async function fileSha256(path: string): Promise<string> {
  const hash = createHash('sha256')
  for await (const chunk of createReadStream(path)) hash.update(chunk)
  return hash.digest('hex')
}

function pictureInventory(dir: string, count: number): string {
  const ordered: string[] = []
  for (let frame = 1; frame <= count; frame++) {
    const path = join(dir, 'frame_' + String(frame).padStart(6, '0') + '.png')
    ordered.push(createHash('sha256').update(readFileSync(path)).digest('hex'))
  }
  return digestOf(ordered)
}

export async function encodeVideoStage(input: {
  framesDir: string
  frames: number
  fps: number
  spec: EncodeSpec
  grade?: { cubeFile: string } | null
  cacheDir: string
}): Promise<{ file: string; reused: boolean }> {
  const { framesDir, frames, fps, spec, cacheDir, grade } = input
  const file = join(cacheDir, 'video.mp4')
  const receipt = join(cacheDir, 'video.json')
  const version = (await mustRun('ffmpeg', ['-version'], { timeoutMs: 5000 })).stdout
  const pictures = pictureInventory(framesDir, frames)
  const lut = grade ? await fileSha256(grade.cubeFile) : null
  const request = digestOf({ pictures, frames, encoder: encoderArgs(spec, fps), version, lut })
  mkdirSync(cacheDir, { recursive: true })
  if (existsSync(file) && existsSync(receipt)) {
    try {
      const prior: unknown = JSON.parse(readFileSync(receipt, 'utf8'))
      if (
        prior &&
        typeof prior === 'object' &&
        'request' in prior &&
        prior.request === request &&
        'video' in prior &&
        prior.video === (await fileSha256(file))
      ) {
        await verifyFinalClock(file, fps, frames, false)
        return { file, reused: true }
      }
    } catch {
      // An absent, damaged or stale receipt never authorizes the old stream.
    }
  }
  const temp = mkdtempSync(join(cacheDir, '.video-'))
  const encoded = join(temp, 'video.mp4')
  try {
    await mux({
      framesDir,
      fps,
      audio: null,
      encodeSpec: { ...spec, streamLayout: 'video' },
      outFile: encoded,
      lutCube: grade?.cubeFile
    })
    await verifyFinalClock(encoded, fps, frames, false)
    if (pictures !== pictureInventory(framesDir, frames) || (grade && lut !== (await fileSha256(grade.cubeFile))))
      throw new Error('E_VIDEO_STAGE_INPUT: input pictures or color transform changed while encoding')
    const body = { request, pictures, video: await fileSha256(encoded), encoderVersion: version.split('\n')[0] }
    const stagedReceipt = join(temp, 'video.json')
    writeFileSync(stagedReceipt, JSON.stringify(body) + '\n')
    renameSync(encoded, file)
    renameSync(stagedReceipt, receipt)
    return { file, reused: false }
  } finally {
    rmSync(temp, { recursive: true, force: true })
  }
}
