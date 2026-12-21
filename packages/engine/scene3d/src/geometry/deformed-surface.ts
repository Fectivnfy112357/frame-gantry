import type { SurfaceHit, Vec3 } from '@framegantry/schema'
import { mountedQueries, validateMaterials } from './recorded-ray.ts'
import { sourceTriangle } from './intersections.ts'
import { validateTopology } from './mounted-surface.ts'

type Target = { surfaceId: string; mesh: any; placements?: readonly string[] }
type Scope = Parameters<typeof mountedQueries>[1]
const owner = Symbol('deformed surface owner')
type Anchor = { [owner]: object; surfaceId: string; faceId: number; barycentric: Vec3; topology: number }
const refuse = (reason: string): never => {
  throw Error('E_SURFACE_DEFORM: ' + reason)
}

// 变形顶点按当前 Three 的求值顺序计算。屏幕法线使用单独的 morph/蒙皮方向，求交仍用实际三角法线。
function bake(T: any, mesh: any) {
  const g = mesh.geometry
  const { position, normal, skinIndex, skinWeight } = g.attributes
  if (
    !position ||
    !normal ||
    normal.count !== position.count ||
    position.itemSize !== 3 ||
    normal.itemSize !== 3 ||
    mesh.isBatchedMesh ||
    mesh.morphTexture
  )
    refuse('unsupported draw geometry')
  const dst = new T.BufferGeometry()
  const p = new T.Vector3(),
    n = new T.Vector3(),
    delta = new T.Vector3(),
    v4 = new T.Vector4()
  const xyz = new Float32Array(3 * position.count),
    normals = new Float32Array(xyz.length)
  const weights = mesh.morphTargetInfluences ?? []
  if (!weights.every(Number.isFinite)) refuse('invalid influence')
  if (mesh.isSkinnedMesh) {
    mesh.updateMatrixWorld(true)
    for (const bone of mesh.skeleton.bones) bone.updateWorldMatrix(true, false)
    if (
      skinIndex?.itemSize !== 4 ||
      skinWeight?.itemSize !== 4 ||
      skinIndex.count !== position.count ||
      skinWeight.count !== position.count
    )
      refuse('incomplete skin')
  }
  for (let i = 0; i < position.count; i++) {
    if (mesh.isSkinnedMesh) {
      let total = 0
      for (let j = 0; j < 4; j++) {
        const index = skinIndex.getComponent(i, j),
          w = skinWeight.getComponent(i, j)
        if (!Number.isSafeInteger(index) || !mesh.skeleton.bones[index] || !Number.isFinite(w) || w < 0)
          refuse('invalid skin index or weight')
        total += w
      }
      if (Math.abs(total - 1) > 1e-6) refuse('non-unit skin')
    }
    mesh.getVertexPosition(i, p).toArray(xyz, 3 * i)
    n.fromBufferAttribute(normal, i)
    for (const [j, morph] of (g.morphAttributes.normal ?? []).entries()) {
      delta.fromBufferAttribute(morph, i)
      if (!g.morphTargetsRelative) delta.sub(v4.fromBufferAttribute(normal, i))
      n.addScaledVector(delta, weights[j])
    }
    if (mesh.isSkinnedMesh) {
      mesh.applyBoneTransform(i, v4.set(n.x, n.y, n.z, 0))
      n.set(v4.x, v4.y, v4.z)
    }
    n.normalize().toArray(normals, 3 * i)
  }
  dst.setAttribute('position', new T.BufferAttribute(xyz, 3))
  dst.setAttribute('normal', new T.BufferAttribute(normals, 3))
  if (g.index) dst.setIndex(g.index.clone())
  for (const group of g.groups) dst.addGroup(group.start, group.count, group.materialIndex)
  dst.setDrawRange(g.drawRange.start, g.drawRange.count)
  dst.computeBoundingBox()
  dst.computeBoundingSphere()
  return dst
}

const equal = (a: ArrayLike<number>, b: ArrayLike<number>) => {
  if (a.length !== b.length) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false
  return true
}

export function mountedDeformation(T: any, scope: Scope) {
  return (targets: readonly Target[], options: { units: 'm'; record: string; archive?: boolean }) => {
    const scene = scope.readScene?.()
    if (!scene || !scope.recordRay || !scope.retainResource || !targets.length || !options)
      return refuse('missing mount')
    const tracked = new Map<object, number>()
    const generation = Object.freeze({})
    const retired: (() => void)[] = []
    let live = true,
      revision = 0
    let clear = () => {}
    const lease = new T.EventDispatcher()
    const dispose = () => {
      if (!live) return
      live = false
      clear()
      for (const off of retired.splice(0)) off()
      lease.dispatchEvent({ type: 'dispose' })
    }
    const watch = (node: any, event: string) => {
      node.addEventListener(event, dispose)
      retired.push(() => node.removeEventListener(event, dispose))
    }
    const sources = targets.map(({ surfaceId, mesh, placements }) => {
      if (
        !surfaceId?.trim() ||
        !(mesh instanceof T.Mesh) ||
        !(mesh.geometry instanceof T.BufferGeometry) ||
        tracked.has(mesh)
      )
        return refuse('invalid mesh or duplicate owner')
      tracked.set(mesh, 0)
      const chain: any[] = []
      for (let n = mesh; n !== scene; n = n.parent) {
        if (!n) return refuse('foreign mesh')
        chain.push(n)
      }
      const geometry = mesh.geometry
      let topology = 0,
        priorRanges = '',
        priorIndex: Uint32Array | null = null,
        priorCount = 0
      const uploads = new WeakMap<object, { version: number; data: ArrayLike<number> }>()
      return {
        chain,
        geometry,
        build() {
          mesh.updateWorldMatrix(true, false)
          if (geometry !== mesh.geometry || chain.some((n, i) => !n.visible || n.parent !== (chain[i + 1] ?? scene)))
            return refuse('stale lineage')
          validateMaterials(T, Array.isArray(mesh.material) ? mesh.material : [mesh.material])
          if (
            mesh.isInstancedMesh
              ? !placements ||
                !mesh.count ||
                placements.length !== mesh.count ||
                new Set(placements).size !== mesh.count ||
                placements.some((p) => !p.trim())
              : !!placements
          )
            return refuse('expected one stable placement id per instance')
          for (const attr of [geometry.index, ...Object.values(geometry.attributes), mesh.instanceMatrix]) {
            if (!attr) continue
            const version = attr.version ?? attr.data?.version
            const old = uploads.get(attr)
            if (old?.version === version && old && !equal(attr.array, old.data)) refuse('unpublished buffer update')
            uploads.set(attr, { version, data: attr.array.slice() })
          }
          const g = bake(T, mesh)
          const ranges = validateTopology(T, { geometry: g, material: mesh.material })
          const key = JSON.stringify([g.groups, ranges])
          const index = g.index?.array
          if (
            key !== priorRanges ||
            priorCount !== g.attributes.position.count ||
            !!index !== !!priorIndex ||
            (index && !equal(index, priorIndex!))
          )
            topology++
          priorRanges = key
          priorCount = g.attributes.position.count
          priorIndex = index ? Uint32Array.from(index) : null
          return (placements ?? [null]).map((placement, slot) => {
            const frozen = new T.Mesh(g, mesh.material)
            frozen.matrixAutoUpdate = false
            frozen.matrix.copy(mesh.matrixWorld)
            if (placement !== null) {
              const matrix = new T.Matrix4()
              mesh.getMatrixAt(slot, matrix)
              frozen.matrix.multiply(matrix)
            }
            if (!frozen.matrix.determinant()) refuse('singular surface')
            frozen.matrixWorldNeedsUpdate = true
            return {
              surfaceId: placement === null ? surfaceId : surfaceId + '/' + encodeURIComponent(placement),
              mesh: frozen,
              instanceId: placement === null ? null : slot,
              placement,
              topology,
              ranges
            }
          })
        }
      }
    })
    scope.retainResource(Object.assign(lease, { dispose }))
    for (const { chain, geometry } of sources) {
      for (const node of chain) watch(node, 'removed')
      watch(geometry, 'dispose')
    }
    return {
      at(sample: { sourceSeconds: number }) {
        if (!live || scene !== scope.readScene?.() || !Number.isFinite(sample.sourceSeconds))
          return refuse('stale sample')
        clear()
        const stamp = ++revision
        const root = new T.Scene()
        const rows = sources.flatMap((s) => s.build())
        const byId = new Map(rows.map((r) => [r.surfaceId, r]))
        for (const row of rows) root.add(row.mesh)
        const current = () => {
          if (!live || revision !== stamp || scene !== scope.readScene?.()) refuse('expired snapshot')
        }
        // 命中后作者仍可能改写骨姿或矩阵。提交前对实际几何再检查一次，拒绝把旧姿态签给新画面。
        const verify = () => {
          current()
          const fresh = sources.flatMap((s) => s.build())
          try {
            if (
              fresh.length !== rows.length ||
              fresh.some(({ mesh, surfaceId, topology }, i) => {
                const previous = rows[i]!
                const attrs = mesh.geometry.attributes,
                  old = previous.mesh.geometry.attributes
                return (
                  surfaceId !== previous.surfaceId ||
                  previous.topology !== topology ||
                  !previous.mesh.matrix.equals(mesh.matrix) ||
                  !equal(attrs.position.array, old.position.array) ||
                  !equal(attrs.normal.array, old.normal.array)
                )
              })
            )
              refuse('pose changed after sampling')
          } finally {
            for (const g of new Set(fresh.map((r) => r.mesh.geometry))) g.dispose()
          }
        }
        const queue: { dispose(): void }[] = []
        clear = () => {
          for (const q of queue.splice(0)) q.dispose()
          for (const g of new Set(rows.map((r) => r.mesh.geometry))) g.dispose()
        }
        const query = mountedQueries(T, {
          readScene: () => root,
          retainResource: (r) => queue.push(r),
          recordRay: (r) => {
            const targets = r.targets.map((t) => ({ ...t, revision: stamp }))
            const surfaces = r.surfaces?.map((s) => ({
              ...s,
              revision: stamp,
              mode: 'deformed' as const,
              instanceId: byId.get(s.surfaceId)!.instanceId
            }))
            scope.recordRay!({ ...r, targets, ...(surfaces ? { surfaces } : {}) }, sample, verify)
          }
        })(rows, options)
        const triangle = (surfaceId: string, faceId: number) => {
          current()
          const row = byId.get(surfaceId)
          if (
            !row ||
            !Number.isSafeInteger(faceId) ||
            !row.ranges.some((r) => r.start <= faceId * 3 && faceId * 3 < r.start + r.count)
          )
            return refuse('missing face')
          const tri = sourceTriangle(T, row.mesh.geometry, faceId)
          for (const p of [tri.a, tri.b, tri.c]) p.applyMatrix4(row.mesh.matrixWorld)
          return { row, tri }
        }
        const detail = (hit: SurfaceHit) => {
          const { row, tri } = triangle(hit.surfaceId, hit.faceId)
          const barycentric = tri.getBarycoord(new T.Vector3(...hit.worldPoint), new T.Vector3())
          return {
            ...hit,
            [owner]: generation,
            barycentric: barycentric.toArray() as Vec3,
            placement: row.placement,
            topology: row.topology,
            revision: stamp
          }
        }
        return {
          ray(...args: Parameters<typeof query.ray>) {
            current()
            return query.ray(...args).map(detail)
          },
          support(...args: Parameters<typeof query.support>) {
            current()
            const hit = query.support(...args)
            return hit && detail(hit)
          },
          nearest(...args: Parameters<typeof query.nearest>) {
            current()
            const hit = query.nearest(...args)
            return hit && detail(hit)
          },
          attach(anchor: Anchor) {
            const { row, tri } = triangle(anchor.surfaceId, anchor.faceId)
            const [a, b, c] = anchor.barycentric
            if (
              anchor[owner] !== generation ||
              anchor.topology !== row.topology ||
              ![a, b, c].every((n) => Number.isFinite(n) && n >= -1e-10 && n <= 1 + 1e-10) ||
              Math.abs(a + b + c - 1) > 1e-10
            )
              refuse('stale anchor')
            return {
              worldNormal: tri.getNormal(new T.Vector3()).toArray() as Vec3,
              worldPoint: tri.a.multiplyScalar(a).addScaledVector(tri.b, b).addScaledVector(tri.c, c).toArray() as Vec3
            }
          },
          triangles() {
            return rows.flatMap(({ surfaceId, ranges, topology }) =>
              ranges.flatMap((r) =>
                Array.from({ length: r.count / 3 }, (_, i) => {
                  const faceId = r.start / 3 + i
                  const { tri } = triangle(surfaceId, faceId)
                  return { [owner]: generation, surfaceId, faceId, topology, area: tri.getArea() }
                })
              )
            )
          }
        }
      }
    }
  }
}
