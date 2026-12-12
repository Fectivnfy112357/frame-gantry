import test from 'node:test'
import assert from 'node:assert/strict'
import { renderHostHtml } from '@framegantry/compiler'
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
 * B10：消费 P1 的两个新契约。缺省时**必须与今天逐位一致**——所以断言的是
 * 「没有 rect/layout 时标记形态不变」，而不是「也加了个空属性」。
 */
test('UT-HOST-01 无 rect 无 layout → 实例标记与今天完全一致', () => {
  const html = renderHostHtml({ plan: plan(), instances: [base], scriptFiles: [], extraCss: '' })
  assert.ok(html.includes('<div class="__inst" id="__inst_0" data-instance="shot.open" style="z-index:3"></div>'))
  assert.equal(html.includes('transform:scale'), false)
})

test('UT-HOST-02 rect 只摆位：实例盒变成该矩形，内容不缩放（设计空间仍是 1:1）', () => {
  const html = renderHostHtml({
    plan: plan(),
    instances: [{ ...base, rect: { x: 32, y: 16, w: 320, h: 240 } }],
    scriptFiles: [],
    extraCss: ''
  })
  assert.ok(html.includes('left:32px'), html)
  assert.ok(html.includes('top:16px'), html)
  assert.ok(html.includes('width:320px'), html)
  assert.ok(html.includes('height:240px'), html)
  assert.equal(html.includes('transform:scale'), false)
})

test('UT-HOST-03 layout 声明了设计空间才缩放：box/design 的比值注入 transform', () => {
  const html = renderHostHtml({
    plan: plan(),
    instances: [
      {
        ...base,
        rect: { x: 0, y: 0, w: 640, h: 480 },
        layout: { designWidth: 320, designHeight: 240, origin: 'top-left' }
      }
    ],
    scriptFiles: [],
    extraCss: ''
  })
  assert.ok(html.includes('transform:scale(2,2)'), html)
  assert.ok(html.includes('transform-origin:0 0'), html)
  assert.ok(html.includes('width:320px'), 'design-space box: ' + html)
})

test('UT-HOST-04 origin=center 只改锚点，不改 rect 语义', () => {
  const html = renderHostHtml({
    plan: plan(),
    instances: [
      {
        ...base,
        rect: { x: 10, y: 20, w: 640, h: 480 },
        layout: { designWidth: 320, designHeight: 240, origin: 'center' }
      }
    ],
    scriptFiles: [],
    extraCss: ''
  })
  assert.ok(html.includes('transform-origin:center center'), html)
  assert.ok(html.includes('left:10px'))
})

test('UT-HOST-05 时间线外实例隐藏，活动实例保持可见', () => {
  const html = renderHostHtml({
    plan: plan(),
    instances: [
      { ...base, instancePath: 'first', startFrame: 0, endFrame: 12 },
      { ...base, instancePath: 'second', globalName: '__c1', startFrame: 12, endFrame: 24 }
    ],
    scriptFiles: [],
    extraCss: ''
  })
  const visibility = 'o.el.style.visibility = active ? "visible" : "hidden";'
  assert.ok(html.includes('var active = f >= o.inst.s && f < o.inst.e;'), html)
  assert.ok(html.includes(visibility), html)
  assert.ok(html.includes('if (!active) continue;'), html)
  assert.ok(html.indexOf(visibility) < html.indexOf('if (!active) continue;'))
  // DOM 内容及 Three/Pixi canvas 都挂在同一个 __inst 根下，根 visibility 覆盖三种模态。
  // A03 起 three 实例创建还带相机位姿（活动窗口内），仍是同一个 __inst 根下的画布。
  assert.ok(html.includes('THREE_RT.create(el, inst.t'), html)
  assert.ok(html.includes('PIXI_RT.create(el, inst.x)'), html)
})
