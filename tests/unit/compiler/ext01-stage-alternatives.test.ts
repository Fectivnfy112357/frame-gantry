import test from 'node:test'
import assert from 'node:assert/strict'
import { checkStageArm } from '@framegantry/compiler'
import type { ComponentManifest } from '@framegantry/schema'

// UT-EXT-01：装配阶段拒绝时，建议臂不得自指（被拒的那一档不能再出现在建议里）。
// 错误码与指针不变：只改建议文案，不改准入判定。

function manifest(over: Partial<ComponentManifest> = {}): ComponentManifest {
  return {
    manifestVersion: '1.2.0',
    id: 'effect.pulse',
    version: '1.0.0',
    granularity: 'effect',
    modality: 'dom',
    inputs: [],
    children: null,
    themeTokens: { consumes: [] },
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

function node(stage: string) {
  return { path: 'a', component: { id: 'effect.pulse', version: '1.0.0' }, stage } as never
}

const caps = (over: Partial<ComponentManifest['capabilities']>) => ({
  requiresWebGL: false,
  requiresThree: false,
  requiresPixi: false,
  perFrameRender: false,
  ...over
})

test('UT-EXT-01-01 three 被拒时建议臂不含 three，错误码与指针不变', () => {
  const faults = checkStageArm(node('three'), manifest({ modality: 'three', capabilities: caps({}) }), '/components/0')
  assert.equal(faults.length, 1)
  assert.equal(faults[0]!.code, 'E_ASM_STAGE_MISMATCH')
  assert.equal(faults[0]!.pointer, '/components/0/stage')
  const text = faults[0]!.alternatives.join(' | ')
  assert.ok(!text.includes('three'), '建议臂不得自指（three 已被拒）：' + text)
  assert.ok(text.includes('requiresThree'), '仍要告诉作者缺哪个能力旗标：' + text)
})

test('UT-EXT-01-02 mixed 模态缺 requiresThree：建议臂只给能力齐的阶段', () => {
  const faults = checkStageArm(node('three'), manifest({ modality: 'mixed', capabilities: caps({}) }), '/components/0')
  const text = faults[0]!.alternatives.join(' | ')
  assert.ok(!text.includes('three'), 'three 已被拒，不得再建议 three：' + text)
  assert.ok(!text.includes('pixi') && !text.includes('raster'), '缺 requiresPixi 的阶段同样不能进建议臂：' + text)
  assert.ok(text.includes('dom'), 'dom 不需要能力旗标，应留在建议臂：' + text)
})

test('UT-EXT-01-03 requiresPixi 缺失时建议臂不含 pixi/raster（否则改了还会再被同一条规则拒）', () => {
  const faults = checkStageArm(node('pixi'), manifest({ modality: 'pixi', capabilities: caps({}) }), '/components/0')
  assert.equal(faults[0]!.code, 'E_ASM_STAGE_MISMATCH')
  const text = faults[0]!.alternatives.join(' | ')
  assert.ok(!text.includes('pixi'), 'pixi 已被拒：' + text)
  assert.ok(!text.includes('raster'), 'raster 同样要 requiresPixi：' + text)
  assert.ok(text.includes('requiresPixi'), '仍要说明缺哪个旗标：' + text)
})

test('UT-EXT-01-04 反例：能力齐时不得放宽判定（合法组合仍然不报）', () => {
  const ok = checkStageArm(
    node('pixi'),
    manifest({ modality: 'pixi', capabilities: caps({ requiresPixi: true }) }),
    '/components/0'
  )
  assert.deepEqual(ok, [])
})
