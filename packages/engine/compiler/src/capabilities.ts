import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { authoring } from '@framegantry/authoring'
import { catalogEntries } from '@framegantry/authoring/internal'
import { describeComponentDomains } from '@framegantry/scene3d'
import { readCaptureCredential, sha256Hex, type BuildArtifact } from '@framegantry/schema'
import { createBuiltinRegistry } from './primitives/index.ts'
import { primitiveUsage } from './primitives/usage.ts'
import type { HostTemplateInput } from './host-template.ts'
import { AUTHORING_VENDOR_FILE } from './authoring-channel.ts'
import { SCENE3D_VENDOR_FILE } from './adapters/scene3d.ts'
import { freezeWorld } from './world-timeline.ts'
import { shotEntries } from './effect-capabilities.ts'

type Phase = 'script' | 'mount' | 'draw'
export type Entry = {
  id: string
  version: string
  entry: string
  phase: Phase
  space: string
  units: string
  summary: string
  params: unknown
  defaults: unknown
  inputs: readonly string[]
  resources: readonly string[]
  result: readonly string[]
  consumers: readonly string[]
  constraints: string
  errors: readonly string[]
  example: unknown
  negative: string
  lifetime: string
  guide: string
}
const version = '1.0.0'
const guide = 'doc/guides/world.md'
const lifetime = '仅本实例的挂载代次，宿主释放'
function worldEntries(): Entry[] {
  const base = {
    version,
    space: 'world',
    units: 'm, m/s, source seconds',
    defaults: {},
    lifetime,
    guide,
    errors: ['E_WORLD_MOUNT']
  }
  return [
    {
      ...base,
      id: 'world.compile',
      entry: 'compileAssembly',
      phase: 'script',
      summary: '世界对象、表面、播放变速、倒放、停顿和接触声预定',
      params: 'assembly, {root, toolchainRoot, outDir, theme, themeId, world}',
      inputs: ['assembly', 'world'],
      resources: [],
      result: ['CompiledWorld', 'BuildArtifact'],
      consumers: ['readWorldManifest', 'renderArtifact'],
      constraints: 'world 只放编译选项，播放对象内唯一，音源必须为生产者音频资产',
      errors: ['E_WORLD_DEFINITION'],
      example: 'compileAssembly(doc,{...options, world})',
      negative: '在装配 JSON 顶层声明 world',
      lifetime: '只认编译返回的原始产物'
    },
    {
      ...base,
      id: 'world.motion',
      entry: 'ctx.world.motion',
      phase: 'mount',
      summary: '探针分段轨迹、入水穿越、持续接触、滑移和再附着、尾流、水滴、粒子喷溅和声音事件',
      params:
        'key, {partId,keys:[{frame,position}],spray?:{ratePerSecond,windowSeconds,lifeSeconds,acceleration,wind?}}',
      inputs: ['keys'],
      resources: ['world.producer'],
      result: ['trajectory', 'events', 'particles', 'contacts', 'feedback'],
      consumers: ['ctx.world.bind', 'world.sounds'],
      constraints: 'frame 用源步，首末键覆盖完整源窗，恒等父变换',
      example:
        "ctx.world.motion('path',{partId:'tip',keys:[{frame:0,position:[-1,0,0]},{frame:120,position:[1,0,0]}]})",
      negative: '缺末键或同一键重复登记',
      errors: ['E_WORLD_MOUNT', 'E_WORLD_PREPARE']
    },
    {
      ...base,
      id: 'world.bind',
      entry: 'ctx.world.bind',
      phase: 'mount',
      summary: '授权读者，多个机位共享同一运动源',
      params: 'key',
      inputs: ['trajectory'],
      resources: ['world.reader'],
      result: ['WorldReader'],
      consumers: ['ctx.world.read'],
      constraints: '每个本地键恰好绑定一次',
      example: "ctx.world.bind('item')",
      negative: '仅声明出场关系而没有声明读者'
    },
    {
      ...base,
      id: 'world.read',
      entry: 'ctx.world.read',
      phase: 'draw',
      summary: '读取共享世界位置、速度、已移动表面、事件、接触、尾流、水滴和粒子，按播放顺序返回',
      params: 'key',
      inputs: ['WorldReader'],
      resources: ['world.reader'],
      result: ['WorldState[]', 'position', 'velocity', 'surfaces', 'events', 'particles', 'contacts', 'feedback'],
      consumers: ['ctx.scene3d.projectOpaqueAnchor', 'ctx.dom.tree'],
      constraints: '空档为空数组，重叠逐个播放，不合并',
      example: "for(const sample of ctx.world.read('item')) block.position.set(...sample.position)",
      negative: '保留上一帧读句柄再次调用',
      lifetime: '仅本次同步绘制，值只读'
    },
    {
      ...base,
      id: 'scene.field',
      entry: 'ctx.scene3d.field',
      phase: 'mount',
      summary: '向量风场、密度、标量遮罩和数据纹理 wind vector field density mask texture',
      params:
        '{id,space,basis,origin,spacing,size,location,interpolation,outside,encoding,times,values,components,unit}',
      inputs: ['grid'],
      resources: ['requiresThree'],
      result: ['sampleAt', 'textureAt', 'uploadAt'],
      consumers: ['scatterArea', 'spray.wind'],
      constraints: '世界空间可逆基，风速 m/s，纹理禁颜色转换',
      example:
        "ctx.scene3d.field({id:'air',space:'world',basis:[[1,0,0],[0,1,0],[0,0,1]],origin:[0,0,0],size:[1,1,1],spacing:[1,1,1],location:'center',interpolation:'linear',outside:'clamp',encoding:'float32',times:[0],values:[1,0,0],components:3,unit:'m/s'})",
      negative: '单分量风速',
      errors: ['E_WORLD_FIELD', 'E_FIELD_TEXTURE']
    },
    {
      ...base,
      id: 'scene.points',
      entry: 'ctx.scene3d.points',
      phase: 'mount',
      summary:
        '点集聚散、流场涡旋、漂移、形态变换和静态表面重心抽样 point cloud spread vortex drift morph surface sampling',
      params:
        '{id,sharedSource?,count,seed,span,frame,referenceFrame,keys,map,spread,maxDelayFraction,fields,pointRadiusPx,color}',
      inputs: ['keys', 'frame'],
      resources: ['requiresThree'],
      result: ['sampleAt', 'drawAt', 'reference', 'usage'],
      consumers: ['Three Points'],
      constraints: '静态参考基与表面，绝对输出帧，按合成汇总不超过 4096 点',
      example:
        "ctx.scene3d.points({id:'point',count:1,seed:1,span:[0,1],referenceFrame:0,frame:{node:ctx.scene,local:[0,0,0]},keys:[0,1].map(at=>({at,parts:[{partition:'p',count:1,samples:{kind:'points',owner:{node:ctx.scene,local:[0,0,0]},positions:new Float32Array(3)}}]})),map:'index',spread:0,maxDelayFraction:0,fields:[],pointRadiusPx:2,color:'#fff'})",
      negative: '同一分区缺失对应点',
      errors: ['E_POINT_CLOUD', 'E_POINT_SURFACE', 'E_GAME_PARTICLE_BUDGET']
    },
    {
      ...base,
      id: 'scene.solid',
      entry: 'ctx.scene3d.geom.solid',
      phase: 'mount',
      summary: '车削、半径倒角、挤出孔、阵列、布尔切面和材质槽来源 revolve fillet bevel extrude array boolean CSG',
      params: '{id,kind:revolve|extrude|array|boolean,...} 详见 world.md 造型参数',
      inputs: ['geometry', 'material'],
      resources: ['requiresThree'],
      result: ['solid', 'array', 'empty', 'sourceAt'],
      consumers: ['geom.query', 'scene3d.points'],
      constraints: '静态几何，输入模板脱离场景，外环顺时针、孔逆时针',
      example:
        "ctx.scene3d.geom.solid({id:'plate',kind:'extrude',section:{outer:[[0,0],[0,1],[1,1],[1,0]],holes:[]},totalDepth:0.2,material:ctx.material('color.accent')})",
      negative: '自交轮廓、破面布尔、重复实例',
      errors: ['E_SOLID', 'E_ARRAY_MATERIAL', 'E_SURFACE_RECORD']
    },
    {
      ...base,
      id: 'scene.finish',
      entry: 'ctx.scene3d.finish',
      phase: 'mount',
      summary: '物理材质、玻璃透射、磨砂、金属拉丝、清漆与薄膜 glass transmission frost metal brush clearcoat film',
      params: 'mesh, slot, {base,film?,clear?}',
      defaults: {},
      space: 'local',
      units: 'slot index, nm, radians, linear factors, sRGB tokens',
      inputs: ['mesh', 'slot', 'base'],
      resources: ['requiresThree'],
      result: ['material', 'dispose'],
      consumers: ['Three 场景'],
      constraints:
        '等待 Promise 完成，槽位须在本实例可见网格上使用，值来自主题 token，贴图来自已登记资产。屏幕磨砂仅限单层透视单样本，拒绝叠加物理透射、曝光、移焦及多视图转场',
      example:
        "await ctx.scene3d.finish(mesh,0,{base:{kind:'metal',color:{key:'color.accent',as:'srgb'},roughness:{key:'material.roughness',as:'number'},metalness:{key:'material.metalness',as:'number'}}})",
      negative: '重复占用同一槽位',
      errors: ['E_SURFACE_FINISH'],
      guide: 'doc/guides/render.md#物理材质和照明'
    },
    {
      ...base,
      id: 'scene.direct',
      entry: 'ctx.scene3d.direct',
      phase: 'mount',
      summary: '固定三维机位和场景',
      params: 'ctx,{camera,sky}',
      inputs: ['camera'],
      resources: ['requiresThree'],
      result: ['view'],
      consumers: ['ctx.scene3d.projectOpaqueAnchor'],
      constraints: '绘制时调用返回对象的 setFrame(clock)',
      example: 'ctx.scene3d.direct(ctx,options)',
      negative: '未注入 Three',
      errors: ['requiresThree']
    },
    {
      ...base,
      id: 'screen.project',
      entry: 'ctx.scene3d.projectOpaqueAnchor',
      phase: 'mount',
      space: 'screen',
      units: 'world m → viewport px',
      summary: '探针旁显示读数，世界点投影到已提交机位',
      params: 'position, viewport, {objectId,resultName,viewId,seconds}',
      inputs: ['position', 'view'],
      resources: ['requiresThree'],
      result: ['screenProjection'],
      consumers: ['ctx.authoring.query.screenLabel', 'ctx.dom.box'],
      constraints: '挂载时在 ctx.onBeforePaintFromView 注册回调，在回调内投影。视口内不证明无遮挡',
      example: 'ctx.onBeforePaintFromView(()=>ctx.scene3d.projectOpaqueAnchor(point,ctx.composition,identity))',
      negative: '用局部锚点直接充当屏幕像素',
      errors: ['E_SCREEN_PROJECTION_MATRIX']
    },
    {
      ...base,
      id: 'screen.label',
      entry: 'ctx.authoring.query.screenLabel',
      phase: 'draw',
      space: 'screen',
      units: 'viewport px',
      summary: '探针旁显示读数和屏幕标注，视口避让',
      params: 'projection,{viewId,width,height,margin,gap,textOffset?,requireVisible?}',
      defaults: { offscreen: 'hide', textOffset: [0, 0] },
      inputs: ['screenProjection'],
      resources: ['authoring'],
      result: ['label', 'box', 'leader'],
      consumers: ['ctx.dom.text'],
      constraints: '须使用同一视图的屏幕投影，遮挡未知时不承诺可见',
      example: 'ctx.authoring.query.screenLabel(projection,{viewId,width:32,height:16,margin:4,gap:8})',
      negative: '传入 attachPoint',
      errors: ['E_DOMAIN_2D_LABEL_INPUT']
    }
  ]
}

const domainTerms: Record<string, string> = {
  'geom.supportSlide': '贴坡运动 接触支撑 滑轨 跟拍',
  'geom.deformation': '形变查询 骨骼 蒙皮 变形目标 实例射线 面附着',
  'geom.route': '路程 速度 到达时刻',
  'geom.attachAt': '局部附着点 法线方向',
  'geom.surface': '高程地形 三角网格 静态支撑面',
  'geom.query': '射线求交 最近点 支撑 归档',
  'geom.scatterOn': '格网散布 密度场 坡度排除区',
  'geom.scatterArea': '面积散布 变形面重心附着',
  'geom.selectDetail': '多视图细节层级 显示误差 LOD',
  'geom.sweep': '截面扫掠'
}
export function describeCapabilities() {
  const entries = worldEntries()
  for (const spec of catalogEntries()) {
    const { name, params, defaults, errors, summary, dir, since } = spec
    if (typeof authoring[name as keyof typeof authoring] !== 'function') throw Error('E_CAPABILITY_EXPORT: ' + name)
    const entry = 'authoring[' + JSON.stringify(name) + ']'
    entries.push({
      id: 'authoring.' + name,
      entry,
      version: since,
      phase: 'script',
      space: dir,
      units: '按参数定义',
      summary,
      params,
      defaults,
      errors,
      inputs: params.required ?? [],
      resources: [],
      result: [name],
      consumers: ['调用脚本'],
      constraints: spec.level,
      example: entry + '(input)',
      negative: '传入缺少必需参数的对象',
      lifetime: '纯值，调用方管理',
      guide: 'doc/authoring/geometry.md'
    })
  }
  for (const operation of describeComponentDomains()) {
    const { name, entry, phase, input, units, example, result, resources, constraints, missing } = operation
    const local = units.startsWith('instance-local')
    entries.push({
      id: 'scene3d.' + name,
      entry,
      phase,
      version,
      params: input,
      defaults: {},
      inputs: input.split(', ').filter((key: string) => !key.endsWith('?')),
      units,
      space: local ? 'local' : 'world',
      summary: [name, domainTerms[name], ...result, constraints].filter(Boolean).join(' '),
      example,
      negative: '缺 requiresThree 或 ' + missing,
      result,
      resources,
      constraints: phase === 'draw' ? '先在 mount 保存操作，再于 drawAt 取样。' + constraints : constraints,
      errors: [missing],
      consumers: ['Three 场景'],
      lifetime,
      guide: domainTerms[name] ? 'doc/guides/render.md#贴坡运动与形变查询' : 'doc/guides/render.md'
    })
  }
  entries.push(...shotEntries(version))
  for (const { kind, name, summary = '' } of createBuiltinRegistry().specs()) {
    const [ns, member] = name.split('.')
    const entry = 'ctx.prim.' + ns + '[' + JSON.stringify(member) + ']'
    const { args, invalid, units, params, defaults, result, errors } = primitiveUsage(name)
    const call = (values: unknown[]) => entry + '(' + values.map((v) => JSON.stringify(v)).join(',') + ')'
    for (const phase of ['mount', 'draw'] as const) {
      entries.push({
        id: 'prim.' + name + '.' + phase,
        entry,
        version,
        phase,
        space: kind,
        units,
        summary,
        params,
        defaults,
        inputs: [params],
        resources: ['prim'],
        result,
        consumers: ['组件'],
        constraints:
          name === 'audio.beat-grid'
            ? '必须给有限正整数 durationFrames，避免无界节拍网格'
            : '数值有限，帧号非负整数，帧率为正',
        errors,
        example: call(args),
        negative: call(invalid),
        lifetime: name === 'det.rng' ? '独立子流，乱序读取使用 at(index)' : '纯计算，无释放',
        guide: 'doc/guides/components.md'
      })
    }
  }
  // 输出副本，不能连带冻结组件本身的成员定义及示例。
  return freezeWorld(
    structuredClone({
      version,
      entries,
      gaps: ['未提供 developer 描述的 Three 操作', '未列出的组件专用上下文', '无本次运行的实际采用证据']
    })
  )
}

const bindings = new WeakMap<BuildArtifact, Map<string, string[]>>()

/** 记录编译实际注入的能力，不能用其它组件的 vendor 推断本实例的设备。 */
export function registerCapabilities(artifact: BuildArtifact, host: HostTemplateInput) {
  const byInstance = new Map<string, string[]>()
  const has = (path: string) => host.vendorScripts?.includes('./' + path)
  for (const { instancePath, three, pixi } of host.instances) {
    const names = []
    if (has('vendor/primitives.min.js')) names.push('prim')
    if (has(AUTHORING_VENDOR_FILE)) names.push('authoring')
    if (three && has(SCENE3D_VENDOR_FILE)) names.push('requiresThree')
    if (three?.effects && has(SCENE3D_VENDOR_FILE)) {
      names.push('shot.bindings')
      if (three.effects.cuts.length) names.push('shot.transitions')
    }
    if (pixi) names.push('requiresPixi')
    const sources = host.world?.sources
    if (sources?.some((s) => s.producer.instancePath === instancePath)) names.push('world.producer')
    if (sources?.some((s) => s.readers.some((r) => r.instancePath === instancePath))) names.push('world.reader')
    byInstance.set(instancePath, names)
  }
  bindings.set(artifact, byInstance)
}

function injected(artifact: BuildArtifact, path?: string) {
  const names = path && bindings.get(artifact)?.get(path)
  const sealed = readCaptureCredential(artifact)?.sealed
  if (!names || !sealed) throw Error('E_CAPABILITY_INSTANCE: expected original artifact and instancePath')
  if (
    sha256Hex(readFileSync(artifact.entry)) !== sealed.hostHtmlDigest ||
    sealed.vendor.some((v) => sha256Hex(readFileSync(join(artifact.workDir, v.file))) !== v.digest)
  )
    throw Error('E_CAPABILITY_STALE: changed host or vendor')
  return names
}

export type CapabilityQuery = {
  goal?: string
  result?: string
  space?: string
  phase?: Phase
  inputs?: readonly string[]
  devices?: readonly string[]
  artifact?: BuildArtifact
  instancePath?: string
}
export function findCapabilities(query: CapabilityQuery = {}) {
  const { entries, gaps: describedGaps } = describeCapabilities()
  const gaps = describedGaps.slice()
  const devices = query.artifact ? injected(query.artifact, query.instancePath) : (query.devices ?? [])
  const available: Entry[] = [],
    missing: { entry: Entry; needs: string[] }[] = [],
    conflicts: { id: string; reason: string }[] = []
  const goal = query.goal?.trim().toLowerCase()
  for (const item of entries) {
    if (goal && ![item.id, item.entry, item.summary, ...item.result].some((s) => s.toLowerCase().includes(goal)))
      continue
    const conflict =
      query.phase && item.phase !== query.phase
        ? 'phase=' + item.phase
        : query.space && item.space !== query.space
          ? 'space=' + item.space
          : query.result && !item.result.includes(query.result)
            ? 'result=' + item.result.join(',')
            : null
    if (conflict) {
      conflicts.push({ id: item.id, reason: conflict })
      continue
    }
    const needs = item.resources.filter((resource) => !devices.includes(resource))
    if (query.inputs) needs.push(...item.inputs.filter((input) => !query.inputs!.includes(input)))
    if (needs.length) missing.push({ entry: item, needs })
    else available.push(item)
  }
  if (!available.length && !missing.length) gaps.push('该目标未命中已登记的 ' + entries.length + ' 个入口')
  return { version, scope: query.artifact ? 'compiled' : 'declared', available, missing, conflicts, gaps }
}
