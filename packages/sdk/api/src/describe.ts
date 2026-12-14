import { readFileSync } from 'node:fs'
import { AUTHORING_DOC_KINDS, ASSEMBLY_VERSION, ASSEMBLY_L2_BUDGET_MS_MAX } from '@framegantry/schema'
import { BUILTIN_PRIMITIVES } from '@framegantry/compiler'

export interface DescribeEntry {
  namespace: string
  member: string
  params: Record<string, unknown>
  defaults: Record<string, unknown> | unknown[]
  returns: Record<string, unknown>
  determinism: string
  errors: string[]
  since: string
  examples: string[]
  summary: string
}

function describeAssembly() {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    solve: {
      L0: { forbidden: ['errorBound', 'budgetMs'] },
      L1: { required: ['errorBound'], errorBound: { exclusiveMinimum: 0, maximum: 1 } },
      L2: {
        required: ['budgetMs'],
        budgetMs: { type: 'integer', minimum: 1, maximum: ASSEMBLY_L2_BUDGET_MS_MAX, scope: 'declaration' }
      }
    }
  }
}

export interface DescribeResult {
  assembly: ReturnType<typeof describeAssembly>
  namespaces: DescribeEntry[]
  docs: { kinds: string[]; schemas: Record<string, unknown> }
  observations: { primitiveCount: number; authoringCount: number; docKindCount: number }
}

const primitiveArgs: Record<
  string,
  {
    names: string[]
    required: string[]
    types?: Record<string, string>
    defaults?: Record<string, unknown>
    schemas?: Record<string, Record<string, unknown>>
  }
> = {
  'draw.shape': { names: ['spec'], required: ['spec'], types: { spec: 'object' } },
  'draw.gradient-at': { names: ['stops', 'at'], required: ['stops', 'at'], types: { stops: 'array', at: 'number' } },
  'draw.gradient-css': {
    names: ['angleDeg', 'stops'],
    required: ['angleDeg', 'stops'],
    types: { angleDeg: 'number', stops: 'array' }
  },
  'draw.color': { names: ['input'], required: ['input'], types: { input: 'string' } },
  'draw.blend': { names: ['name'], required: ['name'], types: { name: 'string' } },
  'draw.transform': {
    names: ['spec'],
    required: ['spec'],
    types: { spec: 'object' },
    schemas: {
      spec: {
        type: 'object',
        properties: {
          x: { type: 'number' },
          y: { type: 'number' },
          scale: { type: 'number' },
          rotation: { type: 'number' },
          originX: { type: 'number' },
          originY: { type: 'number' }
        },
        additionalProperties: false
      }
    },
    defaults: { spec: { x: 0, y: 0, scale: 1, rotation: 0, originX: 0, originY: 0 } }
  },
  'draw.type-lines': { names: ['spec'], required: ['spec'], types: { spec: 'object' } },
  'composite.camera': {
    names: ['spec'],
    required: ['spec'],
    types: { spec: 'object' },
    schemas: {
      spec: {
        type: 'object',
        properties: {
          move: { type: 'string' },
          progress: { type: 'number' },
          amount: { type: 'number' },
          seed: { type: 'number' },
          intensity: { type: 'number' },
          frame: { type: 'integer' }
        },
        required: ['move', 'progress'],
        additionalProperties: false
      }
    },
    defaults: { spec: { seed: 0, intensity: 1 } }
  },
  'composite.parallax': {
    names: ['layers', 'scroll'],
    required: ['layers', 'scroll'],
    types: { layers: 'array', scroll: 'number' }
  },
  'composite.transition': {
    names: ['kind', 'progress', 'rect'],
    required: ['kind', 'progress'],
    types: { kind: 'string', progress: 'number', rect: 'object' },
    defaults: { rect: { width: 0, height: 0 } }
  },
  'composite.reveal': {
    names: ['kind', 'progress', 'rect'],
    required: ['kind', 'progress', 'rect'],
    types: { kind: 'string', progress: 'number', rect: 'object' }
  },
  'audio.beat-grid': {
    names: ['spec'],
    required: ['spec'],
    types: { spec: 'object' },
    schemas: {
      spec: {
        type: 'object',
        properties: {
          bpm: { type: 'number' },
          fps: { type: 'number' },
          offsetFrames: { type: 'integer' },
          durationFrames: { type: 'integer' }
        },
        required: ['bpm', 'fps'],
        additionalProperties: false
      }
    },
    defaults: { spec: { offsetFrames: 0 } }
  },
  'audio.cue-frame': {
    names: ['seconds', 'fps'],
    required: ['seconds', 'fps'],
    types: { seconds: 'number', fps: 'number' }
  },
  'audio.envelope': {
    names: ['spec'],
    required: ['spec'],
    types: { spec: 'object' },
    schemas: {
      spec: {
        type: 'object',
        properties: {
          durationSeconds: { type: 'number' },
          gain: { type: 'number' },
          fadeInSeconds: { type: 'number' },
          fadeOutSeconds: { type: 'number' },
          at: { type: 'number' }
        },
        required: ['durationSeconds', 'at'],
        additionalProperties: false
      }
    },
    defaults: { spec: { gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0 } }
  },
  'audio.mix-level': { names: ['tracks', 'at'], required: ['tracks', 'at'], types: { tracks: 'array', at: 'number' } },
  'audio.beat-quantize': {
    names: ['spec'],
    required: ['spec'],
    types: { spec: 'object' },
    schemas: {
      spec: {
        type: 'object',
        properties: {
          bpm: { type: 'number' },
          fps: { type: 'number' },
          frame: { type: 'integer' },
          offsetFrames: { type: 'integer' },
          direction: { type: 'string', enum: ['nearest', 'floor', 'ceil'] }
        },
        required: ['bpm', 'fps', 'frame'],
        additionalProperties: false
      }
    },
    defaults: { spec: { offsetFrames: 0, direction: 'nearest' } }
  },
  'audio.duck': { names: ['spec'], required: ['spec'], types: { spec: 'object' } },
  'audio.align': {
    names: ['spec'],
    required: ['spec'],
    types: { spec: 'object' },
    schemas: {
      spec: {
        type: 'object',
        properties: {
          cueSeconds: { type: 'number' },
          fps: { type: 'number' },
          bpm: { type: 'number' },
          offsetFrames: { type: 'integer' },
          direction: { type: 'string', enum: ['nearest', 'floor', 'ceil'] }
        },
        required: ['cueSeconds', 'fps', 'bpm'],
        additionalProperties: false
      }
    },
    defaults: { spec: { offsetFrames: 0, direction: 'nearest' } }
  },
  'det.rng': { names: ['seed', 'label'], required: ['seed', 'label'], types: { seed: 'number', label: 'string' } },
  'det.jitter': {
    names: ['seed', 'label', 'index', 'amplitude'],
    required: ['seed', 'label', 'index'],
    types: { seed: 'number', label: 'string', index: 'number', amplitude: 'number' },
    defaults: { amplitude: 1 }
  },
  'det.ease': { names: ['name', 't'], required: ['name', 't'], types: { name: 'string', t: 'number' } },
  'det.spring': { names: ['spec'], required: ['spec'], types: { spec: 'object' } },
  'det.spring-config': { names: ['name'], required: ['name'], types: { name: 'string' } },
  'det.time': { names: ['frame', 'fps'], required: ['frame', 'fps'], types: { frame: 'integer', fps: 'number' } },
  'det.frame-at': {
    names: ['seconds', 'fps'],
    required: ['seconds', 'fps'],
    types: { seconds: 'number', fps: 'number' }
  }
}

const errorCodes: Record<string, string[]> = {
  'draw.shape': ['E_DRAW_SHAPE_SIZE', 'E_DRAW_SEGMENTS', 'E_DRAW_SIDES', 'E_DRAW_SHAPE_KIND'],
  'draw.gradient-at': ['E_DRAW_GRADIENT_STOPS', 'E_DRAW_GRADIENT_AT', 'E_DRAW_COLOR'],
  'draw.gradient-css': ['E_DRAW_GRADIENT_STOPS', 'E_DRAW_ANGLE', 'E_DRAW_COLOR'],
  'draw.color': ['E_DRAW_COLOR'],
  'draw.blend': ['E_DRAW_BLEND'],
  'draw.transform': ['E_DRAW_TRANSFORM', 'E_DRAW_SCALE'],
  'draw.type-lines': ['E_DRAW_TEXT', 'E_DRAW_TEXT_WIDTH', 'E_DRAW_TEXT_OVERFLOW'],
  'composite.camera': [
    'E_COMPOSITE_PROGRESS',
    'E_COMPOSITE_MOVE',
    'E_COMPOSITE_AMOUNT',
    'E_COMPOSITE_FRAME',
    'E_COMPOSITE_INTENSITY'
  ],
  'composite.parallax': ['E_COMPOSITE_SCROLL', 'E_COMPOSITE_LAYERS', 'E_COMPOSITE_FACTOR'],
  'composite.transition': ['E_COMPOSITE_TRANSITION', 'E_COMPOSITE_PROGRESS'],
  'composite.reveal': ['E_COMPOSITE_REVEAL', 'E_COMPOSITE_PROGRESS', 'E_COMPOSITE_RECT'],
  'audio.beat-grid': ['E_AUDIO_BPM', 'E_AUDIO_FPS', 'E_AUDIO_OFFSET', 'E_AUDIO_DURATION', 'E_AUDIO_GRID'],
  'audio.cue-frame': ['E_AUDIO_SECONDS', 'E_AUDIO_FPS'],
  'audio.envelope': ['E_AUDIO_ENVELOPE', 'E_AUDIO_DURATION', 'E_AUDIO_GAIN', 'E_AUDIO_FADE', 'E_AUDIO_FADE_OVERLAP'],
  'audio.mix-level': ['E_AUDIO_TRACKS', 'E_AUDIO_SECONDS', 'E_AUDIO_TRACK'],
  'audio.beat-quantize': ['E_AUDIO_BPM', 'E_AUDIO_FPS', 'E_AUDIO_FRAME', 'E_AUDIO_OFFSET', 'E_AUDIO_DIRECTION'],
  'audio.duck': ['E_AUDIO_TRACKS', 'E_AUDIO_FPS', 'E_AUDIO_FRAME', 'E_AUDIO_DEPTH', 'E_AUDIO_FADE', 'E_AUDIO_TRACK'],
  'audio.align': ['E_AUDIO_SECONDS', 'E_AUDIO_FPS', 'E_AUDIO_BPM', 'E_AUDIO_FRAME', 'E_AUDIO_OFFSET'],
  'det.rng': ['E_DET_SEED', 'E_DET_LABEL'],
  'det.jitter': ['E_DET_AMPLITUDE', 'E_DET_SEED', 'E_DET_LABEL', 'E_DET_INDEX'],
  'det.ease': ['E_EASE_UNKNOWN', 'E_EASE_INPUT'],
  'det.spring': ['E_SPRING_INPUT', 'E_SPRING_FPS', 'E_SPRING_FREQUENCY', 'E_SPRING_DAMPING', 'E_SPRING_FRAME'],
  'det.spring-config': ['E_SPRING_PRESET'],
  'det.time': ['E_TIME_FRAME', 'E_TIME_FPS'],
  'det.frame-at': ['E_TIME_SECONDS', 'E_TIME_FPS']
}

export class PrimitiveCatalogMismatchError extends Error {
  readonly code = 'E_PRIMITIVE_CATALOG_MISMATCH'
  constructor(missing: string[], extra: string[]) {
    super(
      'E_PRIMITIVE_CATALOG_MISMATCH: missing schemas [' +
        missing.join(', ') +
        ']; orphan schemas [' +
        extra.join(', ') +
        ']'
    )
    this.name = 'PrimitiveCatalogMismatchError'
  }
}

export function assertPrimitiveCatalogMatches(builtinNames: readonly string[], schemaNames: readonly string[]): void {
  const schemas = new Set(schemaNames)
  const builtins = new Set(builtinNames)
  const missing = builtinNames.filter((name) => !schemas.has(name))
  const extra = schemaNames.filter((name) => !builtins.has(name))
  if (missing.length > 0 || extra.length > 0) throw new PrimitiveCatalogMismatchError(missing, extra)
}

/** catalog entry parameter schemas are capped at 12 leaf parameters. */
export class PrimitiveParameterLimitError extends Error {
  readonly code = 'E_PRIM_PARAM_BLOAT'
  constructor(name: string, count: number) {
    super('E_PRIM_PARAM_BLOAT: ' + name + ' has ' + count + ' leaf parameters; maximum is 12')
    this.name = 'PrimitiveParameterLimitError'
  }
}

export function assertPrimitiveParameterLimit(name: string, schema: Record<string, unknown>): void {
  const countLeaves = (node: Record<string, unknown>): number => {
    const properties = node.properties
    if (properties && typeof properties === 'object' && !Array.isArray(properties)) {
      const values = Object.values(properties as Record<string, unknown>)
      if (values.length > 0)
        return values.reduce<number>((sum, value) => sum + countLeaves(value as Record<string, unknown>), 0)
    }
    const items = node.items
    if (items && typeof items === 'object' && !Array.isArray(items))
      return countLeaves(items as Record<string, unknown>)
    return 1
  }
  const count = countLeaves(schema)
  if (count > 12) throw new PrimitiveParameterLimitError(name, count)
}
function readSchema(file: string): unknown {
  return JSON.parse(
    readFileSync(new URL('../../../engine/schema/src/json-schema/docs/' + file, import.meta.url), 'utf8')
  ) as unknown
}

const AUTHORING_EXAMPLES: Record<string, string> = {
  geometry: 'packages/sdk/api/examples/authoring/shape-basic',
  figure: 'packages/sdk/api/examples/authoring/figure-basic',
  typography: 'packages/sdk/api/examples/authoring/type-title',
  shading: 'packages/sdk/api/examples/authoring/raster-chain',
  motion: 'packages/sdk/api/examples/authoring/motion-basic'
}

const docSchemaFiles: Record<string, string> = {
  shape: 'shape-doc.schema.json',
  figure: 'figure-doc.schema.json',
  type: 'type-doc.schema.json',
  'raster-chain': 'raster-chain-doc.schema.json',
  character: 'character-doc.schema.json',
  timeline: 'timeline-doc.schema.json',
  'camera-plan': 'camera-doc.schema.json',
  stage: 'stage-doc.schema.json',
  motion: 'motion-doc.schema.json',
  'audio-score': 'audio-score-doc.schema.json',
  play: 'play-doc.schema.json'
}

export function describe(query?: string): DescribeResult {
  assertPrimitiveCatalogMatches(
    BUILTIN_PRIMITIVES.map((spec) => spec.name),
    Object.keys(primitiveArgs)
  )
  const entries: DescribeEntry[] = BUILTIN_PRIMITIVES.map((spec) => {
    const [namespace, member] = spec.name.split('.') as [string, string]
    const args = primitiveArgs[spec.name]
    if (!args) throw new Error('missing describe parameter schema: ' + spec.name)
    const params = {
      type: 'object',
      properties: Object.fromEntries(
        args.names.map((name) => [name, args.schemas?.[name] ?? { type: args.types?.[name] ?? 'object' }])
      ),
      required: args.required,
      additionalProperties: false
    }
    assertPrimitiveParameterLimit(spec.name, params)
    return {
      namespace,
      member,
      params,
      defaults: args.defaults ?? {},
      returns: { type: 'unknown', description: spec.summary ?? 'See the executable example.' },
      determinism: 'Pure function: same explicit arguments produce the same result; no wall clock or cross-call state.',
      errors: errorCodes[spec.name] ?? [],
      since: '0.1.0',
      examples: ['packages/sdk/api/examples/primitives/' + namespace + '-basic'],
      summary: spec.summary ?? ''
    }
  })
  const authoring = JSON.parse(
    readFileSync(new URL('../../../engine/authoring/catalog.json', import.meta.url), 'utf8')
  ) as { members: Array<Record<string, unknown>> }
  const members: DescribeEntry[] = authoring.members.map((entry) => {
    const name = String(entry.name)
    const [namespace = '', member = ''] = name.split('.')
    return {
      namespace,
      member,
      params: entry.params as Record<string, unknown>,
      defaults: entry.defaults as Record<string, unknown>,
      returns: { type: 'object', description: String(entry.summary) },
      determinism: String(entry.level) + ' authoring solve; explicit inputs, no wall clock.',
      errors: entry.errors as string[],
      since: String(entry.since),
      examples: [AUTHORING_EXAMPLES[String(entry.dir)] as string],
      summary: String(entry.summary)
    }
  })
  const queryText = query?.trim()
  const all = [...entries, ...members]
  const filtered = queryText
    ? all.filter((x) => x.namespace === queryText || x.namespace.startsWith(queryText + '.') || x.member === queryText)
    : all
  const docs = {
    kinds: [...AUTHORING_DOC_KINDS],
    schemas: Object.fromEntries(AUTHORING_DOC_KINDS.map((kind) => [kind, readSchema(docSchemaFiles[kind] as string)]))
  }
  return {
    assembly: describeAssembly(),
    namespaces: filtered,
    docs,
    observations: { primitiveCount: entries.length, authoringCount: members.length, docKindCount: docs.kinds.length }
  }
}

export const describeToolchain = describe
