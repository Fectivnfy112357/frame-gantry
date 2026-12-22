import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import test from 'node:test'
import { PNG } from 'pngjs'
import { compileAssembly } from '@framegantry/compiler'
import { buildHyperframesArgv, renderArtifact } from '@framegantry/runtime'
import { fixtureTheme, fixtureManifest } from '../helpers/engine-fixtures.ts'

function visual(lateCamera = false) {
  const toolchainRoot = process.cwd()
  const base = join(toolchainRoot, 'out/scene')
  mkdirSync(base, { recursive: true })
  const root = mkdtempSync(join(base, 'band-'))
  const dir = join(root, 'components/shots/band')
  mkdirSync(join(dir, 'src'), { recursive: true })
  const roles = ['color.accent', 'color.warning']
  const manifest = fixtureManifest('shot.band', 'three', roles)
  // 只暴露颜色。光带速度与机位由本组件持有。
  manifest.inputs = [{ name: 'tint', type: 'enum', enum: roles, required: true }]
  writeFileSync(join(dir, 'manifest.json'), JSON.stringify(manifest))
  writeFileSync(
    join(dir, 'src/index.ts'),
    `
    export default {
      mount(el,ctx){
        const T=ctx.three
        ctx.camera.position.set(0,0,3)
        ctx.camera.lookAt(0,0,0)
        const band=ctx.shader({
          fragment:'uniform vec3 uTint;uniform float uTime;void main(){float x=24.0+192.0*uTime;gl_FragColor=vec4(abs(gl_FragCoord.x-x)<4.0?uTint:vec3(0.),1.);}',
          uniforms:{uTime:{source:'clock.localSeconds',type:'float'},uTint:{source:'theme.token',key:ctx.slots.tint,type:'vec3'}}
        })
        const mesh=new T.Mesh(new T.PlaneGeometry(12,8),band)
        ${lateCamera ? 'mesh.onBeforeRender=(renderer,scene,camera)=>{camera.position.x+=1}' : ''}
        ctx.scene.add(mesh)
      },
      drawAt(){}
    }`
  )
  const theme = fixtureTheme()
  const build = async (tint) => {
    const outDir = mkdtempSync(join(root, 'take-'))
    const { artifact, plan } = await compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: 'band', fps: 24, width: 128, height: 72, durationFrames: 8, seed: 2 },
        theme: { base: theme.id },
        components: [
          {
            path: 'layer',
            stage: 'three',
            component: { id: manifest.id, version: manifest.version },
            startFrame: 2,
            durationFrames: 6,
            slots: { tint }
          }
        ]
      },
      { root, outDir, toolchainRoot, theme, themeId: theme.id }
    )
    return async (start) => {
      const buildArgv = (range) =>
        buildHyperframesArgv({
          compositionFile: artifact.entry,
          compositionWidth: 128,
          compositionHeight: 72,
          workers: 1,
          envDrift: false,
          fps: 24,
          outDir: join(outDir, 'frames'),
          range
        })
      const { first } = await renderArtifact(artifact, plan, {
        root: toolchainRoot,
        outDir,
        argv: buildArgv(),
        buildArgv,
        envDrift: false,
        selfCompare: false,
        workers: 1,
        segments: [{ index: 0, start, end: 7, frames: 8 - start }]
      })
      return Array.from({ length: 8 - start }, (_, i) => {
        const bytes = readFileSync(join(first.frames.dir, 'frame_' + String(i + 1).padStart(6, '0') + '.png'))
        const { data } = PNG.sync.read(bytes)
        const x = 24 + 8 * (start + i - 2)
        const channel = tint === roles[0] ? 2 : 0
        const bright = []
        for (let p = 0; p < 128; p++) if (data[4 * (36 * 128 + p) + channel] > 140) bright.push(p)
        assert.deepEqual(
          bright,
          Array.from({ length: 8 }, (_, j) => x + j - 4)
        )
        return bytes
      })
    }
  }
  return build
}

test('独立视觉层仅开放主题颜色，变色不改相位，直接定位与原帧一致', async () => {
  const build = visual()
  const blue = await (await build('color.accent'))(2)
  const seek = await (await build('color.accent'))(6)
  assert.deepEqual(seek, blue.slice(-2))
  const gold = await (await build('color.warning'))(6)
  assert.ok(!gold[0].equals(seek[0]))
  await assert.rejects(build('color.danger'), /tint/)
})

test('组件在已提交机位的实际提交回调里再次写相机，当前捕获必须失败', async () => {
  const render = await visual(true)('color.accent')
  await assert.rejects(render(6), /E_DOMAIN_CAMERA_LATE_WRITE/)
})
