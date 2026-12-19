import type { SurfaceHit, Vec3 } from '@framegantry/schema'
import type { RigidFrame } from './rigid-attachment.ts'

export type LandingSurface = {
  hit: SurfaceHit
  checkLifetime?(): void
  /** Missing reader denotes adopted static terrain. */
  frameAt?: (seconds: number, side: 'left' | 'right') => RigidFrame
}

export type LandingRay = (origin: Vec3, maxDistance: number, seconds: number) => readonly LandingSurface[]

/** A latched triangle keeps the same physical source and admitted drawing range. Appearance-only edits do not matter. */
export function pinLandingGeometry(mesh: any, id: string, read: () => any, visible: () => boolean) {
  const geometry = mesh.geometry
  const position = geometry.attributes.position
  const normal = geometry.attributes.normal
  const index = geometry.index
  const revision = (attribute: any) => attribute?.version ?? attribute?.data?.version
  const versions = [revision(position), revision(normal), revision(index)]
  const draw = { ...geometry.drawRange }
  const groups = JSON.stringify(geometry.groups)
  const material = mesh.material
  let retired = false
  geometry.addEventListener('dispose', () => {
    retired = true
  })
  return () => {
    const current = read()
    if (
      retired ||
      !visible() ||
      !current.visible ||
      current.material !== material ||
      !current.material?.visible ||
      current.geometry !== geometry ||
      geometry.attributes.position !== position ||
      geometry.attributes.normal !== normal ||
      geometry.index !== index ||
      revision(position) !== versions[0] ||
      revision(normal) !== versions[1] ||
      revision(index) !== versions[2] ||
      geometry.drawRange.start !== draw.start ||
      geometry.drawRange.count !== draw.count ||
      JSON.stringify(geometry.groups) !== groups
    )
      throw Error('E_PIECE_SUPPORT: adopted landing surface changed: ' + id)
  }
}
