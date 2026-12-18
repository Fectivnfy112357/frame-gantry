import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import * as T from 'three'
import { compileAssembly } from '@framegantry/compiler'
import { loadTheme } from '@framegantry/sdk'
import { resolveDomainBindings } from '../../packages/engine/compiler/src/bindings.ts'
import { install as authoring } from '../../packages/engine/authoring/src/vendor-entry.ts'
import { projectOpaqueAnchor } from '../../packages/engine/scene3d/src/camera/opaque-projection.ts'
import subject from '../../packages/sdk/api/examples/scenery/components/shots/label-subject/src/index.ts'
import caption from '../../packages/sdk/api/examples/scenery/components/hud/view-label/src/index.ts'

const root = process.cwd()
const project = join(root, 'packages/sdk/api/examples/scenery')
const input = JSON.parse(readFileSync(join(project, 'view-label-study.json'), 'utf8'))

test('the packaged author example compiles its actual declared output and optional HUD reference', async () => {
  const out = mkdtempSync(join(tmpdir(), 'fg-view-label-'))
  try {
    const { artifact } = await compileAssembly(input, {
      root: project,
      outDir: out,
      packagedComponentRoot: join(root, 'components'),
      toolchainRoot: root,
      theme: loadTheme(root, input.theme.base, root),
      themeId: input.theme.base
    })
    assert.ok(readFileSync(artifact.entry).length > 0)
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})

test('actual example draws and clears opacity, clipping and absence without mutating a camera or target', () => {
  const camera = new T.PerspectiveCamera(50, 480 / 270, 0.1, 60)
  const scene = new T.Scene()
  let locked = camera.clone()
  const shot: Record<string, any> = {}
  const producers: Array<Parameters<typeof resolveDomainBindings>[0][number]> = []
  const clock = { instanceStartFrame: 0, validFrames: 48, fps: 24 }
  subject.mount(shot, {
    three: T,
    scene,
    camera,
    clock,
    composition: input.composition,
    instancePath: input.components[0].path,
    domain: { publish: (value: (typeof producers)[number]) => producers.push(value) },
    scene3d: {
      observeOpaqueMesh: () => {},
      // This CPU check performs the real ray/geometry survey, not GPU certification.
      projectOpaqueAnchor: (
        ...args: [
          Parameters<typeof projectOpaqueAnchor>[3],
          Parameters<typeof projectOpaqueAnchor>[4],
          Parameters<typeof projectOpaqueAnchor>[5]
        ]
      ) => projectOpaqueAnchor(T, locked, scene, ...args)
    }
  })
  const states = new Map<string, Record<string, unknown>>()
  const dom = {
    tree: () => {},
    get: (id: string) => ({ set: (patch: Record<string, unknown>) => states.set(id, patch) })
  }
  const hud: Array<Parameters<typeof resolveDomainBindings>[1][number]> = []
  caption.mount(
    {},
    {
      composition: input.composition,
      dom,
      results: {
        bind(name: string, kind: 'screenProjection', space: 'screen', required: boolean) {
          hud.push({
            instancePath: input.components[1].path,
            name,
            kind,
            space,
            required,
            ref: input.components[1].resultRefs.anchor,
            window: { fromSeconds: 0, toSeconds: 54 / 24 }
          })
        }
      }
    }
  )
  const reads = resolveDomainBindings(producers, hud)
  function snapshot(frame: number, edit?: () => void) {
    subject.drawAt({
      el: shot,
      frameIndex: frame,
      theme: { 'color.surface': '#223344', 'color.text': '#aabbcc', 'color.accent': '#113399' }
    })
    edit?.()
    camera.updateMatrixWorld(true)
    locked = camera.clone()
    // Perturb the mutable candidate camera; the consumer must read the committed snapshot.
    camera.position.x = 1.4
    camera.updateMatrixWorld(true)
    const candidate = camera.matrixWorld.toArray()
    const prior = shot.subject.position.toArray()
    const value = reads.read(input.components[1].path, 'anchor', frame / 24)
    if (value && !('clip' in value)) assert.fail('expected a ScreenProjection')
    const projection = value
    caption.drawAt({
      dom,
      slots: input.components[1].slots,
      results: { read: () => projection },
      authoring: authoring({})
    })
    assert.deepEqual(camera.matrixWorld.toArray(), candidate)
    assert.deepEqual(shot.subject.position.toArray(), prior)
    camera.position.x = 0
    return { projection, rendered: states.get('caption'), line: states.get('leader') }
  }
  const first = snapshot(0)
  assert.equal(first.projection?.visibility.kind, 'visible')
  assert.equal(first.rendered?.text, 'Plate A')
  assert.deepEqual(first.line?.attrs, { x1: 240, y1: 135, x2: 250, y2: 135 })
  for (const [frame, reason] of [
    [9, 'occluded'],
    [18, 'unknown'],
    [29, 'unknown'],
    [35, 'lateral'],
    [42, 'behind'],
    [51, 'absent']
  ] as const) {
    const result = snapshot(frame)
    assert.equal(result.rendered?.text, '')
    assert.equal(result.rendered?.visible, false)
    assert.equal(result.line?.visible, false)
    if (frame === 29) {
      assert.equal(shot.subject.visible, false)
      assert.equal(result.projection?.clip, 'inside')
      assert.deepEqual(result.projection?.point, [240, 135])
    }
    if (reason === 'absent') assert.equal(result.projection, null)
    else if (reason === 'occluded' || reason === 'unknown') assert.equal(result.projection?.visibility.kind, reason)
    else assert.equal(result.projection?.clip, reason)
  }
  const gap = snapshot(0, () => {
    // A named and visible mesh may still miss the ray: move its vertices,
    // not its local anchor or transform.
    shot.subject.geometry.translate(2, 0, 0)
  })
  assert.equal(shot.subject.visible, true)
  assert.equal(gap.projection?.clip, 'inside')
  assert.equal(gap.projection?.visibility.kind, 'unknown')
  assert.equal(gap.rendered?.text, '')
  shot.subject.geometry.translate(-2, 0, 0)
  assert.deepEqual(snapshot(26).rendered, first.rendered)
  assert.deepEqual(snapshot(0), first)
})
