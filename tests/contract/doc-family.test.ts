import test from 'node:test'
import assert from 'node:assert/strict'
import {
  checkDocResult,
  projectSchema,
  VARIANT_MAX_SETS,
  AUTHORING_DOC_KINDS,
  collectVariantSelections
} from '@framegantry/schema'
import {
  defineCharacterDoc,
  defineTimelineDoc,
  defineStageDoc,
  defineCameraPlanDoc,
  defineMotionDoc,
  defineAudioScoreDoc,
  definePlayDoc
} from '@framegantry/schema'

/**
 * D4 的契约面：七份资产文档各自一条 CT-（§5.8 出口条件「每类文档至少一条 CT- 在案」）。
 *
 * 每条用例都判三件事，缺一件都不算「文档可用」：
 *  1 `define*Doc` 能用（结构校验）；
 *  2 `checkDoc` 通过（语义闭包）；
 *  3 **序列化往返逐字节相等**（纯数据可哈希：serialize → deserialize → serialize 同一个串）。
 */

/** 往返判据：三份串必须逐字节相等（不是「深相等」——格式也要稳定）。 */
function assertRoundTrip(doc: unknown): string {
  const first = JSON.stringify(doc)
  const second = JSON.stringify(JSON.parse(first))
  assert.equal(second, first, 'serialize → deserialize → serialize 必须逐字节相等')
  return first
}

const character = {
  kind: 'character',
  id: 'hero',
  schemaVersion: '1.0.0',
  variants: { season: { options: ['summer', 'winter'], select: 'winter' } },
  atlas: {
    image: 'atlas/hero.png',
    regions: [{ name: 'head', x: 0, y: 0, w: 32, h: 32 }]
  },
  bones: [
    { id: 'root', length: 0 },
    { id: 'torso', parent: 'root', length: 40 },
    { id: 'head', parent: 'torso', length: 12, rotation: 0 }
  ],
  slots: [{ id: 'face', bone: 'head', order: 1, attachment: 'headShot' }],
  attachments: { headShot: { region: 'head' } },
  animations: {
    idle: {
      durationFrames: 24,
      bones: {
        head: [
          { t: 0, rotation: 0 },
          { t: 12, rotation: 6 }
        ]
      }
    }
  },
  params: { expression: 'neutral' }
}

test('CT-DOCFAMILY-01 CharacterDoc：define → checkDoc → 往返逐字节相等', () => {
  const doc = defineCharacterDoc(character)
  const result = checkDocResult(doc)
  assert.equal(result.ok, true, JSON.stringify(result))
  assertRoundTrip(doc)
  // 引用完整性：改坏一根骨的父引用必须被拒（E_DOC_DANGLING + 指针）
  const broken = { ...doc, bones: [...doc.bones, { id: 'tail', parent: 'missing', length: 5 }] }
  const bad = checkDocResult(broken)
  assert.equal(bad.ok, false)
  assert.ok(bad.ok === false && bad.errors.some((e) => e.code === 'E_DOC_DANGLING' && e.path.startsWith('/bones')))
})

const timeline = {
  kind: 'timeline',
  id: 'opening',
  schemaVersion: '1.0.0',
  variants: {},
  durationFrames: 48,
  beats: { bpm: 120, offsetSeconds: 0, snap: 'beat' },
  tracks: [
    {
      id: 'title',
      kind: 'value',
      bind: 'titleSlot',
      clips: [
        {
          from: 0,
          to: 24,
          keys: [
            { t: 0, value: 0 },
            { t: 23, value: 1 }
          ]
        }
      ]
    },
    { id: 'music', kind: 'audio', bind: 'audioSlot', clips: [{ from: 0, to: 48, keys: [{ t: 0, value: 0.8 }] }] }
  ]
}

test('CT-DOCFAMILY-02 TimelineDoc：define → checkDoc → 往返；一槽一绑被拒', () => {
  const doc = defineTimelineDoc(timeline)
  const result = checkDocResult(doc)
  assert.equal(result.ok, true, JSON.stringify(result))
  assertRoundTrip(doc)
  const rebound = {
    ...doc,
    tracks: [doc.tracks[0], { ...doc.tracks[1], id: 'music2', bind: 'titleSlot' }]
  }
  const bad = checkDocResult(rebound)
  assert.equal(bad.ok, false)
  assert.ok(bad.ok === false && bad.errors.some((e) => e.code === 'E_DOC_SLOT_REBOUND'))
})

const camera = {
  kind: 'camera-plan',
  id: 'dolly-in',
  schemaVersion: '1.0.0',
  variants: {},
  rig: { kind: 'dolly', distance: 6 },
  target: { kind: 'entity', nodeId: 'hero' },
  damping: { position: 0.2, rotation: 0.1 },
  fov: [35, 50],
  shake: { amplitude: 0.4, frequency: 1.5, seed: 7 },
  span: [0, 48]
}

test('CT-DOCFAMILY-03 CameraDoc：define → checkDoc → 往返；fov 顺序与 seed 必带可判', () => {
  const doc = defineCameraPlanDoc(camera)
  const result = checkDocResult(doc)
  assert.equal(result.ok, true, JSON.stringify(result))
  assertRoundTrip(doc)
  const badFov = checkDocResult({ ...doc, fov: [50, 35] })
  assert.equal(badFov.ok, false)
  assert.ok(badFov.ok === false && badFov.errors.some((e) => e.code === 'E_DOC_FOV_ORDER'))
  // 抖动没有 seed：结构层直接拒（E_CAMERA_PLAN_DOC_SHAPE + /shake/seed 指针），
  // 不会被悄悄当成「无抖动」——第二批留下的登记项在本批收口。
  assert.throws(
    () => defineCameraPlanDoc({ ...camera, shake: { amplitude: 1, frequency: 2 } }),
    (err: Error & { code?: string }) => err.code === 'E_CAMERA_PLAN_DOC_SHAPE' && err.message.startsWith('/shake/seed')
  )
})

const stage = {
  kind: 'stage',
  id: 'hall',
  schemaVersion: '1.0.0',
  variants: {},
  units: 'm',
  modules: [{ kind: 'wall', params: { width: 8, height: 4 }, grid: { cols: 2, rows: 1, spacing: [4, 0] } }],
  instances: [{ count: 2, step: [2, 0, 0], kind: 'linear' }],
  material: { grade: 'matte', base: 'color.surface' },
  lights: { kind: 'three-point' }
}

test('CT-DOCFAMILY-04 StageDoc：define → checkDoc → 往返', () => {
  const doc = defineStageDoc(stage)
  const result = checkDocResult(doc)
  assert.equal(result.ok, true, JSON.stringify(result))
  assertRoundTrip(doc)
  assert.equal(checkDocResult({ ...doc, instances: [{ count: 1, step: [1, 0, 0], kind: 'ring' }] }).ok, false)
})

const motion = {
  kind: 'motion',
  id: 'pop',
  schemaVersion: '1.0.0',
  variants: {},
  fps: 24,
  tracks: [
    {
      target: 'scale',
      keys: [
        { at: 0, value: 0 },
        { at: 12, value: 1 }
      ],
      interp: 'smooth'
    },
    {
      target: 'opacity',
      keys: [
        { at: 0, value: 0 },
        { at: 6, value: 1 }
      ]
    }
  ]
}

test('CT-DOCFAMILY-05 MotionDoc：define → checkDoc → 往返；同目标重复被拒', () => {
  const doc = defineMotionDoc(motion)
  const result = checkDocResult(doc)
  assert.equal(result.ok, true, JSON.stringify(result))
  assertRoundTrip(doc)
  const dup = { ...doc, tracks: [doc.tracks[0], { ...doc.tracks[1], target: 'scale' }] }
  assert.equal(checkDocResult(dup).ok, false)
})

const audioScore = {
  kind: 'audio-score',
  id: 'bed',
  schemaVersion: '1.0.0',
  variants: {},
  durationFrames: 48,
  cues: [{ at: 0, asset: 'audio/theme.mp3', gain: 0.8, fadeIn: 6, fadeOut: 6 }],
  loudness: { target: -16, truePeak: -1 }
}

test('CT-DOCFAMILY-06 AudioScoreDoc：define → checkDoc → 往返', () => {
  const doc = defineAudioScoreDoc(audioScore)
  const result = checkDocResult(doc)
  assert.equal(result.ok, true, JSON.stringify(result))
  assertRoundTrip(doc)
  assert.equal(checkDocResult({ ...doc, cues: [{ at: 60, asset: 'a.mp3' }] }).ok, false, '越界 cue 必须被拒')
})

const play = {
  kind: 'play',
  id: 'runner',
  schemaVersion: '1.0.0',
  variants: {},
  durationFrames: 240,
  fps: 24,
  rules: { gravity: -9.8, speed: 4, jump: 6 },
  spawn: { anchor: 'feet', count: 1, at: [0, 0, 0] },
  budget: { particles: 512, entities: 4 }
}

test('CT-DOCFAMILY-07 PlayDoc：define → checkDoc → 往返；预算低于生成数被拒', () => {
  const doc = definePlayDoc(play)
  const result = checkDocResult(doc)
  assert.equal(result.ok, true, JSON.stringify(result))
  assertRoundTrip(doc)
  // 生成 2 个实体但预算只给 1 个 → checkDoc 拒（E_DOC_BUDGET）
  const overBudget = { ...doc, spawn: { ...doc.spawn, count: 2 }, budget: { particles: 0, entities: 1 } }
  const bad = checkDocResult(overBudget)
  assert.equal(bad.ok, false)
  assert.ok(bad.ok === false && bad.errors.some((e) => e.code === 'E_DOC_BUDGET'))
})

test('CT-DOCFAMILY-08 变体集：≤3 组、选择进 V 集合、未知 kind 被拒、文档不进 Project', () => {
  assert.equal(VARIANT_MAX_SETS, 3)
  assert.equal(AUTHORING_DOC_KINDS.length, 11, '11 类文档（4 装配 + 7 资产）')
  // 4 组变体 → 结构拒（错误码是 E_<KIND>_DOC_SHAPE，消息是 JSON 指针）
  assert.throws(
    () =>
      defineStageDoc({
        ...stage,
        variants: { a: { options: ['x'] }, b: { options: ['x'] }, c: { options: ['x'] }, d: { options: ['x'] } }
      }),
    (err: Error & { code?: string }) => err.code === 'E_STAGE_DOC_SHAPE' && err.message.startsWith('/variants'),
    '4 组变体必须被 E_STAGE_DOC_SHAPE 拒，指针指到 /variants'
  )
  // select 不在 options → 结构拒
  assert.throws(
    () => defineMotionDoc({ ...motion, variants: { s: { options: ['a'], select: 'b' } } }),
    (err: Error & { code?: string }) => err.code === 'E_MOTION_DOC_SHAPE' && err.message.startsWith('/variants/s')
  )
  // 未知 kind → E_DOC_KIND（不是「尽力解析」）
  const unknown = checkDocResult({ kind: 'storyboard', id: 'x' })
  assert.equal(unknown.ok, false)
  assert.ok(unknown.ok === false && unknown.errors[0]?.code === 'E_DOC_KIND')

  // V 集合的稳定形式：键排序、select ?? options[0]
  const selections = collectVariantSelections([
    { kind: 'character', id: 'hero', variants: { season: { options: ['summer', 'winter'], select: 'winter' } } },
    { kind: 'stage', id: 'hall', variants: { grade: { options: ['matte', 'gloss'] } } }
  ])
  assert.deepEqual(selections, { 'hall#grade': 'matte', 'hero#season': 'winter' })

  // 文档不进 Project：项目契约的字段集合里没有任何文档字段
  const projectFields = Object.keys(projectSchema.shape)
  assert.equal(projectFields.includes('documents'), false)
  assert.equal(projectFields.includes('docs'), false)
  assert.equal(projectFields.length, 12, 'Project 仍是 12 字段')
})

/**
 * 铁律 3 的机器判据：**必带 variants**（允许 `{}`，但不许省字段）。
 * 七份资产文档各试一次——省字段时错误码必须是各自的 `E_<KIND>_DOC_SHAPE`，指针指到 `/variants`。
 */
test('CT-DOCFAMILY-09 资产文档必带 variants（允许 {}，缺字段即拒）', () => {
  const cases: Array<[string, (doc: unknown) => unknown, Record<string, unknown>]> = [
    ['character', defineCharacterDoc, character],
    ['timeline', defineTimelineDoc, timeline],
    ['camera-plan', defineCameraPlanDoc, camera],
    ['stage', defineStageDoc, stage],
    ['motion', defineMotionDoc, motion],
    ['audio-score', defineAudioScoreDoc, audioScore],
    ['play', definePlayDoc, play]
  ]
  for (const [kind, define, sample] of cases) {
    const withoutVariants = { ...sample }
    delete (withoutVariants as Record<string, unknown>).variants
    assert.throws(
      () => define(withoutVariants),
      (err: Error & { code?: string }) =>
        err.code === 'E_' + kind.toUpperCase().replace(/-/g, '_') + '_DOC_SHAPE' && err.message.startsWith('/variants'),
      kind + ' 缺 variants 必须被结构层拒，且指针落在 /variants'
    )
    // 空对象合法（「这份文档没有变体」是真实值）
    assert.doesNotThrow(() => define({ ...sample, variants: {} }), kind + ' 允许 variants: {}')
    // checkDoc 那条入口是**另一个错误码**：它走 authoringDocSchema 的判别联合，
    // 结构错误统一归 E_DOC_SHAPE（指针仍是 /variants），不是 E_<KIND>_DOC_SHAPE。
    const viaCheckDoc = checkDocResult(withoutVariants)
    assert.equal(viaCheckDoc.ok, false)
    assert.ok(
      viaCheckDoc.ok === false && viaCheckDoc.errors.some((e) => e.code === 'E_DOC_SHAPE' && e.path === '/variants'),
      kind + ' 缺 variants 经 checkDoc 必须是 E_DOC_SHAPE@/variants，实际 ' + JSON.stringify(viaCheckDoc)
    )
  }
})
