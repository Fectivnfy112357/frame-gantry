import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { buildHyperframesArgv, compileAssembly, loadTheme, renderArtifact } from '@framegantry/sdk'

const root = process.cwd()
const sdk = join(root, 'node_modules/@framegantry/sdk')
assert.ok(existsSync(join(sdk, 'SDK.md')), 'requires the installed SDK')
const output = join(root, 'out', 'camera-response')
mkdirSync(output, { recursive: true })
// The stock dark-grid preset declares material.transmission=0.16.
// Use the same non-transmissive preset as the existing shutter tests.
const themeId = 'light-editorial'
const theme = loadTheme(root, themeId)
assert.ok(theme)
const width = 320
const height = 180
const fps = 16
const frame = 4
const slot = { speed: 4, altitude: 0.5 }

// A local consumer made of opaque geometry only. The packaged scale-flight
// demo's translucent box tail is intentionally outside shutter composition.
const kind = 'shutter-response-witness'
const component = join(root, 'components/shots', kind)
mkdirSync(join(component, 'src'), { recursive: true })
const manifest = JSON.parse(readFileSync(join(sdk, 'components/shots/scale-flight/manifest.json'), 'utf8'))
writeFileSync(join(component, 'manifest.json'), JSON.stringify({ ...manifest, id: 'shot.' + kind }))
writeFileSync(
  join(component, 'src/index.ts'),
  `
export default {
  mount(el, opts) {
    const {three:T, scene} = opts
    const body = new T.Mesh(new T.BoxGeometry(0.6,0.6,0.6), opts.material('color.text'))
    const tail = new T.Mesh(new T.BoxGeometry(1,0.15,0.15), opts.material('color.accent'))
    for (const mesh of [body,tail]) {
      const material = mesh.material
      if (material.transmission || material.transparent !== false || material.opacity !== 1) {
        throw Error('response witness material is not opaque')
      }
    }
    scene.add(body,tail)
    opts.light('key').position.set(3, 4, 5)
    opts.light('ambient')
    el.body = body
    el.tail = tail
  },
  drawAt(ctx) {
    const { body, tail } = ctx.el
    const response = ctx.response
    body.position.x = (ctx.clock.localFrame/ctx.clock.fps)/2
    tail.visible = !!response
    if (response) {
      tail.scale.x = response.trailLength * 3
      tail.position.x = body.position.x - 0.3 - tail.scale.x/2
      tail.material.roughness = 0.8 + response.roughnessDelta
    }
    console.info('__fgResponseWitness '+JSON.stringify({
      frame:ctx.filmTime*ctx.fps, local:ctx.clock.localFrame,
      body:body.position.x, response, roughness:tail.material.roughness
    }))
  }
};
`
)

async function compile(id, gain) {
  const result = await compileAssembly(
    {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id, width, height, fps, durationFrames: 12, seed: 7 },
      theme: { base: themeId },
      components: [
        {
          path: 'flight',
          stage: 'three',
          startFrame: 2,
          durationFrames: 10,
          slots: slot,
          component: { id: 'shot.' + kind, version: '1.0.0' }
        }
      ],
      camera: {
        shots: [
          {
            from: 0,
            to: 11,
            subject: 'flight',
            reference: { stage: 'three' },
            scale: { subjectHeight: 1.6, referenceHeight: 1, unit: 'meter', framing: 0.3 },
            view: { azimuth: 0, elevation: 0, fov: 35 },
            response: {
              stage: 'three',
              from: 3,
              to: 7,
              binds: 'height',
              source: 'altitude',
              curve: { kind: 'linear', gain, cap: 1 }
            }
          }
        ]
      }
    },
    {
      root,
      outDir: join(output, id),
      themeId,
      subframe: true,
      theme: {
        ...theme,
        semantic: { ...theme.semantic, 'post.grain.amount': '0', 'post.bloom.strength': '0', 'post.dof.aperture': '0' }
      }
    }
  )
  const html = readFileSync(result.artifact.entry, 'utf8')
  const track = JSON.parse(/var CAMERA_TRACK = ([^;]+);/.exec(html)[1])
  return { ...result, id, track }
}
const strong = await compile('strong', 1)
const weak = await compile('weak', 2)
assert.deepEqual(strong.track, weak.track)
assert.deepEqual(strong.plan.cuts, weak.plan.cuts)

async function capture(compiled, expected) {
  const outDir = join(output, compiled.id + '-pixels')
  const framesDir = join(outDir, 'frames')
  const result = await renderArtifact(compiled.artifact, compiled.plan, {
    root,
    outDir,
    framesDir,
    workers: 1,
    argv: buildHyperframesArgv({
      compositionFile: compiled.artifact.entry,
      outDir: framesDir,
      fps,
      compositionWidth: width,
      compositionHeight: height,
      workers: 1,
      range: { startFrame: frame, endFrame: frame }
    }),
    segments: [{ index: 0, start: frame, end: frame, frames: 1 }],
    exposure: { samples: 2, shutter: 0.5, authorized: true, shot: { start: 2, end: 11 } }
  })
  assert.ok(result.exposure?.dir)
  const records = new Map()
  const marker = '__fgResponseWitness '
  for (const file of readdirSync(result.exposure.dir).filter((name) => name.endsWith('.log'))) {
    const lines = readFileSync(join(result.exposure.dir, file), 'utf8').split('\n')
    for (const line of lines.filter((value) => value.includes(marker))) {
      const row = JSON.parse(line.split(marker)[1])
      if (Number.isInteger(row.frame)) continue
      assert.ok(row.response)
      assert.equal(row.response.frame, row.frame)
      assert.equal(row.local, row.frame - 2)
      assert.equal(row.response.source, 'altitude')
      assert.equal(row.response.value, 0.5)
      assert.equal(row.response.trailLength, expected)
      assert.equal(row.response.trailOpacity, 0.2 + 0.7 * expected)
      assert.equal(row.roughness, 0.8 - 0.3 * expected)
      records.set(row.frame, row)
    }
  }
  assert.equal(records.size, 2, 'must observe both exact shutter samples')
  const rgb = execFileSync('ffmpeg', [
    '-v',
    'error',
    '-i',
    join(result.exposure.dir, 'frame_000001.png'),
    '-frames:v',
    '1',
    '-f',
    'rawvideo',
    '-pix_fmt',
    'rgb24',
    '-'
  ])
  assert.equal(rgb.byteLength, width * height * 3)
  return { geometry: [...records.values()].sort((a, b) => a.frame - b.frame), rgb }
}
const a = await capture(strong, 0.5)
const b = await capture(weak, 0.25)
assert.deepEqual(
  a.geometry.map(({ frame, body }) => [frame, body]),
  b.geometry.map(({ frame, body }) => [frame, body])
)
assert.notDeepEqual(a.rgb, b.rgb, 'real accumulated response pixels must change')
writeFileSync(join(output, 'report.json'), JSON.stringify({ strong: a.geometry, weak: b.geometry }, null, 2) + '\n')
