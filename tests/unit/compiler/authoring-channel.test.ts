import test from 'node:test'
import assert from 'node:assert/strict'
import { renderHostHtml } from '../../../packages/engine/compiler/src/host-template.ts'
import {
  AUTHORING_PAGE_INLINE,
  AUTHORING_PAGE_SOURCE,
  AUTHORING_VENDOR_FILE
} from '../../../packages/engine/compiler/src/authoring-channel.ts'
import { parseAuthoringDegraded } from '../../../packages/engine/runtime/src/index.ts'
import type { RenderPlan } from '@framegantry/schema'

/**
 * 接线判据（对应 supersample 的 UT-SS-04）：
 *  - 页面源码只占**一行**（宿主结构行数贴着 G7 的 300 行线）；
 *  - `opts.authoring`（mount 期）与 `ctx.authoring`（drawAt 期）是两条通道，
 *    L0/L2 的 solve 不得出现在 ctx 上；
 *  - 降级走 `__renderSdk:authoring-degraded` 通道，且**先有哨兵**才能把「没有降级」读成 0。
 */
function plan(): RenderPlan {
  return {
    planVersion: '0.4.0',
    sdkVersion: '0.1.0',
    compositionId: 'demo',
    compositionWidth: 320,
    compositionHeight: 240,
    outputWidth: 320,
    outputHeight: 240,
    fps: 24,
    durationFrames: 8,
    seed: 1,
    renderMode: 'standard',
    thresholds: {},
    components: [],
    assets: [],
    gates: [],
    reproStrategy: 'none',
    encodeSpec: {},
    cuts: [],
    expectedBlack: [],
    frameAttribution: {},
    roundingLog: [],
    envDrift: false
  } as unknown as RenderPlan
}

const base = {
  instancePath: 'layout.one',
  componentId: 'layout.one',
  globalName: '__c0',
  startFrame: 0,
  endFrame: 8,
  instanceSeed: 1,
  slots: {},
  allowedTokens: [],
  layer: 3
}

test('UT-AUTHORING-046 宿主接线：authoring 源码只占一行、两条通道分开、宿主行数未越 G7 的 300 行', () => {
  const html = renderHostHtml({ plan: plan(), instances: [base], scriptFiles: [], extraCss: '' })
  // 一行注入里同时定义 mount 与 query 两个函数：按「含函数定义那一行」数必须恰好 1
  const injected = html
    .split('\n')
    .filter((l) => l.includes('function __fgAuthoringMount(api, note, rasterScope, fps)'))
  assert.equal(injected.length, 1, 'authoring 页面源码必须只占一行')
  assert.equal(html.split('\n').filter((l) => l.includes('function __fgAuthoringQuery')).length, 1)
  assert.equal(AUTHORING_PAGE_INLINE.includes('\n'), false, '单行版不得含换行')
  assert.equal(AUTHORING_PAGE_SOURCE.includes('//'), false, '折叠成单行时不得含 // 行注释（会把后面整段注释掉）')
  assert.ok(
    html.includes('authoring: __fgAuthoringMount(AUTHORING_API, authoringNote, o2.rasterScope, FPS)'),
    'mount 期通道进 extras'
  )
  assert.ok(
    html.includes('window.__renderSdkAuthoringVendor.install(window)'),
    '页面必须从已打包的 vendor 安装 authoring API'
  )
  assert.ok(html.includes('authoring: __fgAuthoringQuery(AUTHORING_API)'), 'drawAt 期通道进 ctx')
  assert.ok(html.includes('__renderSdk:authoring-degraded'))
  assert.ok(html.includes('__renderSdk:authoring-channel'), '哨兵必须在页面里（否则运行期无法区分 0 次与没通道）')
  assert.equal(AUTHORING_VENDOR_FILE, 'vendor/authoring.min.js')

  const lines = html.split('\n').length
  assert.ok(lines <= 300, '宿主结构行数 ' + lines + ' 越过 G7 的 MAX_COMPOSITION_LINES=300')
})

test('UT-AUTHORING-047 页面源码行为：无 api 时两条通道都是 null；L1 通道只有 query', () => {
  const sandbox: Record<string, unknown> = {}
  const logs: string[] = []
  const factory = new Function(
    'console',
    '__fgAuthoringMount' in {}
      ? ''
      : AUTHORING_PAGE_SOURCE + '; return { mount: __fgAuthoringMount, query: __fgAuthoringQuery }'
  )
  const api = factory({ info: (m: string) => logs.push(m) }) as {
    mount: (a: unknown, n: (r: unknown) => void) => unknown
    query: (a: unknown) => unknown
  }
  assert.equal(
    api.mount(null, () => {}),
    null,
    '没有 vendor 时 mount 通道是 null（不是半个对象）'
  )
  assert.equal(api.query(null), null)

  const notes: unknown[] = []
  const fake = {
    version: '0.2.0',
    levels: { L1: { maxMsPerFrame: 4 } },
    solve: { character: () => ({}) },
    query: { camera: () => ({}) }
  }
  const mount = api.mount(fake, (r: unknown) => notes.push(r)) as Record<string, unknown>
  assert.equal(mount.version, '0.2.0')
  assert.ok(mount.solve, 'mount 期拿得到 solve（L0/L2）')
  assert.equal('query' in mount, false, 'mount 期不给 L1 通道（避免 drawAt 用 mount 的东西）')
  assert.deepEqual(logs, [], 'per-instance authoring does not emit duplicate host channel markers')

  const query = api.query(fake) as Record<string, unknown>
  assert.deepEqual(query, { version: '0.2.0', query: fake.query }, 'L1 通道只有 version + query')
  assert.equal('solve' in query, false, 'ctx 上不得出现 solve（drawAt 期重算几何是禁止项）')
  void sandbox
})

test('挂载的机位查询和准备轨迹使用同一项目帧率，参数与其他挂载不受影响', () => {
  const mount = new Function(AUTHORING_PAGE_INLINE + '; return __fgAuthoringMount')()
  const echo = (_doc: unknown, q: unknown) => q
  const vendor = { solve: { camera: echo, cameraTrack: echo } }
  const a = mount(vendor, undefined, undefined, 30)
  const b = mount(vendor, undefined, undefined, 60)
  const query = Object.freeze({ frame: 1, fps: 24 })
  assert.deepEqual(a.solve.camera({}, query), { frame: 1, fps: 30 })
  assert.deepEqual(b.solve.cameraTrack({}, query), { frame: 1, fps: 60 })
  assert.deepEqual(a.solve.cameraTrack({}, query), { frame: 1, fps: 30 })
  assert.equal(vendor.solve.camera({}, query), query)
})

test('UT-AUTHORING-048 降级通道：没哨兵读成 null，有哨兵且无行才是 []，有行要带节点', () => {
  assert.equal(parseAuthoringDegraded(''), null)
  assert.equal(parseAuthoringDegraded('some log line'), null, '没有哨兵 → 通道缺失，不得当 0')
  assert.deepEqual(parseAuthoringDegraded('__renderSdk:authoring-channel'), [], '有哨兵无降级 = 0 次降级')
  const log = [
    '__renderSdk:authoring-channel',
    '__renderSdk:authoring-degraded {"node":"carve","level":"L2","reason":"table-over-budget","errorBound":0.01,"storageMode":"keyframes"}'
  ].join('\n')
  const parsed = parseAuthoringDegraded(log)
  assert.equal(parsed?.length, 1)
  assert.equal(parsed?.[0]?.node, 'carve', '报告里必须有那个节点')
  assert.equal(parsed?.[0]?.errorBound, 0.01)
  assert.equal(parsed?.[0]?.storageMode, 'keyframes')
})
test('损坏的降级记录不可证明零次降级，保留其他有效行', () => {
  const marker = '__renderSdk:authoring-channel\n__renderSdk:authoring-degraded '
  const valid = '{"node":"n","level":"L2","reason":"over"}'
  for (const broken of ['{', 'null', valid.replace('L2', 'L9')]) {
    assert.equal(parseAuthoringDegraded(marker + broken), null)
    assert.deepEqual(parseAuthoringDegraded(marker + valid + '\n' + marker + broken), [JSON.parse(valid)])
  }
})
