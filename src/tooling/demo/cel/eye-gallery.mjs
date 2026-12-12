import { PNG } from 'pngjs'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { illustration, renderCel } from '../../../../packages/engine/authoring/src/figure/illustration.ts'
import { compositeMaterials, createImage, halftone } from '../../../../packages/engine/raster/src/browser.ts'
import { subjects, poses, eyeStudy } from './eye-studies.mjs'
const out = 'out/cel/eyes/'
mkdirSync(out, { recursive: true })
const stats = {}
const save = (name, png) => writeFileSync(out + name + '.png', PNG.sync.write(png))
function draw(name, design) {
  const start = performance.now()
  const scene = illustration(design)
  const png = {
    width: scene.width,
    height: scene.height,
    data: Buffer.from(renderCel(scene, { compositeMaterials, create: createImage, halftone }))
  }
  stats[name] = { design, layers: scene.layers.length, ms: Math.round(performance.now() - start) }
  save(name, png)
  console.log(name, stats[name].ms)
  return png
}
const page = new PNG({ width: 3 * 560 + 8, height: 4 * 420 + 12 })
page.data.fill(255)
for (const [row, id] of Object.keys(subjects).entries()) {
  for (const [i, key] of Object.keys(poses).entries()) {
    const png = draw(id + '-' + key, eyeStudy(id, 'face', key))
    PNG.bitblt(png, page, 0, 0, png.width, png.height, (i % 3) * 564, (2 * Math.floor(i / 3) + row) * 424)
  }
  draw(id, eyeStudy(id, 'full', 'calm'))
}
save('expressions', page)
function pair(name, ids) {
  const [a, b] = ids.map((file) => PNG.sync.read(readFileSync('out/cel/' + file + '.png')))
  const sheet = new PNG({ width: a.width, height: a.height + b.height + 4 })
  sheet.data.fill(255)
  PNG.bitblt(a, sheet, 0, 0, a.width, a.height, 0, 0)
  PNG.bitblt(b, sheet, 0, 0, b.width, b.height, 0, a.height + 4)
  save(name, sheet)
}
pair('detail', ['eyes-a/chrome', 'eyes-b/chrome'])
writeFileSync(out + 'runs.json', JSON.stringify(stats, null, 2) + '\n')
