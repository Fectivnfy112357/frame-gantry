import { layerEffectShader, pixelEdges } from './layer-effect-shader.ts'
import {
  intersectLayerBounds,
  nativeLayer,
  spatialPasses,
  type ReadableOutput,
  type SpatialLayerEffect
} from './layer-effects.ts'

type Bounds = ReadableOutput['bounds']

const vertex = /* glsl */ `
attribute vec2 aVertexPosition;
attribute vec2 aUvs;
uniform mat3 projectionMatrix;
uniform mat3 translationMatrix;
varying vec2 vUv;
void main() {
  vUv=aUvs;
  gl_Position=vec4((projectionMatrix*translationMatrix*vec3(aVertexPosition,1.0)).xy,0.0,1.0);
}
`

const fragment = layerEffectShader(/* glsl */ `
varying vec2 vUv;
uniform sampler2D uColorTexture;
uniform sampler2D uEmissionTexture;
uniform vec4 uColorStorage;
uniform vec4 uTargetStorage;
uniform vec2 uNativeSize;
vec2 fgPixel() { return uTargetStorage.xy+vUv*uTargetStorage.zw; }
vec4 fgColor(vec2 p) { return texture2D(uColorTexture,(p-uColorStorage.xy)/uColorStorage.zw); }
vec4 fgEmission(vec2 p) { return fgToLinear(texture2D(uEmissionTexture,p/uNativeSize)); }
`)

function storageTuple({ x, y, width, height }: Bounds) {
  return [x, y, width, height]
}

/** Reads a same-mount native Pixi texture, then adopts just its processed target
 * on the original sprite. Each intermediate belongs to this sprite lifetime,
 * not the application-wide pooled Pixi filter renderer or another actor. */
export function pixiLayerEffects(
  PIXI: any,
  renderer: any,
  sprite: any,
  stageOwner: any,
  input: any,
  owner: string,
  width: number,
  height: number,
  position: readonly [number, number],
  maxSize: number,
  effects: readonly SpatialLayerEffect[],
  emitter: (() => unknown) | undefined
) {
  const [x, y] = position
  const output = nativeLayer(owner, 'Pixi texture', 'pixi', width, height, 'srgb', 'premultiplied', x, y)
  const fits = ({ width, height }: { width: number; height: number }) => width <= maxSize && height <= maxSize
  const plan = spatialPasses(output, effects, fits, undefined, emitter !== undefined)
  const glow = plan.passes.some(({ effect }) => effect.kind === 'glow')
  if (!plan.passes.length) return undefined
  if (typeof PIXI.Mesh !== 'function' || typeof PIXI.RenderTexture?.create !== 'function')
    throw Object.assign(new Error(output.id + ': missing native Pixi render-target support'), {
      code: 'E_DOMAIN_LAYER_EFFECT'
    })
  type Source = { texture: any; storage: Bounds; visible: Bounds }
  const scratch = plan.passes.reduce(
    (size, pass) =>
      pass.effect.kind === 'blur' || pass.effect.kind === 'glow'
        ? {
            width: Math.max(size.width, pass.outputBounds.width),
            height: Math.max(size.height, pass.outputBounds.height)
          }
        : size,
    { width: 0, height: 0 }
  )
  const targets = new Map<number, any>()
  const uniforms: Record<string, unknown> = {
    uColorTexture: input,
    uEmissionTexture: input,
    uColorStorage: storageTuple(output.bounds),
    uTargetStorage: storageTuple(output.bounds),
    uNativeSize: [width, height],
    uInput: pixelEdges(output.bounds),
    uOutput: pixelEdges(output.bounds),
    uEmissionClip: pixelEdges(output.bounds),
    uGain: 0,
    uFootprint: 0,
    uMode: 0
  }
  let mesh: any
  let shader: any
  let cropView: any
  let sourceVersion = 0
  let drawnVersion = -1
  let closed = false
  function fail(why: string): never {
    throw Object.assign(new Error(output.id + ': ' + why), { code: 'E_DOMAIN_LAYER_EFFECT' })
  }
  function presentation() {
    const texture = sprite.texture
    const frame = texture?.frame
    return [
      texture,
      texture?.baseTexture,
      frame?.x,
      frame?.y,
      frame?.width,
      frame?.height,
      texture?.baseTexture?.scaleMode,
      sprite.width,
      sprite.height,
      sprite.position.x,
      sprite.position.y,
      sprite.scale.x,
      sprite.scale.y,
      sprite.anchor.x,
      sprite.anchor.y,
      sprite.pivot.x,
      sprite.pivot.y,
      sprite.skew.x,
      sprite.skew.y,
      sprite.rotation,
      sprite.alpha,
      sprite.visible,
      sprite.renderable,
      sprite.blendMode,
      sprite.mask,
      sprite.filterArea,
      ...(sprite.filters ?? [])
    ]
  }
  let submitted = presentation()
  function requireOwnedPresentation() {
    const current = presentation()
    if (
      sprite.parent !== stageOwner ||
      sprite.destroyed ||
      !sprite.texture?.valid ||
      sprite.texture.baseTexture?.destroyed ||
      current.length !== submitted.length ||
      current.some((value, i) => !Object.is(value, submitted[i]))
    )
      fail('native presentation no longer matches the owned texture, crop or mount')
  }
  function target(index: number, bounds: Bounds) {
    const prior = targets.get(index)
    if (prior && prior.width === bounds.width && prior.height === bounds.height) return prior
    prior?.destroy(true)
    targets.delete(index)
    const texture = PIXI.RenderTexture.create({
      width: bounds.width,
      height: bounds.height,
      resolution: 1,
      scaleMode: PIXI.SCALE_MODES.NEAREST
    })
    targets.set(index, texture)
    return texture
  }

  function painter() {
    if (mesh) return mesh
    const geometry = new PIXI.Geometry()
      .addAttribute('aVertexPosition', [0, 0, 1, 0, 0, 1, 1, 1], 2)
      .addAttribute('aUvs', [0, 0, 1, 0, 0, 1, 1, 1], 2)
      .addIndex([0, 1, 2, 1, 3, 2])
    try {
      shader = PIXI.Shader.from(vertex, fragment, uniforms)
      const state = PIXI.State.for2d()
      state.blend = false
      return (mesh = new PIXI.Mesh(geometry, shader, state))
    } catch (error) {
      geometry.destroy()
      shader?.destroy()
      shader = undefined
      throw error
    }
  }

  return {
    changed() {
      sourceVersion++
    },
    draw() {
      if (closed) fail('retired layer')
      requireOwnedPresentation()
      if (sourceVersion === drawnVersion) return
      if (!plan.outputBounds.width || !plan.outputBounds.height) {
        sprite.visible = false
        submitted = presentation()
        drawnVersion = sourceVersion
        return
      }
      const emission = glow ? emitter?.() : undefined
      if (glow && !emission) fail('missing same-mount emissive upload for the current base pixels')
      let source: Source = { texture: input, storage: output.bounds, visible: output.bounds }
      let stage = 0
      for (const pass of plan.passes) {
        const { effect, outputBounds: bounds, sourceClip } = pass
        if (effect.kind === 'crop') {
          source = { ...source, visible: bounds }
          continue
        }
        if (effect.kind !== 'blur' && effect.kind !== 'glow') continue
        const storage = { ...bounds, ...scratch }
        const next = target(stage++ % 2, storage)
        const layer = painter()
        const values = shader.uniforms
        values.uColorTexture = source.texture
        values.uEmissionTexture = emission ?? input
        values.uColorStorage = storageTuple(source.storage)
        values.uTargetStorage = storageTuple(storage)
        values.uInput = pixelEdges(source.visible)
        values.uOutput = pixelEdges(bounds)
        values.uEmissionClip = pixelEdges(sourceClip ? intersectLayerBounds(sourceClip, output.bounds) : output.bounds)
        values.uGain = effect.kind === 'glow' ? effect.gain : 0
        values.uFootprint = effect.footprintPx
        values.uMode = effect.kind === 'glow' ? 2 : 1
        layer.scale.set(storage.width, storage.height)
        renderer.render(layer, { renderTexture: next, clear: true })
        source = { texture: next, storage, visible: bounds }
      }
      const { visible, storage } = source
      const needsView =
        visible.x !== storage.x ||
        visible.y !== storage.y ||
        visible.width !== storage.width ||
        visible.height !== storage.height
      let resultTexture = source.texture
      if (needsView) {
        const frame = new PIXI.Rectangle(visible.x - storage.x, visible.y - storage.y, visible.width, visible.height)
        // Reuse the view when only source bytes changed, not its size.
        if (cropView?.baseTexture !== source.texture.baseTexture || !cropView?.frame?.equals(frame)) {
          sprite.texture = input
          cropView?.destroy(false)
          cropView = new PIXI.Texture(source.texture.baseTexture, frame)
        }
        resultTexture = cropView
      }
      sprite.texture = resultTexture
      sprite.position.set(x + visible.x, y + visible.y)
      sprite.width = visible.width
      sprite.height = visible.height
      submitted = presentation()
      drawnVersion = sourceVersion
    },
    dispose() {
      if (closed) return
      closed = true
      sprite.texture = input
      cropView?.destroy(false)
      for (const t of targets.values()) t.destroy(true)
      targets.clear()
      mesh?.destroy()
      shader?.destroy()
      mesh = shader = undefined
    }
  }
}
