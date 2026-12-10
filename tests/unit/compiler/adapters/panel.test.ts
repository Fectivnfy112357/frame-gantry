import test from 'node:test'
import assert from 'node:assert/strict'
import { renderHostHtml, resolvePanel } from '@framegantry/compiler'
import type { RenderPlan } from '@framegantry/schema'

/**
 * 面板定序（§4.3 C4 的接线判据）：rect > slots.panel > 整帧。
 *
 * 这条用例同时钉住「宿主把哪些东西注进 extras」：rect、composition、raster。
 * 少一个，6 枚原子就只能退回自持面板常量。
 */

const comp = { width: 640, height: 360 }

test('UT-PANEL-01 rect 优先：给了 rect 就不再读 slots.panel', () => {
  const p = resolvePanel({ x: 10, y: 20, w: 100, h: 50 }, { panel: { x: 0, y: 0, w: 1, h: 1 } }, comp)
  assert.deepEqual(p, { x: 10, y: 20, w: 100, h: 50, source: 'rect' })
})

test('UT-PANEL-02 没有 rect 时用 slots.panel（Project 目前只能走这一档）', () => {
  const p = resolvePanel(null, { panel: { x: 256, y: 0, w: 192, h: 180 } }, comp)
  assert.deepEqual(p, { x: 256, y: 0, w: 192, h: 180, source: 'slot' })
})

test('UT-PANEL-03 两者都没有 → 整帧；非法面板显式报错，不回落', () => {
  assert.deepEqual(resolvePanel(undefined, undefined, comp), { x: 0, y: 0, w: 640, h: 360, source: 'frame' })
  assert.deepEqual(resolvePanel(null, {}, comp), { x: 0, y: 0, w: 640, h: 360, source: 'frame' })
  assert.throws(() => resolvePanel(null, { panel: { x: 0, y: 0, w: 0, h: 10 } }, comp), /E_RASTER_PANEL/)
  assert.throws(() => resolvePanel(null, { panel: { x: 0, y: 0, w: 10 } }, comp), /E_RASTER_PANEL/)
  assert.throws(() => resolvePanel({ x: 0, y: 0, w: -1, h: 1 }, undefined, comp), /E_RASTER_PANEL/)
})

function plan(): RenderPlan {
  return {
    planVersion: '0.3.0',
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
        slots: { panel: { x: 0, y: 0, w: 256, h: 180 } },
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
  assert.ok(html.includes('raster: RASTER_API'), 'mount extras must expose the raster table')
  assert.ok(html.includes('window.__renderSdkRaster'), 'the host must read the raster vendor global')
  assert.ok(html.includes('var COMP_W = 640;') && html.includes('var COMP_H = 360;'))
})

test('UT-PANEL-05 没有 rect 的实例不写 r 字段（旧标记逐位不变）', () => {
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
