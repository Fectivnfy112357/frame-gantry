import { EASE_NAMES } from '@framegantry/det'
import { readFileSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import {
  checkBudget,
  manifestKey,
  sha256Hex,
  GRANULARITIES,
  MANIFEST_VERSION,
  assetKindSince,
  major,
  versionLessThan
} from '@framegantry/schema'
import type { AssetKind, FrameAttribution, RenderPlan } from '@framegantry/schema'
import { checkManifestFields, checkNesting } from '@framegantry/registry'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

/** 从 plan.components 独立重建归因表（不复用 packages/engine/registry/src/instance-tree.ts 的中间对象）。 */
export function recomputeAttribution(plan: RenderPlan): FrameAttribution {
  const points = new Set<number>([0, plan.durationFrames])
  for (const c of plan.components) {
    if (c.startFrame >= 0 && c.startFrame <= plan.durationFrames) points.add(c.startFrame)
    if (c.endFrame >= 0 && c.endFrame <= plan.durationFrames) points.add(c.endFrame)
  }
  const sorted = [...points].sort((a, b) => a - b)
  const ranges: FrameAttribution['ranges'] = []
  for (let i = 0; i < sorted.length - 1; i++) {
    const start = sorted[i] as number
    const end = sorted[i + 1] as number
    if (end <= start) continue
    const active = plan.components
      .filter((c) => c.startFrame <= start && c.endFrame >= end)
      .map((c) => ({ id: c.id, version: c.version, depth: depthOf(plan, c.instancePath) }))
    ranges.push({ start, end, active })
  }
  return { kind: 'ranges', ranges }
}

function depthOf(plan: RenderPlan, instancePath: string): number {
  let d = 1
  let node = plan.components.find((c) => c.instancePath === instancePath)
  while (node?.parent && d <= plan.components.length) {
    const parentPath: string = node.parent
    node = plan.components.find((c) => c.instancePath === parentPath)
    if (!node) break
    d++
  }
  return d
}

export const componentIntegrityGate: Gate = {
  id: 'G4',
  stage: 'A',
  title: '组件契约',
  run(ctx: GateContext) {
    const out = []
    const plan = ctx.plan
    try {
      checkBudget(
        ctx.quality ?? {},
        plan.components,
        plan.compositionWidth * plan.compositionHeight * plan.durationFrames
      )
    } catch (err) {
      out.push(
        makeVerdict({
          gateId: 'G4',
          ruleId: 'G4/COMP-BUDGET',
          status: 'block',
          objectKind: 'project',
          objectId: plan.compositionId,
          field: 'quality',
          current: String(err),
          limit: 'project budget',
          remediation: 'reduce instance or pixel count',
          evidence: 'plan.json',
          stage: 'A',
          inputTrust: ['B', 'D']
        })
      )
    }

    for (const c of plan.components) {
      const m = ctx.manifestSet.get(manifestKey(c.id, c.version))
      if (!m) {
        out.push(
          makeVerdict({
            gateId: 'G4',
            ruleId: 'G4/COMP-ID-UNRESOLVED',
            status: 'block',
            objectKind: 'component',
            objectId: c.id + '@' + c.version,
            field: 'components[].id',
            current: c.id,
            limit: 'a manifest.json under components/**',
            remediation: 'create components/<group>/' + c.id + '/manifest.json or remove the instance',
            evidence: 'plan.json#/components',
            stage: 'A',
            inputTrust: ['B']
          })
        )
        continue
      }
      const base = {
        gateId: 'G4',
        stage: 'A',
        objectKind: 'component',
        objectId: c.instancePath,
        inputTrust: ['B', 'D'],
        evidence: 'manifest.json + plan.components'
      } as const
      const details = { ...base, inputTrust: [...base.inputTrust] }
      const count = plan.components.filter((child) => child.parent === c.instancePath).length
      if (
        m.children &&
        ((m.children.min !== undefined && count < m.children.min) ||
          (m.children.max !== undefined && count > m.children.max))
      ) {
        out.push(
          makeVerdict({
            ...details,
            ruleId: 'G4/COMP-CHILDREN-COUNT',
            status: 'block',
            field: 'children',
            current: String(count),
            limit: JSON.stringify(m.children),
            remediation: 'adjust direct children to match the declared range'
          })
        )
      }
      const declared = m.timing?.durationFrames
      const duration = c.endFrame - c.startFrame
      if (declared !== undefined) {
        const invalid =
          !Number.isSafeInteger(declared) || declared <= 0 || duration <= 0 || duration !== Math.trunc(duration)
        out.push(
          makeVerdict({
            ...details,
            ruleId: 'G4/TIMING',
            status: invalid ? 'block' : 'pass',
            field: 'timing.durationFrames',
            current: String(duration),
            limit: 'positive frame count, nominal ' + declared,
            remediation: 'use a positive integral duration'
          })
        )
      }
      const allowed = m.timing?.ease
      const requested = ctx.slotsByPath?.[c.instancePath]?.ease
      if (
        allowed &&
        (allowed.some((e) => !(EASE_NAMES as readonly string[]).includes(e)) ||
          (requested !== undefined && (!allowed.includes(String(requested)) || typeof requested !== 'string')))
      ) {
        out.push(
          makeVerdict({
            ...details,
            ruleId: 'G4/TIMING-EASE',
            status: 'block',
            field: 'timing.ease',
            current: JSON.stringify({ allowed, requested }),
            limit: EASE_NAMES.join(','),
            remediation: 'select a supported easing declared by the component'
          })
        )
      }
      const slots = m.slots ?? []
      if (
        slots.some((slot) => !slot.name.trim() || !slot.accepts.length) ||
        new Set(slots.map((slot) => slot.name)).size !== slots.length
      ) {
        out.push(
          makeVerdict({
            ...details,
            ruleId: 'G4/COMP-SLOTS',
            status: 'block',
            field: 'slots',
            current: JSON.stringify(slots),
            limit: 'unique names with accepted types',
            remediation: 'declare each named slot once and provide accepted granularities'
          })
        )
      }
      for (const v of checkManifestFields(m as unknown as Record<string, unknown>)) {
        out.push(
          makeVerdict({
            gateId: 'G4',
            ruleId: v.ruleId,
            status: 'block',
            objectKind: 'component',
            objectId: c.id + '@' + c.version,
            field: 'manifest.' + v.field,
            current: v.message,
            limit: 'manifest matching the component schema',
            remediation: 'add the missing field ' + v.field + ' to the component manifest',
            evidence: 'components/' + c.id + '/manifest.json',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
      if (!(GRANULARITIES as ReadonlyArray<string>).includes(m.granularity)) {
        out.push(
          makeVerdict({
            gateId: 'G4',
            ruleId: 'G4/COMP-SCHEMA',
            status: 'block',
            objectKind: 'component',
            objectId: c.id + '@' + c.version,
            field: 'manifest.granularity',
            current: String(m.granularity),
            limit: GRANULARITIES.join('|'),
            remediation: 'set granularity to one of the 8 declared values',
            evidence: 'manifest.json#/granularity',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
      if (major(m.manifestVersion) !== major(MANIFEST_VERSION)) {
        out.push(
          makeVerdict({
            gateId: 'G4',
            ruleId: 'G4/COMP-VERSION',
            status: 'block',
            objectKind: 'component',
            objectId: c.id + '@' + c.version,
            field: 'manifest.manifestVersion',
            current: m.manifestVersion,
            limit: MANIFEST_VERSION + ' (major must match)',
            remediation: 'bump manifestVersion to ' + MANIFEST_VERSION + ' and migrate the fields',
            evidence: 'manifest.json#/manifestVersion',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
      //「旧版本清单声明新类型 → 拒绝」：kind 字段自 1.1.0 引入，四个新取值自 1.2.0 引入。
      // 主版本相同（1.x）时旧清单会被 COMP-VERSION 放行，所以必须单独判一次；
      // 静默当 other 会让「旧工具读新清单」看起来成功。
      // **按取值判**（assetKindSince）：一刀切到 MANIFEST_VERSION 会把 1.1.0 清单
      // 声明 model/texture 也判红——那是拿「加了新取值」的名义改旧判据，存量组件会全红。
      const tooNew = (m.assets ?? []).filter((a) => {
        const kind = (a as { kind?: unknown }).kind
        return typeof kind === 'string' && versionLessThan(m.manifestVersion, assetKindSince(kind as AssetKind))
      })
      if (tooNew.length > 0) {
        const firstKind = (tooNew[0] as { kind: string }).kind
        const since = assetKindSince(firstKind as AssetKind)
        out.push(
          makeVerdict({
            gateId: 'G4',
            ruleId: 'G4/COMP-VERSION-NEWTYPE',
            status: 'block',
            objectKind: 'component',
            objectId: c.id + '@' + c.version,
            field: 'manifest.assets[].kind',
            current:
              m.manifestVersion +
              ' declares ' +
              firstKind +
              ' (introduced in ' +
              since +
              ') on ' +
              tooNew.length +
              ' asset(s)',
            limit: 'assets[].kind ' + firstKind + ' requires manifestVersion >= ' + since,
            remediation:
              'migrate the manifest to ' +
              MANIFEST_VERSION +
              ' (schema/src/migrations.ts migrateManifest) or drop the new kind',
            evidence: 'manifest.json#/manifestVersion',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
      // 嵌套合法性
      if (c.parent) {
        const parentComp = plan.components.find((x) => x.instancePath === c.parent)
        const pm = parentComp ? ctx.manifestSet.get(manifestKey(parentComp.id, parentComp.version)) : undefined
        if (pm) {
          for (const v of checkNesting(pm, m.granularity)) {
            out.push(
              makeVerdict({
                gateId: 'G4',
                ruleId: v.ruleId,
                status: 'block',
                objectKind: 'component',
                objectId: c.id + '@' + c.version,
                field: v.field,
                current: m.granularity,
                limit: (pm.children?.allowedGranularity ?? []).join('|'),
                remediation:
                  'declare ' + m.granularity + ' in ' + pm.id + ' children.allowedGranularity or move the instance',
                evidence: 'plan.json#/components',
                stage: 'A',
                inputTrust: ['B']
              })
            )
          }
          if (c.startFrame < parentComp!.startFrame || c.endFrame > parentComp!.endFrame) {
            out.push(
              makeVerdict({
                gateId: 'G4',
                ruleId: 'G4/COMP-RANGE',
                status: 'block',
                objectKind: 'component',
                objectId: c.id + '@' + c.version,
                field: 'components[].startFrame',
                current: c.startFrame + '-' + c.endFrame,
                limit: parentComp!.startFrame + '-' + parentComp!.endFrame,
                remediation: 'shrink the child instance range to fit inside its parent',
                evidence: 'plan.json#/components',
                stage: 'A',
                inputTrust: ['B']
              })
            )
          }
        }
        if (pm?.granularity === 'atom') {
          out.push(
            makeVerdict({
              gateId: 'G4',
              ruleId: 'G4/COMP-DEPTH',
              status: 'block',
              objectKind: 'component',
              objectId: pm.id + '@' + pm.version,
              field: 'manifest.granularity',
              current: 'atom as parent',
              limit: 'atom must be a leaf at depth 1..4',
              remediation: 'move the child to a non-atom parent',
              evidence: 'plan.json#/components',
              stage: 'A',
              inputTrust: ['B']
            })
          )
        }
      }
      const depth = depthOf(plan, c.instancePath)
      if (depth > 4) {
        out.push(
          makeVerdict({
            gateId: 'G4',
            ruleId: 'G4/COMP-DEPTH',
            status: 'block',
            objectKind: 'component',
            objectId: c.id + '@' + c.version,
            field: 'components[].instancePath',
            current: 'depth ' + depth,
            limit: '<= 4',
            remediation: 'flatten the nesting so depth is at most 4',
            evidence: 'plan.json#/components',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
      // modality × renderMode：F3
      if (plan.renderMode === 'no-3d' && m.modality === 'three') {
        out.push(
          makeVerdict({
            gateId: 'G4',
            ruleId: 'G4/COMP-MODE',
            status: 'block',
            objectKind: 'component',
            objectId: c.id + '@' + c.version,
            field: 'manifest.modality',
            current: 'three',
            limit: 'dom or pixi when renderMode=no-3d',
            remediation: 'remove the three component or set renderMode to standard',
            evidence: 'plan.json#/components',
            stage: 'A',
            inputTrust: ['B'],
            semantic: 'F3'
          })
        )
      }
      // moduleDigest 必须能从落盘 bundle 重算（B 类复核）
      if (!ctx.artifact)
        out.push(
          makeVerdict({
            gateId: 'G4',
            ruleId: 'G4/COMP-LOAD-MISSING',
            status: 'needs-evidence',
            objectKind: 'component',
            objectId: c.instancePath,
            field: 'componentClosure',
            current: 'absent',
            limit: 'compiled and executed module',
            remediation: 'compile and capture the browser log',
            evidence: 'hyperframes.log',
            stage: 'A',
            inputTrust: ['X']
          })
        )
      if (ctx.artifact) {
        const entry = ctx.artifact.componentClosure.find((e) => e.id === c.id && e.version === c.version)
        if (!entry) {
          out.push(
            makeVerdict({
              gateId: 'G4',
              ruleId: 'G4/COMP-DIGEST-MISSING',
              status: 'block',
              objectKind: 'component',
              objectId: c.id + '@' + c.version,
              field: 'artifact.componentClosure',
              current: 'absent',
              limit: 'one entry per referenced component',
              remediation: 'recompile so the component bundle is emitted into out/components',
              evidence: 'out/components',
              stage: 'A',
              inputTrust: ['B']
            })
          )
        } else {
          const disk = join(ctx.workDir, entry.bundleFile)
          if (!existsSync(disk)) {
            out.push(
              makeVerdict({
                gateId: 'G4',
                ruleId: 'G4/COMP-DIGEST-MISSING',
                status: 'block',
                objectKind: 'component',
                objectId: c.id + '@' + c.version,
                field: entry.bundleFile,
                current: 'missing on disk',
                limit: 'bundle file present in workDir',
                remediation: 'recompile so ' + entry.bundleFile + ' is written',
                evidence: disk,
                stage: 'A',
                inputTrust: ['B']
              })
            )
          } else {
            const recomputed = sha256Hex(readFileSync(disk))
            const logs = ctx.loadedModules?.filter((m) => m.src === './' + entry.bundleFile) ?? []
            if (!logs.length)
              out.push(
                makeVerdict({
                  gateId: 'G4',
                  ruleId: 'G4/COMP-LOAD-MISSING',
                  status: 'needs-evidence',
                  objectKind: 'component',
                  objectId: c.instancePath,
                  field: 'moduleDigest',
                  current: 'no browser digest',
                  limit: 'executed module digest',
                  remediation: 'capture the browser module log',
                  evidence: 'hyperframes.log',
                  stage: 'A',
                  inputTrust: ['X']
                })
              )
            const actual = logs.find((l) => l.digest !== recomputed)
            if (recomputed !== entry.moduleDigest || c.moduleDigest !== recomputed || actual) {
              out.push(
                makeVerdict({
                  gateId: 'G4',
                  ruleId: 'G4/COMP-DIGEST-MISMATCH',
                  status: 'block',
                  objectKind: 'component',
                  objectId: c.id + '@' + c.version,
                  field: 'moduleDigest',
                  current: [recomputed, c.moduleDigest, actual?.digest].join('/'),
                  limit: entry.moduleDigest.slice(0, 12),
                  remediation: 'recompile from source; the on-disk bundle no longer matches the recorded digest',
                  evidence: entry.bundleFile,
                  stage: 'A',
                  inputTrust: ['B']
                })
              )
            }
          }
        }
      }
    }

    // 归因完备性（从 plan.components 重算）
    const attr = recomputeAttribution(plan)
    const ranges = attr.ranges
    const first = ranges[0]
    const last = ranges[ranges.length - 1]
    if (!first || first.start !== 0 || !last || last.end !== plan.durationFrames) {
      out.push(
        makeVerdict({
          gateId: 'G4',
          ruleId: 'G4/COMP-ATTR-RANGE',
          status: 'block',
          objectKind: 'project',
          objectId: plan.compositionId,
          field: 'plan.frameAttribution',
          current: (first ? String(first.start) : 'none') + '-' + (last ? String(last.end) : 'none'),
          limit: '0-' + plan.durationFrames,
          remediation: 'declare instances covering every frame of the composition',
          evidence: 'plan.json#/frameAttribution',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    for (let i = 0; i < ranges.length; i++) {
      const r = ranges[i] as FrameAttribution['ranges'][number]
      if (r.active.length === 0) {
        out.push(
          makeVerdict({
            gateId: 'G4',
            ruleId: 'G4/COMP-ATTR-GAP',
            status: 'block',
            objectKind: 'frame-range',
            objectId: 'frames ' + r.start + '-' + r.end,
            field: 'plan.frameAttribution',
            current: 'no active component',
            limit: '>= 1 active component per range',
            remediation: 'declare a component covering frames ' + r.start + '-' + r.end,
            evidence: 'plan.json#/frameAttribution',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    }
    if (ranges.length > 2 * plan.components.length + 1) {
      out.push(
        makeVerdict({
          gateId: 'G4',
          ruleId: 'G4/COMP-ATTR-SHAPE',
          status: 'block',
          objectKind: 'project',
          objectId: plan.compositionId,
          field: 'plan.frameAttribution.ranges',
          current: String(ranges.length),
          limit: String(2 * plan.components.length + 1),
          remediation: 'fix instance ranges; the attribution table has more ranges than 2N+1',
          evidence: 'plan.json#/frameAttribution',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }

    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G4',
          ruleId: 'G4/COMP-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: plan.compositionId,
          current: String(plan.components.length) + ' components valid',
          limit: 'all component contracts satisfied',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    return out
  }
}
