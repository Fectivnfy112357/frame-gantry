import { mkdtempSync, mkdirSync, accessSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { filmDirectory, run } from '../../scripts/example-runner.mjs'

if (process.argv[2] === 'preview') {
  const { previewOptions, renderPreview } = await import('./preview.mjs')
  const { shot, frames } = previewOptions(process.argv.slice(3))
  const out = resolve(import.meta.dirname, '../../out')
  mkdirSync(out, { recursive: true })
  const work = mkdtempSync(join(out, 'estuary-'))
  console.log('工作目录', work)
  run('examples/estuary/surfaces.py', [work])
  await renderPreview(work, shot, frames)
} else {
  const { work } = filmDirectory('estuary')
  run('examples/estuary/surfaces.py', [work])
  function capture(start, end) {
    run('examples/estuary/render.mjs', [work, start, end])
    return join(work, 'frames-' + start + '-' + end)
  }
  // 保留绝对帧交叠区供逐像素比对。
  const parts = [
    [0, 319],
    [312, 639],
    [632, 959],
    [952, 1319]
  ].map(([start, end]) => capture(start, end))
  const root = run('examples/estuary/assemble.py', parts, { stdio: ['ignore', 'pipe', 'inherit'] }).trim()
  accessSync(join(root, 'assembly.json'))
  for (const name of ['sound.py', 'deliver.mjs', 'chart.mjs', 'check_film.py']) run('examples/estuary/' + name, [root])
  for (const file of ['Neon-Estuary.mp4', 'flight.html']) console.log(join(root, 'release', file))
}
