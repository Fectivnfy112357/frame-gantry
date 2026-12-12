export type Vec3 = readonly [number, number, number]
export type Box = Readonly<{ min: Vec3; max: Vec3; color: string }>
/**
 * 组件能声明的那部分（EXT-09）：**显式世界盒**——体积 / 遮挡 / 线网。
 * 投影（view / eyeZ / far）由运行时按声明相机算，不让组件自己编一个视锥。
 */
export interface BoxEffectSpec {
  volume: Box & { density: number }
  occluder?: Box
  wire?: Box
}
interface BoxEffects extends BoxEffectSpec {
  view: readonly [number, number, number, number]
  eyeZ: number
  far: number
}
type New = new (...args: any[]) => any
interface ThreeBoxRuntime {
  Group: New
  BoxGeometry: New
  EdgesGeometry: New
  LineBasicMaterial: New
  LineSegments: New
  MeshBasicMaterial: New
  Mesh: New
  PlaneGeometry: New
  ShaderMaterial: New
  Vector3: New
  Color: New
}

const fragment = [
  'varying vec2 worldXY; uniform vec3 low, high, hideLow, hideHigh, ink; uniform float density, hasOccluder;',
  'bool inside(vec2 p, vec2 lo, vec2 hi) { return all(greaterThanEqual(p,lo)) && all(lessThan(p,hi)); }',
  'void main() {',
  '  if (!inside(worldXY,low.xy,high.xy)) discard;',
  '  float tail = low.z;',
  '  if (hasOccluder > 0.5 && inside(worldXY,hideLow.xy,hideHigh.xy)) tail = max(tail,hideHigh.z);',
  '  float alpha = 1.0 - exp(-density * max(high.z-tail,0.0));',
  '  gl_FragColor = vec4(ink,alpha);',
  '  #include <colorspace_fragment>',
  '}'
].join('\n')

/** 沿 -Z 的正交切片；显式世界盒是唯一介质/遮挡模型，不解读未声明物体。 */
export function attachBoxEffects(three: ThreeBoxRuntime, spec: BoxEffects) {
  const {
    volume,
    occluder,
    wire,
    eyeZ,
    far,
    view: [left, bottom, right, top]
  } = spec
  if (
    ![left, bottom, right, top, eyeZ, far, volume.density].every(Number.isFinite) ||
    right <= left ||
    top <= bottom ||
    far <= 0 ||
    volume.density < 0
  )
    throw new Error('E_BOX_EFFECTS: invalid projection or density')
  for (const box of [volume, occluder, wire]) {
    if (!box) continue
    if (
      !box.min.every((n, i) => Number.isFinite(n) && Number.isFinite(box.max[i]) && box.max[i]! > n) ||
      box.max[2] >= eyeZ ||
      box.min[2] <= eyeZ - far ||
      !/^#[0-9a-f]{6}$/i.test(box.color)
    )
      throw new Error('E_BOX_EFFECTS: invalid world box')
  }
  const group = new three.Group()
  const release: Array<() => void> = []
  function addBox(box: Box, edges: boolean) {
    const size = box.max.map((n, i) => n - box.min[i]!)
    const geom = new three.BoxGeometry(...size)
    const geometry = edges ? new three.EdgesGeometry(geom) : geom
    if (edges) geom.dispose()
    const material = edges
      ? new three.LineBasicMaterial({ color: box.color })
      : new three.MeshBasicMaterial({ color: box.color })
    const mesh = edges ? new three.LineSegments(geometry, material) : new three.Mesh(geometry, material)
    mesh.position.set(...box.min.map((n, i) => n + size[i]! / 2))
    group.add(mesh)
    release.push(() => {
      geometry.dispose()
      material.dispose()
    })
  }
  if (occluder) addBox(occluder, false)
  if (wire) addBox(wire, true)
  const surface = new three.PlaneGeometry(right - left, top - bottom)
  const vec = (v: Vec3) => new three.Vector3(...v)
  const shader = new three.ShaderMaterial({
    uniforms: {
      low: { value: vec(volume.min) },
      high: { value: vec(volume.max) },
      hideLow: { value: vec(occluder?.min ?? volume.min) },
      hideHigh: { value: vec(occluder?.max ?? volume.max) },
      ink: { value: new three.Color(volume.color) },
      density: { value: volume.density },
      hasOccluder: { value: occluder ? 1 : 0 }
    },
    vertexShader:
      'varying vec2 worldXY;void main(){worldXY=(modelMatrix*vec4(position,1.0)).xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
    fragmentShader: fragment,
    transparent: true,
    depthWrite: false,
    depthTest: false,
    toneMapped: false
  })
  const sheet = new three.Mesh(surface, shader)
  sheet.position.set(left + (right - left) / 2, bottom + (top - bottom) / 2, volume.max[2])
  sheet.renderOrder = 1
  group.add(sheet)
  release.push(() => {
    surface.dispose()
    shader.dispose()
  })
  return {
    object: group,
    dispose() {
      for (const f of release) f()
    }
  }
}
