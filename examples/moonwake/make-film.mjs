import { join } from 'node:path'
import { writeFileSync } from 'node:fs'
import { filmDirectory, run } from '../../scripts/example-runner.mjs'
const { work, preview } = filmDirectory('moonwake')
if (preview) {
  for (const frame of [0, 80, 330]) run('examples/moonwake/render.mjs', [work, frame])
  console.log('预览目录', preview)
} else {
  run('examples/moonwake/render.mjs', [work])
  const film = join(work, 'film')
  run('examples/moonwake/audit.mjs', [film])
  const movie = join(film, '成片.mp4')
  const report = run('examples/moonwake/check_film.py', [movie], { stdio: ['ignore', 'pipe', 'inherit'] })
  writeFileSync(join(film, 'media.json'), report)
  console.log('成片', movie)
}
