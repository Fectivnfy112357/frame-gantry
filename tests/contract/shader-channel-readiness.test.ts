import assert from 'node:assert/strict'
import test from 'node:test'
import * as T from 'three'
import { bindShader, type ShaderUniformSource } from '../../packages/engine/compiler/src/adapters/shader-bindings.ts'
import { entityData } from '../../packages/engine/compiler/src/adapters/entity-data.ts'
import { createChannelLedger } from '../../packages/engine/compiler/src/adapters/channel-ledger.ts'
import { reflectionPasses } from '../../packages/engine/compiler/src/adapters/planar-reflection.ts'

function observedScene() {
  let targets = 0
  let mirrorDraws = 0
  let entityTextures = 0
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
    DataTexture: class extends T.DataTexture {
      constructor(...args: ConstructorParameters<typeof T.DataTexture>) {
        super(...args)
        entityTextures++
      }
    },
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
  const second = new T.Object3D()
  scene.add(member, second, surface)
  const ledger = createChannelLedger()
  let attempt = 0
  let shader = 0
  const mirrors = reflectionPasses(Three, renderer, scene, camera, 16, 16, () => renderer.render(), ledger, 'shot/a')
  mirrors.register({ id: 'deck', surface, normal: [0, 1, 0] })
  const entities = entityData(Three, scene, 'shot/a', ledger)
  entities.register({ id: 'markers', entities: [{ id: 'marker', object: member }] })
  entities.register({
    id: 'range',
    entities: [
      { id: 'z', object: second },
      { id: 'a', object: member }
    ]
  })
  function bind(uniforms: Record<string, ShaderUniformSource>) {
    const id = 'shot/a/shader-' + shader++
    const keys: string[] = []
    const release = () => {
      keys.forEach(ledger.release)
    }
    function claim(uniform: string, acquire: (key: string) => (() => unknown) | undefined) {
      const key = id + '/' + uniform
      const read = acquire(key)
      if (read) keys.push(key)
      return read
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
          entity: (group, uniform) => claim(uniform, (key) => entities.resource(group, key)),
          resource: (mirror, source, uniform) => claim(uniform, (key) => mirrors.resource(mirror, source, key))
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
    second,
    detachSurface: () => scene.remove(surface),
    adoptSurface: () => scene.add(surface),
    begin: () => ledger.beginFrame(attempt++),
    end: ledger.endFrame,
    drawMirrors: mirrors.render,
    report: ledger.report,
    entities,
    counts: () => ({ targets, mirrorDraws }),
    entityTextures: () => entityTextures,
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
  assert.equal(scene.entityTextures(), 0)
  assert.throws(() => material.uniforms.uPoints!.value, /shot\/a.*uPoints.*before entity completed/)
  scene.begin()
  assert.throws(() => scene.drawMirrors(), /invalid or duplicate draw phase/)
  scene.member.position.set(4, 3, 2)
  scene.entities.update(0)
  const texture = material.uniforms.uPoints!.value as InstanceType<typeof T.DataTexture>
  assert.deepEqual(Array.from(texture.image.data), [4, 3, 2, 1])
  scene.whileMirroring(() => {
    assert.equal(material.uniforms.uPoints!.value, texture)
    assert.throws(() => material.uniforms.uColor!.value, /not ready in this draw/)
  })
  scene.drawMirrors()
  assert.ok(material.uniforms.uView!.value instanceof T.Matrix4)
  assert.ok(material.uniforms.uColor!.value instanceof T.Texture)
  scene.end()
  assert.throws(() => material.uniforms.uColor!.value, /not ready in this draw/)
  // A repeated numeric frame starts a distinct attempt. A failed producer does not
  // earn a proof just because its allocation and old bytes are still alive.
  scene.begin()
  assert.throws(() => material.uniforms.uPoints!.value, /not ready in this draw/)
  scene.member.position.set(8, 1, 2)
  scene.entities.update(0)
  scene.whileMirroring(() => {
    throw new Error('mirror failed')
  })
  assert.throws(() => scene.drawMirrors(), /mirror failed/)
  assert.deepEqual(Array.from(texture.image.data), [8, 1, 2, 1])
  assert.throws(() => material.uniforms.uView!.value, /not ready in this draw/)
  scene.end()
  binding.close()
  assert.throws(() => material.uniforms.uPoints!.value, /read after release/)
})

test('matrix-only and released readers never allocate a raster; depth release keeps a live color consumer', () => {
  const scene = observedScene()
  const vpOnly = scene.bind({ uView: reflectedVP })
  const read = <T>(proved: () => T) => {
    scene.begin()
    try {
      scene.entities.update(0)
      scene.drawMirrors()
      return proved()
    } finally {
      scene.end()
    }
  }
  assert.ok(read(() => vpOnly.uniforms.uView!.value) instanceof T.Matrix4)
  assert.deepEqual(scene.counts(), { targets: 0, mirrorDraws: 0 })
  const color = scene.bind({ uColor: reflectedColor })
  const depth = scene.bind({ uDepth: reflectedDepth })
  const [colorValue, depthValue] = read(() => [
    color.uniforms.uColor!.value as InstanceType<typeof T.Texture>,
    depth.uniforms.uDepth!.value as InstanceType<typeof T.DepthTexture>
  ])
  let depthReleases = 0
  depthValue!.addEventListener('dispose', () => depthReleases++)
  assert.equal(scene.counts().targets, 1)
  depth.close()
  assert.equal(depthReleases, 1)
  assert.equal(
    read(() => color.uniforms.uColor!.value),
    colorValue
  )
  assert.equal(scene.counts().targets, 1)
  assert.throws(() => depth.uniforms.uDepth!.value, /read after release/)
  color.close()
  assert.ok(read(() => vpOnly.uniforms.uView!.value) instanceof T.Matrix4)
  assert.deepEqual(scene.counts(), { targets: 1, mirrorDraws: 2 })
  vpOnly.close()
  assert.throws(
    () => scene.bind({ uBad: { ...reflectedColor, pass: 'absent' } }),
    /shot\/a uBad.*missing producer.*absent/
  )
})

test('实体共用按 ID 排列的本次纹理；实体失败不会留下部分新值或跑到镜像阶段', () => {
  const scene = observedScene()
  const entitySpec = { source: 'entity.data', group: 'range', type: 'sampler2D' } as const
  const ea = scene.bind({ uRange: entitySpec })
  const eb = scene.bind({ uRange: entitySpec })
  const mirror = scene.bind({ uColor: reflectedColor })
  assert.equal(scene.entityTextures(), 0)
  const adopted = [3, 2, 1, 1, 5, 6, 7, 1]
  scene.member.position.set(3, 2, 1)
  scene.second.position.set(5, 6, 7)
  scene.begin()
  scene.entities.update(6.25)
  const texture = ea.uniforms.uRange!.value as InstanceType<typeof T.DataTexture>
  assert.equal(eb.uniforms.uRange!.value, texture)
  assert.equal(scene.entityTextures(), 1)
  assert.deepEqual(Array.from(texture.image.data), adopted)
  scene.whileMirroring(() => {
    assert.equal(ea.uniforms.uRange!.value, texture)
    assert.throws(() => mirror.uniforms.uColor!.value, /not ready in this draw/)
  })
  scene.drawMirrors()
  scene.end()
  assert.throws(() => ea.uniforms.uRange!.value, /not ready in this draw/)

  scene.member.position.set(15, 14, 13)
  scene.second.position.set(Infinity, 6, 7)
  const version = texture.version
  scene.begin()
  assert.throws(() => scene.entities.update(6.25), /range z invalid world position at frame 6\.25/)
  assert.throws(() => eb.uniforms.uRange!.value, /not ready in this draw/)
  assert.throws(() => scene.drawMirrors(), /invalid or duplicate draw phase/)
  assert.deepEqual(Array.from(texture.image.data), adopted)
  assert.equal(texture.version, version)
  assert.equal(scene.counts().mirrorDraws, 1)
  scene.end()

  let releases = 0
  texture.addEventListener('dispose', () => releases++)
  ea.close()
  assert.equal(releases, 0)
  eb.close()
  assert.equal(releases, 1)
  // No reader: the invalid second member can no longer poison the mirror's draw.
  scene.whileMirroring(() => {
    assert.throws(() => eb.uniforms.uRange!.value, /read after release/)
  })
  scene.begin()
  scene.entities.update(6.25)
  scene.drawMirrors()
  scene.end()
  assert.equal(scene.counts().mirrorDraws, 2)
  assert.equal(scene.entityTextures(), 1)
  mirror.close()
})

test('an unadopted mirror allocates no render target and can recover on the next sample', () => {
  const scene = observedScene()
  const mirror = scene.bind({ uColor: reflectedColor })
  scene.detachSurface()
  scene.begin()
  scene.entities.update(0)
  assert.throws(() => scene.drawMirrors(), /E_REFLECTION_SURFACE: deck/)
  assert.deepEqual(scene.counts(), { targets: 0, mirrorDraws: 0 })
  assert.throws(() => mirror.uniforms.uColor!.value, /not ready in this draw/)
  scene.end()
  scene.adoptSurface()
  scene.begin()
  scene.entities.update(1)
  scene.drawMirrors()
  assert.ok(mirror.uniforms.uColor!.value instanceof T.Texture)
  assert.deepEqual(scene.counts(), { targets: 1, mirrorDraws: 1 })
  scene.end()
  mirror.close()
})
