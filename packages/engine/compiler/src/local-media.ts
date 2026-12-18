import { readFileSync, realpathSync } from 'node:fs'
import { extname, isAbsolute, join, relative, sep } from 'node:path'
import { PNG } from 'pngjs'
import { mustRun } from '@framegantry/postprocess'
import { sha256Hex } from '@framegantry/schema'
import type { PlannedAsset } from './assets.ts'
import type { HostInstance } from './host-template.ts'

/** Standalone, one-compilation planar layer. Never part of a project schema. */
export interface LocalMediaLayer {
  instancePath: string
  /** MP4 declared as other in that instance's component manifest. */
  video: string
  /** PNG with explicit alpha declared as texture in the same manifest. */
  mask: string
  sourceStartFrame?: number
  /** Pixel rectangle relative to the bound instance's physical output rectangle. */
  rect?: { x: number; y: number; w: number; h: number }
}

export interface PreparedLocalMediaLayer {
  instancePath: string
  video: string
  mask: string
  fps: number
  sourceStartFrame: number
  startFrame: number
  endFrame: number
  rect: NonNullable<LocalMediaLayer['rect']>
}

function refuse(resource: string, detail: string, cause?: unknown): never {
  throw new Error('E_MEDIA_LAYER: ' + resource + ': ' + detail, { cause })
}

function asset(
  input: unknown,
  owner: HostInstance,
  kind: PlannedAsset['kind'],
  ext: string,
  assets: PlannedAsset[],
  dirs: Map<string, string>,
  out: string
) {
  if (
    typeof input !== 'string' ||
    !/^[A-Za-z0-9_./-]+$/.test(input) ||
    input.split('/').some((piece) => !piece || piece === '.' || piece === '..') ||
    extname(input).toLowerCase() !== ext
  )
    return refuse(String(input), 'expected a component-local declared ' + ext + ' path')
  const found = assets.find((a) => a.componentId === owner.componentId && a.logicalPath === input)
  if (!found || found.kind !== kind)
    return refuse(input, 'not declared as ' + kind + ' by ' + owner.componentId + ' for ' + owner.instancePath)
  const root = dirs.get(owner.componentId)!
  const resolvedSource = relative(realpathSync(root), realpathSync(found.sourcePath))
  if (!resolvedSource || isAbsolute(resolvedSource) || resolvedSource === '..' || resolvedSource.startsWith('..' + sep))
    return refuse(input, 'asset must resolve within the bound component root')
  const path = join(out, found.diskPath)
  if (sha256Hex(readFileSync(path)) !== found.sha256)
    return refuse(input, 'prepared copy does not match the declared digest')
  return { path, url: found.url }
}

async function readVideoExtent(path: string, resource: string, fps: number) {
  try {
    const { stdout } = await mustRun('ffprobe', ['-v', 'error', '-show_streams', '-of', 'json', path], {
      timeoutMs: 30000
    })
    const { streams } = JSON.parse(stdout) as { streams?: Array<Record<string, unknown>> }
    const picture = streams?.find((s) => s.codec_type === 'video')
    const [n, d] = typeof picture?.time_base === 'string' ? picture.time_base.split('/').map(Number) : []
    const frameCount = Number(picture?.nb_frames)
    const width = Number(picture?.width)
    const height = Number(picture?.height)
    if (
      !picture ||
      streams?.filter((s) => s.codec_type === 'video').length !== 1 ||
      picture.start_pts !== 0 ||
      picture.codec_name !== 'h264' ||
      picture.pix_fmt !== 'yuv420p' ||
      picture.color_range !== 'tv' ||
      picture.color_primaries !== 'bt709' ||
      picture.color_transfer !== 'bt709' ||
      picture.color_space !== 'bt709' ||
      ![frameCount, width, height, n, d].every((value) => Number.isSafeInteger(value) && Number(value) > 0)
    )
      return refuse(resource, 'expected one zero-origin H.264 8-bit limited BT.709 video stream with readable timing')
    const ticks = BigInt(d!) / (BigInt(n!) * BigInt(fps))
    const duration = Number(picture.duration_ts)
    if (
      !ticks ||
      BigInt(d!) % (BigInt(n!) * BigInt(fps)) ||
      !Number.isSafeInteger(duration) ||
      BigInt(duration) !== BigInt(frameCount) * ticks
    )
      return refuse(resource, 'the source track clock is not divisible by the project rate')
    let remainder = ''
    let frames = 0
    const timestamp = (line: string) => {
      if (!line) return
      const match = /^frames\.frame\.(\d+)\.best_effort_timestamp=(\d+)$/.exec(line)
      if (!match || Number(match[1]) !== frames || BigInt(match[2]!) !== BigInt(frames) * ticks || frames >= frameCount)
        refuse(resource, 'source presentation frames do not match the project rate from time zero')
      frames++
    }
    // Headers are not evidence of CFR; verify the actual decoder timestamps
    // in display order without retaining a movie-sized array of them.
    await mustRun(
      'ffprobe',
      [
        '-v',
        'error',
        '-select_streams',
        'v:0',
        '-show_frames',
        '-show_entries',
        'frame=best_effort_timestamp:frame_side_data=',
        '-of',
        'flat',
        path
      ],
      {
        timeoutMs: 300000,
        onBytes(chunk) {
          const lines = (remainder + chunk.toString('ascii')).split('\n')
          remainder = lines.pop()!
          if (remainder.length > 100) refuse(resource, 'invalid frame timestamp row')
          for (const row of lines) timestamp(row.trim())
        }
      }
    )
    timestamp(remainder.trim())
    if (frames !== frameCount) return refuse(resource, 'decoded frame count differs from the declared source extent')
    return { width, height, frames }
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('E_MEDIA_LAYER:')) throw error
    return refuse(resource, 'could not inspect and decode the declared video', error)
  }
}

export async function prepareLocalMediaLayer(
  media: LocalMediaLayer | undefined,
  instances: HostInstance[],
  assets: PlannedAsset[],
  dirs: Map<string, string>,
  out: string,
  frame: { fps: number; compositionWidth: number; compositionHeight: number }
): Promise<PreparedLocalMediaLayer | undefined> {
  if (media === undefined) return
  if (
    !media ||
    typeof media !== 'object' ||
    Array.isArray(media) ||
    Object.keys(media).some((key) => !['instancePath', 'video', 'mask', 'sourceStartFrame', 'rect'].includes(key))
  )
    return refuse('layer', 'expected only instancePath, video, mask, sourceStartFrame and rect')
  const owner = instances.find((instance) => instance.instancePath === media.instancePath)
  if (!owner || owner.hostLayer !== 'dom' || owner.layout)
    return refuse(media.instancePath, 'select a declared DOM instance without a transformed design space')
  if (!Number.isSafeInteger(frame.fps) || frame.fps < 1)
    return refuse(media.instancePath, 'the source must use the integral project frame rate')
  const video = asset(media.video, owner, 'other', '.mp4', assets, dirs, out)
  const mask = asset(media.mask, owner, 'texture', '.png', assets, dirs, out)
  const source = await readVideoExtent(video.path, media.video, frame.fps)
  const sourceStartFrame = media.sourceStartFrame ?? 0
  if (
    !Number.isSafeInteger(sourceStartFrame) ||
    sourceStartFrame < 0 ||
    sourceStartFrame + owner.endFrame - owner.startFrame > source.frames
  )
    return refuse(media.video, 'source selection exceeds its decoded half-open frame window')
  try {
    const bytes = readFileSync(mask.path)
    if (bytes[25] !== 4 && bytes[25] !== 6) return refuse(media.mask, 'PNG mask needs an explicit alpha channel')
    const bitmap = PNG.sync.read(bytes)
    if (bitmap.width !== source.width || bitmap.height !== source.height)
      return refuse(media.mask, 'alpha mask dimensions must match the decoded picture')
  } catch (error) {
    if (error instanceof Error && error.message.startsWith('E_MEDIA_LAYER:')) throw error
    return refuse(media.mask, 'could not decode the PNG alpha mask', error)
  }
  const box = owner.rect ?? { x: 0, y: 0, w: frame.compositionWidth, h: frame.compositionHeight }
  const offset = media.rect ?? { x: 0, y: 0, w: box.w, h: box.h }
  if (
    !offset ||
    typeof offset !== 'object' ||
    Object.keys(offset).length !== 4 ||
    ![offset.x, offset.y, offset.w, offset.h].every(Number.isSafeInteger) ||
    offset.x < 0 ||
    offset.y < 0 ||
    offset.w <= 0 ||
    offset.h <= 0 ||
    offset.x + offset.w > box.w ||
    offset.y + offset.h > box.h
  )
    return refuse(media.instancePath, 'layer rectangle must be within the bound display surface')
  return {
    instancePath: owner.instancePath,
    video: video.url,
    mask: mask.url,
    fps: frame.fps,
    sourceStartFrame,
    startFrame: owner.startFrame,
    endFrame: owner.endFrame,
    rect: { x: box.x + offset.x, y: box.y + offset.y, w: offset.w, h: offset.h }
  }
}
