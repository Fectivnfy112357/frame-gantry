import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { createRequire } from 'node:module'
import { resolve, join } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'

const mode = process.argv[2]
const root = resolve(process.argv[3] ?? process.cwd())
const modes = ['baseline', 'index', 'scan']
if (!mode) {
  const runs = modes.map((name) => {
    const child = spawnSync(process.execPath, [fileURLToPath(import.meta.url), name, root], {
      cwd: root,
      encoding: 'utf8',
      timeout: 60_000
    })
    assert.equal(child.status, 0, [child.error, child.stderr].filter(Boolean).join('\n'))
    return JSON.parse(child.stdout)
  })
  const [, index, scan] = runs
  assert.equal(index.digest, scan.digest)
  let maxError = 0
  for (const phase of ['original', 'updated']) {
    assert.equal(index[phase].length, scan[phase].length)
    for (const [i, row] of index[phase].entries()) {
      for (const [j, value] of row.entries()) maxError = Math.max(maxError, Math.abs(value - scan[phase][i][j]))
    }
  }
  assert.ok(maxError < 1e-6)
  for (const run of runs) {
    delete run.original
    delete run.updated
  }
  console.log(
    JSON.stringify(
      {
        measurement:
          'Node process lifetime peak RSS (KiB), independent fresh processes; baseline includes runtime/imports/mesh/queries but no index or scan. Deltas are not exact allocator measurements.',
        digest:
          'SHA-256 of original + updated ray/closest distances quantized to 1 µm, plus unrounded numerical comparison.',
        maxError,
        runs
      },
      null,
      2
    )
  )
} else {
  assert.ok(modes.includes(mode))
  const require = createRequire(join(root, 'package.json'))
  const THREE = require('three')
  const { createSceneDoc, createModelDoc } = await import(
    pathToFileURL(resolve(root, 'packages/engine/scene3d/src/index.ts'))
  )
  const resolveToken = (token) => (token.startsWith('color.') || token.endsWith('.color') ? '#777777' : '0.4')
  const api = createSceneDoc({ THREE, resolveToken, buildModel: createModelDoc({ THREE, resolveToken }).build })
  const built = api.build({
    terrain: {
      size: [32, 24],
      segments: 48,
      heightScale: 3,
      seed: 17,
      colorBand: { low: 'color.surface', mid: 'color.muted', high: 'color.text' }
    },
    sky: { kind: 'gradient', zenith: 'color.surface', horizon: 'color.muted', sun: { elevation: 32, azimuth: 40 } },
    lights: [],
    entities: [],
    camera: { type: 'fixed', position: [0, 3, 12], lookAt: [0, 0, 0] },
    timeline: { durationFrames: 48 }
  })
  const terrain = built.terrain
  const mesh = terrain.mesh
  mesh.scale.set(-1.1, 1.35, 0.75)
  mesh.position.set(2, 0.4, -3)
  built.root.updateMatrixWorld(true)
  const geo = mesh.geometry
  const points = Array.from(
    { length: 24 },
    (_, i) => new THREE.Vector3(-7.77 + 0.63 * i, 6.5, -1.27 + Math.sin(1.7 * i) * 6)
  )
  const from = new THREE.Vector3(),
    hit = new THREE.Vector3(),
    closest = new THREE.Vector3()
  const ray = new THREE.Ray(from, new THREE.Vector3(0, -1, 0)),
    tri = new THREE.Triangle()
  const corners = [tri.a, tri.b, tri.c]
  const positions = geo.getAttribute('position')
  function exact(point) {
    from.copy(point)
    let nearest = Infinity,
      first = Infinity
    for (let i = 0; i < geo.index.count; i += 3) {
      for (let j = 0; j < 3; j++)
        corners[j].fromBufferAttribute(positions, geo.index.getX(i + j)).applyMatrix4(mesh.matrixWorld)
      if (ray.intersectTriangle(tri.a, tri.b, tri.c, false, hit)) first = Math.min(first, from.distanceTo(hit))
      nearest = Math.min(nearest, from.distanceTo(tri.closestPointToPoint(from, closest)))
    }
    return [first, nearest]
  }
  function indexed(v) {
    const p = v.toArray()
    return [terrain.raySurface(p, [0, -1, 0], 15)[0].distance, terrain.closestSurface(p, 15).distance]
  }
  const row = { mode, triangles: geo.index.count / 3, queriesPerBatch: points.length * 2, timingsMs: {}, samples: {} }
  const sample = (name) => {
    const { rss, heapUsed, arrayBuffers } = process.memoryUsage()
    row.samples[name] = { rss, heapUsed, arrayBuffers, peakRssKiB: process.resourceUsage().maxRSS }
  }
  const time = (label, fn) => {
    const start = performance.now()
    const result = fn()
    row.timingsMs[label] = performance.now() - start
    sample(label)
    return result
  }
  sample('meshReady')
  if (mode !== 'baseline') {
    const solve = mode === 'index' ? indexed : exact
    if (mode === 'index') time('buildAndFirst', () => solve(points[0]))
    row.original = time('queryBatch', () => points.map(solve))
    for (let i = 0; i < positions.count; i++) positions.setY(i, positions.getY(i) + 0.1)
    positions.needsUpdate = true
    if (mode === 'index') time('updateAndFirst', () => solve(points[0]))
    row.updated = time('updatedBatch', () => points.map(solve))
    assert.ok([...row.original, ...row.updated].flat().every(Number.isFinite))
    row.digest = createHash('sha256')
      .update(
        JSON.stringify(
          [row.original, row.updated].map((batch) => batch.map((vals) => vals.map((v) => Math.round(v * 1e6))))
        )
      )
      .digest('hex')
  }
  row.peakRssKiB = process.resourceUsage().maxRSS
  console.log(JSON.stringify(row))
}
