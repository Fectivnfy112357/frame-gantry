import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { mkdirSync, mkdtempSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { join, resolve } from 'node:path'
import test from 'node:test'
import { buildHyperframesArgv, compileAssembly, loadTheme, renderArtifact } from '@framegantry/sdk'

async function renderScene(mode, exposure = true, authoredCut = false) {
  const root = process.cwd()
  const toolchainRoot = process.env.FRAMEGANTRY_OCCLUSION_TOOLCHAIN ?? root
  mkdirSync('out', { recursive: true })
  const project = mkdtempSync(resolve('out', 'exposure-sheet-'))
  {
    const orbit = join(toolchainRoot, 'components/shots/orbit')
    const dir = join(project, 'components/shots/exposure-sheet')
    mkdirSync(join(dir, 'src'), { recursive: true })
    const m = JSON.parse(readFileSync(join(orbit, 'manifest.json'), 'utf8'))
    m.id = 'shot.exposure-sheet'
    writeFileSync(join(dir, 'manifest.json'), JSON.stringify(m))
    writeFileSync(
      join(dir, 'src/index.ts'),
      `export default { mount(el,{three,scene,camera}) {
       camera.position.set(0,0,6);camera.lookAt(0,0,0);
       const plane=(x,z,w,opts)=>{const a=new three.Mesh(new three.PlaneGeometry(w,3),new three.MeshStandardMaterial({color:0x000000,...opts}));a.position.set(x,0,z);scene.add(a);return a}
       plane(0,0,3,{emissive:0xffffff,emissiveIntensity:1,transparent:true,opacity:.5,depthWrite:false})
       plane(-.65,1,1.2,{})
       ${mode === 'gpu-sheet-twice' ? 'plane(0,.5,3,{emissive:0xffffff,emissiveIntensity:1,transparent:true,opacity:.5,depthWrite:false})' : ''}
    },drawAt(){} }`
    )
  }

  const themeId = 'light-editorial'
  const theme = loadTheme(root, themeId, toolchainRoot)
  assert.ok(theme)
  theme.semantic['color.surface'] = '#000000'
  theme.semantic['post.grain.amount'] = '0'
  theme.semantic['post.vignette'] = '0'
  theme.semantic['post.bloom.strength'] = '0'
  const scene = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'exposure-sheet', width: 96, height: 64, durationFrames: 3, fps: 24, seed: 1 },
    theme: { base: themeId },
    components: [{ path: 'gpu', stage: 'three', component: { id: 'shot.exposure-sheet', version: '1.0.0' } }],
    ...(authoredCut
      ? {
          camera: {
            shots: [{ from: 0, to: 2, subject: 'gpu', reference: { stage: 'three' } }],
            plan: {
              id: 'author-cut',
              unit: 'declared-scene-unit',
              shots: [
                {
                  span: [0, 1],
                  rig: 'dolly',
                  path: {
                    points: [
                      [-3, 0, 6],
                      [-2, 0, 6]
                    ]
                  },
                  lookAt: { kind: 'point', at: [0, 0, 0] }
                },
                {
                  span: [1, 3],
                  rig: 'dolly',
                  path: {
                    points: [
                      [2, 0, 6],
                      [3, 0, 6]
                    ]
                  },
                  lookAt: { kind: 'point', at: [0, 0, 0] }
                }
              ]
            }
          }
        }
      : {})
  }
  const outDir = join(project, 'render')
  const framesDir = join(outDir, 'frames')
  const { artifact, plan } = await compileAssembly(scene, {
    root: project,
    outDir,
    subframe: exposure,
    themeId,
    theme,
    toolchainRoot
  })
  const render = await renderArtifact(artifact, plan, {
    root,
    outDir,
    framesDir,
    workers: 1,
    envDrift: false,
    argv: buildHyperframesArgv({
      compositionFile: artifact.entry,
      outDir: framesDir,
      fps: 24,
      compositionWidth: 96,
      compositionHeight: 64,
      workers: 1,
      envDrift: false
    }),
    segments: [{ index: 0, start: 1, end: 1, frames: 1 }],
    ...(exposure ? { exposure: { samples: 2, shutter: 1, authorized: true, shot: { start: 0, end: 3 } } } : {})
  })
  assert.equal(render.first.exitCode, 0)
  assert.equal(render.finalFrames.count, 1)
  const expectedTimes = authoredCut ? [1.125, 1.375] : [0.75, 1.25]
  if (exposure) assert.deepEqual(render.exposure?.plans[0]?.times, expectedTimes)
  if (authoredCut) assert.deepEqual(plan.cuts, [{ frame: 1, kind: 'hard' }])
  assert.equal(render.first.renderEnv.rasterBackend, 'chrome-gpu')
  if (exposure) {
    const logs = readdirSync(render.finalFrames.dir).filter(
      (file) => file.startsWith('exposure-sample-') && file.endsWith('.log')
    )
    assert.equal(logs.length, 2)
    const rows = logs.map((file) => {
      const text = readFileSync(join(render.finalFrames.dir, file), 'utf8')
      const records = [...text.matchAll(/__renderSdk:exposure-render (\{[^\n]+\})/g)].map((line) => JSON.parse(line[1]))
      assert.ok(records.length)
      assert.ok(
        records.every((r) => r.instance === 'gpu' && r.draws === r.renders),
        'each sample seek renders once, not twice'
      )
      return records[0].frame
    })
    assert.deepEqual(
      rows.sort((a, b) => a - b),
      expectedTimes
    )
  }
  const png = join(render.finalFrames.dir, 'frame_000001.png')
  const raw = spawnSync(
    'ffmpeg',
    ['-v', 'error', '-i', png, '-frames:v', '1', '-pix_fmt', 'rgba', '-f', 'rawvideo', 'pipe:1'],
    { maxBuffer: 30000 }
  )
  assert.ifError(raw.error)
  assert.equal(raw.status, 0, raw.stderr.toString())
  assert.equal(raw.stdout.length, 96 * 64 * 4)
  return (x, y = 32) => Array.from(raw.stdout.subarray((y * 96 + x) * 4, (y * 96 + x) * 4 + 4))
}

test('independent opaque-scene sheet', { timeout: 60000 }, async () => {
  const mixed = await renderScene('gpu-sheet')
  console.log(
    'sheet pixels',
    [24, 30, 40, 48, 56, 64, 70].map((x) => mixed(x, 32))
  )
  assert.deepEqual(mixed(38, 32), [0, 0, 0, 255])
  assert.deepEqual(mixed(58, 32), [156, 156, 156, 255])
  await assert.rejects(renderScene('gpu-sheet-twice'), (e) => e.code === 'E_EXPOSURE_LINEAR_COMPOSITION')
})

test('作者切镜的第一帧不捕获左镜的曝光样本', { timeout: 60000 }, async () => {
  const actual = await renderScene('gpu-sheet', true, true)
  assert.deepEqual(actual(52, 32), [156, 156, 156, 255])
})
