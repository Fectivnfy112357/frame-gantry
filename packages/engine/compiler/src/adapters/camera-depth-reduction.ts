type Three = typeof import('three')
type ThreeObject<K extends keyof Three> = InstanceType<Three[K]>

// Each output texel summarizes a nonoverlapping part of the exact source
// rectangle. The CPU reads the maxima, not a full RGBA copy of the depth range.
const tile = 8

export function depthReductionSize(width: number, height: number): [number, number] {
  return [Math.ceil(width / tile), Math.ceil(height / tile)]
}

const DEPTH_REDUCTION_FRAGMENT = `
precision highp float;
uniform highp sampler2D sourceDepth;
uniform vec2 addressedTexel, extent;
out vec4 outputDepth;
void main() {
  ivec2 first = ivec2(gl_FragCoord.xy) * ${tile};
  ivec2 end = min(first + ivec2(${tile}), ivec2(extent));
  ivec2 origin = ivec2(addressedTexel);
  float maximum = 0.0;
  for (int y = first.y; y < end.y; ++y) {
    for (int x = first.x; x < end.x; ++x) {
      maximum = max(maximum, texelFetch(sourceDepth, origin + ivec2(x, y), 0).r);
    }
  }
  float u = floor(maximum * 65535.0);
  outputDepth = vec4(floor(u / 256.0), mod(u, 256.0), 173.0, 97.0) / 255.0;
}`

/** Private, synchronous scratch for one renderer. Neither the target nor prior
 * pixel data is a witness; each read still uses the currently proven attachment. */
export function ownDepthReduction(
  T: Three,
  renderer: ThreeObject<'WebGLRenderer'>,
  geometry: ThreeObject<'BufferGeometry'>,
  camera: ThreeObject<'Camera'>
) {
  let scratch:
    | {
        scene: ThreeObject<'Scene'>
        material: ThreeObject<'ShaderMaterial'>
        staging: ThreeObject<'WebGLRenderTarget'>
        buffer: Uint8Array
        uniforms: {
          sourceDepth: { value: ThreeObject<'Texture'> | null }
          addressedTexel: { value: ThreeObject<'Vector2'> }
          extent: { value: ThreeObject<'Vector2'> }
        }
      }
    | undefined
  let disposed = false
  const savedColor = new T.Color()
  return {
    read(source: ThreeObject<'Texture'>, x: number, y: number, width: number, height: number) {
      if (disposed) return null
      const [w, h] = depthReductionSize(width, height)
      if (!scratch) {
        const uniforms = {
          sourceDepth: { value: null as ThreeObject<'Texture'> | null },
          addressedTexel: { value: new T.Vector2() },
          extent: { value: new T.Vector2() }
        }
        const staging = new T.WebGLRenderTarget(w, h, { type: T.UnsignedByteType, depthBuffer: false })
        const material = new T.ShaderMaterial({
          uniforms,
          glslVersion: T.GLSL3,
          depthWrite: false,
          depthTest: false,
          blending: T.NoBlending,
          toneMapped: false,
          vertexShader: 'void main(){gl_Position=vec4(position.xy,0.0,1.0);}',
          fragmentShader: DEPTH_REDUCTION_FRAGMENT
        })
        const scene = new T.Scene()
        scene.add(new T.Mesh(geometry, material))
        scratch = { scene, material, staging, uniforms, buffer: new Uint8Array(w * h * 4) }
      }
      const { scene, staging, uniforms } = scratch
      if (w > staging.width || h > staging.height)
        staging.setSize(Math.max(w, staging.width), Math.max(h, staging.height))
      const bytes = w * h * 4
      if (bytes > scratch.buffer.length) scratch.buffer = new Uint8Array(bytes)
      const current = scratch.buffer.subarray(0, bytes)
      // Clear the expected bytes and the written GPU rectangle on every read.
      // A failed draw/read must not be able to return the preceding witness.
      current.fill(0)
      staging.viewport.set(0, 0, w, h)
      staging.scissor.copy(staging.viewport)
      staging.scissorTest = true
      uniforms.sourceDepth.value = source
      uniforms.addressedTexel.value.set(x, y)
      uniforms.extent.value.set(width, height)
      renderer.getClearColor(savedColor)
      const alpha = renderer.getClearAlpha()
      const autoClear = renderer.autoClear
      const previous = renderer.getRenderTarget()
      try {
        renderer.setRenderTarget(staging)
        renderer.setClearColor(0, 0)
        renderer.autoClear = false
        renderer.clear(true, false, false)
        renderer.render(scene, camera)
        renderer.readRenderTargetPixels(staging, 0, 0, w, h, current)
        let maximum = 0
        for (let i = 0; i < bytes; i += 4) {
          if (current[i + 2] !== 173 || current[i + 3] !== 97) return null
          maximum = Math.max(maximum, current[i]! * 256 + current[i + 1]!)
        }
        return maximum
      } finally {
        uniforms.sourceDepth.value = null
        renderer.autoClear = autoClear
        renderer.setClearColor(savedColor, alpha)
        renderer.setRenderTarget(previous)
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      scratch?.staging.dispose()
      scratch?.material.dispose()
      scratch = undefined
    }
  }
}
