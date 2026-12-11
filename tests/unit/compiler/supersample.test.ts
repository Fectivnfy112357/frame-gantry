import test from 'node:test'
import assert from 'node:assert/strict'
import { renderHostHtml, domAdapter, PIXI_SUPERSAMPLE_N, THREE_SUPERSAMPLE_N } from '@framegantry/compiler'
import {
  SUPERSAMPLE_N,
  SUPERSAMPLE_POLICY,
  SUPERSAMPLE_PAGE_INLINE,
  supersampleFor,
  supersampleEnabled,
  downsampleBoxRgba
} from '@framegantry/compiler'
import type { RenderPlan } from '@framegantry/schema'

function plan(): RenderPlan {
  return {
    planVersion: '0.3.0',
    sdkVersion: '0.1.1',
    fps: 24,
    compositionId: 'c',
    compositionWidth: 640,
    compositionHeight: 480,
    outputWidth: 640,
    outputHeight: 480,
    reproStrategy: 'none',
    durationFrames: 48,
    seed: 1,
    components: [],
    cuts: [],
    expectedBlack: [],
    frameAttribution: { kind: 'ranges', ranges: [] },
    thresholds: {},
    assets: [],
    envRequirement: { requiresWebGL: false, requiresThree: false, requiresPixi: false, browserPathVar: 'none' },
    renderMode: 'standard',
    gates: [],
    encodeSpec: {},
    envDrift: false,
    roundingLog: []
  } as unknown as RenderPlan
}

const base = {
  instancePath: 'shot.open',
  componentId: 'shot.open',
  globalName: '__c0',
  startFrame: 0,
  endFrame: 47,
  instanceSeed: 7,
  slots: {},
  allowedTokens: [],
  layer: 3
}

/**
 * §9-7 的开启范围：只有 D2 矢量路径所在的模态（DOM）拿 4×4；three / pixi 保持 1。
 * 三个适配器各自的常量与策略表必须一致，否则「开关写在哪」会分叉。
 */
test('UT-SS-01 采样格策略：DOM=4，three/pixi/mixed=1，且与三个适配器的声明一致', () => {
  assert.equal(SUPERSAMPLE_N, 4)
  assert.equal(SUPERSAMPLE_POLICY.dom, 4)
  assert.equal(SUPERSAMPLE_POLICY.pixi, 1)
  assert.equal(SUPERSAMPLE_POLICY.three, 1)
  assert.equal(SUPERSAMPLE_POLICY.mixed, 1)
  assert.equal(domAdapter.supersample, SUPERSAMPLE_POLICY.dom)
  assert.equal(PIXI_SUPERSAMPLE_N, SUPERSAMPLE_POLICY.pixi)
  assert.equal(THREE_SUPERSAMPLE_N, SUPERSAMPLE_POLICY.three)
  // 未知/缺失模态按 1 处理：宁可少开，也不扩到未开启的段
  assert.equal(supersampleFor(undefined), 1)
  assert.equal(supersampleFor('unknown'), 1)
  assert.equal(supersampleEnabled(['pixi', 'three']), false)
  assert.equal(supersampleEnabled(['three', 'dom']), true)
})

/** 固定 4×4 采样点 + 预乘平均：整块不透明与整块半透明的两格必须给出可手算的值。 */
test('UT-SS-02 downsampleBoxRgba：预乘平均可手算，越界输入具名报错', () => {
  // 2×2 输出、n=2 → 4×4 源。左上一格全红 255、右上一格 alpha=0（全透明黑）
  const src = new Uint8Array(4 * 4 * 4)
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 2; x++) {
      const i = (y * 4 + x) * 4
      src[i] = 255
      src[i + 1] = 0
      src[i + 2] = 0
      src[i + 3] = 255
    }
  }
  const out = downsampleBoxRgba(src, 2, 2, 2)
  assert.deepEqual([...out.slice(0, 4)], [255, 0, 0, 255])
  // 全透明的那一格：alpha 0，颜色不得从邻居渗过来（预乘平均的意义）
  assert.deepEqual([...out.slice(4, 8)], [0, 0, 0, 0])

  // 半透明的一半 + 不透明的一半：alpha 平均 128，颜色按权重仍是红
  const half = new Uint8Array(4 * 4 * 4)
  for (let y = 0; y < 2; y++) {
    for (let x = 0; x < 2; x++) {
      const i = (y * 4 + x) * 4
      const opaque = x === 0
      half[i] = 255
      half[i + 3] = opaque ? 255 : 0
    }
  }
  const outHalf = downsampleBoxRgba(half, 2, 2, 2)
  // 左格：两列不透明 + 两列透明 → alpha = 510/4 = 128；颜色仍按预乘权重是红（不是 128 灰）
  assert.equal(outHalf[3], 128)
  assert.equal(outHalf[0], 255)
  // 右格：四个样本全透明 → alpha 0
  assert.equal(outHalf[7], 0)

  assert.throws(() => downsampleBoxRgba(src, 0, 2, 2), /E_SUPERSAMPLE_SIZE/)
  assert.throws(() => downsampleBoxRgba(src, 2, 2, 0), /E_SUPERSAMPLE_N/)
  assert.throws(() => downsampleBoxRgba(new Uint8Array(3), 2, 2, 2), /E_SUPERSAMPLE_BUFFER/)
})

/**
 * 页面侧注入的那段源码必须与 Node 侧同一套算式：否则「同机两次一致」会掩盖
 * 「页面降采样与校验用的降采样不是一件事」。
 */
test('UT-SS-03 页面源码与 Node 侧逐字节一致，且是单行（G7 行数约束）', () => {
  assert.equal(SUPERSAMPLE_PAGE_INLINE.includes('\n'), false)
  assert.equal(SUPERSAMPLE_PAGE_INLINE.includes('//'), false)
  const factory = new Function('return ' + SUPERSAMPLE_PAGE_INLINE)() as (n: number) => {
    n: number
    downsample: (src: Uint8Array, w: number, h: number) => Uint8Array
  }
  const api = factory(4)
  assert.equal(api.n, 4)
  let seed = 12345
  const rnd = () => {
    seed = (seed * 1103515245 + 12345) % 2147483648
    return seed % 256
  }
  const w = 3
  const h = 2
  const src = new Uint8Array(w * 4 * h * 4 * 4)
  for (let i = 0; i < src.length; i++) src[i] = rnd()
  assert.deepEqual([...api.downsample(src, w, h)], [...downsampleBoxRgba(src, w, h, 4)])
})

/**
 * 接线：模态必须下到页面（`m`），超采样段源码只占**一行**（宿主结构行数贴着 G7 的 300 行线），
 * 且 ctx 上暴露的是「按模态取」而不是「恒有」。
 */
test('UT-SS-04 宿主接线：模态下传、ctx.supersample 按模态取、注入只占一行', () => {
  const html = renderHostHtml({
    plan: plan(),
    instances: [
      { ...base, modality: 'dom' },
      { ...base, instancePath: 'shot.orbit', modality: 'three' }
    ],
    scriptFiles: [],
    extraCss: ''
  })
  assert.ok(html.includes('"m":"dom"'))
  assert.ok(html.includes('"m":"three"'))
  assert.ok(html.includes('supersample: o.ss || null'))
  assert.ok(html.includes('function supersampleFor(m)'))
  const lines = html.split('\n').filter((l) => l.includes('__fgCreateSupersample'))
  assert.equal(lines.length, 1, '超采样段源码必须只占一行（多行会把既有工程推过 G7 的 300 行线）')
})
