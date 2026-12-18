import { fail } from '../errors.ts'
import { sampleTargets, type PointTargetSet } from '../geometry/sampling.ts'
import { readGlyphOutlines, shapeGlyphRun, type ShapeGlyphInput } from './glyphs.ts'

type TargetRequest = Pick<Parameters<typeof sampleTargets>[0], 'count' | 'density' | 'minSpacing' | 'transform'>

/** Mount-time source for both actual outline drawing and optional target consumers. */
export function prepareTypography(input: ShapeGlyphInput & { contourTolerance: number; targets?: TargetRequest }): {
  run: ReturnType<typeof shapeGlyphRun>
  outlines: ReturnType<typeof readGlyphOutlines>
  targets?: PointTargetSet
} {
  if (!input.font) fail('E_AUTHORING_FONT_MISSING', '/font', 'expected a loaded font asset')
  const run = shapeGlyphRun(input)
  const outlines = readGlyphOutlines(input.font, run, input.contourTolerance)
  if (!input.targets) return { run, outlines }
  const glyphs = run.lines.flatMap(({ glyphs }) => glyphs)
  const targets = sampleTargets({
    ...input.targets,
    unit: 'design',
    regions: outlines.flatMap(({ fillRule, contours }, index) => {
      if (!contours.length) return []
      const { cluster, gid } = glyphs[index]!
      return [
        {
          id: JSON.stringify([run.fontAssetId, run.fontDigest, cluster.start, cluster.end, gid]),
          kind: 'outline',
          rings: contours.map(({ points }) => points),
          fillRule
        }
      ]
    })
  })
  return { run, outlines, targets }
}
