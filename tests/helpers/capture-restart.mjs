import { readFileSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly } from '@framegantry/compiler'
import { buildHyperframesArgv, renderArtifact } from '@framegantry/runtime'

// 每次启动都在当前进程重新编译，绝不传递 artifact、已准备状态或凭据。
const { doc, root, toolchainRoot, theme, world, outDir, segments, cut, change } = JSON.parse(readFileSync(0, 'utf8'))
const { artifact, plan } = await compileAssembly(doc, {
  root,
  toolchainRoot,
  theme,
  themeId: theme.id,
  outDir: mkdtempSync(join(root, 'build-')),
  world
})
function buildArgv(range) {
  if (cut && range?.startFrame === segments[1].start) {
    writeFileSync(join(outDir, 'frames/seg-0001/frame_000001.png'), 'incomplete')
    process.exit(74)
  }
  const argv = buildHyperframesArgv({
    compositionFile: artifact.entry,
    fps: plan.fps,
    workers: 1,
    envDrift: false,
    compositionWidth: plan.compositionWidth,
    compositionHeight: plan.compositionHeight,
    outDir: join(outDir, 'frames'),
    range
  })
  if (change && range?.startFrame === segments[0].start) argv.push('--fps=23')
  return argv
}
const result = await renderArtifact(artifact, plan, {
  root: toolchainRoot,
  outDir,
  workers: 1,
  envDrift: false,
  selfCompare: false,
  argv: buildArgv(),
  buildArgv,
  segments,
  resume: true
})
writeFileSync(
  join(outDir, 'resumed.json'),
  JSON.stringify({ runId: result.runId, reused: result.segments.map((s) => !!s.reused) })
)
