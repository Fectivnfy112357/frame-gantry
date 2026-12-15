import test from 'node:test'
import { createDomainMount } from '../../../packages/engine/compiler/src/domain-mount.ts'
import assert from 'node:assert/strict'
import { renderHostHtml } from '@framegantry/compiler'
import type { RenderPlan } from '@framegantry/schema'

function plan(): RenderPlan {
  return {
    planVersion: '0.4.0',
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
 * 布局字段缺省时**必须与今天逐位一致**——所以断言的是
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

test('UT-HOST-05 Three、Pixi 与 DOM 按层挂载，跨切点及倒序定位只绘制活动实例', async () => {
  type Instance = Parameters<typeof renderHostHtml>[0]['instances'][number]
  const html = renderHostHtml({
    plan: plan(),
    subframe: true,
    scriptFiles: [],
    extraCss: '',
    instances: [
      { ...base, instancePath: 'caption', startFrame: 6, endFrame: 18 },
      {
        ...base,
        instancePath: 'first',
        globalName: '__c1',
        layer: 1,
        startFrame: 0,
        endFrame: 12,
        three: { instancePath: 'first' } as Instance['three']
      },
      {
        ...base,
        instancePath: 'second',
        globalName: '__c2',
        layer: 2,
        startFrame: 12,
        endFrame: 24,
        pixi: { instancePath: 'second' } as Instance['pixi']
      }
    ]
  })
  const roots = ['caption', 'first', 'second'].map((path, i) => {
    const id = '__inst_' + i
    assert.ok(html.includes('id="' + id + '" data-instance="' + path + '" style="z-index:' + [3, 1, 2][i] + '"'))
    return { id, style: { visibility: '' } }
  })
  const draws: string[] = []
  const clocks: unknown[] = []
  const adapter = (name: string, index: number) => ({
    create(el: unknown, cfg: { instancePath: string }) {
      assert.equal(el, roots[index])
      assert.equal(cfg.instancePath, name)
      return {
        lockView() {},
        render(local: number) {
          draws.push(name + ':' + local)
        }
      }
    }
  })
  const win = {
    __c0: {
      drawAt(ctx: { clock: unknown }) {
        clocks.push(ctx.clock)
        draws.push('caption')
      }
    },
    __c1: { mount() {} },
    __c2: { mount() {} },
    __renderSdkDomainMount: { createDomainMount },
    __renderSdkPrimitives: { createPagePrimitives: () => ({ ns: {} }) },
    __renderSdkThreeAdapter: { installThreeRuntime: () => adapter('first', 1) },
    __renderSdkPixiAdapter: { installPixiRuntime: () => adapter('second', 2) }
  } as Record<string, unknown>
  let frame = 0
  let update: () => void
  const gsap = {
    timeline({ onUpdate }: { onUpdate: () => void }) {
      update = onUpdate
      return { time: () => frame / 24, to() {} }
    }
  }
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
  new Function('window', 'document', 'console', 'gsap', script)(
    win,
    { getElementById: (id: string) => roots.find((root) => root.id === id) },
    { info() {}, error: console.error },
    gsap
  )
  await win.__ready
  function check(f: number, expected: boolean[], calls: string[]) {
    if (f !== 0) {
      frame = f
      update()
    }
    assert.deepEqual(
      roots.map((root) => root.style.visibility),
      expected.map((active) => (active ? 'visible' : 'hidden'))
    )
    assert.deepEqual(draws.splice(0), calls)
  }
  check(0, [false, true, false], ['first:0'])
  check(6.5, [true, true, false], ['caption', 'first:6.5'])
  assert.deepEqual(clocks.pop(), {
    fps: 24,
    projectSeconds: 6.5 / 24,
    instanceStartFrame: 6,
    localFrame: 0.5,
    validFrames: 12
  })
  check(11, [true, true, false], ['caption', 'first:11'])
  check(12, [true, false, true], ['caption', 'second:0'])
  check(18, [false, false, true], ['second:6'])
  check(24, [false, false, false], [])
  check(6, [true, true, false], ['caption', 'first:6'])
})

test('节点声明的结果引用未被组件绑定时，首帧前拒绝', async () => {
  const html = renderHostHtml({
    plan: plan(),
    instances: [
      { ...base, resultRefs: { anchor: { instancePath: 'source', objectId: 'actor', resultName: 'screen' } } }
    ],
    scriptFiles: [],
    extraCss: ''
  })
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
  const win = {
    __c0: { mount() {} },
    __renderSdkDomainMount: { createDomainMount },
    __renderSdkPrimitives: { createPagePrimitives: () => ({ ns: {} }) }
  } as Record<string, any>
  new Function('window', 'document', 'console', 'gsap', script)(
    win,
    { getElementById: () => ({ style: {} }) },
    { info() {}, error() {} },
    { timeline: () => ({ to() {} }) }
  )
  await assert.rejects(win.__ready, /E_DOMAIN_REFERENCE_UNUSED.*shot.open.*anchor/)
})

test('绑定目标缺失时释放已分配上下文并保留失败原因', async () => {
  type Instance = Parameters<typeof renderHostHtml>[0]['instances'][number]
  const html = renderHostHtml({
    plan: plan(),
    instances: [
      {
        ...base,
        three: { instancePath: base.instancePath } as Instance['three'],
        resultRefs: { anchor: { instancePath: 'source', objectId: 'actor', resultName: 'screen' } }
      }
    ],
    scriptFiles: [],
    extraCss: ''
  })
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
  let disposed = 0,
    draws = 0
  const logs: string[] = []
  const win = {
    __c0: {
      mount(_state: unknown, o: any) {
        o.results.bind('anchor', 'screenProjection', 'screen', true)
      }
    },
    __renderSdkDomainMount: { createDomainMount },
    __renderSdkPrimitives: { createPagePrimitives: () => ({ ns: {} }) },
    __renderSdkThreeAdapter: {
      installThreeRuntime: () => ({
        create: () => ({
          dispose() {
            disposed++
          },
          render() {
            draws++
          }
        })
      })
    }
  } as Record<string, any>
  new Function('window', 'document', 'console', 'gsap', script)(
    win,
    { getElementById: () => ({ style: {} }) },
    {
      info() {},
      error(s: string) {
        logs.push(s)
      }
    },
    { timeline: () => ({ to() {} }) }
  )
  await assert.rejects(win.__ready, (error: Error & { code?: string; detail?: any }) => {
    assert.equal(error.name, 'RefuseError')
    assert.equal(error.code, 'E_DOMAIN_MISSING')
    assert.match(error.detail.what, /shot.open.*source/)
    assert.ok(error.detail.why)
    assert.ok(error.detail.alternatives.length)
    return true
  })
  assert.equal(draws, 0)
  assert.equal(disposed, 1)
  assert.ok(logs.some((line) => line.includes('__renderSdk:ready-failed') && line.includes('E_DOMAIN_MISSING')))
})

test('宿主先锁定生产者机位供消费者读取，必需结果失败时本帧不绘制任何实例', async () => {
  type Instance = Parameters<typeof renderHostHtml>[0]['instances'][number]
  const ref = { instancePath: 'source', objectId: 'actor', resultName: 'screen' }
  const html = renderHostHtml({
    plan: plan(),
    instances: [
      { ...base, instancePath: 'hud', resultRefs: { anchor: ref } },
      { ...base, instancePath: 'source', globalName: '__source', three: {} as Instance['three'] }
    ],
    scriptFiles: [],
    extraCss: '',
    cameraTrack: [
      { frame: 0, position: [7, 0, 9], target: [0, 0, 0], fov: 50 },
      { frame: 1, position: [8, 0, 9], target: [0, 0, 0], fov: 50 }
    ]
  })
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
  let tick: () => void = () => {},
    seconds = 0,
    cameraIntent = 0,
    locked = 0,
    abort = false
  const order: string[] = []
  const cameraCandidate = {
    position: {
      set(x: number) {
        cameraIntent = x
      }
    }
  }
  const paintCamera = {
    position: {
      set(x: number) {
        locked = x
      }
    },
    lookAt() {},
    updateProjectionMatrix() {}
  }
  const adapter = {
    camera: paintCamera,
    componentCamera: cameraCandidate,
    lockView(track: { position: number[] } | undefined) {
      locked = track?.position[0] ?? cameraIntent
      order.push('lock:' + locked)
    },
    render() {
      order.push('paint:' + locked)
    }
  }
  const win = {
    __c0: {
      mount(_: unknown, ctx: any) {
        ctx.results.bind('anchor', 'screenProjection', 'screen', true)
      },
      drawAt(ctx: any) {
        const result = ctx.results.read('anchor')
        order.push('read:' + result.point[0])
      }
    },
    __source: {
      mount(_: unknown, ctx: any) {
        ctx.domain.publish({
          ref,
          kind: 'screenProjection',
          space: 'screen',
          instanceStartSeconds: 0,
          window: { fromSeconds: 0, toSeconds: 47 / 24 },
          dependencies: [],
          sample(t: number) {
            if (abort) throw new Error('no usable projection')
            return {
              objectId: 'actor',
              resultName: 'screen',
              viewId: 'source',
              seconds: t,
              viewport: { width: 640, height: 480 },
              point: [locked, 4],
              edgeDirection: null,
              depth: 2,
              clip: 'inside',
              visibility: { kind: 'unknown', reason: 'frustum-only' }
            }
          }
        })
      },
      drawAt(ctx: any) {
        ctx.camera.position.set(999)
        order.push('evaluate')
      }
    },
    __renderSdkDomainMount: { createDomainMount },
    __renderSdkPrimitives: { createPagePrimitives: () => ({ ns: {} }) },
    __renderSdkThreeAdapter: { installThreeRuntime: () => ({ create: () => adapter }) }
  } as Record<string, any>
  new Function('window', 'document', 'console', 'gsap', script)(
    win,
    { getElementById: () => ({ style: {} }) },
    { info() {}, error() {} },
    {
      timeline: (options: { onUpdate: () => void }) => {
        tick = options.onUpdate
        return { to() {}, time: () => seconds }
      }
    }
  )
  await win.__ready
  assert.deepEqual(order, ['evaluate', 'lock:7', 'read:7', 'paint:7'])
  assert.equal(cameraIntent, 999)
  order.length = 0
  seconds = 1 / 24
  abort = true
  assert.throws(() => tick(), /no usable projection/)
  assert.deepEqual(order, ['evaluate', 'lock:8'])
})
