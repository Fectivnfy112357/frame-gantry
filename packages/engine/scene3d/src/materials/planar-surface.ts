import { RefuseError } from '@framegantry/schema/internal/errors'
import type { ReflectionHooks } from '../scene-doc.ts'
import { TOKEN } from '../validate.ts'

const FLOOR_VERTEX = [
  'varying vec3 vWorld;',
  'void main(){',
  '  vec4 p=modelMatrix*vec4(position,1.);',
  '  vWorld=p.xyz;',
  '  gl_Position=projectionMatrix*viewMatrix*p;',
  '}'
].join('\n')

const FLOOR_FRAGMENT = [
  'varying vec3 vWorld;',
  'uniform sampler2D uReflection;',
  'uniform mat4 uReflectedVP;',
  'uniform vec3 uTint;',
  'void main(){',
  '  vec4 p=uReflectedVP*vec4(vWorld,1.);',
  '  vec2 uv=p.xy/p.w*.5+.5;',
  '  vec2 edge=min(uv,1.-uv);',
  '  float amount=smoothstep(0.,.05,min(edge.x,edge.y));',
  '  float grazing=1.-abs(normalize(cameraPosition-vWorld).y);',
  '  vec3 c=mix(uTint,texture2D(uReflection,clamp(uv,0.,1.)).rgb,amount*(.22+.45*grazing*grazing));',
  '  gl_FragColor=vec4(c,1.);',
  '  #include <tonemapping_fragment>',
  '  #include <colorspace_fragment>',
  '}'
].join('\n')

/** A planar receiver owns geometry and appearance; the graphics adapter owns the pass. */
export function createPlanarSurface(T: any, graphics?: ReflectionHooks) {
  function polishedFloor(id: string, size: [number, number], tint: string) {
    const refuse = (why: string): never => {
      throw new RefuseError('E_DOMAIN_MATERIAL_REFLECTION', {
        what: 'planar surface ' + id,
        why,
        alternatives: ['bind an explicit planar reflection publisher and semantic tint']
      })
    }
    if (!graphics) return refuse('this instance does not have a reflection source')
    if (!id?.trim() || !Array.isArray(size) || size.length !== 2 || !size.every((n) => Number.isFinite(n) && n > 0))
      return refuse('id and finite positive plane dimensions are required')
    if (typeof tint !== 'string' || !TOKEN.test(tint)) return refuse('tint must be a semantic color token')
    const geometry = new T.PlaneGeometry(...size).rotateX(-Math.PI / 2)
    try {
      const mesh = new T.Mesh(geometry, null)
      graphics.planarReflection({ id, surface: mesh, normal: [0, 1, 0] })
      mesh.material = graphics.shader({
        vertex: FLOOR_VERTEX,
        fragment: FLOOR_FRAGMENT,
        uniforms: {
          uTint: { source: 'theme.token', key: tint, type: 'vec3' },
          uReflection: { source: 'pass.color', pass: id, type: 'sampler2D' },
          uReflectedVP: { source: 'pass.viewProjection', pass: id, type: 'mat4' }
        }
      })
      return mesh
    } catch (err) {
      geometry.dispose()
      throw err
    }
  }
  return { polishedFloor }
}
