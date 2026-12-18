const viewNumbers = (camera: any): number[] => [
  ...camera.position.toArray(),
  ...camera.quaternion.toArray(),
  ...camera.up.toArray(),
  ...camera.scale.toArray(),
  camera.fov,
  camera.aspect,
  camera.near,
  camera.far,
  camera.zoom,
  camera.filmGauge,
  camera.filmOffset,
  ...camera.matrixWorld.elements,
  ...camera.matrixWorldInverse.elements,
  ...camera.projectionMatrix.elements,
  ...camera.projectionMatrixInverse.elements
]

/** A repeated seek is a new publication, not a repeated write to the prior one. */
export function adoptedView(camera: any, owner: string) {
  let seal: number[] | undefined
  return {
    publish() {
      seal = viewNumbers(camera)
      if (!seal.every(Number.isFinite)) throw new Error('E_DOMAIN_CAMERA_COMMIT: invalid view at ' + owner)
    },
    read() {
      if (seal && viewNumbers(camera).some((value, i) => value !== seal![i]))
        throw new Error('E_DOMAIN_CAMERA_LATE_WRITE: adopted view changed at ' + owner)
      return camera
    }
  }
}
