import test from 'node:test'
import assert from 'node:assert/strict'
import { renderHostHtml, resolvePanel } from '@framegantry/compiler'
import type { RenderPlan } from '@framegantry/schema'

/**
 * 面板定序（C4 的接线判据）：节点 rect 或整帧。
 *
 * 这条用例同时钉住「宿主把哪些东西注进 extras」：rect、composition、raster。
 * 少一个，6 枚原子就只能退回自持面板常量。
 */

const comp = { width: 640, height: 360 }

test('UT-PANEL-01 使用指定的合成区域', () => {
  const p = resolvePanel({ x: 10, y: 20, w: 100, h: 50 }, comp)
  assert.deepEqual(p, { x: 10, y: 20, w: 100, h: 50, source: 'rect' })
})

test('UT-PANEL-03 缺省整帧，非法尺寸拒绝', () => {
  assert.deepEqual(resolvePanel(undefined, comp), { x: 0, y: 0, w: 640, h: 360, source: 'frame' })
  assert.throws(() => resolvePanel({ x: 0, y: 0, w: -1, h: 1 }, comp), /E_RASTER_PANEL/)
})
function plan(): RenderPlan {
  return {
    planVersion: '0.4.0',
    sdkVersion: '0.1.1',
    fps: 24,
    compositionId: 'c',
    compositionWidth: 640,
    compositionHeight: 360,
    outputWidth: 640,
    outputHeight: 360,
    reproStrategy: 'none',
    durationFrames: 24,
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

test('UT-PANEL-04 宿主注入 rect / composition / raster 三样，实例数据带 r 字段', () => {
  const html = renderHostHtml({
    plan: plan(),
    instances: [
      {
        instancePath: 'atom.halftone',
        componentId: 'atom.halftone',
        globalName: '__c0',
        startFrame: 0,
        endFrame: 23,
        instanceSeed: 7,
        slots: {},
        allowedTokens: [],
        rect: { x: 0, y: 0, w: 256, h: 180 },
        layer: 2
      }
    ],
    scriptFiles: [],
    extraCss: ''
  })
  assert.ok(html.includes('"r":{"x":0,"y":0,"w":256,"h":180}'), 'instance data must carry rect as r')
  assert.ok(html.includes('rect: o2.inst.r || null'), 'mount extras must expose rect')
  assert.ok(html.includes('composition: { width: COMP_W, height: COMP_H }'), 'mount extras must expose composition')
  assert.ok(
    html.includes('raster: o2.raster') && html.includes('raster: o.raster'),
    'mount and frame must share the instance raster table'
  )
  assert.ok(html.includes('window.__renderSdkRaster'), 'the host must read the raster vendor global')
  assert.ok(html.includes('var COMP_W = 640;') && html.includes('var COMP_H = 360;'))
})

test('UT-PANEL-05 没有 rect 的实例不写 r 字段', () => {
  const html = renderHostHtml({
    plan: plan(),
    instances: [
      {
        instancePath: 'hud.status',
        componentId: 'hud.status',
        globalName: '__c0',
        startFrame: 0,
        endFrame: 23,
        instanceSeed: 7,
        slots: {},
        allowedTokens: [],
        layer: 3
      }
    ],
    scriptFiles: [],
    extraCss: ''
  })
  assert.equal(html.includes('"r":'), false, 'no rect → no r key: ' + html.slice(0, 120))
})
