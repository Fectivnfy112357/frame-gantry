import { validateProject } from '@framegantry/schema'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

export const g01: Gate = {
  id: 'G1',
  stage: 'A',
  title: '输入结构',
  run(ctx: GateContext) {
    const out = []
    const r = validateProject(ctx.project)
    if (!r.ok) {
      for (const e of r.errors) {
        out.push(
          makeVerdict({
            gateId: 'G1',
            ruleId: 'G1/SCHEMA-FIELD',
            status: 'block',
            objectKind: 'project',
            objectId: ctx.project.id,
            field: e.instancePath,
            current: e.message,
            limit: 'schema-conformant value',
            remediation: 'fix ' + e.instancePath + ' to match the Project schema in doc/development.md §3.2',
            evidence: 'project.json#' + e.instancePath,
            measuredBy: 'zod@3.23.8',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    }
    const p = ctx.project
    if (!(Number.isFinite(p.fps) && p.fps > 0)) {
      out.push(
        makeVerdict({
          gateId: 'G1',
          ruleId: 'G1/SCHEMA-FPS',
          status: 'block',
          objectKind: 'project',
          objectId: p.id,
          field: 'fps',
          current: String(p.fps),
          limit: 'positive finite number',
          remediation: 'set fps to 24, 30 or 60',
          evidence: 'project.json#/fps',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    if (Math.max(p.width, p.height) < 320 || p.width % 2 !== 0 || p.height % 2 !== 0) {
      for (const dim of ['width', 'height'] as const) {
        const v = p[dim]
        if (v % 2 === 0 && Math.max(p.width, p.height) >= 320) continue
        out.push(
          makeVerdict({
            gateId: 'G1',
            ruleId: 'G1/SCHEMA-DIM',
            status: 'block',
            objectKind: 'project',
            objectId: p.id,
            field: dim,
            current: String(p.width) + 'x' + String(p.height),
            limit: 'even integers with the long side >= 320 (§4.3 / GR-G01-02)',
            remediation: 'set width and height to even values with the long side >= 320',
            evidence: 'project.json#/' + dim,
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
    }
    if (!(Number.isInteger(p.durationFrames) && p.durationFrames >= 1)) {
      out.push(
        makeVerdict({
          gateId: 'G1',
          ruleId: 'G1/SCHEMA-DURATION',
          status: 'block',
          objectKind: 'project',
          objectId: p.id,
          field: 'durationFrames',
          current: String(p.durationFrames),
          limit: 'integer >= 1',
          remediation: 'set durationFrames to the intended frame count',
          evidence: 'project.json#/durationFrames',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    if (out.length === 0) {
      out.push(
        makeVerdict({
          gateId: 'G1',
          ruleId: 'G1/SCHEMA-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: p.id,
          current: 'schema valid',
          limit: 'schema valid',
          evidence: 'project.json',
          measuredBy: 'zod@3.23.8',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    }
    return out
  }
}
