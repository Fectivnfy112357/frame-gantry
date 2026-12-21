import { layerEffectShader, pixelEdges } from './layer-effect-shader.ts'
import {
  intersectLayerBounds,
  nativeLayer,
  spatialPasses,
  type ReadableOutput,
  type SpatialLayerEffect
} from './layer-effects.ts'

type Bounds = ReadableOutput['bounds']
type Target = { texture: unknown; dispose(): void; width: number; height: number }
type Source = { texture: unknown; storage: Bounds; visible: Bounds }

const fragment = layerEffectShader(/* glsl */ `
varying vec2 vUv;
uniform sampler2D uColorTexture;
uniform sampler2D uEmissionTexture;
uniform vec4 uColorStorage;
uniform vec4 uEmissionStorage;
uniform vec4 uTargetStorage;
vec2 fgPixel() { return uTargetStorage.xy+vec2(vUv.x,1.0-vUv.y)*uTargetStorage.zw; }
vec2 fgNativeUv(vec2 p,vec4 storage) {
  vec2 local=(p-storage.xy)/storage.zw;
  return vec2(local.x,1.0-local.y);
}
vec4 fgColor(vec2 p) { return texture2D(uColorTexture,fgNativeUv(p,uColorStorage)); }
// This texture is the adopted emissive radiance pass, already linear.
vec4 fgEmission(vec2 p) { return texture2D(uEmissionTexture,fgNativeUv(p,uEmissionStorage)); }
`)

function storageTuple({ x, y, width, height }: Bounds) {
  return [x, y, width, height]
}

/** Effects take their color from the actual post-composite attachment of this
 * instance. Neither the published canvas nor another renderer is imported. */
export function threeLayerEffects(
  T: any,
  owner: string,
  width: number,
  height: number,
  maxSize: number,
  effects: readonly SpatialLayerEffect[],
  hasEmissive: boolean
) {
  const output = nativeLayer(owner, 'Three layer', 'three-target', width, height, 'srgb', 'premultiplied')
  const viewport = output.bounds
  const fits = (size: ReadableOutput['size']) =>
    size.width <= maxSize && size.height <= maxSize && size.width <= width && size.height <= height
  const plan = spatialPasses(output, effects, fits, viewport, hasEmissive)
  const glow = plan.passes.some(({ effect }) => effect.kind === 'glow' && !!effect.gain)
  const active = plan.passes.some(
    ({ effect }) =>
      effect.kind === 'crop' ||
      (effect.kind === 'blur' && effect.footprintPx > 0) ||
      (effect.kind === 'glow' && !!effect.gain)
  )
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
  const targets = new Map<string, Target>()
  const uniforms: Record<string, { value: unknown }> = Object.fromEntries(
    [
      'uColorTexture',
      'uEmissionTexture',
      'uColorStorage',
      'uEmissionStorage',
      'uTargetStorage',
      'uInput',
      'uOutput',
      'uEmissionClip',
      'uGain',
      'uFootprint',
      'uMode'
    ].map((name) => [name, { value: null }])
  )
  let gpu: { geometry: any; shader: any; scene: any; camera: any } | undefined
  let disposed = false

  function target(id: string, w: number, h: number, emission = false) {
    const old = targets.get(id)
    if (old && old.width === w && old.height === h) return old
    old?.dispose()
    targets.delete(id)
    const next = new T.WebGLRenderTarget(w, h, {
      depthBuffer: emission,
      stencilBuffer: false,
      minFilter: T.NearestFilter,
      magFilter: T.NearestFilter,
      ...(emission ? { type: T.HalfFloatType } : {})
    }) as Target
    targets.set(id, next)
    return next
  }

  function painter() {
    if (gpu) return gpu
    const geometry = new T.PlaneGeometry(2, 2)
    let shader
    try {
      shader = new T.ShaderMaterial({
        uniforms,
        vertexShader: 'varying vec2 vUv;void main(){vUv=uv;gl_Position=vec4(position.xy,0.0,1.0);}',
        fragmentShader: fragment,
        depthTest: false,
        depthWrite: false,
        blending: T.NoBlending
      })
      const scene = new T.Scene()
      scene.add(new T.Mesh(geometry, shader))
      return (gpu = { geometry, shader, scene, camera: new T.OrthographicCamera(-1, 1, 1, -1, 0, 1) })
    } catch (error) {
      shader?.dispose()
      geometry.dispose()
      throw error
    }
  }

  return {
    active,
    glow,
    bounds: plan.outputBounds,
    render(
      renderer: any,
      select: (target: Target, name: string) => void,
      color: () => void,
      renderEmissive: ((target: Target) => void) | undefined
    ) {
      if (!active || disposed)
        throw Object.assign(new Error(output.id + ': inactive or retired layer'), { code: 'E_DOMAIN_LAYER_EFFECT' })
      if (!fits(output.size))
        throw Object.assign(new Error(output.id + ': final layer exceeds native framebuffer extent'), {
          code: 'E_DOMAIN_LAYER_EFFECT'
        })
      if (glow && (!renderEmissive || T.HalfFloatType === undefined))
        throw Object.assign(new Error(output.id + ': glow requires this mount’s adopted emissive radiance target'), {
          code: 'E_DOMAIN_LAYER_EFFECT'
        })
      if (!plan.outputBounds.width || !plan.outputBounds.height) {
        renderer.setRenderTarget(null)
        renderer.clear()
        return
      }
      const colorTarget = target('layer-color', width, height)
      const g = painter()
      try {
        select(colorTarget, 'layer-color')
        color()
        const emitted = glow ? target('layer-emissive', width, height, true) : undefined
        if (emitted) {
          select(emitted, 'layer-emissive')
          renderEmissive!(emitted)
        }
        let source: Source = { texture: colorTarget.texture, storage: viewport, visible: viewport }
        function paint(to: Target | null, bounds: Bounds, mode: number, radius: number, gain = 0, sourceClip?: Bounds) {
          if (to) select(to, 'layer-filter')
          else renderer.setRenderTarget(null)
          uniforms.uColorTexture!.value = source.texture
          uniforms.uEmissionTexture!.value = emitted?.texture ?? source.texture
          uniforms.uColorStorage!.value = storageTuple(source.storage)
          uniforms.uEmissionStorage!.value = storageTuple(viewport)
          uniforms.uTargetStorage!.value = storageTuple(to ? { ...bounds, ...scratch } : viewport)
          uniforms.uInput!.value = pixelEdges(source.visible)
          uniforms.uOutput!.value = pixelEdges(bounds)
          uniforms.uEmissionClip!.value = pixelEdges(sourceClip ? intersectLayerBounds(sourceClip, viewport) : viewport)
          uniforms.uGain!.value = gain
          uniforms.uFootprint!.value = radius
          uniforms.uMode!.value = mode
          renderer.render(g.scene, g.camera)
        }
        let stage = 0
        for (const pass of plan.passes) {
          const { effect, outputBounds: bounds } = pass
          if (effect.kind === 'crop') source = { ...source, visible: bounds }
          else if ((effect.kind === 'blur' && effect.footprintPx > 0) || (effect.kind === 'glow' && effect.gain)) {
            const next = target('filter/' + (stage++ % 2), scratch.width, scratch.height)
            paint(
              next,
              bounds,
              effect.kind === 'blur' ? 1 : 2,
              effect.footprintPx,
              effect.kind === 'glow' ? effect.gain : 0,
              pass.sourceClip
            )
            source = { texture: next.texture, storage: { ...bounds, ...scratch }, visible: bounds }
          }
        }
        paint(null, source.visible, 0, 0)
      } finally {
        renderer.setRenderTarget(null)
        uniforms.uColorTexture!.value = uniforms.uEmissionTexture!.value = null
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      for (const t of targets.values()) t.dispose()
      targets.clear()
      gpu?.shader.dispose()
      gpu?.geometry.dispose()
      gpu = undefined
    }
  }
}
