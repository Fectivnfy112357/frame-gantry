import test from 'node:test'
import assert from 'node:assert/strict'
import { api as RASTER } from '../../../packages/engine/compiler/src/adapters/raster-page.ts'
import * as game from '@framegantry/game'
import { DOM_ATOM_PAGE_INLINE } from '../../../packages/engine/compiler/src/dom-atom.ts'
//
// 组件用**非字面量 import()** 加载：组件源码是分发物（无类型注解），用字面量 import 会把它们
// 拉进 tsc 的程序并放大既有的隐式 any 噪声。运行时仍是同一份真实源码（node --experimental-strip-types）。
async function loadComponent(rel: string): Promise<ComponentModule> {
  const mod = (await import(new URL(rel, import.meta.url).href)) as { default: ComponentModule }
  return mod.default
}

// 六枚 pixi 原子只经受控纹理源出画。
// 这条盯的是「组件又自己造画布」这一类回退：mount/drawAt 期间全局 document 被换成会抛错的桩，
// 组件只要 createElement('canvas') 就会失败；同时每帧必须恰好 commit 一次整帧缓冲。
// 两枚自建画布 shot 改走同一受控入口，label 由 dom.tree 落到 DOM（A/B 两臂文字不同）。

interface ComponentModule {
  mount(el: any, opts: any): void
  drawAt(ctx: any): void
}
interface Frame {
  data: Uint8ClampedArray
  width: number
  height: number
}
interface Created {
  kind: string
  tag: string
  style: Record<string, unknown>
  attrs: Record<string, string>
  textContent: string
  children: Created[]
}

const TOKENS: Record<string, string> = {
  'raster.palette.ink': '#101820',
  'raster.palette.paper': '#38bdf8',
  'raster.dot.size': '6',
  'raster.dot.angle': '15',
  'raster.threshold': '0.5',
  'raster.dither.matrix': '4',
  'raster.pixel.scale': '8',
  'raster.channel.offset': '6',
  'raster.crt.curvature': '1.2',
  'raster.crt.line.width': '1.5',
  'raster.crt.line.contrast': '0.25',
  'color.surface': '#0b0d10',
  'color.text': '#e6edf3',
  'color.accent': '#38bdf8',
  'color.muted': '#7d8590',
  'type.family.body': 'body',
  'line.width.thin': '1'
}

function fakeDom(): { api: any; created: Created[] } {
  const created: Created[] = []
  const mk = (kind: string, tag: string): any => {
    const node: any = {
      kind,
      tag,
      style: {},
      attrs: {},
      textContent: '',
      children: [],
      setAttribute(k: string, v: string) {
        node.attrs[k] = v
      },
      removeAttribute(k: string) {
        delete node.attrs[k]
      },
      appendChild(c: unknown) {
        node.children.push(c)
      }
    }
    created.push(node)
    return node
  }
  const document = {
    createElement: (tag: string) => mk('html', tag),
    createElementNS: (_ns: string, tag: string) => mk('svg', tag)
  }
  const make = new Function('document', 'return ' + DOM_ATOM_PAGE_INLINE) as (doc: unknown) => any
  return { api: make(document)({ appendChild() {} }, {}), created }
}

function harness() {
  const commits: Frame[] = []
  const specs: Array<{ width: number; height: number; x: number; y: number }> = []
  const pixi: any = {
    app: {},
    stage: { addChild() {} },
    PIXI: {},
    filter: () => null,
    color: (t: string) => TOKENS[t] ?? null,
    texture(spec: { width: number; height: number; x: number; y: number }) {
      specs.push(spec)
      return {
        width: spec.width,
        height: spec.height,
        commit(frame: Frame) {
          commits.push(frame)
        },
        dispose() {}
      }
    }
  }
  const dom = fakeDom()
  const ctx = {
    pixi,
    raster: RASTER,
    dom: dom.api,
    theme: TOKENS,
    rect: null,
    slots: {},
    composition: { width: 640, height: 360 },
    frameIndex: 0,
    primitives: {}
  }
  return { ctx, commits, specs, created: dom.created }
}

function withHostDocument(fn: () => void) {
  const g = globalThis as unknown as { document?: unknown }
  const real = g.document
  g.document = {
    createElement() {
      throw new Error('E_HOST_CANVAS: component must not create host elements')
    }
  }
  try {
    fn()
  } finally {
    if (real === undefined) delete g.document
    else g.document = real
  }
}

// atom.crt 的曲率槽：>1 必须真的改变画面（几何层），1 是中性。弯曲方向与幅度由
// tests/unit/raster/curvature.test.ts 的直线位移断言判；这里只判槽位接线。
test('UT atom.crt：curvature 槽位接线（1 与 1.8 的像素面不同）', async () => {
  const mod = await loadComponent('../../../components/atoms/crt/src/index.ts')
  const first = (slots: Record<string, unknown>) => {
    const { ctx, commits } = harness()
    mod.mount({}, { pixi: ctx.pixi, raster: RASTER, theme: TOKENS, slots, composition: ctx.composition })
    return Buffer.from(new Uint8Array(commits[0]!.data)).toString('base64')
  }
  assert.notEqual(first({ lineWidth: 2, curvature: 1 }), first({ lineWidth: 2, curvature: 1.8 }), '曲率槽必须改变画面')
})

const ATOMS: Array<[string, string, Record<string, unknown>]> = [
  ['atom.crt', '../../../components/atoms/crt/src/index.ts', { lineWidth: 2 }],
  ['atom.dither', '../../../components/atoms/dither/src/index.ts', { strength: 0.6 }],
  ['atom.grain-scan', '../../../components/atoms/grain-scan/src/index.ts', { amount: 0.4 }],
  ['atom.halftone', '../../../components/atoms/halftone/src/index.ts', { pitch: 12, angle: 15 }],
  ['atom.pixelate', '../../../components/atoms/pixelate/src/index.ts', { scale: 6 }],
  ['atom.rgbSplit', '../../../components/atoms/rgbSplit/src/index.ts', { offset: 4 }]
]

for (const [id, rel, slots] of ATOMS) {
  test('UT ' + id + '：mount/drawAt 只写受控纹理缓冲，不自建画布', async () => {
    const mod = await loadComponent(rel)
    withHostDocument(() => {
      const { ctx, commits, specs } = harness()
      const el = {} as Record<string, unknown>
      const opts = {
        pixi: ctx.pixi,
        raster: RASTER,
        theme: TOKENS,
        slots,
        rect: null,
        composition: ctx.composition,
        instanceSeed: 7
      }
      mod.mount(el, opts)
      assert.equal(specs.length, 1, id + ' 必须只申请一块受控纹理面')
      assert.ok(specs[0]!.width > 0 && specs[0]!.height > 0, id + ' 纹理面尺寸来自面板')
      assert.equal(commits.length, 1, id + ' mount 后必须出首帧（G20 的至少一帧非黑）')
      assert.equal(commits[0]!.data.length, specs[0]!.width * specs[0]!.height * 4, id + ' 缓冲必须是整帧 rgba')

      const first = Buffer.from(new Uint8Array(commits[0]!.data)).toString('base64')
      mod.drawAt({ el, frameIndex: 5, slots, theme: TOKENS, pixi: ctx.pixi, raster: RASTER, primitives: {} })
      assert.equal(commits.length, 2, id + ' drawAt 每帧一次 commit')
      const second = Buffer.from(new Uint8Array(commits[1]!.data)).toString('base64')
      assert.notEqual(first, second, id + ' 相邻帧的像素必须不同（G18）')

      // 缺受控入口必须显式失败，而不是回退到自建画布
      const noTexture = {
        pixi: { ...ctx.pixi, texture: undefined },
        raster: RASTER,
        theme: TOKENS,
        slots,
        composition: ctx.composition
      }
      assert.throws(() => mod.mount({}, noTexture), /E_PIXI_TEXTURE_SOURCE_MISSING/)
    })
  })
}

const SHOTS: Array<[string, string]> = [
  ['shot.particle-storm', '../../../components/shots/particle-storm/src/index.ts'],
  ['shot.sprite-runner', '../../../components/shots/sprite-runner/src/index.ts']
]

for (const [id, rel] of SHOTS) {
  test('UT ' + id + '：像素走受控纹理源，label 走 dom.tree 且改变画面输入', async () => {
    const mod = await loadComponent(rel)
    withHostDocument(() => {
      const run = (label: string) => {
        const { ctx, commits, created, specs } = harness()
        const el = {} as Record<string, unknown>
        mod.mount(el, {
          pixi: ctx.pixi,
          raster: RASTER,
          dom: ctx.dom,
          theme: TOKENS,
          slots: { label },
          rect: null,
          composition: ctx.composition,
          instanceSeed: 3,
          clock: { fps: 24, projectSeconds: 7 / 24, instanceStartFrame: 7, localFrame: 0, validFrames: 24 },
          primitives: game
        })
        mod.drawAt({
          el,
          frameIndex: 6,
          clock: { fps: 24, projectSeconds: 13 / 24, instanceStartFrame: 7, localFrame: 6, validFrames: 24 },
          primitives: game
        })
        assert.equal(specs.length, 1, id + ' 只申请一块受控纹理面')
        assert.ok(commits.length >= 2, id + ' mount 与 drawAt 都要出帧')
        const text = created
          .filter((n) => n.tag === 'div' && n.textContent)
          .map((n) => n.textContent)
          .join('|')
        return { commits, text }
      }
      const a = run('alpha')
      const b = run('beta')
      assert.equal(a.text, 'alpha', id + ' label 必须落到 DOM 文字节点')
      assert.equal(b.text, 'beta', id + ' 换 label 必须换文字')
      assert.equal(
        Buffer.from(new Uint8Array(a.commits[1]!.data)).toString('base64'),
        Buffer.from(new Uint8Array(b.commits[1]!.data)).toString('base64'),
        id + ' label 只改 DOM 文字：同一帧的像素面两臂必须相同（label 不冒充像素能力）'
      )
      const { ctx } = harness()
      assert.throws(
        () =>
          mod.mount(
            {},
            {
              pixi: { ...ctx.pixi, texture: undefined },
              raster: RASTER,
              dom: ctx.dom,
              theme: TOKENS,
              slots: {},
              composition: ctx.composition
            }
          ),
        /E_PIXI_TEXTURE_SOURCE_MISSING/
      )
    })
  })
}

test('UT dataviz.relation-graph：label 落到 SVG 文本叶（不是再开一个 DOM 盒子）', async () => {
  const relationGraph = await loadComponent('../../../components/dataviz/relation-graph/src/index.ts')
  const run = (label: string) => {
    const { ctx, created } = harness()
    relationGraph.mount({}, { dom: ctx.dom, theme: TOKENS, slots: { label } })
    const svgText = created.filter((n) => n.kind === 'svg' && n.tag === 'text')
    assert.equal(svgText.length, 1, '图内必须恰有一个 text 叶')
    return svgText[0]!.textContent
  }
  assert.equal(run('alpha'), 'alpha')
  assert.equal(run('beta'), 'beta')
  assert.equal(run(''), 'relations', '缺省 label 写图名，不是空文本')
})

test('精灵镜头只在挂载准备输入，乱序跳帧仍写出同一像素', async () => {
  const mod = await loadComponent('../../../components/shots/sprite-runner/src/index.ts')
  withHostDocument(() => {
    const { ctx, commits } = harness()
    const el = {}
    const clock = (frame: number) => ({
      fps: 24,
      localFrame: frame,
      projectSeconds: frame / 24,
      instanceStartFrame: 0,
      validFrames: 48
    })
    let preparations = 0
    const primitives = {
      ...game,
      prepareInputReplay: (keys: Parameters<typeof game.prepareInputReplay>[0]) => {
        preparations++
        return game.prepareInputReplay(keys)
      }
    }
    mod.mount(el, { ...ctx, raster: RASTER, slots: {}, rect: null, clock: clock(0), primitives })
    for (const f of [31.5, 11.9, 12, 3, 31.5]) mod.drawAt({ el, clock: clock(f), primitives })
    assert.equal(preparations, 1)
    assert.notDeepEqual(commits[2]!.data, commits[3]!.data, '输入在第 12 帧改变可见玩家画面')
    assert.deepEqual(commits[1]!.data, commits[5]!.data)
    const reference = harness()
    const referenceEl = {}
    const referencePrimitives = {
      ...game,
      prepareInputReplay: (keys: Parameters<typeof game.prepareInputReplay>[0]) => (f: number) => {
        const key = [...keys]
          .sort((a, b) => a.frame - b.frame)
          .filter(({ frame }) => frame <= f)
          .at(-1)
        return { left: !!key?.left, right: !!key?.right, jump: !!key?.jump }
      }
    }
    mod.mount(referenceEl, {
      ...reference.ctx,
      raster: RASTER,
      slots: {},
      rect: null,
      clock: clock(0),
      primitives: referencePrimitives
    })
    for (const f of [31.5, 11.9, 12, 3, 31.5])
      mod.drawAt({ el: referenceEl, clock: clock(f), primitives: referencePrimitives })
    assert.deepEqual(
      commits.map((frame) => frame.data),
      reference.commits.map((frame) => frame.data)
    )
  })
})
test('彗星按同一秒读取独立全量重放，正序反序和冷定位均不在组件内重放', async () => {
  const mod = await loadComponent('../../../components/shots/particle-storm/src/index.ts')
  withHostDocument(() => {
    const width = 64
    const height = 36
    let drawSteps = 0
    const primitives = {
      ...game,
      particlesAtPhase: () => [],
      simulateToFrame(...args: Parameters<typeof game.simulateToFrame>) {
        drawSteps++
        return game.simulateToFrame(...args)
      }
    }
    const make = (fps: number) => {
      const { ctx, commits } = harness()
      const el = {}
      const clock = (seconds: number) => ({
        fps,
        projectSeconds: 1 + seconds,
        instanceStartFrame: fps,
        localFrame: seconds * fps,
        validFrames: fps * 5
      })
      mod.mount(el, {
        pixi: ctx.pixi,
        raster: RASTER,
        dom: ctx.dom,
        slots: {},
        rect: null,
        composition: { width, height },
        instanceSeed: 4,
        clock: clock(0),
        primitives
      })
      return (seconds: number) => {
        mod.drawAt({ el, clock: clock(seconds), primitives })
        const data = new Uint32Array(new Uint8Array(commits.at(-1)!.data).buffer)
        return Array.from(data).flatMap((pixel, index) => (pixel === data[0] ? [] : [index]))
      }
    }
    const referencePixels = (referenceTick: number) => {
      // Independent step replay. Record adjacent states then interpolate the
      // position before rounding; do not reproduce the production closed form.
      const whole = Math.floor(referenceTick)
      let x = width / 2
      let y = height / 2
      let vy = 0
      for (let i = 0; i < whole; i++) {
        x += 3
        y += vy
        vy += 0.2
      }
      const fraction = referenceTick - whole
      const lerp = (a: number, b: number) => (1 - fraction) * a + fraction * b
      const rx = Math.round(lerp(x, x + 3))
      const ry = Math.round(lerp(y, y + vy))
      const result = []
      for (let py = ry; py < Math.min(height, ry + 6); py++)
        for (let px = rx; px < Math.min(width, rx + 6); px++) result.push(py * width + px)
      return result
    }
    assert.notDeepEqual(referencePixels(2.5), referencePixels(2), 'subframe is not a held integer sample')
    const ascending = [0, 1, 2.5, 3, 5, 10, 11, 80]
    const reverseAndRevisit = [11, 0, 1, 2.5, 5, 10, 80, 3, 2.5, 11]
    for (const fps of [24, 30, 60, 120]) {
      const sequential = make(fps)
      const seek = make(fps)
      for (const tick of ascending) assert.deepEqual(sequential(tick / 24), referencePixels(tick), fps + ' ' + tick)
      for (const tick of reverseAndRevisit) assert.deepEqual(seek(tick / 24), referencePixels(tick), fps + ' ' + tick)
    }
    assert.equal(drawSteps, 0, 'draw must not replay simulation from the beginning')
  })
})

test('精灵预览提交的输入可以冷重放成相同像素', async () => {
  const { createPreviewSession } = await import('../../../packages/engine/game/src/preview-session.ts')
  const mod = await loadComponent('../../../components/shots/sprite-runner/src/index.ts')
  withHostDocument(() => {
    const session = createPreviewSession(10, 20, 2)
    const clock = (frame: number) => ({
      fps: 10,
      localFrame: frame,
      projectSeconds: frame / 10,
      instanceStartFrame: 0,
      validFrames: 20
    })
    const make = () => {
      const setup = harness()
      const el = {}
      mod.mount(el, { ...setup.ctx, raster: RASTER, slots: {}, rect: null, clock: clock(0), primitives: game })
      return {
        draw: (frame: number, input?: game.InputState) => {
          mod.drawAt({ el, primitives: game, clock: clock(frame), localPreviewInput: input })
          return setup.commits.at(-1)!.data
        }
      }
    }
    const live = make()
    session.resume(0)
    session.pulse(0)
    session.input(1, 'jump', true)
    session.input(200_001, 'left', true)
    const frames = [session.pulse(200_001)!, session.pulse(300_000)!, session.pulse(400_000)!]
    const expected = frames.map((f) => live.draw(f.frame, f.input))
    const replay = make()
    const read = game.prepareInputReplay(session.receipt().script)
    for (const i of [2, 0, 1, 0]) {
      const { frame } = frames[i]!
      assert.deepEqual(replay.draw(frame, read(frame)), expected[i])
    }
    assert.notDeepEqual(replay.draw(frames[2]!.frame), expected[2])
  })
})
