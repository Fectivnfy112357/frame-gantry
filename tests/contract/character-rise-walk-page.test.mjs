import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, writeFileSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import test from 'node:test'
import puppeteer from 'puppeteer-core'
import { compileAssembly } from '@framegantry/compiler'
import { EXPECTED_GL_FLAGS, findCaptureBrowser } from '@framegantry/runtime'
import { engineComponentRoot, fixtureManifest, fixtureTheme } from '../helpers/engine-fixtures.ts'

test('native mounted actor rises and walks on one source clock and rendered skeleton', { timeout: 45000 }, async () => {
  const toolchainRoot = process.cwd()
  const out = join(toolchainRoot, 'out')
  mkdirSync(out, { recursive: true })
  const project = mkdtempSync(join(out, 'native-rise-and-walk-'))
  const dir = join(project, 'components/shots/rise-and-walk/src')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, '../manifest.json'), JSON.stringify(fixtureManifest('shot.rise-and-walk', 'three')))
  writeFileSync(
    join(dir, 'index.ts'),
    `
export default {
  mount(el,o) {
    const T=o.three;
    const color=new T.MeshBasicMaterial({color:'#ad793e'});
    const look={seed:5,height:1.7,skin:color,hair:color,outfit:color,trim:color};
    const intent={...look,label:'performer',pose:'sit',position:[0,0,0],facing:0,speed:1,
      path:[[0,0,0],[2,0,0]],riseAndWalk:{rise:[.5,1],walkIn:[1.5,2]}};
    const cases=[
      {...intent,path:undefined},
      {...intent,pose:'walk'},
      {...intent,riseAndWalk:{rise:[.5,1.6],walkIn:[1.5,2]}},
      {...intent,riseAndWalk:{rise:[Infinity,1],walkIn:[1.5,2]}}
    ];
    window.riseErrors=cases.map((input)=>{try{o.scene3d.character.crowd([input]);return false;}catch(e){return /E_CHARACTER_RISE_WALK/.test(e.message);}});
    const group=o.scene3d.character.crowd([intent]);
    const curved=o.scene3d.character.crowd([{...intent,label:'curved',seed:8,height:1.72,position:[0,0,0],
      path:[[0,0,0],[1,0,-2],[0,0,-4]],riseAndWalk:{rise:[.4,.8],walkIn:[1,3.5]}}]);
    const curveActor=curved.root.getObjectByName('curved'), curveHip=curveActor.getObjectByName('hip');
    window.exactCurveKnot=()=>{
      const path=new T.CatmullRomCurve3([[0,0,0],[1,0,-2],[0,0,-4]].map(p=>new T.Vector3(...p)));
      const time=1+path.getLengths()[150];
      curved.setTime(time);
      return curved.adoptedCharacter('curved',time);
    };
    const curveFoot=curveActor.getObjectByName('footL');
    curveHip.children.find((item)=>item.isMesh).onAfterRender=(_renderer,_scene,camera)=>{
      if(camera.isPerspectiveCamera) window.curveSample={source:el.source,heading:curveActor.quaternion.toArray(),
        observed:curved.adoptedCharacter('curved',el.source),root:curveActor.position.toArray(),foot:curveFoot.getWorldPosition(new T.Vector3()).toArray()};
    };
    const straight=o.scene3d.character.crowd([{...intent,label:'walker-native',seed:7,pose:'walk',riseAndWalk:undefined,
      speed:1.25,path:[[0,0,0],[1,.15,3]]}]);
    const walker=straight.root.getObjectByName('walker-native');
    walker.getObjectByName('hip').children.find((item)=>item.isMesh).onAfterRender=(_renderer,_scene,camera)=>{
      if(camera.isPerspectiveCamera) window.walkSample=straight.adoptedCharacter('walker-native',el.source);
    };
    o.scene.add(straight.root);
    el.straight=straight;
    el.curved=curved;
    o.scene.add(curved.root);
    el.group=group;
    const crowdOwner=new T.Group();
    crowdOwner.add(group.root);
    o.scene.add(crowdOwner);
    const actor=group.root.getObjectByName('performer');
    const hip=actor.getObjectByName('hip'), left=actor.getObjectByName('footL');
    window.riseOwnership=()=>{
      const refused=()=>{try{group.adoptedCharacter('performer',el.source);return false;}
        catch(error){return /E_CHARACTER_SAMPLE_STALE/.test(error.message);}};
      const probes=[];
      actor.matrixAutoUpdate=false; actor.matrix.elements[12]+=.8;
      probes.push(refused()); actor.matrixAutoUpdate=true;
      left.matrixWorldAutoUpdate=false; left.matrixWorld.elements[12]+=.5;
      probes.push(refused()); left.matrixWorldAutoUpdate=true;
      o.scene.remove(crowdOwner); probes.push(refused()); o.scene.add(crowdOwner);
      return probes;
    };
    const painter=hip.children.find((item)=>item.isMesh);
    painter.onAfterRender=(_renderer,_scene,camera)=>{
      if(!camera.isPerspectiveCamera) return;
      window.riseSample={source:el.source,observed:group.adoptedCharacter('performer',el.source),root:actor.position.toArray(),heading:actor.quaternion.toArray(),
        pelvis:hip.getWorldPosition(new T.Vector3()).toArray(),
        joint:left.quaternion.toArray(),foot:left.getWorldPosition(new T.Vector3()).toArray()};
    };
  },
  drawAt({el,clock}) {
    el.source=clock.localFrame/clock.fps;
    el.group.setTime(el.source);
    el.curved.setTime(el.source);
    el.straight.setTime(el.source);
  }
}`
  )
  async function build(fps) {
    return compileAssembly(
      {
        assemblyVersion: 'qpa/1.1.0',
        composition: { id: 'rising', width: 320, height: 180, fps, durationFrames: 6 * fps, seed: 7 },
        theme: { base: 'engine-fixture' },
        components: [
          {
            path: 'rising',
            stage: 'three',
            startFrame: fps / 4,
            component: { id: 'shot.rise-and-walk', version: '1.0.0' }
          }
        ]
      },
      {
        root: project,
        outDir: join(project, 'capture-' + fps),
        toolchainRoot,
        subframe: true,
        packagedComponentRoot: engineComponentRoot,
        theme: fixtureTheme(),
        themeId: 'engine-fixture'
      }
    )
  }
  const browser = await puppeteer.launch({
    executablePath: findCaptureBrowser(process.env, homedir()),
    args: ['--no-sandbox', '--allow-file-access-from-files', ...EXPECTED_GL_FLAGS]
  })
  async function mount(fps) {
    const { artifact } = await build(fps)
    const page = await browser.newPage()
    await page.setViewport({ width: 320, height: 180 })
    await page.goto(pathToFileURL(artifact.exposurePage).href)
    await page.evaluate(() => window.__ready)
    assert.deepEqual(await page.evaluate(() => window.riseErrors), [true, true, true, true])
    const read = (source, curved = false) =>
      page.evaluate(
        ({ source, curved }) => {
          window.riseSample = null
          window.curveSample = null
          window.walkSample = null
          const tl = window.__timelines.rising
          tl.time(source + 0.25, true)
          tl.eventCallback('onUpdate')()
          const actual = curved === 'walk' ? window.walkSample : curved ? window.curveSample : window.riseSample
          if (!actual) throw new Error('no actual hip draw')
          return actual
        },
        { source, curved }
      )
    read.ownership = () => page.evaluate(() => window.riseOwnership())
    read.knot = () => page.evaluate(() => window.exactCurveKnot())
    return read
  }
  try {
    const slow = await mount(24)
    const fast = await mount(120)
    const read = [0.25, 0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3.625]
    const snapshots = new Map()
    for (const t of read) {
      const point = await slow(t)
      snapshots.set(t, point)
      assert.equal(point.source, t)
      assert.equal(point.observed.seconds, t)
      assert.deepEqual(point.observed.root.position, point.root)
      assert.deepEqual(point.observed.joints.find((joint) => joint.jointId === 'footL').localRotation, point.joint)
      assert.deepEqual(
        point.observed.endpoints.map(({ pointId }) => pointId),
        ['palmL', 'toeL', 'palmR', 'toeR']
      )
      if (t === 0.25 || t === 1.25) {
        const rates = Object.fromEntries(
          point.observed.endpoints.map(({ pointId, worldVelocity }) => [pointId, worldVelocity])
        )
        assert.ok(Math.hypot(...rates.palmL) > 1e-4)
        assert.ok(Math.hypot(...rates.palmR) > 1e-4)
        assert.deepEqual(rates.toeL, [0, 0, 0])
        assert.deepEqual(rates.toeR, [0, 0, 0])
      } else if (t === 2.5) {
        assert.ok(point.observed.endpoints.every(({ worldVelocity }) => worldVelocity?.every(Number.isFinite)))
      } else assert.ok(point.observed.endpoints.every(({ worldVelocity }) => worldVelocity === null))

      assert.deepEqual(point, await fast(t))
      assert.ok(Math.abs(point.root[0] - Math.min(2, Math.max(0, t - 1.5))) < 1e-9)
    }
    assert.deepEqual(
      read.map((t) => snapshots.get(t).observed.phase),
      ['seated', 'rising', 'rising', 'standing', 'standing', 'walk-in', 'walk-in', 'walking', 'walking', 'settled']
    )
    assert.equal(snapshots.get(1.5).observed.root.sourceVelocity, null)
    assert.deepEqual(snapshots.get(3.625).observed.root.sourceVelocity, [0, 0, 0])
    const y = (t) => snapshots.get(t).pelvis[1]
    assert.equal(y(0.25), y(0.5))
    assert.ok(y(0.75) > y(0.5) && y(0.75) < y(1))
    assert.equal(y(1), y(1.25))
    assert.equal(y(1.25), y(1.5))
    for (const boundary of [0.5, 1, 1.5, 2]) {
      const prev = await fast(boundary - 1 / 120)
      const next = await fast(boundary + 1 / 120)
      assert.ok(Math.abs(next.pelvis[1] - prev.pelvis[1]) < 0.025)
      assert.ok(Math.hypot(...next.foot.map((v, axis) => v - prev.foot[axis])) < 0.15)
      assert.ok(Math.hypot(...next.heading.map((v, axis) => v - prev.heading[axis])) < 0.025)
    }
    for (const t of [...read].reverse()) assert.deepEqual(await slow(t), snapshots.get(t))
    const curvedA = await fast(3.25, true)
    const curvedB = await fast(3.275, true)
    assert.ok(Math.hypot(...curvedA.heading.map((v, i) => v - curvedB.heading[i])) < 0.075)
    assert.ok(Math.hypot(...curvedA.foot.map((v, i) => v - curvedB.foot[i])) < 0.075)
    assert.deepEqual(await slow(3.25, true), curvedA)
    assert.deepEqual(await fast(3.25, true), curvedA)
    assert.ok(curvedA.observed.endpoints.every(({ worldVelocity }) => worldVelocity === null))
    for (const t of [3.8125, 4.390625]) {
      const middle = await fast(t, true)
      const previous = await fast(t - 1e-5, true)
      const next = await fast(t + 1e-5, true)
      assert.equal(middle.observed.phase, 'walking')
      assert.ok(Math.hypot(...next.heading.map((v, axis) => v - previous.heading[axis])) > 1e-8)
      for (const [i, endpoint] of middle.observed.endpoints.entries()) {
        assert.ok(endpoint.worldVelocity, endpoint.pointId)
        const measured = next.observed.endpoints[i].worldPoint.map(
          (value, axis) => (value - previous.observed.endpoints[i].worldPoint[axis]) / (next.source - previous.source)
        )
        assert.ok(Math.hypot(...measured.map((v, axis) => v - endpoint.worldVelocity[axis])) < 3e-5, endpoint.pointId)
      }
      assert.deepEqual(await slow(t, true), middle)
      assert.deepEqual(await fast(t, true), middle)
    }
    const knot = await fast.knot()
    assert.equal(knot.phase, 'walking')
    assert.equal(knot.root.sourceVelocity, null)
    assert.ok(knot.endpoints.every(({ worldVelocity }) => worldVelocity === null))
    const middleWalk = await fast(0.625, 'walk')
    const previousWalk = await fast(0.625 - 1 / 120, 'walk')
    const nextWalk = await fast(0.625 + 1 / 120, 'walk')
    for (const [i, endpoint] of middleWalk.endpoints.entries()) {
      assert.ok(endpoint.worldVelocity, endpoint.pointId)
      const measured = nextWalk.endpoints[i].worldPoint.map(
        (v, axis) => (v - previousWalk.endpoints[i].worldPoint[axis]) * 60
      )
      assert.ok(Math.hypot(...measured.map((v, axis) => v - endpoint.worldVelocity[axis])) < 0.075, endpoint.pointId)
    }
    assert.deepEqual(await slow(0.625, 'walk'), middleWalk)
    assert.deepEqual(await fast(0.625, 'walk'), middleWalk)
    const cold = await mount(24)
    assert.deepEqual(await cold(1.75), snapshots.get(1.75))
    assert.deepEqual(await cold.ownership(), [true, true, true])
  } finally {
    await browser.close()
  }
})
