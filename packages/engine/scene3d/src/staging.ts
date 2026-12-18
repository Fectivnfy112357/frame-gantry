import { beamPose, routeSamples } from './motion.ts'
import type { Vec3 } from './model-doc.ts'

/** 静态件一次入组。活动件由作者挂在独立节点，避免实例化后丢失变换。 */
export function createStaging(T: any, batch: (meshes: any[]) => any) {
  function structure() {
    const meshes: any[] = []
    const unit = new T.BoxGeometry()
    function place(geometry: any, material: any, p: Vec3) {
      const mesh = new T.Mesh(geometry, material)
      mesh.position.set(...p)
      mesh.castShadow = mesh.receiveShadow = !material.transparent
      meshes.push(mesh)
      return mesh
    }
    function box(p: Vec3, size: Vec3, material: any) {
      const mesh = place(unit, material, p)
      mesh.scale.set(...size)
      return mesh
    }
    function beam(from: Vec3, to: Vec3, section: [number, number], material: any) {
      const pose = beamPose(T, from, to, section)
      const mesh = place(unit, material, [0, 0, 0])
      mesh.applyMatrix4(pose)
      return mesh
    }
    function rail(path: Vec3[], height: number, spacing: number, width: number, material: any, closed = false) {
      if (!(height > 0 && Number.isFinite(height))) throw new Error('E_RAIL_HEIGHT')
      const points = routeSamples(path, spacing, closed)
      const raised = ([x, y, z]: Vec3): Vec3 => [x, y + height, z]
      for (const p of points) beam(p, raised(p), [width, width], material)
      // 保留原路线折点，不能用立柱间的弦替代转角。
      const route = closed ? [...path, path[0]!] : path
      for (let i = 1; i < route.length; i++) {
        const a = route[i - 1]!,
          b = route[i]!
        if (a.some((v, k) => v !== b[k])) beam(raised(a), raised(b), [width, width], material)
      }
    }
    function stairs(a: Vec3, b: Vec3, width: number, count: number, material: any) {
      const dx = b[0] - a[0],
        dz = b[2] - a[2],
        run = Math.hypot(dx, dz),
        rise = (b[1] - a[1]) / count
      if (
        !Number.isSafeInteger(count) ||
        count < 1 ||
        !Number.isFinite(run + rise + width) ||
        !run ||
        !rise ||
        width <= 0
      )
        throw new Error('E_STAIRS')
      for (let i = 0; i < count; i++) {
        const t = (i + 0.5) / count
        box(
          [a[0] + dx * t, a[1] + rise * (i + 0.5), a[2] + dz * t],
          [width, Math.abs(rise), run / count],
          material
        ).rotation.y = Math.atan2(dx, dz)
      }
    }
    return { place, box, beam, rail, stairs, build: () => batch(meshes) }
  }
  return { structure }
}
