import assert from 'node:assert/strict'
import test from 'node:test'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { pathToFileURL } from 'node:url'
import puppeteer from 'puppeteer-core'
import { compileAssembly } from '@framegantry/compiler'
import { captureIsolatedFocusFrame, EXPECTED_GL_FLAGS, findCaptureBrowser } from '@framegantry/runtime'
import { PNG } from 'pngjs'
import { engineComponentRoot, fixtureManifest, fixtureTheme } from '../helpers/engine-fixtures.ts'

test(
  'mounted output adopts history only after both canvases submit, and witness/cold reads stay isolated',
  { timeout: 60000 },
  async () => {
    const root = process.cwd()
    const out = join(root, 'out')
    mkdirSync(out, { recursive: true })
    const project = mkdtempSync(join(out, 'temporal-history-'))
    const make = (slug, source) => {
      const id = 'shot.' + slug
      const dir = join(project, 'components/shots', slug)
      mkdirSync(join(dir, 'src'), { recursive: true })
      writeFileSync(join(dir, 'manifest.json'), JSON.stringify(fixtureManifest(id, 'three')))
      writeFileSync(join(dir, 'src/index.ts'), source)
      return dir
    }
    const cast = make(
      'temporal-cast',
      `export default {
      mount(el, o) {
        const T = o.three
        function subject(id, distance, color) {
          const mesh = new T.Mesh(new T.PlaneGeometry(.75,.75), new T.MeshBasicMaterial({color}));
          mesh.position.z = distance; mesh.name = id; mesh.frustumCulled = false;
          o.scene.add(mesh); o.scene3d.observeOpaqueMesh(mesh);
          o.domain.publish({ref:{instancePath:o.instancePath,objectId:id,resultName:'eye'},kind:'screenProjection',
            space:'screen',instanceStartSeconds:0,window:{fromSeconds:0,toSeconds:o.frames/o.fps},dependencies:[],
            sample(seconds) {
              return o.scene3d.projectOpaqueAnchor(mesh.getWorldPosition(new T.Vector3()).toArray(),
                {width:o.composition.width,height:o.composition.height},{objectId:id,resultName:'eye',viewId:o.instancePath,seconds})
            }
          }); return mesh
        }
        el.front = subject('foreground',0,'#f6ca70'); el.rear = subject('other',1,'#778eb8');
      },
      drawAt({el,frameIndex:f}) {
        el.front.position.x = f % 2 === 0 ? .72 : 0;
      }
    }`
    )
    writeFileSync(
      join(cast, 'src/domain-results.json'),
      JSON.stringify({ outputs: { eye: { kind: 'screenProjection', objectIds: ['foreground', 'other'] } } })
    )
    make(
      'temporal-late',
      `export default {
      mount(el,o) {
        const T=o.three;
        const mesh=new T.Mesh(new T.PlaneGeometry(.16,.16),
          new T.MeshBasicMaterial({color:'#ffffff'}));
        mesh.frustumCulled=false; mesh.position.x=1.4;
        mesh.onBeforeRender=()=>{
          if(window.reenterLateCanvas){
            window.reenterLateCanvas=false;
            const timeline=window.__timelines['native-temporal'];
            const time=timeline.time();
            try { timeline.time(3 / 24,true); timeline.eventCallback('onUpdate')(); }
            finally { timeline.time(time,true); }
          }
          if(window.refuseLateCanvas || window.refuseFocusFrame===el.frame || (el.focusFrames.size===6 && el.frame===5))throw new Error('late canvas draw refused');
        };
        o.scene.add(mesh);
      },
      drawAt({el,frameIndex}) { el.frame=frameIndex; (el.focusFrames ??= new Set()).add(frameIndex); }
    }`
    )
    const ref = (objectId) => ({ instancePath: 'cast', objectId, resultName: 'eye' })
    const id = 'native-temporal'
    const FPS = 24
    const { artifact, plan } = await compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id, width: 320, height: 180, fps: FPS, durationFrames: 8, seed: 7 },
        theme: { base: 'engine-fixture' },
        components: [
          { path: 'cast', stage: 'three', component: { id: 'shot.temporal-cast', version: '1.0.0' } },
          { path: 'late', stage: 'three', component: { id: 'shot.temporal-late', version: '1.0.0' } }
        ],
        camera: {
          shots: [{ from: 0, to: 7, subject: 'cast', reference: { stage: 'three' } }],
          plan: {
            id: 'temporal',
            unit: 'declared-scene-unit',
            shots: [
              [0, 6],
              [6, 8]
            ].map((span) => ({
              span,
              rig: 'dolly',
              lookAt: { kind: 'point', at: [0, 0, 0] },
              dof: { range: 1, aperture: 7, subjects: [ref('foreground'), ref('other')] }
            }))
          }
        }
      },
      {
        root: project,
        outDir: join(project, 'capture'),
        toolchainRoot: root,
        packagedComponentRoot: engineComponentRoot,
        theme: fixtureTheme(),
        themeId: 'engine-fixture'
      }
    )
    const browser = await puppeteer.launch({
      executablePath: findCaptureBrowser(process.env, homedir()),
      args: ['--no-sandbox', '--allow-file-access-from-files', ...EXPECTED_GL_FLAGS]
    })
    async function open() {
      const page = await browser.newPage()
      await page.setViewport({ width: 320, height: 180 })
      await page.evaluateOnNewDocument(() => {
        const info = console.info
        window.focusNotes = []
        window.nativeFocusFrames = []
        console.info = function (line, ...rest) {
          if (String(line).startsWith('__renderSdk:camera-focus')) window.focusNotes.push(line)
          info.call(this, line, ...rest)
        }
        // Expose the real accepted-depth witness entry; no depth results or
        // renderer output are mocked, and this path never submits a history token.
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
                    if (args[1].instancePath === 'cast') {
                      window.castWitness = (frame, fps) => api.renderCameraWitness(frame, frame, fps)
                      const render = api.render
                      api.render = (...samples) => {
                        window.nativeFocusFrames.push([samples[1], samples[3] ?? 'normal'])
                        return render.apply(api, samples)
                      }
                    }
                    return api
                  }
                }
              }
            }
          }
        })
      })
      await page.goto(pathToFileURL(artifact.entry).href)
      await page.evaluate(() => window.__ready)
      return page
    }

    async function seek(page, frame, failure = false, witness = false, reenter = false) {
      return page.evaluate(
        ({ id, FPS, frame, failure, witness, reenter }) => {
          window.focusNotes.length = 0
          window.refuseLateCanvas = failure
          window.reenterLateCanvas = reenter
          const timeline = window.__timelines[id]
          const before = window.__renderSdk.renderCounts.cast
          let rejected
          try {
            if (witness) window.castWitness(frame, FPS)
            else {
              timeline.time(frame / FPS, true)
              timeline.eventCallback('onUpdate')()
            }
          } catch (e) {
            rejected = String(e)
          } finally {
            window.refuseLateCanvas = false
          }
          return {
            rejected,
            painted: window.__renderSdk.renderCounts.cast - before,
            frame: window.__renderSdk.frame,
            records: window.focusNotes.map((line) => JSON.parse(line.slice(line.indexOf(' ') + 1)))
          }
        },
        { id, FPS, frame, failure, witness, reenter }
      )
    }

    function strict(page, frame, prefix, failFrame) {
      return page.evaluate(
        ({ frame, prefix, failFrame }) => {
          const read = () => ({
            frame: window.__renderSdk.frame,
            paint: window.__renderSdk.renderCounts.cast,
            draw: window.__renderSdk.drawCounts.cast
          })
          const before = read()
          window.focusNotes.length = 0
          window.nativeFocusFrames.length = 0
          window.refuseFocusFrame = failFrame
          let result, error
          try {
            result =
              prefix === undefined
                ? window.__framegantrySubmitFocusedFrame(frame)
                : window.__framegantrySubmitFocusedFrame(frame, prefix)
          } catch (e) {
            error = { message: e.message, code: e.code }
          } finally {
            window.refuseFocusFrame = undefined
          }
          return {
            before,
            after: read(),
            result,
            error,
            native: window.nativeFocusFrames.slice(),
            records: window.focusNotes.map((line) => JSON.parse(line.slice(line.indexOf(' ') + 1)))
          }
        },
        { frame, prefix, failFrame }
      )
    }

    try {
      const page = await open()
      const previous = await seek(page, 1)
      assert.equal(previous.records[0]?.subject?.objectId, 'other')
      const failed = await seek(page, 2, true)
      assert.match(failed.rejected ?? '', /late canvas draw refused/)
      assert.equal(failed.painted, 1, 'the real focus canvas had rendered before the other renderer failed')
      assert.deepEqual(failed.records, [])
      const retry = await seek(page, 2)
      assert.equal(retry.rejected, undefined, JSON.stringify(retry))
      assert.deepEqual(
        retry.records.map((record) =>
          record.fromFrame === undefined ? record.subject?.objectId : [record.fromFrame, record.frame]
        ),
        ['foreground', [1, 2]]
      )
      const witness = await seek(page, 2, false, true)
      assert.equal(witness.painted, 1)
      assert.equal(witness.rejected, undefined)
      assert.deepEqual(witness.records, [])
      const accepted = await seek(page, 3)
      assert.deepEqual(
        accepted.records.map((record) =>
          record.fromFrame === undefined ? record.subject?.objectId : [record.fromFrame, record.frame]
        ),
        ['other', [2, 3]]
      )
      const cold = await open()
      assert.deepEqual((await seek(cold, 3)).records, [accepted.records[0]])
      const skipped = await open()
      await seek(skipped, 1)
      assert.deepEqual((await seek(skipped, 2, true)).records, [])
      assert.deepEqual((await seek(skipped, 3)).records, [accepted.records[0]])
      const nested = await open()
      await seek(nested, 1)
      const reentered = await seek(nested, 2, false, false, true)
      assert.match(reentered.rejected ?? '', /E_DOMAIN_TEMPORAL_REENTRANT/)
      assert.equal(reentered.frame, 2, 'nested update must not publish its frame')
      assert.equal(reentered.painted, 1, 'only the outer focus renderer drew')
      assert.deepEqual(reentered.records, [])
      assert.deepEqual((await seek(nested, 2)).records, retry.records)
      const strictPage = await open()
      const missing = await strict(strictPage, 4)
      assert.equal(missing.error?.code, 'E_DOMAIN_TEMPORAL_HISTORY')
      assert.match(missing.error.message, /required output prefix \[3,4\)/)
      assert.deepEqual(missing.after, missing.before)
      assert.deepEqual(missing.records, [])
      assert.deepEqual(missing.native, [], 'a missing predecessor is rejected before any native draw')
      const forbiddenPrefix = await strict(strictPage, 4, [3, 4], 4)
      assert.equal(forbiddenPrefix.error?.code, 'E_DOMAIN_TEMPORAL_HISTORY')
      assert.match(forbiddenPrefix.error.message, /strict focus submission accepts only a frame/)
      assert.deepEqual(forbiddenPrefix.native, [], 'refusal precedes every mounted native draw')
      assert.deepEqual(forbiddenPrefix.after, forbiddenPrefix.before)
      assert.deepEqual(forbiddenPrefix.records, [])
      await seek(strictPage, 3)
      const prepared = await strict(strictPage, 4)
      assert.deepEqual(prepared.result, { frame: 4, history: 'committed' })
      assert.deepEqual(prepared.native, [[4, 'strict']])
      assert.equal(prepared.after.frame, 4)
      assert.equal(prepared.after.paint, prepared.before.paint + 1)
      assert.equal(prepared.after.draw, prepared.before.draw + 1)
      assert.deepEqual(
        prepared.records.map((row) => row.frame),
        [4, 4]
      )
      assert.equal(prepared.records[1].fromFrame, 3)
      const nextStrict = await strict(strictPage, 5)
      assert.deepEqual(nextStrict.result, { frame: 5, history: 'committed' })
      assert.equal(nextStrict.records[1].fromFrame, 4)
      const crossing = await strict(strictPage, 6, [5, 6])
      assert.equal(crossing.error?.code, 'E_DOMAIN_TEMPORAL_HISTORY')
      assert.match(crossing.error.message, /focus epoch starts at 6 and needs no predecessor/)
      assert.deepEqual(crossing.native, [])
      const cut = await strict(strictPage, 6)
      assert.deepEqual(cut.result, { frame: 6, history: 'epoch-start' })
      assert.deepEqual(
        cut.records.map((row) => row.frame),
        [6]
      )
      assert.equal(cut.records[0].cut, true)
      const failurePage = await open()
      await seek(failurePage, 1)
      const refused = await strict(failurePage, 3, [2, 3], 3)
      assert.equal(refused.error?.code, 'E_DOMAIN_TEMPORAL_HISTORY')
      assert.deepEqual(refused.native, [])
      assert.deepEqual(refused.after, refused.before)
      const late = await strict(failurePage, 2, undefined, 2)
      assert.match(late.error?.message ?? '', /late canvas draw refused/)
      assert.deepEqual(late.after, late.before)
      assert.deepEqual(late.records, [])
      const kept = await strict(failurePage, 2)
      assert.deepEqual(kept.result, { frame: 2, history: 'committed' })
      assert.equal(kept.records[1].fromFrame, 1)
      // Compare a real, already displayed page with a separately owned runtime page.
      const sequence = await open()
      for (let f = 0; f < 4; f++) assert.equal((await seek(sequence, f)).rejected, undefined)
      const continuous = await seek(sequence, 4)
      assert.equal(continuous.rejected, undefined)
      const shown = Buffer.from(await sequence.screenshot())
      const request = { frame: 4, prefix: [0, 4], maxPrefixFrames: 5, timeoutMs: 20000 }
      const isolated = await captureIsolatedFocusFrame(artifact, plan, request)
      assert.deepEqual(PNG.sync.read(Buffer.from(isolated.png)).data, PNG.sync.read(shown).data)
      assert.deepEqual(isolated.receipt.subject, continuous.records[0].subject)
      assert.deepEqual(
        {
          frame: isolated.receipt.frame,
          epochStart: isolated.receipt.epochStart,
          sourceSeconds: isolated.receipt.sourceSeconds,
          owner: isolated.receipt.owner,
          planDigest: isolated.receipt.planDigest
        },
        { frame: 4, epochStart: 0, sourceSeconds: 4 / FPS, owner: 'cast', planDigest: artifact.planDigest }
      )
      await assert.rejects(
        captureIsolatedFocusFrame(artifact, plan, {
          ...request,
          frame: 5,
          prefix: [0, 5]
        }),
        /late canvas draw refused/
      )
      await assert.rejects(
        captureIsolatedFocusFrame(artifact, plan, {
          ...request,
          frame: 6,
          prefix: [0, 6],
          maxPrefixFrames: 6
        }),
        /hard cut|no reconstructible focus epoch/
      )
      await assert.rejects(
        captureIsolatedFocusFrame(
          artifact,
          {
            ...plan,
            reproStrategy: plan.reproStrategy === 'none' ? 'self-compare' : 'none'
          },
          request
        ),
        /full render plan/
      )
      await assert.rejects(
        captureIsolatedFocusFrame(artifact, plan, {
          ...request,
          maxPrefixFrames: 3
        }),
        /bounded prefix/
      )
      assert.equal(await sequence.evaluate(() => window.__renderSdk.frame), 4)
      assert.deepEqual(PNG.sync.read(Buffer.from(await sequence.screenshot())).data, PNG.sync.read(shown).data)
    } finally {
      await browser.close()
    }
  }
)
