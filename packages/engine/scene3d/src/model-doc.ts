import { geometryDigest } from './digest.ts'
import type { DigestableObject } from './digest.ts'
// 形状的唯一声明在 schema（`schema/src/docs/model-doc.ts`）：这里只 import type，
// 编译期即被擦除，因此页面 vendor 里不会出现 @framegantry/schema 的运行期代码（那会带进 zod）。
import type { DocVariantSet, MaterialSpec, ModelDoc, ModelNode, Transform, Vec2, Vec3 } from '@framegantry/schema'
export type { DocVariantSet, MaterialSpec, ModelDoc, ModelNode, Transform, Vec2, Vec3 }

/**
 * 引擎原生建模：模型描述文档（ModelDoc，）。
 *
 * 形态：{ units, materials{}, nodes[] }，节点是参数化几何 / 层级 / 实例 / 布尔运算。
 * 三条硬边界：
 *  - 材质只写材质名；材质表的值只能是 token 名或数值，不得写十六进制/RGB（换主题要跟着变）；
 *  - 构造是纯函数：无墙钟、无随机、不依赖帧号；同一文档两次构造的几何摘要必须相等；
 *  - 布尔失败不抛给调用者：回退成组合体并在结果里标记降级（建模描述是内容，不是代码）。
 *
 * 本包不 import three：THREE 由 vendor 单包提供为全局对象，运行时注入（第 4 条）。
 * 三维线网/体积/遮挡的引擎侧附件由 compiler 的盒体适配器绘制；介质与遮挡只认显式世界盒。
 * 真实模型、贴图与环境附件受 U-A 阻塞，不属于本能力承诺；不得用泛光代称体积。
 *
 * 模型文档包括 `tool` / `params` / `variants` 三个字段。
 *  - `tool` + `params`：工具名由 authoring 从 `MEMBER_NAMES` 派生并经宿主注入；scene3d 在
 *    validate/build 期拒绝名单外名称。`params` 仍是纯数据并原样透出，模型校验不执行工具求解。
 *  - `variants`：单 doc ≤ 3 组；选择结果（`select ?? options[0]`）进 `BuiltModel.variants`，
 *    由调用方交给 fingerprint 的 V 集合。**几何摘要只看几何**，变体不进 digest——
 *    换变体是换组合，不是换构造。
 *  - 布尔失败照旧走 `degraded[]`，与变体无关。
 */

/**
 * 单 doc 变体集上限。与 `schema` 的 `VARIANT_MAX_SETS` 是同一条限，
 * 但**不能运行期 import**（会把 zod 打进页面 vendor），因此两处各写一个常量、
 * 由 `tests/unit/scene3d/model-doc.test.ts` 的 UT-MODEL-11 钉住相等。
 */
export const MAX_MODEL_VARIANTS = 3

export interface DegradedBoolean {
  node: string
  reason: string
}

export interface BuiltModel {
  root: any
  /** 两次构造应相等的几何摘要 */
  digest: string
  degraded: DegradedBoolean[]
  /** 文档声明的求解工具名（缺省 = 直接写节点树，不经工具） */
  tool?: string
  /** 工具参数面（原样透出，供组件与报告读） */
  params?: Record<string, unknown>
  /** 变体选择结果（键为变体集名）；进 fingerprint 的 V 集合 */
  variants: Record<string, string>
  /** 节点 id → 对象（组件按名字找部件：换材质、挂相机、做动画） */
  nodeIndex: Record<string, unknown>
  materials: Record<string, unknown>
}

/** 结构错误：描述是内容，结构不成立时明确拒绝并给出指针，不做尽力解析。 */
export class ModelDocError extends Error {
  code: string
  pointer: string
  constructor(code: string, pointer: string, message: string) {
    super(code + ' at ' + (pointer || '/') + ': ' + message)
    this.code = code
    this.pointer = pointer
  }
}

const UNITS_SCALE: Record<string, number> = { m: 1, cm: 0.01, mm: 0.001 }

/** 每种节点允许的参数（封闭表：未知键拒绝，避免「写了却没生效」的静默失败）。 */
const NODE_PARAMS: Record<string, string[]> = {
  box: ['size', 'radius', 'segments'],
  sphere: ['radius', 'widthSegments', 'heightSegments'],
  cylinder: ['radiusTop', 'radiusBottom', 'height', 'radialSegments', 'openEnded'],
  cone: ['radius', 'height', 'radialSegments'],
  torus: ['radius', 'tube', 'radialSegments', 'tubularSegments'],
  plane: ['width', 'height', 'widthSegments', 'heightSegments'],
  capsule: ['radius', 'length', 'capSegments', 'radialSegments'],
  lathe: ['points', 'segments'],
  tube: ['points', 'radius', 'tubularSegments', 'radialSegments', 'closed'],
  extrude: ['shape', 'depth', 'bevelEnabled', 'bevelSize', 'bevelThickness', 'steps'],
  group: [],
  instance: ['source', 'count', 'transforms'],
  csg: ['operation', 'operands']
}
const COMMON_KEYS = ['id', 'type', 'material', 'transform', 'children']
const TOKEN = /^[A-Za-z][A-Za-z0-9]*(\.[A-Za-z0-9]+)+$/
const ID = /^[A-Za-z_][A-Za-z0-9_-]*$/
/** 求解工具名：`<命名空间>.<成员>`（与 authoring 的成员名同形；名单本身在 authoring） */
const TOOL = /^[a-z]+\.[a-z][a-z0-9-]*$/

function fail(code: string, pointer: string, message: string): never {
  throw new ModelDocError(code, pointer, message)
}

function isObject(v: unknown): v is Record<string, unknown> {
  return typeof v === 'object' && v !== null && !Array.isArray(v)
}

function num(v: unknown, where: string, extra: { positive?: boolean; min?: number } = {}): number {
  if (typeof v !== 'number' || !Number.isFinite(v)) fail('E_MODEL_NUMBER', where, 'expected a finite number')
  if (extra.positive === true && v <= 0) fail('E_MODEL_NUMBER', where, 'expected a positive number, got ' + v)
  if (extra.min !== undefined && v < extra.min) fail('E_MODEL_NUMBER', where, 'expected >= ' + extra.min + ', got ' + v)
  return v
}

function int(v: unknown, where: string, min = 1): number {
  const n = num(v, where)
  if (!Number.isInteger(n) || n < min) fail('E_MODEL_NUMBER', where, 'expected an integer >= ' + min + ', got ' + n)
  return n
}

function vec(v: unknown, len: 2 | 3, where: string): number[] {
  if (!Array.isArray(v) || v.length !== len) fail('E_MODEL_VECTOR', where, 'expected ' + len + ' numbers')
  return v.map((x, i) => num(x, where + '[' + i + ']'))
}

function rgbLike(s: string): boolean {
  return /^#/.test(s) || /^0x/i.test(s) || /^(rgb|hsl)a?\(/i.test(s)
}

export interface NormalizedNode extends ModelNode {
  type: string
}

export interface NormalizedDoc {
  units: 'm' | 'cm' | 'mm'
  unitScale: number
  materials: Record<string, MaterialSpec>
  nodes: NormalizedNode[]
  byId: Map<string, NormalizedNode>
  tool?: string
  params?: Record<string, unknown>
  /** 变体集声明（已校验 ≤ MAX_MODEL_VARIANTS 组、select ∈ options） */
  variants?: Record<string, DocVariantSet>
}

/** 变体选择结果的稳定形式：键排序，值取 `select ?? options[0]`。 */
export function modelVariantSelection(doc: NormalizedDoc): Record<string, string> {
  const out: Record<string, string> = {}
  for (const name of Object.keys(doc.variants ?? {}).sort()) {
    const set = (doc.variants ?? {})[name]
    if (!set) continue
    const picked = set.select ?? set.options[0]
    if (typeof picked === 'string' && picked.length > 0) out[name] = picked
  }
  return out
}

/** 结构校验：未知字段拒绝、数值范围、材质只允许 token/数值、引用完整性。 */
export function validateModelDoc(raw: unknown, toolNames: ReadonlySet<string> = new Set()): NormalizedDoc {
  if (!isObject(raw)) fail('E_MODEL_SHAPE', '', 'model doc must be an object')
  for (const k of Object.keys(raw)) {
    if (!['units', 'materials', 'nodes', 'tool', 'params', 'variants'].includes(k))
      fail('E_MODEL_UNKNOWN_FIELD', '/' + k, 'unknown field')
  }
  const units = (raw.units ?? 'm') as 'm' | 'cm' | 'mm'
  if (!(units in UNITS_SCALE)) fail('E_MODEL_UNITS', '/units', 'units must be one of m|cm|mm')
  const unitScale = UNITS_SCALE[units] as number

  const materials: Record<string, MaterialSpec> = {}
  if (raw.materials !== undefined) {
    if (!isObject(raw.materials)) fail('E_MODEL_MATERIALS', '/materials', 'materials must be an object')
    for (const [name, spec] of Object.entries(raw.materials)) {
      const where = '/materials/' + name
      if (!ID.test(name)) fail('E_MODEL_MATERIALS', where, 'material name must match ' + ID.source)
      if (!isObject(spec)) fail('E_MODEL_MATERIALS', where, 'material must be an object')
      for (const k of Object.keys(spec)) {
        if (!['base', 'roughness', 'metalness', 'emissive', 'opacity', 'transmission'].includes(k))
          fail('E_MODEL_MATERIALS', where + '/' + k, 'unknown material field')
      }
      const base = spec.base
      if (typeof base !== 'string' || base.length === 0)
        fail('E_MODEL_MATERIALS', where + '/base', 'base must be a semantic token name')
      if (rgbLike(base))
        fail('E_MODEL_MATERIAL_LITERAL', where + '/base', 'literal colour ' + base + ' is forbidden; use a token')
      if (!TOKEN.test(base)) fail('E_MODEL_MATERIALS', where + '/base', 'base must be a token like color.surface')
      const out: MaterialSpec = { base }
      for (const k of ['roughness', 'metalness'] as const) {
        const v = spec[k]
        if (v === undefined) continue
        if (typeof v === 'number') out[k] = num(v, where + '/' + k)
        else if (typeof v === 'string') {
          if (rgbLike(v)) fail('E_MODEL_MATERIAL_LITERAL', where + '/' + k, 'literal colour ' + v + ' is forbidden')
          if (!TOKEN.test(v)) fail('E_MODEL_MATERIALS', where + '/' + k, 'expected a number or a token name')
          out[k] = v
        } else fail('E_MODEL_MATERIALS', where + '/' + k, 'expected a number or a token name')
      }
      const emissive = spec.emissive
      if (emissive !== undefined) {
        if (typeof emissive !== 'string') fail('E_MODEL_MATERIALS', where + '/emissive', 'expected a token name')
        if (rgbLike(emissive)) fail('E_MODEL_MATERIAL_LITERAL', where + '/emissive', 'literal colour is forbidden')
        if (!TOKEN.test(emissive)) fail('E_MODEL_MATERIALS', where + '/emissive', 'expected a token name')
        out.emissive = emissive
      }
      for (const k of ['opacity', 'transmission'] as const) {
        const v = spec[k]
        if (v === undefined) continue
        out[k] = num(v, where + '/' + k, { min: 0 })
      }
      materials[name] = out
    }
  }

  // tool + params：成对出现。只写 tool 不写 params = 作者以为参数有缺省；只写 params 不写 tool =
  // 一份没人消费的参数表。两种都明确拒绝（描述是内容，缺一半就会被读成「引擎没实现」）。
  const tool = raw.tool
  const params = raw.params
  if (tool !== undefined || params !== undefined) {
    if (typeof tool !== 'string' || !TOOL.test(tool))
      fail('E_MODEL_TOOL', '/tool', 'tool must be "<namespace>.<member>" such as geo.module, got ' + String(tool))
    if (!toolNames.has(tool)) fail('E_MODEL_TOOL_UNKNOWN', '/tool', 'unknown authoring tool ' + tool)
    if (!isObject(params)) fail('E_MODEL_TOOL_PARAMS', '/params', 'tool needs a params object (pure JSON data)')
  }
  if (tool === undefined && params !== undefined)
    fail('E_MODEL_TOOL', '/tool', 'params without tool: declare which solver produces the nodes')

  const variants: Record<string, DocVariantSet> = {}
  if (raw.variants !== undefined) {
    if (!isObject(raw.variants)) fail('E_MODEL_VARIANTS', '/variants', 'variants must be an object of variant sets')
    const names = Object.keys(raw.variants)
    if (names.length > MAX_MODEL_VARIANTS)
      fail(
        'E_MODEL_VARIANTS',
        '/variants',
        'at most ' + MAX_MODEL_VARIANTS + ' variant sets per document, got ' + names.length
      )
    for (const name of names) {
      const where = '/variants/' + name
      if (!ID.test(name)) fail('E_MODEL_VARIANTS', where, 'variant set name must match ' + ID.source)
      const set = (raw.variants as Record<string, unknown>)[name]
      if (!isObject(set)) fail('E_MODEL_VARIANTS', where, 'variant set must be an object { options, select? }')
      const options = set.options
      if (!Array.isArray(options) || options.length === 0)
        fail('E_MODEL_VARIANTS', where + '/options', 'options must be a non-empty array of strings')
      const seen = new Set<string>()
      for (const [i, opt] of options.entries()) {
        if (typeof opt !== 'string' || opt.length === 0)
          fail('E_MODEL_VARIANTS', where + '/options/' + i, 'option must be a non-empty string')
        if (seen.has(opt)) fail('E_MODEL_VARIANTS', where + '/options/' + i, 'duplicate option "' + opt + '"')
        seen.add(opt)
      }
      const select = set.select
      if (select !== undefined) {
        if (typeof select !== 'string' || !seen.has(select))
          fail(
            'E_MODEL_VARIANTS',
            where + '/select',
            'select "' + String(select) + '" is not in options ' + JSON.stringify(options)
          )
      }
      variants[name] = { options: options as string[], ...(typeof select === 'string' ? { select } : {}) }
    }
  }

  if (!Array.isArray(raw.nodes) || raw.nodes.length === 0)
    fail('E_MODEL_NODES', '/nodes', 'nodes must be a non-empty array')
  const nodes: NormalizedNode[] = []
  const byId = new Map<string, NormalizedNode>()
  for (const [i, nodeRaw] of raw.nodes.entries()) {
    const where = '/nodes/' + i
    if (!isObject(nodeRaw)) fail('E_MODEL_NODES', where, 'node must be an object')
    const id = nodeRaw.id
    if (typeof id !== 'string' || !ID.test(id)) fail('E_MODEL_NODE_ID', where + '/id', 'id must match ' + ID.source)
    if (byId.has(id)) fail('E_MODEL_NODE_ID', where + '/id', 'duplicate node id ' + id)
    const type = nodeRaw.type
    if (typeof type !== 'string' || !(type in NODE_PARAMS))
      fail('E_MODEL_NODE_TYPE', where + '/type', 'unknown node type ' + String(type))
    const allowed = new Set([...COMMON_KEYS, ...(NODE_PARAMS[type] as string[])])
    for (const k of Object.keys(nodeRaw)) {
      if (!allowed.has(k)) fail('E_MODEL_UNKNOWN_FIELD', where + '/' + k, 'field is not valid for node type ' + type)
    }
    if (nodeRaw.material !== undefined) {
      if (typeof nodeRaw.material !== 'string' || !(nodeRaw.material in materials))
        fail('E_MODEL_MATERIAL_REF', where + '/material', 'unknown material ' + String(nodeRaw.material))
    }
    const node = nodeRaw as unknown as NormalizedNode
    nodes.push(node)
    byId.set(id, node)
    void unitScale
  }

  // 引用完整性：children / source / operands 必须存在
  for (const node of nodes) {
    const where = '/nodes/' + node.id
    if (node.children !== undefined) {
      if (!Array.isArray(node.children)) fail('E_MODEL_CHILDREN', where + '/children', 'children must be an id list')
      for (const c of node.children) {
        if (typeof c !== 'string' || !byId.has(c))
          fail('E_MODEL_REF_MISSING', where + '/children', 'unknown child node ' + String(c))
      }
    }
    if (node.type === 'group' && (!Array.isArray(node.children) || node.children.length === 0))
      fail('E_MODEL_CHILDREN', where + '/children', 'group needs at least one child')
    if (node.type === 'instance') {
      if (typeof node.source !== 'string' || !byId.has(node.source))
        fail('E_MODEL_REF_MISSING', where + '/source', 'unknown instance source ' + String(node.source))
      if (!Array.isArray(node.transforms) || node.transforms.length === 0)
        fail('E_MODEL_INSTANCE', where + '/transforms', 'instance needs a non-empty transform list')
      int(node.count ?? node.transforms.length, where + '/count')
      if (node.count !== undefined && node.count !== node.transforms.length)
        fail('E_MODEL_INSTANCE', where + '/count', 'count must equal transforms.length')
    }
    if (node.type === 'csg') {
      const op = node.operation
      if (!['union', 'subtract', 'intersect'].includes(String(op)))
        fail('E_MODEL_CSG', where + '/operation', 'operation must be union|subtract|intersect')
      const operands = node.operands
      if (!Array.isArray(operands) || operands.length !== 2)
        fail('E_MODEL_CSG', where + '/operands', 'csg needs exactly two operands')
      for (const o of operands) {
        if (typeof o !== 'string' || !byId.has(o))
          fail('E_MODEL_REF_MISSING', where + '/operands', 'unknown operand ' + String(o))
      }
    }
  }
  // 层级图：先判环（环会让节点成为自己的子节点、永远不是根，构建时被静默丢掉），
  // 再判可达（有节点既不是根也到不了 → 也是静默丢件）。两者都必须拒绝，不做事后补救。
  const childOf = new Set<string>()
  for (const n of nodes) for (const c of n.children ?? []) childOf.add(c)
  const state = new Map<string, 0 | 1 | 2>()
  const walkCycle = (id: string): void => {
    const st = state.get(id) ?? 0
    if (st === 2) return
    if (st === 1) fail('E_MODEL_CYCLE', '/nodes/' + id, 'cycle in node children')
    state.set(id, 1)
    for (const c of byId.get(id)?.children ?? []) walkCycle(c)
    state.set(id, 2)
  }
  for (const n of nodes) walkCycle(n.id)
  const reachable = new Set<string>()
  const walkReach = (id: string): void => {
    if (reachable.has(id)) return
    reachable.add(id)
    for (const c of byId.get(id)?.children ?? []) walkReach(c)
  }
  for (const n of nodes) if (!childOf.has(n.id)) walkReach(n.id)
  const orphan = nodes.find((n) => !reachable.has(n.id))
  if (orphan) fail('E_MODEL_ORPHAN', '/nodes/' + orphan.id, 'node is unreachable from any root')

  return {
    units,
    unitScale,
    materials,
    nodes,
    byId,
    ...(typeof tool === 'string' ? { tool } : {}),
    ...(isObject(params) ? { params: params as Record<string, unknown> } : {}),
    ...(Object.keys(variants).length > 0 ? { variants } : {})
  }
}

export interface CsgAdapter {
  Brush: new (geometry: any, material?: any) => any
  Evaluator: new () => { attributes?: string[]; useGroups?: boolean; evaluate: (a: any, b: any, op: any) => any }
  ops: { union: any; subtract: any; intersect: any }
}

export interface BuildOptions {
  THREE: any
  csg?: CsgAdapter
  /** token 解析：材质只接受 token 名；解析不到时**报错**，不回落默认色 */
  resolveToken?: (token: string) => string | number | null
  /** authoring 注入的封闭工具名单；不提供时有 tool 的 ModelDoc 会 fail-closed */
  toolNames?: readonly string[]
  preparedModel?: (raw: unknown) => PreparedModel | undefined
  preparedPrimitive?: (input: ModelPrimitiveInput) => object | undefined
}

/**
 * 非流形预检：把顶点按位置焊接后再看边。
 *
 * 为什么要焊接：three 的标准几何（BoxGeometry 等）每个面各自一份顶点，
 * 按索引直接数边会把闭合立方体判成开放（每条面边只出现一次）。
 * 焊接后闭合体的面内边是 2；圆柱/圆台这类端盖与侧面焊接处会出现 3 面共边——
 * 那是 three 端盖三角化的固有形状，不是非流形，所以 2 与 3 都放行。
 * 真正的判据是「有没有边界边」：开放面（plane）的边界边只出现 1 次 → 不送进布尔库。
 * 更深层的非流形（自交、T 型接缝）交给布尔库自己发现，抛错时同样走降级。
 */
export function isClosedManifold(geometry: any): boolean {
  const pos = geometry?.attributes?.position?.array
  if (!pos) return false
  // 布尔库的输出是非索引三角汤（没有 index）：两种形态都要能判，
  // 否则「CSG 结果再当操作数」会被一律降级（嵌套布尔）。
  const index = geometry?.index?.array ?? null
  const count = index ? index.length : pos.length / 3
  if (count % 3 !== 0 || count < 12) return false
  const vi = (k: number): number => (index ? (index[k] as number) : k)
  // 量化到 1e-6 并归一 -0：three 的圆柱/球体接缝是 +0 与 -0，
  // toFixed 会保留负号（"-0.000000" ≠ "0.000000"），焊接就失败、闭合体被误判成开放。
  const q = (v: number): string => {
    const r = Math.round(v * 1e6) / 1e6
    return r === 0 ? '0' : String(r)
  }
  const key = (i: number): string =>
    q(pos[i * 3] as number) + ',' + q(pos[i * 3 + 1] as number) + ',' + q(pos[i * 3 + 2] as number)
  const edges = new Map<string, number>()
  for (let i = 0; i < count; i += 3) {
    const tri = [key(vi(i)), key(vi(i + 1)), key(vi(i + 2))]
    if (tri[0] === tri[1] || tri[1] === tri[2] || tri[0] === tri[2]) return false
    for (const [x, y] of [
      [tri[0], tri[1]],
      [tri[1], tri[2]],
      [tri[2], tri[0]]
    ] as Array<[string, string]>) {
      const e = x < y ? x + '|' + y : y + '|' + x
      edges.set(e, (edges.get(e) ?? 0) + 1)
    }
  }
  for (const n of edges.values()) if (n < 2 || n > 3) return false
  return true
}

function scaleVec(v: unknown, len: 2 | 3, where: string, s: number): number[] {
  return vec(v, len, where).map((n) => n * s)
}

export type PreparedModel = Omit<NormalizedDoc, 'byId'>

type SimpleShape =
  | 'BoxGeometry'
  | 'RoundedBoxGeometry'
  | 'SphereGeometry'
  | 'ConeGeometry'
  | 'TorusGeometry'
  | 'PlaneGeometry'
  | 'CapsuleGeometry'
export type ModelPrimitiveInput =
  | { constructor: SimpleShape; args: number[] }
  | { constructor: 'CylinderGeometry'; args: number[]; open: boolean }
  | { constructor: 'LatheGeometry'; args: number[]; points: number[][] }
  | { constructor: 'TubeGeometry'; args: number[]; points: number[][]; closed: boolean }
  | {
      constructor: 'ExtrudeGeometry'
      points: number[][]
      options: {
        depth: number
        steps: number
        bevelEnabled: boolean
        bevelSize: number
        bevelThickness: number
      }
    }

export function modelPrimitiveInput(node: NormalizedNode, s: number): ModelPrimitiveInput | null {
  const where = '/nodes/' + node.id
  switch (node.type) {
    case 'group':
    case 'instance':
    case 'csg':
      return null
    case 'box': {
      const size = node.size === undefined ? [1, 1, 1] : scaleVec(node.size, 3, where + '/size', s)
      const radius = node.radius === undefined ? 0 : num(node.radius, where + '/radius', { min: 0 }) * s
      return radius > 0
        ? {
            constructor: 'RoundedBoxGeometry',
            args: [...size, int(node.segments ?? 2, where + '/segments', 1), radius]
          }
        : { constructor: 'BoxGeometry', args: size }
    }
    case 'sphere':
      return {
        constructor: 'SphereGeometry',
        args: [
          num(node.radius ?? 0.5, where + '/radius', { positive: true }) * s,
          int(node.widthSegments ?? 32, where + '/widthSegments'),
          int(node.heightSegments ?? 16, where + '/heightSegments')
        ]
      }
    case 'cylinder':
      return {
        constructor: 'CylinderGeometry',
        args: [
          num(node.radiusTop ?? node.radius ?? 0.5, where + '/radiusTop', { min: 0 }) * s,
          num(node.radiusBottom ?? node.radius ?? 0.5, where + '/radiusBottom', { min: 0 }) * s,
          num(node.height ?? 1, where + '/height', { positive: true }) * s,
          int(node.radialSegments ?? 24, where + '/radialSegments')
        ],
        open: node.openEnded === true
      }
    case 'cone':
      return {
        constructor: 'ConeGeometry',
        args: [
          num(node.radius ?? 0.5, where + '/radius', { positive: true }) * s,
          num(node.height ?? 1, where + '/height', { positive: true }) * s,
          int(node.radialSegments ?? 24, where + '/radialSegments')
        ]
      }
    case 'torus':
      return {
        constructor: 'TorusGeometry',
        args: [
          num(node.radius ?? 1, where + '/radius', { positive: true }) * s,
          num(node.tube ?? 0.2, where + '/tube', { positive: true }) * s,
          int(node.radialSegments ?? 16, where + '/radialSegments'),
          int(node.tubularSegments ?? 64, where + '/tubularSegments')
        ]
      }
    case 'plane':
      return {
        constructor: 'PlaneGeometry',
        args: [
          num(node.width ?? 1, where + '/width', { positive: true }) * s,
          num(node.height ?? 1, where + '/height', { positive: true }) * s,
          int(node.widthSegments ?? 1, where + '/widthSegments'),
          int(node.heightSegments ?? 1, where + '/heightSegments')
        ]
      }
    case 'capsule':
      return {
        constructor: 'CapsuleGeometry',
        args: [
          num(node.radius ?? 0.3, where + '/radius', { positive: true }) * s,
          num(node.length ?? 0.6, where + '/length', { min: 0 }) * s,
          int(node.capSegments ?? 8, where + '/capSegments'),
          int(node.radialSegments ?? 16, where + '/radialSegments')
        ]
      }
    case 'lathe':
    case 'tube': {
      const points = node.points ?? []
      const isLathe = node.type === 'lathe'
      if (!Array.isArray(points) || points.length < 2)
        fail(isLathe ? 'E_MODEL_LATHE' : 'E_MODEL_TUBE', where + '/points', node.type + ' needs >= 2 points')
      if (isLathe)
        return {
          constructor: 'LatheGeometry',
          points: points.map((p, i) => scaleVec(p, 2, where + '/points/' + i, s)),
          args: [int(node.segments ?? 32, where + '/segments', 3)]
        }
      return {
        constructor: 'TubeGeometry',
        points: points.map((p, i) => scaleVec(p, 3, where + '/points/' + i, s)),
        args: [
          int(node.tubularSegments ?? 64, where + '/tubularSegments', 2),
          num(node.radius ?? 0.1, where + '/radius', { positive: true }) * s,
          int(node.radialSegments ?? 8, where + '/radialSegments', 3)
        ],
        closed: node.closed === true
      }
    }
    case 'extrude': {
      const outline = node.shape ?? []
      if (!Array.isArray(outline) || outline.length < 3)
        fail('E_MODEL_EXTRUDE', where + '/shape', 'extrude needs >= 3 outline points')
      const bevelEnabled = node.bevelEnabled === true
      const bevelSize = num(node.bevelSize ?? 0, where + '/bevelSize', { min: 0 }) * s
      const bevelThickness = num(node.bevelThickness ?? 0, where + '/bevelThickness', { min: 0 }) * s
      return {
        constructor: 'ExtrudeGeometry',
        points: outline.map((p, i) => scaleVec(p, 2, where + '/shape/' + i, s)),
        options: {
          depth: num(node.depth ?? 0.2, where + '/depth', { positive: true }) * s,
          steps: int(node.steps ?? 1, where + '/steps'),
          bevelEnabled,
          bevelSize: bevelEnabled ? bevelSize : 0,
          bevelThickness: bevelEnabled ? bevelThickness : 0
        }
      }
    }
    default:
      fail('E_MODEL_NODE_TYPE', where + '/type', 'node type ' + node.type + ' is not a geometry node')
  }
}

function makePrimitive(THREE: any, input: ModelPrimitiveInput, where: string) {
  switch (input.constructor) {
    case 'CylinderGeometry':
      return new THREE.CylinderGeometry(...input.args, 1, input.open)
    case 'LatheGeometry':
      return new THREE.LatheGeometry(
        input.points.map(([x, y]) => new THREE.Vector2(x, y)),
        ...input.args
      )
    case 'TubeGeometry': {
      const points = input.points.map(([x, y, z]) => new THREE.Vector3(x, y, z))
      return new THREE.TubeGeometry(new THREE.CatmullRomCurve3(points, input.closed), ...input.args, input.closed)
    }
    case 'ExtrudeGeometry': {
      const shape = new THREE.Shape()
      input.points.forEach(([x, y], i) => (i === 0 ? shape.moveTo(x, y) : shape.lineTo(x, y)))
      shape.closePath()
      return new THREE.ExtrudeGeometry(shape, input.options)
    }
    case 'RoundedBoxGeometry':
      if (typeof THREE.RoundedBoxGeometry !== 'function')
        fail('E_MODEL_ROUNDED_BOX', where + '/radius', 'RoundedBoxGeometry is not in the vendor bundle')
      return new THREE.RoundedBoxGeometry(...input.args)
    default:
      return new THREE[input.constructor](...input.args)
  }
}

/** An opaque renderer buffer, not a file path or material/placement variant. */
export function prepareModelPrimitive(THREE: any, input: ModelPrimitiveInput, id: string): object {
  const geometry = makePrimitive(THREE, input, '/nodes/' + id)
  try {
    return new THREE.BufferGeometry().copy(geometry).toJSON().data
  } finally {
    geometry.dispose()
  }
}

export function prepareModelDocument(raw: unknown, tools: ReadonlySet<string>): PreparedModel {
  const { byId: _, ...doc } = validateModelDoc(raw, tools)
  return doc
}

export function createModelDoc(opts: BuildOptions): {
  build: (doc: unknown) => BuiltModel
  validate: (doc: unknown) => NormalizedDoc
  isClosedManifold: (geometry: any) => boolean
} {
  const THREE = opts.THREE
  if (!THREE) throw new Error('createModelDoc requires THREE (vendor single bundle)')
  const toolNames = new Set(opts.toolNames ?? [])

  function buildMaterials(doc: NormalizedDoc): Record<string, any> {
    const out: Record<string, any> = {}
    for (const [name, spec] of Object.entries(doc.materials)) {
      const resolve = (v: string | number | undefined, fallback: number): number => {
        if (typeof v === 'number') return v
        if (typeof v === 'string') {
          const r = opts.resolveToken ? opts.resolveToken(v) : null
          // 主题 token 的值都是字符串（"0.55"）；能解析成有限数才算数，否则按缺 token 报错
          const n = typeof r === 'number' ? r : typeof r === 'string' && r.trim() !== '' ? Number(r) : NaN
          if (!Number.isFinite(n))
            fail('E_MODEL_TOKEN_MISSING', '/materials/' + name, 'token ' + v + ' did not resolve to a number')
          return n
        }
        return fallback
      }
      const color = opts.resolveToken ? opts.resolveToken(spec.base) : null
      if (color === null || color === undefined)
        fail(
          'E_MODEL_TOKEN_MISSING',
          '/materials/' + name + '/base',
          'token ' + spec.base + ' is not in the resolved theme'
        )
      const params: Record<string, unknown> = {
        color: typeof color === 'number' ? new THREE.Color(color) : color,
        roughness: resolve(spec.roughness, 0.6),
        metalness: resolve(spec.metalness, 0.1)
      }
      if (spec.emissive !== undefined) {
        const e = opts.resolveToken ? opts.resolveToken(spec.emissive) : null
        if (e === null || e === undefined)
          fail(
            'E_MODEL_TOKEN_MISSING',
            '/materials/' + name + '/emissive',
            'token ' + spec.emissive + ' did not resolve'
          )
        params.emissive = typeof e === 'number' ? new THREE.Color(e) : e
      }
      if (spec.opacity !== undefined) params.opacity = spec.opacity
      if (spec.transmission !== undefined) {
        params.transmission = spec.transmission
        params.transparent = true
      }
      out[name] = new THREE.MeshStandardMaterial(params)
    }
    return out
  }

  function applyTransform(obj: any, t: Transform | undefined, s: number, where: string): void {
    if (!t) return
    if (t.position !== undefined) {
      const p = scaleVec(t.position, 3, where + '/position', s)
      obj.position.set(p[0] as number, p[1] as number, p[2] as number)
    }
    if (t.rotation !== undefined) {
      const r = vec(t.rotation, 3, where + '/rotation')
      obj.rotation.set(r[0] as number, r[1] as number, r[2] as number)
    }
    if (t.scale !== undefined) {
      const sc = vec(t.scale, 3, where + '/scale')
      obj.scale.set(sc[0] as number, sc[1] as number, sc[2] as number)
    }
  }

  function build(docRaw: unknown): BuiltModel {
    const prepared = opts.preparedModel?.(docRaw)
    const doc = prepared
      ? { ...prepared, byId: new Map(prepared.nodes.map((node) => [node.id, node])) }
      : validateModelDoc(docRaw, toolNames)
    const materials = buildMaterials(doc)
    const degraded: DegradedBoolean[] = []
    const nodeIndex: Record<string, unknown> = {}
    const built = new Map<string, any>()
    const visiting = new Set<string>()
    const childOf = new Set<string>()
    for (const n of doc.nodes) for (const c of n.children ?? []) childOf.add(c)

    const materialFor = (node: NormalizedNode, fallback?: string): any => {
      const name = (node.material as string | undefined) ?? fallback
      return name ? materials[name] : undefined
    }

    function buildNode(id: string): any {
      const cached = built.get(id)
      if (cached) return cached
      if (visiting.has(id)) fail('E_MODEL_CYCLE', '/nodes/' + id, 'cycle in node references')
      const node = doc.byId.get(id)
      if (!node) fail('E_MODEL_REF_MISSING', '/nodes', 'unknown node ' + id)
      visiting.add(id)
      const where = '/nodes/' + node.id
      let obj: any
      if (node.type === 'group') {
        obj = new THREE.Group()
      } else if (node.type === 'instance') {
        const source = buildNode(node.source as string)
        if (!source.isMesh) fail('E_MODEL_INSTANCE', where + '/source', 'instance source must be a geometry node')
        const transforms = node.transforms as Transform[]
        const mesh = new THREE.InstancedMesh(source.geometry, source.material, transforms.length)
        const m4 = new THREE.Matrix4()
        const pos = new THREE.Vector3()
        const quat = new THREE.Quaternion()
        const euler = new THREE.Euler()
        const scl = new THREE.Vector3(1, 1, 1)
        for (const [i, t] of transforms.entries()) {
          const tw = where + '/transforms/' + i
          const p = t.position ? scaleVec(t.position, 3, tw + '/position', doc.unitScale) : [0, 0, 0]
          const r = t.rotation ? vec(t.rotation, 3, tw + '/rotation') : [0, 0, 0]
          const sc = t.scale ? vec(t.scale, 3, tw + '/scale') : [1, 1, 1]
          pos.set(p[0] as number, p[1] as number, p[2] as number)
          euler.set(r[0] as number, r[1] as number, r[2] as number)
          quat.setFromEuler(euler)
          scl.set(sc[0] as number, sc[1] as number, sc[2] as number)
          m4.compose(pos, quat, scl)
          mesh.setMatrixAt(i, m4)
        }
        mesh.instanceMatrix.needsUpdate = true
        obj = mesh
      } else if (node.type === 'csg') {
        obj = buildCsg(node, where)
      } else {
        const input = modelPrimitiveInput(node, doc.unitScale)
        if (!input) fail('E_MODEL_NODE_TYPE', where, 'expected primitive geometry')
        const stored = opts.preparedPrimitive?.(input)
        const geometry =
          stored !== undefined
            ? new THREE.BufferGeometryLoader().parse({ data: stored })
            : makePrimitive(THREE, input, where)
        obj = new THREE.Mesh(geometry, materialFor(node))
      }
      obj.name = node.id
      applyTransform(obj, node.transform, doc.unitScale, where)
      for (const c of node.children ?? []) obj.add(buildNode(c))
      built.set(id, obj)
      nodeIndex[id] = obj
      visiting.delete(id)
      return obj
    }

    function buildCsg(node: NormalizedNode, _where: string): any {
      const ids = node.operands as string[]
      const a = buildNode(ids[0] as string)
      const b = buildNode(ids[1] as string)
      const fallback = (reason: string) => {
        degraded.push({ node: node.id, reason })
        const g = new THREE.Group()
        // 必须 clone：Object3D.add 会把对象从原父节点摘走，
        // 直接把操作数塞进回退组会让「车身」从它的层级里消失（实测：改尺寸后摘要不变）。
        g.add(a.clone())
        g.add(b.clone())
        return g
      }
      if (!a.isMesh || !b.isMesh) return fallback('operand-not-mesh')
      if (!opts.csg) return fallback('csg-adapter-missing')
      // 操作数自身的 transform 必须烘进几何：布尔库只看几何坐标，忽略 Mesh 的 position/rotation。
      // 用**局部**矩阵（相对 CSG 节点），与「子节点变换相对父节点」的口径一致。
      a.updateMatrix()
      b.updateMatrix()
      const geoA = a.geometry.clone().applyMatrix4(a.matrix)
      const geoB = b.geometry.clone().applyMatrix4(b.matrix)
      // 非流形输入不送进布尔库：先判闭合，闭合不成立直接降级（不抛错）
      if (!isClosedManifold(geoA)) return fallback('operand-a-non-manifold')
      if (!isClosedManifold(geoB)) return fallback('operand-b-non-manifold')
      const opMap = { union: opts.csg.ops.union, subtract: opts.csg.ops.subtract, intersect: opts.csg.ops.intersect }
      const op = opMap[String(node.operation) as keyof typeof opMap]
      try {
        const evaluator = new opts.csg.Evaluator()
        evaluator.attributes = ['position', 'normal', 'uv']
        const brushA = new opts.csg.Brush(geoA, a.material)
        const brushB = new opts.csg.Brush(geoB, b.material)
        brushA.updateMatrixWorld()
        brushB.updateMatrixWorld()
        const result = evaluator.evaluate(brushA, brushB, op)
        const mesh = new THREE.Mesh(result.geometry, materialFor(node) ?? result.material ?? a.material)
        return mesh
      } catch (err) {
        // 建模描述是内容，不是代码：一个孔位算不出来不该让整片渲染失败，标记降级让作者看见
        return fallback('csg-failed: ' + String((err as Error)?.message ?? err).slice(0, 80))
      }
    }

    const root = new THREE.Group()
    root.name = '__model'
    for (const node of doc.nodes) if (!childOf.has(node.id)) root.add(buildNode(node.id))

    return {
      root,
      digest: geometryDigest(root as DigestableObject),
      degraded,
      nodeIndex,
      materials,
      ...(doc.tool ? { tool: doc.tool } : {}),
      ...(doc.params ? { params: doc.params } : {}),
      variants: modelVariantSelection(doc)
    }
  }

  return { build, validate: (doc) => validateModelDoc(doc, toolNames), isClosedManifold }
}
