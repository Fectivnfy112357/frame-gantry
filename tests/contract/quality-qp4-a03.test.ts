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
import { loadTheme } from '../../packages/sdk/api/src/theme-load.ts'

/** CT-QC-14：A03 的装配接线——尺度参照 → 位姿（记录 confirmed）→ 宿主逐帧应用；(A03) */
const root = fileURLToPath(new URL('../../', import.meta.url))
const scratch = join(root, 'out/quality-qp4/ct-a03')

function doc(over: Partial<AssemblyDoc> = {}): AssemblyDoc {
  return {
    assemblyVersion: ASSEMBLY_VERSION,
    composition: { id: 'qp4-a03', width: 320, height: 180, fps: 24, durationFrames: 12, seed: 9 },
    theme: { base: 'dark-grid' },
    components: [
      {
        path: 'flight',
        component: { id: 'shot.scale-flight', version: '1.0.0' },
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

async function compileInto(name: string, d: AssemblyDoc) {
  const outDir = join(scratch, name)
  rmSync(outDir, { recursive: true, force: true })
  mkdirSync(outDir, { recursive: true })
  return compileAssembly(d, {
    root,
    outDir,
    packagedComponentRoot: join(root, 'components'),
    toolchainRoot: root,
    theme: loadTheme(root, d.theme.base, root),
    themeId: d.theme.base
  })
}

test('CT-QC-14 无参照失败：声明了绑定曲线却没有 scale → E_ASM_R4_SCALE_MISSING', () => {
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
  const manifest = JSON.parse(readFileSync(join(root, 'components/shots/scale-flight/manifest.json'), 'utf8'))
  const resolution = {
    ok: true as const,
    faults: [],
    components: [
      {
        declaredPath: 'flight',
        instancePath: 'flight',
        id: 'shot.scale-flight',
        version: '1.0.0',
        stage: 'three' as const,
        dir: join(root, 'components/shots/scale-flight'),
        rootKind: 'packaged' as const,
        manifest
      }
    ],
    roots: [{ kind: 'packaged' as const, path: join(root, 'components') }],
    extras: []
  }
  const out = interpretAssembly(noScale, resolution)
  assert.equal(out.faults[0]!.code, 'E_ASM_R4_SCALE_MISSING')
  assert.equal(out.faults[0]!.pointer, '/camera/shots/0/scale')
})

test('CT-QC-14 有参照：位姿进规则记录（confirmed/solve），宿主 HTML 带逐帧机位', async () => {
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

test('CT-QC-14 跨镜：位姿在镜界断开，速度不跨镜差分', async () => {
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
