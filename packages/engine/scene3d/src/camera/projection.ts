import type { ScreenProjection, Vec3 } from '@framegantry/schema'
type Identity = Pick<ScreenProjection, 'objectId' | 'resultName' | 'viewId' | 'seconds'>

/** 接收已提交的视图矩阵，不更新相机，也不把视锥裁剪误判为遮挡。 */
export function projectScreenPoint(
  THREE: any,
  camera: any,
  worldPoint: Vec3,
  viewport: { width: number; height: number },
  identity: Identity
): ScreenProjection {
  if (
    !camera?.matrixWorldInverse ||
    !camera?.projectionMatrix ||
    !(camera.isPerspectiveCamera || camera.isOrthographicCamera) ||
    !Number.isFinite(camera.near) ||
    !Number.isFinite(camera.far) ||
    camera.near < 0 ||
    camera.far <= camera.near ||
    !Array.isArray(worldPoint) ||
    worldPoint.length !== 3 ||
    !worldPoint.every(Number.isFinite) ||
    !Number.isFinite(viewport.width) ||
    !Number.isFinite(viewport.height) ||
    viewport.width <= 0 ||
    viewport.height <= 0 ||
    !identity.objectId ||
    !identity.resultName ||
    !identity.viewId ||
    !Number.isFinite(identity.seconds)
  )
    throw new Error('E_SCREEN_PROJECTION_INPUT')
  if (
    !camera.matrixWorldInverse.elements.every(Number.isFinite) ||
    !camera.projectionMatrix.elements.every(Number.isFinite)
  )
    throw new Error('E_SCREEN_PROJECTION_MATRIX')
  const viewMatrix = camera.matrixWorldInverse
  const viewElements = viewMatrix.elements
  // 视图仿射行可有非零齐次尺度；向量变换按 w 归一。零或随点变化的 w 不是此处的视图。
  if (
    viewMatrix.determinant() === 0 ||
    camera.projectionMatrix.determinant() === 0 ||
    viewElements[3] !== 0 ||
    viewElements[7] !== 0 ||
    viewElements[11] !== 0 ||
    viewElements[15] === 0
  )
    throw new Error('E_SCREEN_PROJECTION_MATRIX: invalid view')
  if (camera.coordinateSystem !== THREE.WebGLCoordinateSystem || camera.reversedDepth)
    throw new Error('E_SCREEN_PROJECTION_MATRIX: unsupported clip convention')
  const local = new THREE.Vector3(...worldPoint).applyMatrix4(camera.matrixWorldInverse)
  const depth = -local.z
  const direction = (x: number, y: number): [number, number] | null => {
    const length = Math.hypot(x, y)
    if (!length) return null
    return [x === 0 ? 0 : x / length, y === 0 ? 0 : y / length]
  }
  let point: [number, number] | null = null
  let edgeDirection: [number, number] | null = null
  let clip: ScreenProjection['clip']
  // 仅正交零近裁面允许机位平面进入投影，仍由提交的矩阵检查裁剪。
  if (depth < 0 || (depth === 0 && !(camera.isOrthographicCamera && camera.near === 0))) {
    clip = 'behind'
    const matrix = camera.projectionMatrix.elements
    edgeDirection = direction(
      (local.x * matrix[0] + local.y * matrix[4]) * viewport.width,
      -(local.x * matrix[1] + local.y * matrix[5]) * viewport.height
    )
  } else {
    const projected = new THREE.Vector3(...worldPoint).project(camera)
    if (![projected.x, projected.y, projected.z].every(Number.isFinite)) throw new Error('E_SCREEN_PROJECTION_MATRIX')
    // 裁剪取最终投影矩阵，而不是可能未同步的 near/far 声明。
    if (projected.z < -1) clip = 'near'
    else if (projected.z > 1) clip = 'far'
    else {
      point = [((projected.x + 1) * viewport.width) / 2, ((1 - projected.y) * viewport.height) / 2]
      if (!point.every(Number.isFinite)) throw new Error('E_SCREEN_PROJECTION_MATRIX')
      clip = projected.x < -1 || projected.x > 1 || projected.y < -1 || projected.y > 1 ? 'lateral' : 'inside'
      if (clip === 'lateral') edgeDirection = direction(point[0] - viewport.width / 2, point[1] - viewport.height / 2)
    }
  }
  return {
    ...identity,
    point,
    edgeDirection,
    viewport: { ...viewport },
    depth,
    clip,
    visibility: { kind: 'unknown', reason: clip === 'inside' ? 'no-occluder-set' : 'frustum-only' }
  }
}
