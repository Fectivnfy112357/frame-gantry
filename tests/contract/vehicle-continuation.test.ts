import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import {
  linkSync,
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  readdirSync,
  rmSync,
  symlinkSync,
  unlinkSync,
  writeFileSync
} from 'node:fs'
import { tmpdir } from 'node:os'
import { basename, dirname, join } from 'node:path'
import test from 'node:test'
import { EMPTY_SOURCE_EVENTS } from '@framegantry/det'
import { sha256Hex, type BuildArtifact, type RenderPlan } from '@framegantry/schema'
import { vehicleContinuation } from '../../packages/engine/runtime/src/vehicle-continuation.ts'
import { encodeViewTrace } from '../../packages/engine/scene3d/src/motion/vehicle-view-history.ts'

test('checksums reject a broken capsule; competing repairs admit one healthy same-name result', async () => {
  const out = mkdtempSync(join(tmpdir(), 'fg-vehicle-continuation-'))
  const asset = join(out, 'scene.json')
  const scene = JSON.stringify({ game: { vehicle: { entity: 'kart' } } })
  writeFileSync(asset, scene)
  const sha256 = sha256Hex(scene)
  const plan = {
    fps: 24,
    compositionId: 'race',
    assets: [{ componentId: 'shot.game-race', logicalPath: 'assets/scene.json', sha256 }]
  } as RenderPlan
  const artifact = { assetFiles: [{ sha256, diskPath: asset }] } as BuildArtifact
  const owner = { instancePath: 'car', startFrame: 0, endFrame: 100 }
  const checkpoint = {
    owner: { instancePath: 'car', objectId: 'kart' },
    state: {
      source: 'world',
      nextFrame: 11,
      sourceStep: 10,
      inputPrefix: 'inputs',
      motion: { x: 2, z: -1, speed: 6 },
      contactPrefix: EMPTY_SOURCE_EVENTS
    }
  }
  const credential = 'a'.repeat(64)
  const store = vehicleContinuation(out, plan, artifact, credential)
  const directory = join(out, '.vehicle-continuation')
  try {
    store.seal(owner, checkpoint, 'initial')
    const capsule = readdirSync(directory, { recursive: true, encoding: 'utf8' }).find((name) =>
      name.endsWith('.json')
    )!
    const full = join(directory, capsule)
    assert.ok(store.before(owner, 15).length === 1)
    writeFileSync(full, '{"truncated":')
    assert.deepEqual(store.before(owner, 15), [])
    const fires = ['repair-a', 'repair-b', 'repair-c', 'repair-d']
    const module = new URL('../../packages/engine/runtime/src/vehicle-continuation.ts', import.meta.url)
    await Promise.all(
      fires.map(
        (log) =>
          new Promise<void>((accept, reject) => {
            const child = spawn(
              process.execPath,
              [
                '--input-type=module',
                '-e',
                'import {vehicleContinuation} from ' +
                  JSON.stringify(module.href) +
                  ';' +
                  'const {out,plan,artifact,credential,owner,checkpoint,log}=JSON.parse(process.argv[1]);' +
                  'vehicleContinuation(out,plan,artifact,credential).seal(owner, checkpoint, log);',
                JSON.stringify({ out, plan, artifact, credential, owner, checkpoint, log })
              ],
              { stdio: ['ignore', 'ignore', 'pipe'] }
            )
            let err = ''
            child.stderr.on('data', (chunk) => {
              err += String(chunk)
            })
            child.on('error', reject)
            child.on('exit', (code) => (code === 0 ? accept() : reject(new Error(err))))
          })
      )
    )
    const healthy = readFileSync(full, 'utf8')
    assert.ok(fires.map((log) => sha256Hex(log)).includes(JSON.parse(JSON.parse(healthy).body).capture.log))
    assert.deepEqual(store.before(owner, 15), [{ ...checkpoint, state: { ...checkpoint.state, chase: null } }])
    store.seal(owner, checkpoint, 'later healthy attempt')
    store.seal(
      owner,
      { ...checkpoint, state: { ...checkpoint.state, motion: { speed: 6, z: -1, x: 2 } } },
      'same motion in another field order'
    )
    assert.throws(
      () =>
        store.seal(
          owner,
          { ...checkpoint, state: { ...checkpoint.state, motion: { x: 3, z: -1, speed: 6 } } },
          'conflict'
        ),
      /E_GAME_WINDOW_CHECKPOINT_CONFLICT/
    )
    assert.deepEqual(store.before(owner, 15)[0]?.state, { ...checkpoint.state, chase: null })
    assert.equal(readFileSync(full, 'utf8'), healthy)
    assert.deepEqual(
      readdirSync(directory, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.json')),
      [capsule]
    )
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})

test('blocked view and track writes are independent from the healthy physical capsule', () => {
  const out = mkdtempSync(join(tmpdir(), 'fg-vehicle-derived-'))
  const asset = join(out, 'scene.json')
  const doc = { game: { vehicle: { entity: 'kart' }, camera: { damping: 0.3 } } }
  const data = JSON.stringify(doc)
  const digest = sha256Hex(data)
  writeFileSync(asset, data)
  const plan = {
    fps: 24,
    compositionId: 'race',
    assets: [{ componentId: 'shot.game-race', logicalPath: 'assets/scene.json', sha256: digest }]
  } as RenderPlan
  const artifact = { assetFiles: [{ sha256: digest, diskPath: asset }] } as BuildArtifact
  const owner = { instancePath: 'car', startFrame: 0, endFrame: 100 }
  const proof = {
    owner: { instancePath: 'car', objectId: 'kart' },
    state: {
      source: 'world',
      nextFrame: 2,
      sourceStep: 1,
      inputPrefix: 'inputs',
      contactPrefix: EMPTY_SOURCE_EVENTS,
      chase: { position: [0, 1, 1] as [number, number, number], heading: [0, 1] as [number, number], damping: 0.3 },
      viewTrace: encodeViewTrace(0, [
        [0, 1, 0, 0],
        [0, 1, 1, 0]
      ])
    }
  }
  try {
    const store = vehicleContinuation(out, plan, artifact, 'a'.repeat(64))
    store.seal(owner, proof, 'initial')
    const dir = join(out, '.vehicle-continuation')
    const name = readdirSync(dir, { recursive: true, encoding: 'utf8' }).find((entry) => entry.endsWith('.json'))!
    const world = join(dir, name)
    const bytes = readFileSync(world)
    for (const kind of ['view', 'trace']) {
      rmSync(world + '.' + kind)
      mkdirSync(world + '.' + kind)
      assert.doesNotThrow(() => store.seal(owner, proof, 'cannot store ' + kind))
      assert.deepEqual(readFileSync(world), bytes)
    }
    assert.deepEqual(store.before(owner, 2), [], 'do not reuse a view whose optional evidence is unavailable')
    const files = [world + '.view', world + '.trace']
    for (const file of files) rmSync(file, { recursive: true })
    store.seal(owner, proof, 'healthy derived retry')
    const healthy = files.map((file) => readFileSync(file))
    for (const [cycle, foreign] of [
      [0, 1],
      [1, 0]
    ] as const) {
      const outside = join(out, 'foreign-' + foreign)
      writeFileSync(outside, healthy[foreign]!)
      for (const file of files) rmSync(file)
      const self = files[cycle]!
      const external = files[foreign]!
      let junctions = false
      try {
        symlinkSync(self, self, 'file')
      } catch (error) {
        if (process.platform !== 'win32' || (error as NodeJS.ErrnoException).code !== 'EPERM') throw error
        // Windows 未授予文件符号链接权限时，用目录联接验证循环和外部路径隔离。
        symlinkSync(self, self, 'junction')
        junctions = true
      }
      symlinkSync(junctions ? dirname(outside) : outside, external, junctions ? 'junction' : 'file')
      assert.ok(files.every((file) => lstatSync(file).isSymbolicLink()))
      assert.deepEqual(store.before(owner, 2), [], 'never follow links to recover a view')
      if (junctions) {
        // 文件不能原子替换目录联接。验证写入受阻时状态仍完整，再用硬链接验证替换不写穿。
        assert.doesNotThrow(() => store.seal(owner, proof, 'blocked by junctions'))
        assert.deepEqual(readFileSync(world), bytes)
        assert.deepEqual(readFileSync(outside), healthy[foreign])
        for (const file of files) unlinkSync(file)
        // 物理胶囊内容不是合法的派生记录，必须替换目录项，且不得改动原内容。
        linkSync(world, external)
        assert.equal(lstatSync(world).nlink, 2)
      }
      assert.doesNotThrow(() => store.seal(owner, proof, 'replace links without following them'))
      assert.equal(lstatSync(world).nlink, 1)
      assert.ok(files.every((file) => lstatSync(file).isFile()))
      assert.deepEqual(
        files.map((file) => readFileSync(file)),
        healthy
      )
      assert.deepEqual(readFileSync(outside), healthy[foreign])
      assert.deepEqual(readFileSync(world), bytes)
    }
    // Even a stale corrupted election from an earlier writer is irrelevant
    // to the optional track. Only the physical capsule uses that protocol.
    writeFileSync(files[1]!, 'broken track')
    const broken = lstatSync(files[1]!, { bigint: true })
    const fingerprint = [broken.dev, broken.ino, broken.size, broken.mtimeNs, broken.ctimeNs].join(':')
    const election = join(dirname(world), '.repair-' + sha256Hex([basename(name) + '.trace', fingerprint].join(':')))
    writeFileSync(election, 'bad elected stream')
    writeFileSync(files[0]!, JSON.stringify({ body: 'null', digest: sha256Hex('null') }))
    assert.doesNotThrow(() => store.seal(owner, proof, 'publish optional entries independently'))
    assert.equal(readFileSync(election, 'utf8'), 'bad elected stream')
    assert.deepEqual(
      files.map((file) => readFileSync(file)),
      healthy
    )
    assert.deepEqual(readFileSync(world), bytes)
    const clean = JSON.stringify({ game: { vehicle: doc.game.vehicle } })
    const cleanDigest = sha256Hex(clean)
    writeFileSync(asset, clean)
    const noView = vehicleContinuation(
      out,
      {
        ...plan,
        assets: [{ ...plan.assets[0]!, sha256: cleanDigest }]
      } as RenderPlan,
      { assetFiles: [{ sha256: cleanDigest, diskPath: asset }] } as BuildArtifact,
      'b'.repeat(64)
    )
    assert.equal(noView.before(owner, 2)[0]?.state.source, 'world')
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})

test('cold chase recovery decodes each unchanged segment once and falls back past invalid rows', () => {
  const out = mkdtempSync(join(tmpdir(), 'fg-vehicle-chase-chain-'))
  try {
    const diskPath = join(out, 'scene.json')
    const makeStore = (damping: number) => {
      const data = JSON.stringify({ game: { vehicle: { entity: 'kart' }, camera: { damping } } })
      const sha256 = sha256Hex(data)
      writeFileSync(diskPath, data)
      return vehicleContinuation(
        out,
        {
          fps: 24,
          compositionId: 'race',
          assets: [{ componentId: 'shot.game-race', logicalPath: 'assets/scene.json', sha256 }]
        } as RenderPlan,
        { assetFiles: [{ diskPath, sha256 }] } as BuildArtifact,
        'a'.repeat(64)
      )
    }
    const owner = { instancePath: 'car', startFrame: 0, endFrame: 8 }
    const store = makeStore(0.3)
    const state = (from: number, rows: Parameters<typeof encodeViewTrace>[1]) => ({
      source: 'world',
      nextFrame: from + rows.length,
      sourceStep: from + rows.length - 1,
      inputPrefix: 'inputs',
      contactPrefix: EMPTY_SOURCE_EVENTS,
      chase: null,
      viewTrace: encodeViewTrace(from, rows)
    })
    const left = state(0, [
      [0, 2, 0, 0],
      [1, 2, 0, 0]
    ])
    const right = state(2, [
      [3, 2, 0, 0],
      [6, 2, 0, 0]
    ])
    const target = { instancePath: 'car', objectId: 'kart' }
    store.seal(owner, { owner: target, state: left }, 'first')
    store.seal(owner, { owner: target, state: right }, 'second', left)
    const cold = makeStore(0.8)
    const decode = globalThis.atob
    let calls = 0
    globalThis.atob = (data) => {
      calls++
      return decode(data)
    }
    try {
      const restored = cold.before(owner, 4)
      assert.deepEqual(
        restored.map((entry) => entry.state.nextFrame),
        [4, 2]
      )
      const weight = 1 - 0.8 * 0.95
      const expectedX = [1, 3, 6].reduce((prior, x) => prior + (x - prior) * weight, 0)
      assert.deepEqual(restored[0]?.state.chase?.position, [expectedX, 2, 0])
      assert.equal(calls, 2)
    } finally {
      globalThis.atob = decode
    }
    const dir = join(out, '.vehicle-continuation')
    const file = readdirSync(dir, { recursive: true, encoding: 'utf8' }).find(
      (entry) => basename(entry).startsWith('000000000004-') && entry.endsWith('.trace')
    )!
    const path = join(dir, file)
    const valid = JSON.parse(JSON.parse(readFileSync(path, 'utf8')).body)
    const loop = JSON.stringify({ ...valid, parent: valid.name, trace: { from: 4, data: '' } })
    writeFileSync(path, JSON.stringify({ body: loop, digest: sha256Hex(loop) }))
    assert.deepEqual(
      cold.before(owner, 4).map((entry) => entry.state.nextFrame),
      [2]
    )
    // Correct envelope and declared length, invalid row bytes.
    const body = JSON.stringify({ ...valid, trace: { ...valid.trace, data: '?'.repeat(valid.trace.data.length) } })
    writeFileSync(path, JSON.stringify({ body, digest: sha256Hex(body) }))
    assert.deepEqual(
      cold.before(owner, 4).map((entry) => entry.state.nextFrame),
      [2]
    )
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
