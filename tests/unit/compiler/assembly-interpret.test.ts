import test from 'node:test'
import assert from 'node:assert/strict'
import { ASSEMBLY_VERSION } from '@framegantry/schema'
import type { AssemblyDoc, ComponentManifest, InputSpec } from '@framegantry/schema'
import { checkInputs } from '@framegantry/registry'
import type { AssemblyResolution } from '@framegantry/registry'
import { checkSlotArm, checkSolveArm, checkStageArm, interpretAssembly } from '@framegantry/compiler'

function manifest(over: Partial<ComponentManifest> = {}): ComponentManifest {
  return {
    manifestVersion: '1.2.0',
    id: 'effect.pulse',
    version: '1.0.0',
    granularity: 'effect',
    modality: 'dom',
    inputs: [],
    children: null,
    themeTokens: { consumes: ['color.surface'] },
    assets: [],
    license: null,
    timing: {},
    randomness: { usesSeed: false },
    acceptance: {},
    capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: false, perFrameRender: false },
    drawContract: { perFrameRender: false, awaitReady: true, deterministic: true },
    failureHints: {},
    ...over
  } as ComponentManifest
}

function node(over: Record<string, unknown> = {}) {
  return { path: 'a', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom', ...over } as never
}

function resolution(
  components: Array<{ path: string; manifest: ComponentManifest; stage?: string }>
): AssemblyResolution {
  return {
    ok: true,
    faults: [],
    components: components.map((c) => ({
      declaredPath: c.path,
      instancePath: c.path,
      id: c.manifest.id,
      version: c.manifest.version,
      stage: c.stage ?? 'dom',
      dir: '/tmp/' + c.path,
      rootKind: 'project' as const,
      manifest: c.manifest
    })),
    roots: [{ kind: 'project', path: '/tmp' }],
    extras: []
  }
}

function doc(components: unknown[], extra: Record<string, unknown> = {}): AssemblyDoc {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'assembly', width: 320, height: 180, fps: 30, durationFrames: 30, seed: 1 },
    theme: { base: 'dark-grid' },
    components: components as never,
    ...extra
  } as AssemblyDoc
}

test('装配和预检对引用、缺省和空值使用相同的值判据', () => {
  for (const type of ['asset-ref', 'component-ref', 'text'] as const) {
    const inputs = [{ name: 'target', required: false, type }]
    for (const value of [undefined, null, '', 'ref', 123]) {
      const slots = { target: value }
      const expected = value === null || value === 123 ? 1 : 0
      assert.equal(checkInputs(inputs, slots, 'a').length, expected)
      assert.equal(checkSlotArm(node({ slots }), manifest({ inputs }), '/a').length, expected)
    }
  }
})

test('UT 阶段臂：声明的阶段必须是清单允许的那一档，能力旗标必须齐', () => {
  const three = checkStageArm(node({ stage: 'three' }), manifest(), '/components/0')
  assert.equal(three[0]!.code, 'E_ASM_STAGE_MISMATCH')
  assert.equal(three[0]!.pointer, '/components/0/stage')

  const pixiNoFlag = checkStageArm(node({ stage: 'pixi' }), manifest({ modality: 'pixi' }), '/components/0')
  assert.equal(pixiNoFlag.length, 1)
  assert.match(pixiNoFlag[0]!.what, /requiresPixi/)

  const ok = checkStageArm(
    node({ stage: 'pixi' }),
    manifest({
      modality: 'pixi',
      capabilities: { requiresWebGL: false, requiresThree: false, requiresPixi: true, perFrameRender: false }
    }),
    '/components/0'
  )
  assert.deepEqual(ok, [])
})

test('UT 槽位臂：未知键、缺必填、越界、枚举外都在声明期拒绝', () => {
  const inputs: InputSpec[] = [
    { name: 'title', type: 'text', required: true, maxLength: 8 },
    { name: 'count', type: 'number', required: false, range: [0, 5] },
    { name: 'mode', type: 'enum', required: false, enum: ['a', 'b'] }
  ]
  const m = manifest({ inputs })
  const unknown = checkSlotArm(node({ slots: { nope: 1 } }), m, '/components/0')
  assert.equal(unknown[0]!.code, 'E_ASM_SLOT_UNKNOWN')
  assert.equal(unknown[0]!.pointer, '/components/0/slots/nope')

  const missing = checkSlotArm(node({ slots: {} }), m, '/components/0')
  assert.equal(missing[0]!.code, 'E_ASM_SLOT_MISSING')

  const tooLong = checkSlotArm(node({ slots: { title: '123456789' } }), m, '/components/0')
  assert.equal(tooLong[0]!.code, 'E_ASM_SLOT_RANGE')

  const outOfRange = checkSlotArm(node({ slots: { title: 'ok', count: 9 } }), m, '/components/0')
  assert.equal(outOfRange[0]!.code, 'E_ASM_SLOT_RANGE')

  const badEnum = checkSlotArm(node({ slots: { title: 'ok', mode: 'c' } }), m, '/components/0')
  assert.equal(badEnum[0]!.code, 'E_ASM_SLOT_ENUM')

  assert.deepEqual(checkSlotArm(node({ slots: { title: 'ok', count: 3, mode: 'a' } }), m, '/components/0'), [])
})

test('UT 求解臂：L1 要误差界，L2 要预算，L0 不接受误差界/预算', () => {
  const unbounded = checkSolveArm(node({ solve: { level: 'L1' } }), '/components/0')
  assert.equal(unbounded[0]!.code, 'E_ASM_SOLVE_UNBOUNDED')

  const noBudget = checkSolveArm(node({ solve: { level: 'L2' } }), '/components/0')
  assert.equal(noBudget[0]!.code, 'E_ASM_SOLVE_BUDGET')

  const overspec = checkSolveArm(node({ solve: { level: 'L0', errorBound: 0.1 } }), '/components/0')
  assert.equal(overspec[0]!.code, 'E_ASM_SOLVE_OVERSPEC')

  assert.deepEqual(checkSolveArm(node({ solve: { level: 'L1', errorBound: 0.1 } }), '/components/0'), [])
})

test('SIL-QC-01 静默失败被拦住：超预算不降级、错阶段不换臂、未知槽位不吞掉', () => {
  // 正向夹具：合法输入确实不报（否则「什么都拦」也能通过下面的断言）
  const clean = interpretAssembly(
    doc([{ path: 'a', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom' }]),
    resolution([{ path: 'a', manifest: manifest() }])
  )
  assert.deepEqual(clean.faults, [])

  // 1 超预算：必须拒绝，不能静默按上限或 L1 跑
  const overBudget = interpretAssembly(
    doc([
      {
        path: 'a',
        component: { id: 'effect.pulse', version: '1.0.0' },
        stage: 'dom',
        solve: { level: 'L2', budgetMs: 999 }
      }
    ]),
    resolution([{ path: 'a', manifest: manifest() }])
  )
  assert.equal(overBudget.faults[0]!.code, 'E_ASM_SOLVE_BUDGET')

  // 2 错阶段：不静默退回 dom
  const wrongStage = interpretAssembly(
    doc([{ path: 'a', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'three' }]),
    resolution([{ path: 'a', manifest: manifest() }])
  )
  assert.equal(wrongStage.faults[0]!.code, 'E_ASM_STAGE_MISMATCH')

  // 3 未知槽位：不静默丢弃
  const unknownSlot = interpretAssembly(
    doc([{ path: 'a', component: { id: 'effect.pulse', version: '1.0.0' }, stage: 'dom', slots: { ghost: 1 } }]),
    resolution([{ path: 'a', manifest: manifest() }])
  )
  assert.ok(unknownSlot.faults.some((f) => f.code === 'E_ASM_SLOT_UNKNOWN'))
})
