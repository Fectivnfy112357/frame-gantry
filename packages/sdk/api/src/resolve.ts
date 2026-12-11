import { digestOf, manifestKey, PLAN_VERSION, SDK_VERSION } from '@framegantry/schema'
import type {
  RenderPlan,
  PlanComponent,
  Cut,
  PlanAsset,
  GateId,
  ComponentManifestSet,
  NormalizedProject
} from '@framegantry/schema'
import { buildInstanceTree, computeAttribution, loadManifestSet, findComponentDir } from '@framegantry/registry'
import { deriveInstanceSeed } from '@framegantry/registry'
import type { Instance } from '@framegantry/registry'

export interface ResolvedProject {
  plan: RenderPlan
  instances: Instance[]
  manifests: ComponentManifestSet
  componentDirs: Map<string, string>
  missing: string[]
}

export const ALL_GATES: GateId[] = [
  'G1',
  'G2',
  'G3',
  'G4',
  'G5',
  'G6',
  'G7',
  'G8',
  'G9',
  'G10',
  'G11',
  'G12',
  'G14',
  'G15',
  'G17',
  'G18',
  'G19',
  'G20',
  'G21',
  'G23',
  'G25',
  'G27',
  'G28',
  'G29',
  'G30',
  'G31'
]

export function gatesForEntry(entry: 'declare' | 'preflight' | 'probe' | 'render' | 'full'): GateId[] {
  if (entry === 'full') return ALL_GATES
  if (entry === 'render')
    return ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G8', 'G9', 'G10', 'G11', 'G12', 'G14', 'G15']
  if (entry === 'declare') return ['G1', 'G2', 'G3']
  return ['G1', 'G2', 'G3', 'G4', 'G5', 'G6', 'G7', 'G9', 'G10', 'G11']
}

export interface ResolveOptions {
  root: string
  envDrift: boolean
  reproStrategy?: 'self-compare' | 'registered-baseline' | 'none'
  gates: GateId[]
  /** 项目级自定义组件根（受控入口）；参与按 id 解析，不参与索引与发布判据 */
  componentRoots?: readonly string[]
}

export function resolveProject(np: NormalizedProject, opts: ResolveOptions): ResolvedProject {
  const extraRoots = opts.componentRoots ?? []
  const { set, missing } = loadManifestSet(opts.root, np.timeline, extraRoots)
  const tree = buildInstanceTree(np.timeline, set, {
    fps: np.fps,
    durationFrames: np.durationFrames,
    projectSeed: np.seed
  })
  const attribution = computeAttribution(tree.instances, np.durationFrames)

  const components: PlanComponent[] = tree.instances.map((inst) => {
    const m = set.get(manifestKey(inst.id, inst.version))
    return {
      id: inst.id,
      version: inst.version,
      granularity: m?.granularity ?? 'shot',
      modality: m?.modality ?? 'dom',
      startFrame: inst.startFrame,
      endFrame: inst.endFrame,
      ...(inst.rect === undefined ? {} : { rect: inst.rect }),
      parent: inst.parent,
      instancePath: inst.instancePath,
      instanceSeed: deriveInstanceSeed(np.seed, inst.instancePath),
      themeTokensUsed: m?.themeTokens.consumes ?? [],
      manifestDigest: m ? digestOf(m) : '',
      moduleDigest: '', // compile 阶段按落盘 bundle 回填；G4 独立重算比对
      acceptance: m?.acceptance ?? {},
      capabilities: m?.capabilities ?? {
        requiresWebGL: false,
        requiresThree: false,
        requiresPixi: false,
        perFrameRender: false
      },
      drawContract: m?.drawContract ?? { perFrameRender: false, awaitReady: true, deterministic: false }
    }
  })

  const cuts: Cut[] = []
  for (const c of components) {
    const m = set.get(manifestKey(c.id, c.version))
    for (const f of m?.timing.cutPointsDeclared ?? []) cuts.push({ frame: c.startFrame + f, kind: 'hard' })
  }
  cuts.sort((a, b) => a.frame - b.frame)

  const assets: PlanAsset[] = []
  for (const [key, m] of set) {
    for (const a of m.assets)
      assets.push({
        logicalPath: a.path,
        sha256: a.sha256,
        bytes: a.bytes,
        componentId: key.split('@')[0] as string,
        required: a.required,
        kind: a.kind
      })
  }

  const componentDirs = new Map<string, string>()
  for (const c of components) {
    const dir = findComponentDir(opts.root, c.id, extraRoots)
    if (dir) componentDirs.set(c.id, dir)
  }

  const plan: RenderPlan = {
    planVersion: PLAN_VERSION,
    sdkVersion: SDK_VERSION,
    fps: np.fps,
    compositionId: np.id,
    compositionWidth: np.width,
    compositionHeight: np.height,
    outputWidth: np.width,
    outputHeight: np.height,
    reproStrategy: opts.reproStrategy ?? 'none',
    durationFrames: np.durationFrames,
    seed: np.seed,
    components,
    cuts,
    expectedBlack: [],
    frameAttribution: attribution,
    thresholds: np.thresholds,
    assets,
    envRequirement: {
      requiresWebGL: components.some((c) => c.capabilities.requiresWebGL),
      requiresThree: components.some((c) => c.capabilities.requiresThree),
      requiresPixi: components.some((c) => c.capabilities.requiresPixi),
      browserPathVar: 'none'
    },
    renderMode: np.renderMode,
    gates: opts.gates,
    encodeSpec: {
      codec: 'h264',
      pix_fmt: 'yuv420p',
      colorPrimaries: 'bt709',
      colorTransfer: 'bt709',
      colorMatrix: 'bt709',
      streamLayout: 'video',
      ...(np.encode ?? {})
    } as RenderPlan['encodeSpec'],
    envDrift: opts.envDrift,
    roundingLog: tree.roundingLog
  }

  const withAudio = plan as RenderPlan & { mediaTracks?: Array<{ src: string; role: string }> }
  if (np.audio && np.audio.length) {
    withAudio.mediaTracks = np.audio.map((a, i) => ({ src: a.src, role: 'track' + (i + 1) }))
    ;(withAudio as unknown as { audioDurations: Record<string, number> }).audioDurations = Object.fromEntries(
      np.audio.map((a) => [String(a.src.split('/').pop()), a.durationSeconds])
    )
  }
  return { plan, instances: tree.instances, manifests: set, componentDirs, missing }
}
