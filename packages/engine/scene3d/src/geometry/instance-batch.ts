import type { Vec3 } from '@framegantry/schema'

type Three = typeof import('three')
type Matrix = InstanceType<Three['Matrix4']>
type Geometry = InstanceType<Three['BufferGeometry']>
type Material = InstanceType<Three['Material']>
type LocalTrs = Readonly<{ position: Vec3; rotation: Vec3; scale: Vec3 }>

type DetailLevel = { id: string; maxError: number }
/** 给定世界米制误差上界，计算所有使用视图的最坏投影误差。证据不全与近裁剪相交均保留原表示。 */
export function selectDetail(
  T: any,
  input: {
    levels: readonly DetailLevel[]
    worldCenter: Vec3
    radius: number
    maxPixels: number
    exact?: boolean
    views: readonly { camera: any; width: number; height: number }[]
    allViewsKnown: boolean
  }
) {
  const { levels, worldCenter, radius, maxPixels, views } = input
  const full = levels[0]
  if (
    !full ||
    full.maxError !== 0 ||
    new Set(levels.map((l) => l.id)).size !== levels.length ||
    levels.some((l, i) => !l.id || !Number.isFinite(l.maxError) || (i && l.maxError < levels[i - 1]!.maxError)) ||
    ![...worldCenter, radius, maxPixels].every(Number.isFinite) ||
    radius < 0 ||
    maxPixels < 0
  )
    throw Error('E_DETAIL_INPUT')
  if (input.exact || !input.allViewsKnown || !views.length) return full.id
  let scale = 0
  for (const { camera, width, height } of views) {
    if (
      !camera?.isCamera ||
      !(width > 0 && height > 0) ||
      (!camera.isPerspectiveCamera && !camera.isOrthographicCamera)
    )
      return full.id
    const p = new T.Vector3(...worldCenter).applyMatrix4(camera.matrixWorldInverse)
    const e = camera.projectionMatrix.elements
    const pixels = Math.max(width * Math.abs(e[0]), height * Math.abs(e[5])) / 2
    const r = radius + levels.at(-1)!.maxError
    const depth = -p.z - r
    if (!(depth > camera.near)) return full.id
    // 透视导数还含离轴距离与深度的比值，单用焦距 / 球心深度会低估。
    const bound = camera.isOrthographicCamera
      ? pixels
      : (pixels / depth) * Math.hypot(1, (Math.hypot(p.x, p.y) + r) / depth)
    if (!Number.isFinite(bound) || bound <= 0) return full.id
    scale = Math.max(scale, bound)
  }
  return [...levels].reverse().find((l) => l.maxError * scale <= maxPixels)!.id
}

/** Adopt one ordered static matrix buffer. Keep source geometry and material shared, not cloned or disposed. */
export function buildInstanceBatch(
  T: Three,
  source: Readonly<{ geometry: Geometry; material: Material | Material[] }>,
  count: number,
  matrixAt: (index: number) => Matrix
) {
  const mesh = new T.InstancedMesh(source.geometry, source.material, count)
  for (let i = 0; i < count; i++) mesh.setMatrixAt(i, matrixAt(i))
  mesh.instanceMatrix.needsUpdate = true
  return mesh
}

/** Compose normalized, parent-local TRS; input documents still own unit and field validation. */
export function buildTrsInstanceBatch(
  T: Three,
  source: Parameters<typeof buildInstanceBatch>[1],
  count: number,
  placementAt: (index: number) => LocalTrs
) {
  const local = new T.Matrix4()
  const position = new T.Vector3()
  const euler = new T.Euler()
  const orientation = new T.Quaternion()
  const scale = new T.Vector3()
  return buildInstanceBatch(T, source, count, (index) => {
    const value = placementAt(index)
    position.set(...value.position)
    orientation.setFromEuler(euler.set(...value.rotation))
    scale.set(...value.scale)
    return local.compose(position, orientation, scale)
  })
}
