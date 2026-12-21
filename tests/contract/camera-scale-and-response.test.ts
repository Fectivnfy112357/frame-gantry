import { solveShotTrack } from '../../packages/engine/compiler/src/shot-camera.ts'
import { parseAssembly } from '../../packages/engine/schema/src/assembly.ts'
import { readExposurePage } from '../../packages/engine/compiler/src/exposure-page.ts'
import assert from 'node:assert/strict'
import { mkdirSync, readFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { test } from 'node:test'
import { fileURLToPath } from 'node:url'
import { ASSEMBLY_VERSION } from '../../packages/engine/schema/src/index.ts'
import type { AssemblyDoc } from '../../packages/engine/schema/src/index.ts'
import { compileAssembly, interpretAssembly } from '../../packages/engine/compiler/src/assembly.ts'
import { readStructureRecord } from '../../packages/engine/schema/src/internal/structure-record.ts'
import { resolveScale } from '../../packages/engine/authoring/src/motion/scale.ts'
import { engineComponentRoot, fixtureTheme } from '../helpers/engine-fixtures.ts'

/** 装配接线——尺度参照 → 位姿（记录 confirmed）→ 宿主逐帧应用；() */
const root = fileURLToPath(new URL('../../', import.meta.url))
const scratch = join(root, 'out/structure-evidence/ct-a03')

function doc(over: Partial<AssemblyDoc> = {}): AssemblyDoc {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'camera-response', width: 320, height: 180, fps: 24, durationFrames: 12, seed: 9 },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'flight',
        component: { id: 'shot.render-probe', version: '1.0.0' },
        stage: 'three',
        slots: { speed: 12, altitude: 0.5 }
      }
    ],
    camera: {
      shots: [
        {
          from: 0,
          to: 11,
          subject: 'flight',
          reference: { stage: 'three' },
          scale: { subjectHeight: 1.6, referenceHeight: 1.0, unit: 'meter', framing: 0.5 },
          view: { azimuth: 0, elevation: 0, fov: 35 }
        }
      ]
    },
    ...over
  } as AssemblyDoc
}

async function compileInto(name: string, d: AssemblyDoc, subframe = false) {
  const outDir = join(scratch, name)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  return compileAssembly(d, {
    root,
    outDir,
    subframe,
    packagedComponentRoot: engineComponentRoot,
    toolchainRoot: root,
    theme: fixtureTheme(d.theme.base),
    themeId: d.theme.base
  })
}

function flightResolution() {
  const manifest = JSON.parse(readFileSync(join(engineComponentRoot, 'shots/render-probe/manifest.json'), 'utf8'))
  return {
    ok: true as const,
    faults: [],
    components: [
      {
        declaredPath: 'flight',
        instancePath: 'flight',
        id: 'shot.render-probe',
        version: '1.0.0',
        stage: 'three' as const,
        dir: join(engineComponentRoot, 'shots/render-probe'),
        rootKind: 'packaged' as const,
        manifest
      }
    ],
    roots: [{ kind: 'packaged' as const, path: engineComponentRoot }],
    extras: []
  }
}

test('CT 无参照失败：声明了绑定曲线却没有 scale → E_ASM_R4_SCALE_MISSING', () => {
  const d = doc()
  const noScale = {
    ...d,
    camera: {
      shots: [
        {
          ...d.camera!.shots[0]!,
          scale: undefined,
          response: { stage: 'three' as const, from: 0, to: 11, curve: { kind: 'linear' as const, gain: 20, cap: 1.8 } }
        }
      ]
    }
  } as AssemblyDoc
  // 校验器只看结构；承载 instance 的解析用一个最小 resolution
  const out = interpretAssembly(noScale, flightResolution())
  assert.equal(out.faults[0]!.code, 'E_ASM_R4_SCALE_MISSING')
  assert.equal(out.faults[0]!.pointer, '/camera/shots/0/scale')
})

test('CT 有参照：位姿进规则记录（confirmed/solve），宿主 HTML 带逐帧机位', async () => {
  const d = doc()
  const compiled = await compileInto('with-scale', d)
  const record = readStructureRecord(compiled.artifact)
  assert.equal(record?.camera.status, 'confirmed')
  assert.equal(record?.camera.source, 'solve')
  const value = record!.camera.value as {
    frames: Array<{ frame: number; position: [number, number, number] }>
    speeds: unknown[]
    cutBreaks: number[]
  }
  assert.equal(value.frames.length, 12)
  const expected = resolveScale(
    { subjectHeight: 1.6, referenceHeight: 1.0, unit: 'meter', framing: 0.5 },
    { fov: 35, frameHeightPx: 180 }
  )
  assert.ok(Math.abs(value.frames[0]!.position[2] - expected.distance) < 1e-6, '单镜静止：机位 z 就是尺度解出的距离')
  assert.deepEqual(value.cutBreaks, [])
  const html = readFileSync(compiled.artifact.entry, 'utf8')
  assert.ok(html.includes('var CAMERA_TRACK = ['), '宿主必须拿到逐帧机位')
  assert.ok(html.includes('CAMERA_TRACK = [{"frame":0,"position":[0,0,'), '机位数值进了宿主页')
})

test('CT 跨镜：位姿在镜界断开，速度不跨镜差分', async () => {
  const d = doc({
    camera: {
      shots: [
        {
          from: 0,
          to: 5,
          subject: 'flight',
          reference: { stage: 'three' },
          scale: { subjectHeight: 1.6, referenceHeight: 1, unit: 'meter' },
          view: { azimuth: 0, elevation: 0 }
        },
        {
          from: 6,
          to: 11,
          subject: 'flight',
          reference: { stage: 'three' },
          scale: { subjectHeight: 1.6, referenceHeight: 1, unit: 'meter' },
          view: { azimuth: 45, elevation: 10 }
        }
      ]
    }
  } as Partial<AssemblyDoc>)
  const compiled = await compileInto('two-shots', d)
  const value = readStructureRecord(compiled.artifact)!.camera.value as {
    frames: Array<{ frame: number; shot: number; position: [number, number, number] }>
    speeds: Array<{ frame: number; shot: number }>
    cutBreaks: number[]
  }
  assert.equal(value.frames[5]!.shot, 0)
  assert.equal(value.frames[6]!.shot, 1)
  assert.ok(value.cutBreaks.includes(6), '镜界必须进 cutBreaks')
  assert.equal(
    value.speeds.some((s) => s.frame === 6),
    false,
    '跨镜不做速度差分'
  )
  assert.notDeepEqual(value.frames[0]!.position, value.frames[6]!.position, '两镜方向不同，位姿必须不同')
})

test('CT 声明的曲线进渲染链：响应值按实例逐帧注入宿主页；绑定取不到值就拒绝', async () => {
  const plain = doc()
  const withResponse = doc({
    camera: {
      shots: [
        {
          ...plain.camera!.shots[0]!,
          response: {
            stage: 'three' as const,
            from: 0,
            to: 11,
            curve: { kind: 'linear' as const, gain: 20, cap: 1.8 },
            binds: 'speed' as const,
            source: 'speed'
          }
        }
      ]
    }
  } as Partial<AssemblyDoc>)
  const compiled = await compileInto('with-response', withResponse)
  const html = readFileSync(compiled.artifact.entry, 'utf8')
  // speed 12 / gain 20 = 0.6 → cap 1.8 × 0.6 = 1.08；材质强度 0.6
  assert.ok(html.includes('"rsp":{"0":{"frame":0,"binds":"speed","x":0.6'), '响应值必须按绝对帧进宿主页')
  assert.ok(html.includes('"source":"speed","value":12'), '绑定量与取值来源必须一起进宿主页')
  assert.ok(html.includes('"trailLength":1.08'), 'cap 与 gain 的乘积必须进宿主页')
  assert.ok(html.includes('"materialEmissive":0.6'), '材质响应值必须进宿主页')
  const withoutResponse = await compileInto('without-response', doc())
  assert.ok(
    !readFileSync(withoutResponse.artifact.entry, 'utf8').includes('"rsp":'),
    '没有声明响应时宿主页不多出字段（缺省为 null）'
  )
  // 改声明（cap 0.5）宿主页必须跟着变：同一速度下尾迹值不同
  const small = await compileInto(
    'with-response-small',
    doc({
      camera: {
        shots: [
          {
            ...plain.camera!.shots[0]!,
            response: {
              stage: 'three' as const,
              from: 0,
              to: 11,
              curve: { kind: 'linear' as const, gain: 20, cap: 0.5 },
              binds: 'speed' as const
            }
          }
        ]
      }
    } as Partial<AssemblyDoc>)
  )
  const smallHtml = readFileSync(small.artifact.entry, 'utf8')
  assert.ok(smallHtml.includes('"trailLength":0.3'), 'cap 改小，注入值必须跟着改')
  assert.notEqual(smallHtml, html)

  // 绑定源不在主体输入里 → 具名拒绝
  const missing = interpretAssembly(
    doc({
      camera: {
        shots: [
          {
            ...plain.camera!.shots[0]!,
            response: {
              stage: 'three' as const,
              from: 0,
              to: 11,
              curve: { kind: 'linear' as const, gain: 20, cap: 1.8 },
              source: 'nope'
            }
          }
        ]
      }
    } as Partial<AssemblyDoc>),
    flightResolution()
  )
  assert.equal(missing.faults[0]!.code, 'E_ASM_R4_RESPONSE_SLOT_MISSING')
  assert.equal(missing.faults[0]!.pointer, '/camera/shots/0/response/source')
})

test('CT 旧图只有效果区间（没有 curve）：解释零失败、宿主页无 rsp', async () => {
  const plain = doc()
  const legacy = doc({
    camera: {
      shots: [
        {
          ...plain.camera!.shots[0]!,
          response: { stage: 'three' as const, from: 0, to: 11 }
        }
      ]
    }
  } as Partial<AssemblyDoc>)
  const out = interpretAssembly(legacy, flightResolution())
  assert.deepEqual(out.faults, [], '只有 stage/from/to 的 response 不是绑定声明，不该被要求 scale/source')
  const compiled = await compileInto('legacy-response', legacy)
  const html = readFileSync(compiled.artifact.entry, 'utf8')
  assert.ok(!html.includes('"rsp":'), '没有 curve 的 response 不产生逐帧响应值，宿主页不多出字段')
  assert.ok(html.includes('var CAMERA_TRACK = ['), '旧图的相机链仍然工作')
})

test('完整定点注视的独立相机路径将求解位姿送入实际宿主', async () => {
  const plain = doc()
  const { from, to, subject, reference } = plain.camera!.shots[0]!
  const camera = {
    shots: [{ from, to, subject, reference }],
    plan: {
      id: 'explicit-path',
      unit: 'declared-scene-unit' as const,
      shots: [
        {
          span: [0, 12] as [number, number],
          rig: 'dolly' as const,
          path: {
            points: [
              [0, 2, 6],
              [2, 3, 6]
            ] as Array<[number, number, number]>
          },
          lookAt: { kind: 'point' as const, at: [0, 0, 0] as [number, number, number] }
        }
      ]
    }
  }
  const compiled = await compileInto('independent-path-view', doc({ camera }), true)
  const html = readFileSync(compiled.artifact.entry, 'utf8')
  assert.doesNotMatch(html, /var CAMERA_PATH/)
  const exposure = readFileSync(join(scratch, 'independent-path-view', 'capture-pages/index.exposure.html'), 'utf8')
  assert.equal(exposure.match(/AUTHORING_API\.bindCameraPlan\(CAMERA_PATH\)/g)?.length, 1)
  assert.match(exposure, /fractionalView \? CAMERA_SAMPLE\(f\)/)
  const host = JSON.parse(/var CAMERA_TRACK = ([^;]+);/.exec(html)![1]!)
  const fact = readStructureRecord(compiled.artifact)!.camera.value!
  assert.deepEqual(
    host,
    fact.frames.map(({ frame, position, target, fov }) => ({ frame, position, target, fov }))
  )
  assert.deepEqual(host[0]!.position, [0, 2, 6])
  assert.deepEqual(host[11]!.position, [2, 3, 6])
  for (const [label, span] of [
    ['missing-start', [1, 12]],
    ['missing-end', [0, 11]]
  ] as const) {
    const partial = structuredClone(camera)
    partial.plan.shots[0]!.span = [...span]
    const previewOnly = await compileInto(label, doc({ camera: partial }))
    assert.match(readFileSync(previewOnly.artifact.entry, 'utf8'), /var CAMERA_TRACK = null;/)
  }
})

test('只有实际采用的路径为捕获登记作者硬切', async () => {
  const original = doc().camera!.shots[0]!
  const { from, to, subject, reference } = original
  const point = (x: number): [number, number, number] => [x, 2, 6]
  const camera = {
    shots: [{ from, to, subject, reference }],
    plan: {
      id: 'two-views',
      unit: 'declared-scene-unit' as const,
      shots: [0, 6].map((start, i) => ({
        span: [start, start + 6] as [number, number],
        rig: 'dolly' as const,
        path: { points: [point(i * 4), point(i * 4 + 1)] },
        lookAt: { kind: 'point' as const, at: [0, 0, 0] as [number, number, number] }
      }))
    }
  }
  const adopted = await compileInto('authored-cut-adopted', doc({ camera }))
  assert.deepEqual(adopted.plan.cuts, [{ frame: 6, kind: 'hard' }])
  await assert.rejects(
    compileInto('authored-cut-competing', doc({ camera: { ...camera, shots: [original] } })),
    /E_DOMAIN_CAMERA_TWO_SOURCES:.*two-views/
  )
  const [first] = solveShotTrack(doc(), { frameHeightPx: 180 })!.hostTrack
  const pose = first!.position
  const equivalent = await compileInto(
    'authored-cut-equivalent',
    doc({
      camera: {
        shots: [original],
        plan: {
          ...camera.plan,
          shots: camera.plan.shots.map((shot) => ({
            ...shot,
            from: 0,
            to: 0,
            path: { points: [pose, [pose[0] + 1, pose[1], pose[2]]] }
          }))
        }
      }
    })
  )
  assert.deepEqual(equivalent.plan.cuts, [{ frame: 6, kind: 'hard' }])
  const recorded = readStructureRecord(equivalent.artifact)!.camera
  assert.equal(recorded.status, 'confirmed')
  assert.deepEqual((recorded.value as { cutBreaks: number[] }).cutBreaks, [6])
})

test('fixed rig and mixed path adopt one host view for authored focus; unsupported focus does not degrade', async () => {
  const { from, to, subject, reference } = doc().camera!.shots[0]!
  const focus = { focus: 4, aperture: 1, range: 2 }
  const camera = {
    shots: [{ from, to, subject, reference }],
    plan: {
      id: 'fixed-focus',
      unit: 'declared-scene-unit' as const,
      shots: [
        {
          span: [0, 4] as [number, number],
          rig: 'dolly' as const,
          lookAt: { kind: 'point' as const, at: [0, 0, 0] as [number, number, number] },
          dof: focus
        },
        {
          span: [4, 12] as [number, number],
          rig: 'dolly' as const,
          path: {
            points: [
              [0, 2, 7],
              [1, 2, 7]
            ] as Array<[number, number, number]>
          }
        }
      ]
    }
  }
  const compiled = await compileInto('fixed-focus', doc({ camera }), true)
  const html = readFileSync(compiled.artifact.entry, 'utf8')
  const host = JSON.parse(/var CAMERA_TRACK = ([^;]+);/.exec(html)![1]!)
  assert.deepEqual(host[0]!.position, [0, 0, 6])
  assert.deepEqual(host[3]!.depthOfField, { near: 3, far: 5, cocScale: 0.25 })
  assert.equal(host[4]!.depthOfField, undefined)
  assert.deepEqual(compiled.plan.cuts, [{ frame: 4, kind: 'hard' }])
  const unrenderable = structuredClone(camera)
  unrenderable.plan.shots[0]!.dof!.range = Number.MAX_VALUE
  await assert.rejects(compileInto('fixed-focus-unrenderable', doc({ camera: unrenderable })), /E_AUTHORING_DOF_RANGE/)
  const noFocus = structuredClone(camera) as NonNullable<AssemblyDoc['camera']>
  delete noFocus.plan!.shots[0]!.dof
  const fixed = await compileInto('fixed-without-focus', doc({ camera: noFocus }))
  assert.match(readFileSync(fixed.artifact.entry, 'utf8'), /var CAMERA_TRACK = \[/)
  const competing = { ...camera, shots: doc().camera!.shots }
  await assert.rejects(
    compileInto('fixed-focus-competing', doc({ camera: competing })),
    /E_DOMAIN_CAMERA_TWO_SOURCES:.*fixed-focus.*scale\/view/
  )
  const entity = structuredClone(camera) as NonNullable<AssemblyDoc['camera']>
  entity.plan!.shots[0]!.lookAt!.kind = 'entity'
  await assert.rejects(
    compileInto('fixed-focus-target', doc({ camera: entity })),
    /E_DOMAIN_CAMERA_FOCUS_SOURCE:.*entity target/
  )
  const outsideCut = structuredClone(camera)
  outsideCut.plan.shots.push({ ...outsideCut.plan.shots[1]!, span: [12, 13] })
  await assert.rejects(
    compileInto('fixed-focus-outside-cut', doc({ camera: outsideCut })),
    /E_DOMAIN_CAMERA_FOCUS_SOURCE:.*cut at frame 12 lies outside/
  )
  const gap = structuredClone(camera)
  gap.plan.shots[1]!.span[0] = 5
  await assert.rejects(
    compileInto('fixed-focus-gap', doc({ camera: gap })),
    /E_DOMAIN_CAMERA_FOCUS_SOURCE:.*camera span/
  )
})

test('capture materialization precomputes only the exact shutter response key; host still reads the same table shape', async () => {
  const document = doc()
  document.components[0]!.startFrame = 2
  document.components[0]!.durationFrames = 10
  document.camera!.shots[0]!.response = {
    stage: 'three',
    from: 3,
    to: 7,
    binds: 'height',
    source: 'altitude',
    curve: { kind: 'linear', gain: 1, cap: 1 }
  }
  const compiled = await compileInto('sealed-response', document, true)
  const normal = readFileSync(compiled.artifact.entry, 'utf8')
  assert.match(normal, /o.inst.rsp\[f\]/)
  assert.doesNotMatch(normal, /FG_EXPOSURE_RESPONSE/)
  for (const f of [2.75, 3, 4.5, 7, 7.25]) {
    const html = readExposurePage(compiled.artifact, f)!
    assert.match(html, /exactResponse\[o.inst.p\]\)\?\.\[f\]/)
    const table = JSON.parse(/; exactResponse = ([^;]+);/.exec(html)![1]!)
    if (f < 3 || f > 7) {
      assert.deepEqual(table, {})
      continue
    }
    assert.deepEqual(Object.keys(table.flight), [String(f)])
    assert.equal(table.flight[f].frame, f)
    assert.equal(table.flight[f].trailLength, 0.5)
    assert.equal(table.flight[f].trailOpacity, 0.55)
    assert.equal(table.flight[f].cutResetFrame, null)
  }
})

test('position and direction locks independently own the compiled camera pose', () => {
  const assembly = doc()
  const make = (
    lock: NonNullable<NonNullable<NonNullable<AssemblyDoc['camera']>['shots'][number]['view']>['lock']>
  ) => {
    assembly.camera!.shots[0]!.view = { lock }
    const result = solveShotTrack(assembly, {
      frameHeightPx: 180,
      observed: [
        { from: 0, to: 11, center: [1, 0, 0], halfExtents: [0.4, 0.4, 0.2], aspect: 16 / 9, referenceUp: [0, 1, 0] }
      ]
    })!
    return result.hostTrack[0]!
  }
  const position = make({ position: [2, 1, 5] })
  assert.deepEqual(position.position, [2, 1, 5])
  assert.deepEqual(position.target, [1, 0, 0])
  const direction = make({ direction: [0, 0, -2] })
  assert.deepEqual(direction.target, [1, 0, 0])
  assert.equal(direction.position[0], 1)
  assert.ok(direction.position[2] > 0)
  const both = make({ direction: [0, 0, -2], position: [2, 1, 5] })
  assert.deepEqual(both.position, [2, 1, 5])
  assert.deepEqual(both.target.slice(0, 2), [2, 1])
  assert.ok(both.target[2] < 5)
  assembly.camera!.shots[0]!.view = { lock: { direction: [0, 0, 0] } }
  assert.equal(parseAssembly(assembly).ok, false)
  assembly.camera!.shots[0]!.view = { lock: { direction: [0, 0, -2] } }
  assembly.camera!.shots[0]!.scale!.maxCrop = 1
  assert.equal(parseAssembly(assembly).ok, false)
})
