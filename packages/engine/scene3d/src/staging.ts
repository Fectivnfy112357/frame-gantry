import { beamPose } from './geometry/alignment.ts'
import { railParts, stairParts } from './architecture/parts.ts'
import type { Vec3 } from './model-doc.ts'

/** 静态件一次入组。活动件由作者挂在独立节点，避免实例化后丢失变换。 */
export function placeStructureBox(T: any, unit: any, p: Vec3, size: Vec3, material: any) {
  const mesh = new T.Mesh(unit, material)
  mesh.position.set(...p)
  mesh.scale.set(...size)
  mesh.castShadow = mesh.receiveShadow = !material.transparent
  return mesh
}

export function createStaging(T: any, batch: (meshes: any[]) => any) {
  function structure() {
    const meshes: any[] = []
    const objects = new Set<string>()
    const unit = new T.BoxGeometry()
    function place(geometry: any, material: any, p: Vec3) {
      const mesh = new T.Mesh(geometry, material)
      mesh.position.set(...p)
      mesh.castShadow = mesh.receiveShadow = !material.transparent
      meshes.push(mesh)
      return mesh
    }
    function box(p: Vec3, size: Vec3, material: any) {
      const mesh = placeStructureBox(T, unit, p, size, material)
      meshes.push(mesh)
      return mesh
    }
    function beam(from: Vec3, to: Vec3, section: [number, number], material: any) {
      const pose = beamPose(T, from, to, section)
      const mesh = place(unit, material, [0, 0, 0])
      mesh.applyMatrix4(pose)
      return mesh
    }
    function rail(path: Vec3[], height: number, spacing: number, width: number, material: any, closed = false) {
      const { parts, top } = railParts(path, height, spacing, width, closed)
      for (const { from, to, section } of parts) beam(from, to, section, material)
      return top
    }
    function stairs(a: Vec3, b: Vec3, width: number, count: number, material: any) {
      for (const { position, size, yaw } of stairParts(a, b, width, count))
        box(position, size, material).rotation.y = yaw
    }
    return {
      place,
      box,
      beam,
      rail,
      stairs,
      claimObject(id: string) {
        if (objects.has(id)) return false
        objects.add(id)
        return true
      },
      build: () => batch(meshes)
    }
  }
  return { structure }
}
