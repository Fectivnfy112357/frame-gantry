import assert from 'node:assert/strict'
import test from 'node:test'
import { cpSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { createHash } from 'node:crypto'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { describe } from '@framegantry/sdk'
import { bindDomain, domains, validateSceneDoc } from '@framegantry/scene3d'

test('领域入口自动绑定声明成员，缺绑定或资源时拒绝，实例间不共享依赖', () => {
  const extra = { ...domains.camera.path, bind: (t: any) => () => t }
  const a = bindDomain({ ...domains.camera, extra }, 'first')
  const b = bindDomain({ ...domains.camera, extra }, 'second')
  assert.equal(a.extra(), 'first')
  assert.equal(b.extra(), 'second')
  assert.throws(() => bindDomain({ bad: { ...extra, bind: () => undefined } }, {}), /E_DOMAIN_BIND/)
  assert.throws(() => bindDomain({ bad: { ...extra, resources: [] } }, {}), /E_DOMAIN_RESOURCE/)
})
test('随包领域描述逐项对应实际组件清单、样例及入口', () => {
  const operations = describe().domains
  assert.ok(operations.length >= 2)
  for (const op of operations) {
    const manifest = JSON.parse(readFileSync(op.manifest, 'utf8'))
    assert.equal(manifest.id, op.component.id)
    assert.equal(manifest.version, op.component.version)
    assert.deepEqual(manifest.inputs, op.inputs)
    assert.deepEqual(manifest.assets, op.assets)
    assert.ok(op.assets.every((asset) => asset.required))
    assert.ok(op.constraints && op.result && op.phase)
    assert.ok(op.resources.every((resource) => manifest.capabilities[resource] === true))
    if (op.example.stage === 'pixi') {
      assert.equal(op.name, 'drawing.part-pattern')
      assert.ok(op.resources.includes('requiresPixi'))
      assert.equal(manifest.capabilities.requiresThree, false)
    } else {
      assert.equal(op.example.stage, 'three')
      assert.ok(op.resources.includes('requiresThree'))
    }
    assert.deepEqual(describe(op.name).domains, [op])
  }
})

test('组件内的扫掠入口可发现，但不冒充已登记 SceneDoc 装配运算', () => {
  const description = describe('geom.sweep')
  assert.equal(description.domains.length, 0)
  assert.equal(description.componentDomains.length, 1)
  const [sweep] = description.componentDomains
  assert.equal(sweep?.entry, 'ctx.scene3d.geom.sweep')
  assert.equal(sweep?.phase, 'mount')
  assert.deepEqual(sweep?.resources, ['requiresThree'])
  assert.deepEqual(describe('geom.not-a-capability').componentDomains, [])
})

test('水和天空真实组件能发现环境运算，不被误列为 SceneDoc 装配能力', () => {
  const actual = describe('environment').componentDomains
  assert.deepEqual(
    actual.map(({ name }) => name),
    ['environment.waterPhaseAt', 'environment.wind']
  )
  for (const entry of actual) {
    assert.equal(entry.entry, 'ctx.scene3d.' + entry.name)
    assert.deepEqual(entry.resources, ['requiresThree'])
    assert.equal(entry.example.stage, 'three')
  }
  assert.equal(describe('environment').domains.length, 0)
})

test('合法的非路径相机不能被生成目录宣称为路径运算', () => {
  const root = mkdtempSync(join(tmpdir(), 'framegantry-domain-catalog-'))
  try {
    const shots = join(root, 'components', 'shots')
    mkdirSync(shots, { recursive: true })
    for (const shot of ['scene-gorge', 'game-race', 'water-surface', 'sky-environment'])
      cpSync('components/shots/' + shot, join(shots, shot), { recursive: true })
    const atoms = join(root, 'components', 'atoms')
    mkdirSync(atoms, { recursive: true })
    cpSync('components/atoms/part-pattern', join(atoms, 'part-pattern'), { recursive: true })
    const generate = () =>
      spawnSync(
        process.execPath,
        [
          '--input-type=module',
          '-e',
          "import {generateCapabilities} from './src/tooling/scripts/capabilities.mjs'; process.stdout.write(generateCapabilities(process.argv[1]))",
          root
        ],
        { encoding: 'utf8' }
      )
    const valid = generate()
    assert.equal(valid.status, 0, valid.stderr)
    assert.deepEqual(
      JSON.parse(valid.stdout)
        .domains.map(({ name }: { name: string }) => name)
        .sort(),
      ['camera.path', 'drawing.part-pattern', 'motion.vehicle']
    )
    const drawingManifest = join(atoms, 'part-pattern', 'manifest.json')
    const originalDrawing = readFileSync(drawingManifest)
    const brokenDrawing = JSON.parse(originalDrawing.toString('utf8'))
    brokenDrawing.capabilities.requiresPixi = false
    writeFileSync(drawingManifest, JSON.stringify(brokenDrawing))
    const missingPixi = generate()
    assert.notEqual(missingPixi.status, 0)
    assert.match(missingPixi.stderr, /E_DOMAIN_RESOURCE.*drawing.part-pattern.*atom.part-pattern/)
    writeFileSync(drawingManifest, originalDrawing)
    const dir = join(shots, 'scene-gorge')
    const manifestPath = join(dir, 'manifest.json')
    const manifest = JSON.parse(readFileSync(manifestPath, 'utf8'))
    const entry = manifest.assets.find((asset: { kind: string }) => asset.kind === 'scene')
    const scenePath = join(dir, entry.path)
    const scene = JSON.parse(readFileSync(scenePath, 'utf8'))
    scene.camera = { type: 'fixed', position: [1, 2, 3], lookAt: [0, 0, 0] }
    assert.equal(validateSceneDoc(scene).camera.type, 'fixed')
    const bytes = Buffer.from(JSON.stringify(scene))
    entry.bytes = bytes.length
    entry.sha256 = createHash('sha256').update(bytes).digest('hex')
    writeFileSync(scenePath, bytes)
    writeFileSync(manifestPath, JSON.stringify(manifest))
    const rejected = generate()
    assert.notEqual(rejected.status, 0)
    assert.match(rejected.stderr, /E_DOMAIN_RESOURCE.*camera.path.*shot.scene-gorge/)
  } finally {
    rmSync(root, { recursive: true, force: true })
  }
})
