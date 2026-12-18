import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import {
  bindShader,
  beginShaderChannelFrame,
  type ShaderUniformSource
} from '../../packages/engine/compiler/src/adapters/shader-bindings.ts'
import { entityData } from '../../packages/engine/compiler/src/adapters/entity-data.ts'
import { createChannelLedger } from '../../packages/engine/compiler/src/adapters/channel-ledger.ts'
import { reflectionPasses } from '../../packages/engine/compiler/src/adapters/planar-reflection.ts'

function observedScene() {
  let targets = 0
  let mirrorDraws = 0
  let entityReadsDuringMirror: () => void
  let selected: InstanceType<typeof T.WebGLRenderTarget> | null = null
  const renderer = {
    getRenderTarget: () => selected,
    setRenderTarget: (target: InstanceType<typeof T.WebGLRenderTarget> | null) => {
      selected = target
    },
    render() {
      mirrorDraws++
      entityReadsDuringMirror?.()
    }
  }
  const Three = {
    ...T,
    WebGLRenderTarget: class extends T.WebGLRenderTarget {
      constructor(...args: ConstructorParameters<typeof T.WebGLRenderTarget>) {
        super(...args)
        targets++
      }
    }
  }
  const scene = new T.Scene()
  const camera = new T.PerspectiveCamera(60, 1, 0.1, 20)
  camera.position.set(0, 3, 5)
  camera.lookAt(0, 0, 0)
  const member = new T.Object3D()
  const surface = new T.Object3D()
  scene.add(member, surface)
  const ledger = createChannelLedger()
  let attempt = 0
  let shader = 0
  const mirrors = reflectionPasses(Three, renderer, scene, camera, 16, 16, () => renderer.render(), ledger, 'shot/a')
  mirrors.register({ id: 'deck', surface, normal: [0, 1, 0] })
  const entities = entityData(Three, scene, 'shot/a')
  entities.register({ id: 'markers', entities: [{ id: 'marker', object: member }] })
  function bind(uniforms: Record<string, ShaderUniformSource>) {
    const owner = {}
    const id = 'shot/a/shader-' + shader++
    const keys: string[] = []
    const release = () => {
      keys.forEach(ledger.release)
      entities.release(owner)
    }
    try {
      const shader = bindShader(
        { fragment: 'void main(){gl_FragColor=vec4(1.);}', uniforms },
        {
          instance: 'shot/a',
          token: () => undefined,
          color: () => ({}),
          owns: () => false,
          camera,
          entity: (id) => entities.acquire(id, owner),
          resource: (mirror, source, uniform) => {
            const key = id + '/' + uniform
            const read = mirrors.resource(mirror, source, key)
            if (read) keys.push(key)
            return read
          }
        }
      )
      return {
        ...shader,
        close() {
          shader.dispose()
          release()
        }
      }
    } catch (error) {
      release()
      throw error
    }
  }
  return {
    bind,
    member,
    drawMirrors() {
      ledger.beginFrame(attempt++)
      mirrors.render()
    },
    report: ledger.report,
    entities,
    counts: () => ({ targets, mirrorDraws }),
    whileMirroring: (callback: () => void) => {
      entityReadsDuringMirror = callback
    }
  }
}

const reflectedVP = { source: 'pass.viewProjection', pass: 'deck', type: 'mat4' } as const
const reflectedColor = { source: 'pass.color', pass: 'deck', type: 'sampler2D' } as const
const reflectedDepth = { source: 'pass.depth', pass: 'deck', type: 'sampler2D' } as const
const points = { source: 'entity.data', group: 'markers', type: 'sampler2D' } as const

test('real entity and mirror publishers keep stable bindings but expose values only after their actual phase', () => {
  const scene = observedScene()
  const binding = scene.bind({ uPoints: points, uView: reflectedVP, uColor: reflectedColor })
  const material = new T.ShaderMaterial({ uniforms: binding.uniforms })
  // Creating the ShaderMaterial does not read a previous frame by accident.
  assert.throws(() => material.uniforms.uPoints!.value, /shot\/a uPoints.*entity-updated/)
  const first = beginShaderChannelFrame()
  binding.useChannelFrame(first)
  assert.throws(() => first.finish('reflection-rendered'), /unexpected shader channel phase/)
  scene.member.position.set(4, 3, 2)
  scene.entities.update(0)
  first.finish('entity-updated')
  const texture = material.uniforms.uPoints!.value as InstanceType<typeof T.DataTexture>
  assert.deepEqual(Array.from(texture.image.data), [4, 3, 2, 1])
  scene.whileMirroring(() => {
    assert.equal(material.uniforms.uPoints!.value, texture)
    assert.throws(() => material.uniforms.uColor!.value, /not ready in this draw/)
  })
  scene.drawMirrors()
  first.finish('reflection-rendered')
  assert.ok(material.uniforms.uView!.value instanceof T.Matrix4)
  assert.ok(material.uniforms.uColor!.value instanceof T.Texture)
  first.close()
  assert.throws(() => material.uniforms.uColor!.value, /not ready in this draw/)
  // A repeated numeric frame starts a distinct attempt. A failed producer does not
  // earn a proof just because its allocation and old bytes are still alive.
  const retry = beginShaderChannelFrame()
  binding.useChannelFrame(retry)
  assert.throws(() => material.uniforms.uPoints!.value, /not ready in this draw/)
  scene.member.position.set(8, 1, 2)
  scene.entities.update(0)
  retry.finish('entity-updated')
  scene.whileMirroring(() => {
    throw new Error('mirror failed')
  })
  assert.throws(() => scene.drawMirrors(), /mirror failed/)
  assert.deepEqual(Array.from(texture.image.data), [8, 1, 2, 1])
  assert.throws(() => material.uniforms.uView!.value, /not ready in this draw/)
  retry.close()
  binding.close()
  assert.throws(() => material.uniforms.uPoints!.value, /read after release/)
  assert.throws(() => binding.useChannelFrame(beginShaderChannelFrame()), /released binding cannot draw/)
})

test('matrix-only and released readers never allocate a raster; depth release keeps a live color consumer', () => {
  const scene = observedScene()
  const vpOnly = scene.bind({ uView: reflectedVP })
  const read = <T>(proved: () => T, ...bindings: ReturnType<typeof scene.bind>[]) => {
    const frame = beginShaderChannelFrame()
    bindings.forEach((b) => b.useChannelFrame(frame))
    scene.entities.update(0)
    frame.finish('entity-updated')
    scene.drawMirrors()
    frame.finish('reflection-rendered')
    try {
      return proved()
    } finally {
      frame.close()
    }
  }
  assert.ok(read(() => vpOnly.uniforms.uView!.value, vpOnly) instanceof T.Matrix4)
  assert.deepEqual(scene.counts(), { targets: 0, mirrorDraws: 0 })
  const color = scene.bind({ uColor: reflectedColor })
  const depth = scene.bind({ uDepth: reflectedDepth })
  const [colorValue, depthValue] = read(
    () => [
      color.uniforms.uColor!.value as InstanceType<typeof T.Texture>,
      depth.uniforms.uDepth!.value as InstanceType<typeof T.DepthTexture>
    ],
    color,
    depth
  )
  let depthReleases = 0
  depthValue!.addEventListener('dispose', () => depthReleases++)
  assert.equal(scene.counts().targets, 1)
  depth.close()
  assert.equal(depthReleases, 1)
  assert.equal(
    read(() => color.uniforms.uColor!.value, color),
    colorValue
  )
  assert.equal(scene.counts().targets, 1)
  assert.throws(() => depth.uniforms.uDepth!.value, /read after release/)
  color.close()
  assert.ok(read(() => vpOnly.uniforms.uView!.value, vpOnly) instanceof T.Matrix4)
  assert.deepEqual(scene.counts(), { targets: 1, mirrorDraws: 2 })
  vpOnly.close()
  assert.throws(
    () => scene.bind({ uBad: { ...reflectedColor, pass: 'absent' } }),
    /shot\/a uBad.*missing producer.*absent/
  )
})
