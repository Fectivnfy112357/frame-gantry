import type { Appearance } from '../materials/appearance.ts'
import { cameraPlanes } from '../camera/depth.ts'

type Input = { pass: string; channel: 'color' | 'depth' | 'viewProjection' }
export type RayReflections = {
  staticMeshes: readonly any[]
  receivers: readonly { mesh: any; strength: number; normalScale?: number }[]
  maxTriangles: number
  maxDistance: number
}
type Source = {
  rayReflections?: RayReflections
  kind: 'scene'
  scene: any
  reads?: Record<string, Input>
  prepare?: (view: { camera: any; inputs: Readonly<Record<string, any>> }) => void
}
export type PathTrace = {
  kind: 'pathTrace'
  scene: any
  samples: number
  bounces: number
  maxBatchWork?: number
  seed: number
  maxTriangles: number
  textureSize: number
  maxTextures: number
  denoise?: boolean | { threshold: number; outlierRatio: number }
  lens?: { focusDistance: number; apertureMm: number; blades: number }
}
type Shadow = { kind: 'shadow'; scene: any; camera: any; material?: any }
type Composite = { kind: 'composite'; front: string; back: string; mode: 'over' | 'depth' }
export type Pass = { id: string; scale?: number } & (Source | Shadow | Composite | PathTrace)
export type GraphSpec = {
  width: number
  height: number
  maxBytes: number
  output: string
  filter?: Appearance
  highlights?: { threshold: number; shoulder: number; scatter: number; radius: number }
  passes: readonly Pass[]
}
export function invalid(reason: string): never {
  throw Error('E_RENDER_GRAPH: ' + reason)
}
const validName = (s: string) => typeof s === 'string' && s.trim().length > 0
const positive = (n: number) => Number.isSafeInteger(n) && n > 0
const scalar = (n: number) => Number.isFinite(n) && Number.isFinite(Math.fround(n)) && Math.fround(n) > 0

/** 只在挂载时编译依赖。拷贝连线，保留动态场景、材质和相机引用。 */
export function graphPlan(spec: GraphSpec) {
  if (
    !spec ||
    ![spec.width, spec.height, spec.maxBytes].every(positive) ||
    !Array.isArray(spec.passes) ||
    !validName(spec.output)
  )
    invalid('expected dimensions, byte budget, output and passes')
  const highlights = spec.highlights
  if (
    highlights !== undefined &&
    (!highlights ||
      ![highlights.threshold, highlights.shoulder, highlights.radius].every(
        (v) => Number.isFinite(v) && Number.isFinite(Math.fround(v)) && Math.fround(v) >= 2 ** -126
      ) ||
      highlights.radius > Math.max(spec.width, spec.height) ||
      !Number.isFinite(highlights.scatter) ||
      highlights.scatter < 0 ||
      highlights.scatter > 1)
  )
    invalid('invalid highlight response')
  const nodes = new Map<string, { pass: Pass; width: number; height: number; dependencies: Set<string> }>()
  let bytes = 0
  for (const source of spec.passes as readonly Pass[]) {
    if (!source || !validName(source.id) || nodes.has(source.id)) invalid('invalid or duplicate id')
    const scale = source.scale === undefined ? 1 : source.scale
    if (!Number.isFinite(scale) || scale <= 0 || scale > 1) invalid('invalid scale at ' + source.id)
    const width = Math.ceil(spec.width * scale),
      height = Math.ceil(spec.height * scale)
    bytes += width * height * 12
    if (!positive(bytes) || bytes > spec.maxBytes) invalid('image budget exceeded at ' + source.id)
    const dependencies = new Set<string>()
    const pass = { ...source }
    switch (pass.kind) {
      case 'pathTrace': {
        const { samples, bounces, seed, maxTriangles, textureSize, maxTextures, lens } = pass
        if (
          !pass.scene?.isScene ||
          ![samples, bounces, maxTriangles, textureSize, maxTextures].every(positive) ||
          !Number.isSafeInteger(seed) ||
          seed < 0 ||
          seed + samples > 0x7fffffff ||
          bounces > 0x7fffffff ||
          'reads' in pass ||
          'prepare' in pass
        )
          invalid('invalid path sampling at ' + pass.id)
        if (pass.maxBatchWork !== undefined && (!positive(pass.maxBatchWork) || pass.maxBatchWork < 2 * bounces))
          invalid('batch must fit a pixel including transmission at ' + pass.id)
        const filter = pass.denoise
        if (filter !== undefined && typeof filter !== 'boolean') {
          if (
            !filter ||
            !scalar(filter.threshold) ||
            !scalar(filter.outlierRatio) ||
            Math.fround(filter.outlierRatio) <= 1
          )
            invalid('invalid denoiser at ' + pass.id)
          pass.denoise = { ...filter }
        }
        if (lens !== undefined) {
          if (
            !lens ||
            ![lens.focusDistance, lens.apertureMm].every(scalar) ||
            !Number.isSafeInteger(lens.blades) ||
            lens.blades > 0x7fffffff ||
            (lens.blades !== 0 && lens.blades < 3)
          )
            invalid('invalid path lens at ' + pass.id)
          pass.lens = { ...lens }
        }
        // RGBA32F 积分、RGBA8 材质图集。几何、BVH 与驱动内部存储独立于图像预算。
        bytes += width * height * (filter ? 24 : 16) + textureSize ** 2 * maxTextures * 4
        if (!positive(bytes) || bytes > spec.maxBytes) invalid('image budget exceeded at ' + pass.id)
        break
      }
      case 'scene': {
        if (!pass.scene?.isScene || (pass.prepare !== undefined && typeof pass.prepare !== 'function'))
          invalid('invalid scene at ' + pass.id)
        if (pass.reads !== undefined && (!pass.reads || Array.isArray(pass.reads) || typeof pass.reads !== 'object'))
          invalid('invalid reads')
        const rays = pass.rayReflections
        if (rays !== undefined) {
          if (
            !rays ||
            !positive(rays.maxTriangles) ||
            !scalar(rays.maxDistance) ||
            !Array.isArray(rays.staticMeshes) ||
            !rays.staticMeshes.length ||
            !Array.isArray(rays.receivers) ||
            !rays.receivers.length ||
            rays.staticMeshes.some((m: any) => !m?.isMesh) ||
            rays.receivers.some(
              (r: any) =>
                !r?.mesh?.isMesh ||
                !scalar(r.strength) ||
                r.strength > 1 ||
                (r.normalScale !== undefined && r.normalScale !== 0 && !scalar(r.normalScale))
            ) ||
            new Set(rays.receivers.map((r: any) => r.mesh)).size !== rays.receivers.length
          )
            invalid('invalid ray reflections at ' + pass.id)
          pass.rayReflections = {
            ...rays,
            staticMeshes: [...rays.staticMeshes],
            receivers: rays.receivers.map((r: any) => ({ ...r }))
          }
        }
        const entries = Object.entries(pass.reads ?? {})
        if (entries.length && !pass.prepare) invalid('missing reader at ' + pass.id)
        pass.reads = Object.fromEntries(
          entries.map(([key, edge]) => {
            if (
              !validName(key) ||
              !edge ||
              !validName(edge.pass) ||
              !['color', 'depth', 'viewProjection'].includes(edge.channel)
            )
              invalid('invalid channel at ' + pass.id)
            dependencies.add(edge.pass)
            return [key, { ...edge }]
          })
        )
        break
      }
      case 'shadow':
        if (
          !pass.scene?.isScene ||
          (pass.material !== undefined &&
            (!pass.material?.isMaterial || !pass.material.depthWrite || !pass.material.depthTest))
        )
          invalid('invalid caster at ' + pass.id)
        cameraPlanes(pass.camera)
        break
      case 'composite':
        if (!['over', 'depth'].includes(pass.mode) || pass.front === pass.back) invalid('invalid blend at ' + pass.id)
        dependencies.add(pass.front)
        dependencies.add(pass.back)
        break
      default:
        invalid('unknown pass')
    }
    nodes.set(pass.id, { pass, width, height, dependencies })
  }
  if (!nodes.has(spec.output) || nodes.get(spec.output)!.pass.kind === 'shadow') invalid('missing main view output')
  const consumers = new Map<string, string[]>()
  for (const [id, node] of nodes) {
    for (const dependency of node.dependencies) {
      const producer = nodes.get(dependency)
      if (!producer) invalid('missing source ' + dependency)
      if (
        producer.pass.kind === 'shadow' &&
        (node.pass.kind === 'composite' ||
          (node.pass.kind === 'scene' &&
            Object.values(node.pass.reads!).some((input) => input.pass === dependency && input.channel === 'color')))
      )
        invalid('light view has no main color at ' + id)
      if (!consumers.has(dependency)) consumers.set(dependency, [])
      consumers.get(dependency)!.push(id)
    }
  }
  // 每个结点都必须对唯一输出有贡献，禁止隐藏的分支和读写反馈。
  for (const id of nodes.keys()) if (!consumers.has(id) && id !== spec.output) invalid('unused pass ' + id)
  const queue = [...nodes.keys()].filter((id) => !nodes.get(id)!.dependencies.size)
  for (const id of queue)
    for (const consumer of consumers.get(id) ?? []) {
      const next = nodes.get(consumer)!
      next.dependencies.delete(id)
      if (!next.dependencies.size) queue.push(consumer)
    }
  if (queue.length !== nodes.size) invalid('cyclic pass dependencies')
  return { bytes, order: queue.map((id) => nodes.get(id)!) }
}
