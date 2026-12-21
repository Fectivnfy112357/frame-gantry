import { fileURLToPath } from 'node:url'
import test from 'node:test'
import { createDomainMount } from '../../../packages/engine/compiler/src/domain-mount.ts'
import assert from 'node:assert/strict'
import { readFileSync, existsSync, statSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { compileAssembly } from '@framegantry/compiler'
import { engineComponentRoot, fixtureTheme } from '../../helpers/engine-fixtures.ts'

const root = fileURLToPath(new URL('../../../', import.meta.url))

async function compileFixture(name: string, out: string) {
  const dir = join(root, 'out/unit', out)
  rmSync(dir, { recursive: true, force: true })
  const three = name === 'three-24'
  const input = {
    assemblyVersion: 'qpa/1.1.0',
    composition: { id: 'wire', width: 320, height: 180, fps: 24, durationFrames: 24, seed: 2 },
    theme: { base: 'engine-fixture' },
    components: [
      {
        path: 'main',
        stage: three ? 'three' : 'dom',
        component: { id: three ? 'shot.render-probe' : 'effect.engine-probe', version: '1.0.0' }
      }
    ]
  }
  const c = await compileAssembly(input, {
    root,
    outDir: dir,
    packagedComponentRoot: engineComponentRoot,
    theme: fixtureTheme(input.theme.base),
    themeId: input.theme.base
  })
  return { c, html: readFileSync(c.artifact.entry, 'utf8'), dir }
}

/** 交付物①的接缝：编译产物里必须有 three 通道的挂载入口，且只有需要时才注入。 */
test('UT-THREE-06 3D 工程注入 three/three-adapter/game 三个 vendor，并把主题派生的场景参数写进实例表', async () => {
  const { c, html, dir } = await compileFixture('three-24', 'three-wiring')
  assert.equal(c.plan.envRequirement.requiresThree, true)
  assert.equal(c.plan.envRequirement.requiresWebGL, true)
  for (const f of ['vendor/three.min.js', 'vendor/three-adapter.min.js', 'vendor/game.min.js']) {
    assert.ok(html.includes('./' + f), 'index.html must reference ' + f)
    const abs = join(dir, f)
    assert.ok(existsSync(abs), f + ' must be emitted')
    assert.ok(statSync(abs).size > 0, f + ' must not be empty')
  }
  // 场景参数来自主题（dark-grid: camera.fov 42），不是代码里的默认值
  assert.ok(html.includes('"fov":42'), 'instance config must carry the theme fov')
  assert.ok(html.includes('"instancePath":"main"'), 'instance config must carry the instance path')
})

test('UT-THREE-07 纯 DOM 工程不注入 three vendor（3D 依赖按需加载）', async () => {
  const { html, dir } = await compileFixture('contract-a', 'dom-wiring')
  assert.ok(!html.includes('./vendor/three.min.js'), 'three must not be loaded for dom-only projects')
  assert.ok(!existsSync(join(dir, 'vendor/three.min.js')), 'three vendor must not be emitted')
  assert.ok(html.includes('./vendor/game.min.js'), 'game primitives are host-level and always available')
  assert.ok(
    html.includes('var PRIMS = window.__renderSdkGame || {};'),
    'host must take ctx.primitives from the game vendor'
  )
  assert.ok(html.includes('primitives: PRIMS'), 'ctx.primitives must expose the game vendor namespace')
})

test('适配器创建和绘制异常由宿主按实例、阶段和帧上报，失败不计入成功绘制', async () => {
  const { html } = await compileFixture('three-24', 'three-failures')
  const script = html.slice(html.lastIndexOf('<script>') + 8, html.lastIndexOf('</script>'))
  const [instance] = JSON.parse(script.match(/var INSTANCES = (.*);/)![1]!)
  for (const fail of ['create', 'render', 'none']) {
    const log: string[] = []
    const mounted: string[] = []
    const scriptToRun =
      fail === 'none'
        ? script.replace(
            /var INSTANCES = .*;/,
            'var INSTANCES = ' +
              JSON.stringify([instance, { ...instance, p: 'second', t: { ...instance.t, instancePath: 'second' } }]) +
              ';'
          )
        : script
    const win = {
      [instance.g]: {
        async mount(_state: unknown, opts: { scene: string }) {
          await Promise.resolve()
          mounted.push(opts.scene)
        }
      },
      __renderSdkDomainMount: { createDomainMount },
      __renderSdkPrimitives: { createPagePrimitives: () => ({ ns: {} }) },
      __renderSdkThreeAdapter: {
        installThreeRuntime: () => ({
          create(_el: unknown, cfg: { instancePath: string }) {
            if (fail === 'create') throw new Error('create failure')
            return {
              scene: cfg.instancePath,
              lockView() {},
              render() {
                if (fail === 'render') throw new Error('render failure')
              }
            }
          }
        })
      }
    } as Record<string, unknown>
    const record = (s: string) => log.push(s)
    new Function('window', 'document', 'console', 'gsap', scriptToRun)(
      win,
      { getElementById: () => ({ style: {} }) },
      { info: record, error: record },
      { timeline: () => ({ to() {} }) }
    )
    if (fail === 'none') {
      await win.__ready
      assert.deepEqual(mounted, [instance.p, 'second'])
      assert.ok(log.some((s) => s.includes('__renderSdk:render-count') && s.includes('"frame":0')))
    } else {
      await assert.rejects(win.__ready as Promise<unknown>, new RegExp(fail + ' failure'))
      const prefix = '__renderSdk:' + (fail === 'create' ? 'mount' : 'draw') + '-failed '
      const entry = JSON.parse(log.find((s) => s.startsWith(prefix))!.slice(prefix.length))
      assert.equal(entry.instance, instance.p)
      assert.equal(entry.component, instance.cid)
      if (fail === 'render') assert.equal(entry.frame, 0)
      assert.equal(
        log.some((s) => s.includes('__renderSdk:render-count')),
        false
      )
    }
  }
})
