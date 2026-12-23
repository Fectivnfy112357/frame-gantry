import { appearance, injectPattern, type Pattern } from './appearance.ts'
import type { NoiseField, Point3 } from '../environment/periodic-noise.ts'
import { fieldInput, unit, type TokenResolver } from './field-input.ts'

// 只有原封未动的引擎涂层能证明不改写顶点和覆盖范围。复制回调不能把证据移交给另一材质。
const original = new WeakMap<object, () => boolean>()
export function intactLayeredSurface(material: object) {
  return original.get(material)?.() === true
}

type Coat = { color: string; roughness: number; metalness: number }
type Layer = Coat & {
  period: Point3
  offset: Point3
  threshold: readonly [number, number]
  amount: number
  wear: number
}
export type LayeredSurfaceInput = { field: NoiseField; base: Coat; layers: readonly Layer[]; pattern?: Pattern }

const maskShader = `
uniform highp sampler3D coatField;
varying vec3 restPoint;
struct Coating {
 vec3 tint,period,offset;
 vec2 edges;
 float rough,metal,amount,wear;
};
uniform Coating coatings[COAT_COUNT];
`
const paintShader = `
for(int i=0;i<COAT_COUNT;i++){
 Coating layer=coatings[i];
 vec3 q=restPoint/layer.period+layer.offset;
 float value=texture(coatField,q).r;
 float abrasion=texture(coatField,q*4.0).r;
 float cover=smoothstep(layer.edges.x,layer.edges.y,value)*layer.amount*(1.0-layer.wear*abrasion);
 diffuseColor.rgb=mix(diffuseColor.rgb,layer.tint,cover);
 roughnessFactor=mix(roughnessFactor,layer.rough,cover);
 metalnessFactor=mix(metalnessFactor,layer.metal,cover);
}
`

export function makeLayeredSurface(
  T: any,
  resolve: TokenResolver | undefined,
  input: LayeredSurfaceInput,
  check: (field: NoiseField) => void
) {
  const { fail, tint, vector, threshold } = fieldInput(T, resolve, 'E_LAYERED_SURFACE')
  if (!input || !Array.isArray(input.layers) || !input.layers.length) fail('expected one or more layers')
  const { field, base } = input
  check(field)
  function coat(value: Coat) {
    if (!value || !unit(value.roughness) || !unit(value.metalness)) fail('invalid physical response')
    return { tint: tint(value.color), rough: value.roughness, metal: value.metalness }
  }
  const pattern = input.pattern === undefined ? undefined : appearance(input.pattern, 'fgPaint', fail)
  const substrate = coat(base)
  const coatings = Array.from(input.layers, (layer) => {
    if (!layer || !unit(layer.amount) || !unit(layer.wear)) fail('invalid amount or wear')
    return {
      ...coat(layer),
      period: vector(layer.period, 'period', true),
      offset: vector(layer.offset, 'offset'),
      edges: threshold(layer.threshold),
      amount: layer.amount,
      wear: layer.wear
    }
  })
  const material = new T.MeshPhysicalMaterial({
    color: substrate.tint,
    roughness: substrate.rough,
    metalness: substrate.metal
  })
  let disposed = false
  material.addEventListener('dispose', () => {
    disposed = true
  })
  const ready = () => {
    if (disposed) fail('disposed surface')
    check(field)
  }
  material.onBeforeRender = ready
  // 编译版本共享程序，每个材质单独持有图层数值。局部位置取自形变前，避免蒙皮时纹路游动。
  const key = 'spatial-coats/1/' + coatings.length + (pattern ? JSON.stringify([pattern.offset, pattern.fragment]) : '')
  material.customProgramCacheKey = () => key
  material.onBeforeCompile = (shader: any) => {
    ready()
    const v = '#include <begin_vertex>',
      f = '#include <metalnessmap_fragment>'
    if (!shader.vertexShader.includes(v) || !shader.fragmentShader.includes(f)) fail('missing physical shader chunks')
    shader.vertexShader = 'varying vec3 restPoint;\n' + shader.vertexShader.replace(v, v + '\nrestPoint=position;\n')
    shader.fragmentShader =
      '#define COAT_COUNT ' +
      coatings.length +
      '\n' +
      maskShader +
      shader.fragmentShader.replace(f, f + '\n' + paintShader)
    shader.uniforms.coatField = { value: field.texture }
    shader.uniforms.coatings = { value: coatings }
    if (pattern) injectPattern(shader, pattern, fail)
  }
  // 自定义表达式可能改变几何，不签发原生静态表面的证明。
  if (pattern) return material
  const { onBeforeCompile, customProgramCacheKey } = material
  original.set(
    material,
    () =>
      !disposed &&
      material.onBeforeCompile === onBeforeCompile &&
      material.customProgramCacheKey === customProgramCacheKey &&
      material.onBeforeRender === ready
  )
  return material
}
