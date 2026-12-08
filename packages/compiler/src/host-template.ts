import type { RenderPlan } from '@render-sdk/schema'
import type { ThreeInstanceConfig } from './adapters/three.ts'

export type CompileFault =
  | 'no-root' // SIL-02：去掉 <main data-composition-id>
  | 'no-notimeline' // SIL-03：不写 window.__timelines，也不写 data-no-timeline
  | 'truncate-meta' // SIL-06：宿主 trace 只留第一行（runtime 层执行）
  | 'empty-log' // SIL-06：清空 render 日志（runtime 层执行）
  | 'hide-requests' // SIL-06：让访问日志不可读（runtime 层执行）
  | 'no-media-id' // SIL-04：媒体元素缺 id（G6-e 与 lint 各自独立发现）

export interface HostInstance {
  instancePath: string
  globalName: string
  startFrame: number
  endFrame: number
  instanceSeed: number
  slots: Record<string, unknown>
  allowedTokens: string[]
  /** three 实例的场景配置（主题派生）；非 3D 实例为 undefined */
  three?: ThreeInstanceConfig
}

export interface HostTemplateInput {
  plan: RenderPlan
  instances: HostInstance[]
  scriptFiles: string[]
  /** 宿主级 vendor 脚本（gsap 之后的顺序：game、three、three-adapter） */
  vendorScripts?: string[]
  extraCss: string
  media?: Array<{ src: string; id?: string; durationSec?: number }>
  hasNoTimelineFlag?: boolean
  themeTokens?: Record<string, string>
  faults?: CompileFault[]
}

function esc(s: string): string {
  return s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
}

/**
 * 六条结构标记的唯一产源（§3.4），逐条对应 G6 子判据：
 *  a data-composition-id 恰好一次（在 <main> 上）
 *  b data-width/height/fps/duration 取自 plan 的 composition* 与 durationFrames/fps
 *    〔实测 2026-12-08〕宿主 data-duration 的单位是秒：data-duration=24 + fps=24 → 576 帧。
 *  c window.__timelines 为按 id 键控的对象
 *  d hasTimeline=false 时组合根带 data-no-timeline
 *  e 媒体元素 id 用 media_<n>_ 前缀与组件内部 id 隔离（由组件 mount 负责）
 *  f index.html 落在 workDir 根
 */
export function renderHostHtml(input: HostTemplateInput): string {
  const { plan, instances, scriptFiles, extraCss } = input
  const themeTokens = input.themeTokens ?? {}
  const media = input.media ?? []
  const faults = input.faults ?? []
  const durationSeconds = plan.durationFrames / plan.fps
  // hasTimeline=false 时宿主需要 data-no-timeline；但 SIL-03 的构造是「两者都缺」，
  // 因此故障注入一律不写该属性（flag 与 registry 同源，才可能复现 45s 等待）。
  const emitNoTimelineFlag = input.hasNoTimelineFlag === true && !faults.includes('no-notimeline')

  const rootAttrs = [
    faults.includes('no-root') ? '' : ' data-composition-id="' + esc(plan.compositionId) + '"',
    ' data-width="' + String(plan.compositionWidth) + '"',
    ' data-height="' + String(plan.compositionHeight) + '"',
    ' data-fps="' + String(plan.fps) + '"',
    ' data-duration="' + String(durationSeconds) + '"',
    emitNoTimelineFlag ? ' data-no-timeline=""' : ''
  ].join('')

  const stageChildren = instances
    .map((i, n) => '<div class="__inst" id="__inst_' + n + '" data-instance="' + esc(i.instancePath) + '"></div>')
    .join('\n')

  const vendorScripts = (input.vendorScripts ?? []).map((f) => '<script src="' + esc(f) + '"></script>').join('\n')
  const scripts = scriptFiles.map((f) => '<script src="' + esc(f) + '"></script>').join('\n')

  return [
    '<!doctype html>',
    '<html lang="en"><head><meta charset="utf-8">',
    '<style>',
    'html,body{margin:0;padding:0;background:#000;overflow:hidden}',
    '#__stage{position:relative;width:' +
      plan.compositionWidth +
      'px;height:' +
      plan.compositionHeight +
      'px;overflow:hidden;background:#000}',
    '.__inst{position:absolute;inset:0;width:100%;height:100%}',
    '.__inst canvas{display:block;width:100%;height:100%}',
    extraCss,
    '</style></head><body>',
    '<main id="__root"' + rootAttrs + '>',
    '  <div id="__stage">',
    stageChildren,
    ...media.map(
      (m) =>
        '    <' +
        'audio' +
        (m.id ? ' id="' + esc(m.id) + '"' : '') +
        ' data-start="0" data-duration="' +
        String(m.durationSec ?? 0) +
        '" src="' +
        esc(m.src) +
        '"></' +
        'audio' +
        '>'
    ),
    '  </div>',
    '</main>',
    '<script src="./vendor/gsap.min.js"></script>',
    vendorScripts,
    scripts,
    '<script>',
    bootstrap(plan, instances, faults, themeTokens),
    '</script>',
    '</body></html>',
    ''
  ].join('\n')
}

function bootstrap(
  plan: RenderPlan,
  instances: HostInstance[],
  faults: CompileFault[],
  themeTokens: Record<string, string>
): string {
  const data = instances.map((i) => ({
    p: i.instancePath,
    g: i.globalName,
    s: i.startFrame,
    e: i.endFrame,
    seed: i.instanceSeed,
    slots: i.slots,
    a: i.allowedTokens,
    ...(i.three ? { t: i.three } : {})
  }))
  const lines: string[] = [
    '(function(){',
    '  var FPS = ' + plan.fps + ';',
    '  var DURATION = ' + plan.durationFrames + ';',
    '  var THEME = ' + JSON.stringify(themeTokens) + ';',
    '  var INSTANCES = ' + JSON.stringify(data) + ';',
    '  var PRIMS = window.__renderSdkGame || {};',
    '  var components = {};',
    '  window.__renderSdk = { instances: INSTANCES, components: components, frame: -1, themeViolations: [], renderCounts: (window.__renderSdk && window.__renderSdk.renderCounts) || {}, drawCounts: {} };',
    // 通道哨兵：有它才证明「guard 装上了且跑过」。没有它时日志非空也不能当成 0 次越权读（§2.5）。
    '  console.info("__renderSdk:theme-guard-channel");',
    '  function comp(g) { var c = window[g]; return c && (c.default || c); }',
    // three 通道：适配器由 vendor/three-adapter.js 提供，先建再 mount（mount 需要 scene/camera/material）
    '  var THREE_RT = window.__renderSdkThreeAdapter ? window.__renderSdkThreeAdapter.installThreeRuntime(window) : null;',
    '  for (var n = 0; n < INSTANCES.length; n++) {',
    '    var inst = INSTANCES[n];',
    '    var el = document.getElementById("__inst_" + n);',
    '    var c = comp(inst.g);',
    '    if (!c || !el) continue;',
    '    var threeApi = null;',
    '    if (inst.t && THREE_RT) {',
    '      try { threeApi = THREE_RT.create(el, inst.t); } catch (err3) { console.error("three adapter failed", inst.p, err3 && err3.message); }',
    '    }',
    '    components[inst.p] = { c: c, el: el, inst: inst, threeApi: threeApi, draws: 0, renders: 0, theme: guardTheme(THEME, inst.a, inst.p) };',
    '  }',
    '  function threeExtras(o) {',
    '    if (!o.threeApi) return {}',
    '    return {',
    '      three: window.THREE, scene: o.threeApi.scene, camera: o.threeApi.camera,',
    '      material: function (token) { return o.threeApi.material(token) },',
    '      light: function (kind) { return o.threeApi.light(kind) },',
    '      post: function (kind) { return o.threeApi.post(kind) }',
    '    }',
    '  }',
    '  function drawAt(f) {',
    '    window.__renderSdk.frame = f;',
    '    for (var k in components) {',
    '      var o = components[k];',
    '      if (f < o.inst.s || f >= o.inst.e) continue;',
    '      o.draws++;',
    '      window.__renderSdk.drawCounts[o.inst.p] = o.draws;',
    '      try {',
    '        o.c.drawAt(ctxFor(o, f));',
    '      } catch (err) { console.error("drawAt failed", k, err && err.message); }',
    '      if (o.threeApi) {',
    '        try { o.threeApi.render(f - o.inst.s); } catch (err4) { console.error("three render failed", k, err4 && err4.message); }',
    '        o.renders = window.__renderSdk.renderCounts[o.inst.p] || 0;',
    // DET-007 的观测通道：每帧一行，运行期只保留最后一条（draws 与 renders 必须相等）
    '        console.info("__renderSdk:render-count " + JSON.stringify({ instance: o.inst.p, draws: o.draws, renders: o.renders }));',
    '      }',
    '    }',
    '  }',
    '  for (var k2 in components) {',
    '    var o2 = components[k2];',
    '    if (typeof o2.c.mount === "function") {',
    '      try {',
    '        var extras = { instanceSeed: o2.inst.seed, slots: o2.inst.slots, primitives: PRIMS };',
    '        var tx = threeExtras(o2);',
    '        for (var key in tx) extras[key] = tx[key];',
    '        o2.c.mount(o2.el, extras);',
    '      }',
    '      catch (err2) { console.error("mount failed", k2, err2 && err2.message); }',
    '    }',
    '  }',
    '  function cssVar(token) { return "var(--" + String(token).replace(/[^A-Za-z0-9_-]/g, "-") + ")" }',
    '  function guardTheme(theme, allowed, instancePath) {',
    '    var allow = Array.isArray(allowed) ? allowed : []',
    '    return new Proxy(theme, { get: function (t, k) {',
    '      if (typeof k === "string" && Object.prototype.hasOwnProperty.call(t, k) && allow.indexOf(k) === -1) {',
    '        window.__renderSdk.themeViolations.push({ instance: instancePath, token: k })',
    '        if (window.__renderSdk.themeViolations.length <= 20) console.warn("__renderSdk:theme-violation " + JSON.stringify({ instance: instancePath, token: k }))',
    '      }',
    '      return t[k]',
    '    } })',
    '  }',
    '  function easeLinear(t) { return t }',
    '  function easeInOut(t) { return t < 0.5 ? 2 * t * t : 1 - Math.pow(-2 * t + 2, 2) / 2 }',
    '  function rng(seed) { var s = seed >>> 0; return function () { s = (s * 1664525 + 1013904223) >>> 0; return s / 4294967296 } }',
    '  window.__renderSdk.rawCalls = []',
    // 通道标记：有了它才能把「观察到 0 次」与「没有观测通道」区分开（G29② 不得把缺失当 0）。
    '  console.info("__renderSdk:raw-calls-channel")',
    '  function ctxFor(o, f) {',
    '    var el = o.el',
    '    var rand = rng(o.inst.seed + (f - o.inst.s))',
    '    function noteRole(role) {',
    '      if (typeof role !== "string") return',
    '      var allow = Array.isArray(o.inst.a) ? o.inst.a : []',
    '      if (allow.indexOf(role) !== -1) return',
    '      window.__renderSdk.themeViolations.push({ instance: o.inst.p, token: role })',
    '      if (window.__renderSdk.themeViolations.length <= 20) console.warn("__renderSdk:theme-violation " + JSON.stringify({ instance: o.inst.p, token: role }))',
    '    }',
    '    var ctx = {',
    '      frameIndex: f - o.inst.s, filmTime: f / FPS, instanceSeed: o.inst.seed, slots: o.inst.slots, el: el, theme: o.theme,',
    '      style: function (role) { noteRole(role); return cssVar(role) },',
    '      fill: function (role) { noteRole(role); if (el) el.style.background = cssVar(role) },',
    '      stroke: function (role, w) { noteRole(role); if (el) { el.style.borderColor = cssVar(role); el.style.borderWidth = (typeof w === "number" ? w : 1) + "px"; el.style.borderStyle = "solid" } },',
    '      text: function (role, s) { noteRole(role); if (el) { el.textContent = s; el.style.color = cssVar(role) } },',
    '      material: function (token) { noteRole(token); return o.threeApi ? o.threeApi.material(token) : null },',
    '      light: function (kind) { return o.threeApi ? o.threeApi.light(kind) : null },',
    '      post: function (kind) { return o.threeApi ? o.threeApi.post(kind) : {} },',
    '      primitives: PRIMS,',
    '      ease: function (name, t) { return name === "linear" ? easeLinear(t) : easeInOut(t) },',
    '      random: function () { return rand() },',
    '      raw: function (why) {',
    '        var rec = { instance: o.inst.p, frame: f, why: String(why) };',
    '        try {',
    '          var st = String(new Error().stack || "");',
    '          var m = st.match(/components.([A-Za-z0-9@._-]+[.]js):([0-9]+):([0-9]+)/);',
    '          if (m) rec.at = "components/" + m[1] + ":" + m[2] + ":" + m[3];',
    '        } catch (e) {}',
    '        window.__renderSdk.rawCalls.push(rec);',
    '        if (window.__renderSdk.rawCalls.length <= 20) console.info("__renderSdk:raw-call " + JSON.stringify(rec));',
    '      }',
    '    }',
    '    if (o.threeApi) {',
    '      ctx.three = window.THREE',
    '      ctx.scene = o.threeApi.scene',
    '      ctx.camera = o.threeApi.camera',
    '    }',
    '    return ctx',
    '  }',
    '  drawAt(0);'
  ]

  if (faults.includes('no-notimeline')) {
    lines.push(
      '  var tl = { paused: true, time: function(){ return 0; }, duration: function(){ return DURATION / FPS; }, pause: function(){}, seek: function(){}, progress: function(){ return 0; }, kill: function(){} };'
    )
  } else {
    lines.push('  var state = { t: 0 };')
    lines.push(
      '  var tl = gsap.timeline({ paused: true, onUpdate: function(){ drawAt(Math.round(tl.time() * FPS)); } });'
    )
    lines.push('  tl.to(state, { t: 1, duration: DURATION / FPS, ease: "none" });')
    lines.push('  window.__timelines = {};')
    lines.push('  window.__timelines[' + JSON.stringify(plan.compositionId) + '] = tl;')
  }

  lines.push('  window.__ready = Promise.resolve(true)')
  lines.push('})();')
  return lines.join('\n')
}
