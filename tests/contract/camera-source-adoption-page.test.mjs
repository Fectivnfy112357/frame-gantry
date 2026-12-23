import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { compileAssembly } from '@framegantry/compiler'
import { readStructureRecord } from '@framegantry/schema/internal'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '@framegantry/runtime'
import { engineComponentRoot, fixtureTheme } from '../helpers/engine-fixtures.ts'

test(
  'same-time camera declarations reject conflicts, not alternate raw focus distances',
  { timeout: 30000 },
  async () => {
    const root = process.cwd()
    const out = join(root, 'out')
    mkdirSync(out, { recursive: true })
    const scratch = mkdtempSync(join(out, 'camera-source-adoption-'))
    const id = 'camera-source-adoption'
    const d = {
      assemblyVersion: 'qpa/1.1.0',
      composition: { id, width: 320, height: 180, fps: 24, durationFrames: 8, seed: 5 },
      theme: { base: 'engine-fixture' },
      components: [
        {
          path: 'view',
          stage: 'three',
          component: { id: 'shot.render-probe', version: '1.0.0' },
          slots: { speed: 3, altitude: 0.5 }
        }
      ],
      camera: {
        shots: [
          {
            from: 0,
            to: 7,
            subject: 'view',
            reference: { stage: 'three' },
            scale: {
              subjectHeight: 6 * Math.tan((35 * Math.PI) / 360),
              referenceHeight: 1,
              unit: 'meter',
              framing: 0.5
            },
            view: { fov: 35, azimuth: 0, elevation: 0 }
          }
        ]
      }
    }
    function build(name, modify = () => {}) {
      const doc = structuredClone(d)
      modify(doc)
      return compileAssembly(doc, {
        root,
        toolchainRoot: root,
        outDir: join(scratch, name),
        theme: fixtureTheme(),
        themeId: 'engine-fixture',
        packagedComponentRoot: engineComponentRoot
      })
    }
    const dual = (doc, lookAt = [0, 0, 0]) => {
      doc.camera.plan = {
        id: 'other-authored-view',
        unit: 'declared-scene-unit',
        shots: [{ span: [0, 8], rig: 'dolly', lookAt: { kind: 'point', at: lookAt } }]
      }
    }
    const conflict = /E_DOMAIN_CAMERA_TWO_SOURCES:.*\/camera\/shots.*\/camera\/plan.*other-authored-view/
    await assert.rejects(
      build('different-position', (doc) => dual(doc, [1, 0, 0])),
      conflict
    )
    await assert.rejects(
      build('different-angle', (doc) => {
        dual(doc)
        doc.camera.shots[0].view.azimuth = 12
      }),
      conflict
    )
    await assert.rejects(
      build('different-fov', (doc) => {
        dual(doc)
        doc.camera.shots[0].view.fov = 42
      }),
      conflict
    )
    await assert.rejects(
      build('different-roll', (doc) => {
        dual(doc)
        doc.camera.shots[0].view.roll = 15
      }),
      conflict
    )
    await assert.rejects(
      build('different-path', (doc) => {
        dual(doc)
        Object.assign(doc.camera.plan.shots[0], {
          path: {
            points: [
              [0, 0, 6],
              [1, 0, 6],
              [0, 0, 5]
            ],
            closed: true
          }
        })
      }),
      conflict
    )
    const onlyScale = await build('scale')
    const same = await build('same', (doc) => {
      dual(doc)
      Object.assign(doc.camera.plan.shots[0], {
        path: {
          points: [
            [0, 0, 6],
            [1, 0, 6]
          ]
        },
        from: 0,
        to: 0,
        lookAt: { kind: 'point', at: [0, 0, -1] }
      })
    })
    const onlyPlan = await build('plan', (doc) => {
      dual(doc, [1, 0, 0])
      delete doc.camera.shots[0].scale
      delete doc.camera.shots[0].view
    })
    const facts = [onlyScale, same, onlyPlan].map(({ artifact }) => readStructureRecord(artifact))
    assert.equal(facts[1].camera.status, 'confirmed')
    assert.equal(facts[1].conflicts.length, 0)
    assert.deepEqual(facts[1].camera, facts[0].camera)
    assert.notDeepEqual(facts[2].camera.value.frames[0].position, facts[0].camera.value.frames[0].position)
    assert.equal(
      facts[1].camera.value.frames[0].target[2],
      0,
      'the merged record reflects the adopted physical binding'
    )

    const browser = await puppeteer.launch({
      executablePath: findCaptureBrowser(process.env, homedir()),
      args: ['--no-sandbox', '--allow-file-access-from-files', ...EXPECTED_GL_FLAGS]
    })
    async function actual(compile) {
      const page = await browser.newPage()
      try {
        await page.setViewport({ width: 320, height: 180 })
        await page.evaluateOnNewDocument(() => {
          let adapter
          Object.defineProperty(window, '__renderSdkThreeAdapter', {
            get: () => adapter,
            set(source) {
              adapter = {
                ...source,
                installThreeRuntime(win) {
                  const runtime = source.installThreeRuntime(win)
                  return {
                    ...runtime,
                    create(...args) {
                      const api = runtime.create(...args)
                      const render = api.renderer.render
                      api.renderer.render = function (scene, camera) {
                        const receipt = render.call(this, scene, camera)
                        if (scene === api.scene && camera.isPerspectiveCamera) {
                          window.actualView = {
                            position: camera.getWorldPosition(new window.THREE.Vector3()).toArray(),
                            basis: camera.getWorldDirection(new window.THREE.Vector3()).toArray(),
                            fov: camera.fov
                          }
                        }
                        return receipt
                      }
                      return api
                    }
                  }
                }
              }
            }
          })
        })
        await page.goto(pathToFileURL(compile.artifact.entry).href)
        return await page.evaluate(async (id) => {
          await window.__ready
          window.__timelines[id].time(4 / 24)
          return window.actualView
        }, id)
      } finally {
        await page.close()
      }
    }
    try {
      const control = await actual(onlyScale)
      const merged = await actual(same)
      const chosen = await actual(onlyPlan)
      assert.deepEqual(control, { position: [0, 0, 6], basis: [0, 0, -1], fov: 35 })
      assert.deepEqual(merged, control)
      assert.deepEqual(chosen, { position: [1, 0, 6], basis: [0, 0, -1], fov: 35 })
    } finally {
      await browser.close()
    }
  }
)
