import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { EMPTY_SOURCE_EVENTS } from '@framegantry/det'
import { sha256Hex, type BuildArtifact, type RenderPlan } from '@framegantry/schema'
import { vehicleContinuation } from '../../packages/engine/runtime/src/vehicle-continuation.ts'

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
    assert.equal(readFileSync(full, 'utf8'), healthy)
    assert.deepEqual(
      readdirSync(directory, { recursive: true, encoding: 'utf8' }).filter((name) => name.endsWith('.json')),
      [capsule]
    )
  } finally {
    rmSync(out, { recursive: true, force: true })
  }
})
