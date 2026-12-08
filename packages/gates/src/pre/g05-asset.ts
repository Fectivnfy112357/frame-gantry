import { readFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { manifestKey, sha256Hex } from '@render-sdk/schema'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

export const g05: Gate = {
  id: 'G5',
  stage: 'A',
  title: '资产',
  run(ctx: GateContext) {
    const out = []
    for (const c of ctx.plan.components) {
      const m = ctx.manifestSet.get(manifestKey(c.id, c.version))
      if (!m) continue
      if (m.assets.length > 0 && (m.license === null || m.license === undefined)) {
        out.push(
          makeVerdict({
            gateId: 'G5',
            ruleId: 'G5/ASSET-LICENSE',
            status: 'block',
            objectKind: 'component',
            objectId: c.id + '@' + c.version,
            field: 'manifest.license',
            current: 'missing',
            limit: 'source + license + redistributable',
            remediation: 'declare license{source,license,redistributable} in the component manifest',
            evidence: 'manifest.json#/license',
            stage: 'A',
            inputTrust: ['B']
          })
        )
      }
      for (const a of m.assets) {
        const dir = ctx.componentDirs?.[c.id]
        const disk = dir ? join(dir, a.path) : null
        if (!disk || !existsSync(disk)) {
          out.push(
            makeVerdict({
              gateId: 'G5',
              ruleId: 'G5/ASSET-MISSING',
              status: 'block',
              objectKind: 'asset',
              objectId: a.path,
              field: 'manifest.assets[].path',
              current: 'missing on disk',
              limit: 'file present under the component directory',
              remediation: 'restore ' + a.path + ' or remove it from manifest.assets',
              evidence: String(dir),
              stage: 'A',
              inputTrust: ['B']
            })
          )
          continue
        }
        const actualSha = sha256Hex(readFileSync(disk))
        const actualBytes = statSync(disk).size
        if (actualSha !== a.sha256) {
          out.push(
            makeVerdict({
              gateId: 'G5',
              ruleId: 'G5/ASSET-HASH',
              status: 'block',
              objectKind: 'asset',
              objectId: a.path,
              field: 'manifest.assets[].sha256',
              current: actualSha.slice(0, 12),
              limit: a.sha256.slice(0, 12),
              remediation: 'restore the original asset or bump the component version with the new sha256',
              evidence: 'manifest.json#/assets',
              stage: 'A',
              inputTrust: ['B']
            })
          )
        }
        if (actualBytes !== a.bytes) {
          out.push(
            makeVerdict({
              gateId: 'G5',
              ruleId: 'G5/ASSET-BYTES',
              status: 'block',
              objectKind: 'asset',
              objectId: a.path,
              field: 'manifest.assets[].bytes',
              current: String(actualBytes),
              limit: String(a.bytes),
              remediation: 'restore the original asset or update the declared byte count',
              evidence: 'manifest.json#/assets',
              stage: 'A',
              inputTrust: ['B']
            })
          )
        }
      }
    }
    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G5',
          ruleId: 'G5/ASSET-OK',
          status: 'pass',
          objectKind: 'project',
          objectId: ctx.project.id,
          current: 'assets consistent (sha256 + bytes recomputed)',
          limit: 'no mismatch',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    return out
  }
}
