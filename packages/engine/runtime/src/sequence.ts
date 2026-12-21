import { copyFileSync, constants, writeFileSync, mkdirSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { readGradeChain, lutToCube, assertGradeBindingConsistency } from '@framegantry/compiler'
import { type BuildArtifact, digestOf, sha256Hex } from '@framegantry/schema'
import { type LayerCompositeInput, type LayerCompositeResult, verifyLayerComposite } from '@framegantry/postprocess'
import type { SegmentRenderOutput } from './render-segments.ts'
import { validArchive, type CaptureArchive } from './capture-archive.ts'
import { scanFrames } from './capture.ts'
import { layerCapturePlanOf } from './layers.ts'

interface FrameSelection {
  film?: { cubeFile: string; sha256: string }
  archives: CaptureArchive[]
}
export type SequenceSelection = FrameSelection &
  (
    | { kind: 'ordinary'; framesDir: string; hashes: string[] }
    | {
        kind: 'exposure'
        framesDir: string
        hashes: string[]
        plans: NonNullable<SegmentRenderOutput['exposure']>['plans']
      }
    | { kind: 'layers'; input: LayerCompositeInput; inputs: { id: string; hashes: string[]; cube: string | null }[] }
  )

function sequence(dir: string, count: number) {
  const frames = scanFrames(dir)
  if (frames.naming.first !== 1 || frames.naming.gaps.length || frames.count !== count || !frames.frameFileSha256)
    throw Error('E_SELECTION_FRAMES: ' + dir)
  return frames.frameFileSha256
}

export function selectSequence(
  artifact: BuildArtifact,
  render: SegmentRenderOutput,
  dir: string,
  fps: number
): SequenceSelection {
  const chain = readGradeChain(artifact)
  const grouping = layerCapturePlanOf(artifact)
  assertGradeBindingConsistency(chain, grouping?.binding)
  const cube = (name: string, text: string) => {
    const cubeFile = join(dir, name + '.cube')
    writeFileSync(cubeFile, text, { flag: 'wx' })
    return { cubeFile, sha256: sha256Hex(text) }
  }
  const film = chain?.film ? cube('film', lutToCube(chain.film.lut)) : undefined
  const count = render.first.frames.count
  if (grouping) {
    const archives: CaptureArchive[] = []
    const inputs: Extract<SequenceSelection, { kind: 'layers' }>['inputs'] = []
    const layers = grouping.layers.map((id) => {
      const folder = join(dir, id)
      mkdirSync(folder)
      const hashes: string[] = []
      for (const segment of render.segments) {
        const layer = segment.layer?.[id]
        const archive = layer?.archive
        if (
          !layer ||
          !archive ||
          !validArchive(archive, artifact.hostHtmlDigest, archive.job) ||
          archive.binding.layer !== id ||
          archive.template.sha256 !== grouping.binding.entries[id]!.digest ||
          archive.binding.start !== segment.startFrame ||
          archive.binding.end !== segment.endFrame + 1 ||
          digestOf(sequence(layer.dir, segment.frames)) !== digestOf(archive.frameHashes)
        )
          throw Error('E_SELECTION_LAYER: ' + id)
        archives.push(archive)
        for (const [i, hash] of archive.frameHashes.entries()) {
          const name = (n: number) => 'frame_' + String(n).padStart(6, '0') + '.png'
          copyFileSync(
            join(archive.framesDir, name(i + 1)),
            join(folder, name(hashes.length + 1)),
            constants.COPYFILE_FICLONE
          )
          hashes.push(hash)
        }
      }
      const lut = chain!.layers.find((l) => l.layers.includes(id))
      const file = lut ? cube(id, lutToCube(lut.lut)) : undefined
      inputs.push({ id, hashes, cube: file?.sha256 ?? null })
      return { id, dir: folder, cubeFile: file?.cubeFile ?? null }
    })
    return {
      kind: 'layers',
      archives,
      inputs,
      film,
      input: { layers, fps, expectFrames: count, outDir: join(dir, 'composite') }
    }
  }
  if (render.exposure) {
    const { dir: framesDir, archives, plans } = render.exposure
    if (!archives?.length || !archives.every((a) => validArchive(a, artifact.hostHtmlDigest, a.job)))
      throw Error('E_SELECTION_EXPOSURE')
    return { kind: 'exposure', archives, plans, film, framesDir, hashes: sequence(framesDir, count) }
  }
  // 公共 frames 目录可被下一次同目录渲染覆盖。选片从本次正式序列留独立副本，避免后来同名文件改变历史交付。
  const framesDir = join(dir, 'ordinary')
  mkdirSync(framesDir)
  const hashes = render.first.frames.frameFileSha256!
  for (let i = 1; i <= count; i++) {
    const name = 'frame_' + String(i).padStart(6, '0') + '.png'
    copyFileSync(join(render.first.frames.dir, name), join(framesDir, name), constants.COPYFILE_FICLONE)
  }
  if (digestOf(sequence(framesDir, count)) !== digestOf(hashes)) throw Error('E_SELECTION_CHANGED')
  return {
    kind: 'ordinary',
    archives: [],
    film,
    framesDir,
    hashes
  }
}

export function deliveryFrames(selection: SequenceSelection, composite?: LayerCompositeResult) {
  if (selection.film && sha256Hex(readFileSync(selection.film.cubeFile)) !== selection.film.sha256)
    throw Error('E_SELECTION_GRADE')
  if (selection.kind !== 'layers') {
    if (composite || digestOf(sequence(selection.framesDir, selection.hashes.length)) !== digestOf(selection.hashes))
      throw Error('E_SELECTION_CHANGED')
    return { framesDir: selection.framesDir, hashes: selection.hashes }
  }
  const { input } = selection
  checkLayerInputs(selection)
  if (!composite || !verifyLayerComposite(input, composite)) throw Error('E_SELECTION_COMPOSITE')
  return { framesDir: composite.outDir, hashes: sequence(composite.outDir, input.expectFrames!) }
}

export function checkLayerInputs(selection: Extract<SequenceSelection, { kind: 'layers' }>) {
  const { input } = selection
  const current = input.layers.map((l) => ({
    id: l.id,
    hashes: sequence(l.dir, input.expectFrames!),
    cube: l.cubeFile ? sha256Hex(readFileSync(l.cubeFile)) : null
  }))
  if (digestOf(current) !== digestOf(selection.inputs)) throw Error('E_SELECTION_COMPOSITE')
}
