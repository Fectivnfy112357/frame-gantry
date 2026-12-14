import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import {
  CONTRACT_VERSIONS,
  PLAN_VERSION,
  SDK_VERSION,
  diffContract,
  isAdditiveOnly,
  liveContract,
  major
} from '@framegantry/schema'
import type { ContractName } from '@framegantry/schema'
import { readContractSnapshot } from '@framegantry/schema/contracts-io'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'
import { compareDocsToSchema } from './contract-sync.ts'

const CONTRACTS: ContractName[] = ['plan', 'manifest', 'project', 'fingerprint']

/**
 * 核对契约快照、版本及其发布说明。
 *  ① 删字段 / 枚举取值减少 / 字段类型变更 → 必须升主版本（冻结快照 vs live schema）
 *  ② 快照版本必须与当前契约及发布说明相同
 *  ③ 计划必须由当前编译器生成
 *  ④ schema 与文档字段集合一致（与 npm run spec:sync 同一份实现）
 * 另：根 package.json 的 version 必须等于 SDK_VERSION（契约版本 行）。
 * 缺证据一律 needs-evidence，不写成 pass。
 */
export const contractVersionGate: Gate = {
  id: 'G30',
  stage: 'PUB',
  title: '契约破坏',
  run(ctx: GateContext) {
    const out = []
    const plan = ctx.plan

    const notesPath = 'doc/reference/releases.md'
    let notes: string[] | undefined
    try {
      notes = readFileSync(join(ctx.root, notesPath), 'utf8').split(/\r?\n/)
    } catch {
      // 缺少发布记录时仍继续比对快照并报告完整差异。
    }
    // ① 只增不删 + ② 快照版本及变动说明
    const undocumented = CONTRACTS.filter((name) => {
      const prefix = '- `' + name + '@' + CONTRACT_VERSIONS[name] + '` '
      return !notes?.some((line) => line.startsWith(prefix) && line.slice(prefix.length).trim())
    })
    if (undocumented.length) {
      out.push(
        makeVerdict({
          gateId: 'G30',
          ruleId: 'G30/PUB-RELEASE-NOTES',
          status: notes ? 'block' : 'needs-evidence',
          objectKind: 'contract',
          objectId: 'release notes',
          field: notesPath,
          current: notes ? 'undocumented: ' + undocumented.join(', ') : 'release notes unavailable',
          limit: undocumented.map((name) => name + '@' + CONTRACT_VERSIONS[name]).join(', '),
          remediation:
            'document each current contract as a list item starting with `name@version` followed by the change and regeneration instructions',
          evidence: notesPath,
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      )
    }
    for (const name of CONTRACTS) {
      let snapshot
      try {
        snapshot = readContractSnapshot(ctx.root, name)
      } catch {
        out.push(
          makeVerdict({
            gateId: 'G30',
            ruleId: 'G30/PUB-CONTRACT-SNAPSHOT-MISSING',
            status: 'needs-evidence',
            objectKind: 'contract',
            objectId: name,
            field: 'packages/engine/schema/contracts/' + name + '.json',
            current: 'snapshot missing',
            limit: 'a frozen field/enum/type snapshot for the current major line',
            remediation:
              'restore packages/engine/schema/contracts/' +
              name +
              '.json (do not delete it to silence a drift finding)',
            evidence: 'packages/engine/schema/contracts/' + name + '.json',
            stage: 'PUB',
            inputTrust: ['B'],
            semantic: 'F2'
          })
        )
        continue
      }

      const live = liveContract(name)
      const diff = diffContract(snapshot, live)
      if (!isAdditiveOnly(diff)) {
        const parts: string[] = []
        if (diff.removedFields.length) parts.push('removed ' + diff.removedFields.join('/'))
        for (const e of diff.removedEnumValues) parts.push('enum ' + e.field + ' lost ' + e.values.join('/'))
        for (const t of diff.changedTypes) parts.push('type ' + t.field + ' ' + t.from + '->' + t.to)
        out.push(
          makeVerdict({
            gateId: 'G30',
            ruleId: 'G30/PUB-VERSION-BREAK',
            status: 'block',
            objectKind: 'contract',
            objectId: name,
            field: 'packages/engine/schema/contracts/' + name + '.json',
            current: CONTRACT_VERSIONS[name] + ' (' + parts.join('; ') + ')',
            limit:
              'only-additive changes within major ' +
              major(CONTRACT_VERSIONS[name]) +
              ' (baseline ' +
              snapshot.version +
              ')',
            remediation:
              'bump ' +
              name +
              ' major version, update the release notes, and freeze a new snapshot for the new major line',
            evidence: 'packages/engine/schema/contracts/' + name + '.json',
            stage: 'PUB',
            inputTrust: ['B'],
            semantic: 'F1'
          })
        )
      }

      if (snapshot.version !== CONTRACT_VERSIONS[name]) {
        out.push(
          makeVerdict({
            gateId: 'G30',
            ruleId: 'G30/PUB-MIGRATION-MISSING',
            status: 'block',
            objectKind: 'contract',
            objectId: name,
            field: 'packages/engine/schema/contracts/' + name + '.json#/version',
            current: snapshot.version + ' -> ' + CONTRACT_VERSIONS[name],
            limit: 'current snapshot ' + CONTRACT_VERSIONS[name],
            remediation: 'update the contract snapshot and document regeneration in the release notes',
            evidence: 'packages/engine/schema/contracts/' + name + '.json',
            stage: 'PUB',
            inputTrust: ['B'],
            semantic: 'F1'
          })
        )
      }
    }

    // ③ 旧 plan 不得被尽力解析
    if (plan.planVersion !== PLAN_VERSION) {
      out.push(
        makeVerdict({
          gateId: 'G30',
          ruleId: 'G30/PUB-PLAN-UNSUPPORTED',
          status: 'block',
          objectKind: 'project',
          objectId: plan.compositionId,
          field: 'plan.planVersion',
          current: plan.planVersion,
          limit: PLAN_VERSION,
          remediation: 'regenerate it with the current compiler',
          evidence: 'plan.json#/planVersion',
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F1'
        })
      )
    }

    // sdkVersion：同主版本内允许（语义契约由 planVersion 承担），跨主版本必须阻断
    if (major(plan.sdkVersion) !== major(SDK_VERSION)) {
      out.push(
        makeVerdict({
          gateId: 'G30',
          ruleId: 'G30/PUB-SDK-MAJOR',
          status: 'block',
          objectKind: 'project',
          objectId: plan.compositionId,
          field: 'plan.sdkVersion',
          current: plan.sdkVersion,
          limit: 'major ' + major(SDK_VERSION) + ' (SDK ' + SDK_VERSION + ')',
          remediation: 'regenerate the plan with SDK ' + SDK_VERSION,
          evidence: 'plan.json#/sdkVersion',
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F1'
        })
      )
    }

    //契约版本 行：三处版本常量与 package.json 的关系
    const pkgPath = join(ctx.root, 'package.json')
    if (!existsSync(pkgPath)) {
      out.push(
        makeVerdict({
          gateId: 'G30',
          ruleId: 'G30/PUB-PACKAGE-UNAVAILABLE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'package.json',
          field: 'package.json#/version',
          current: 'unreadable at ' + pkgPath,
          limit: 'package.json version === SDK_VERSION',
          remediation: 'run the gate from the repository root (package.json must be readable)',
          evidence: pkgPath,
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      )
    } else {
      const readPkgVersion = (): string => {
        try {
          return String((JSON.parse(readFileSync(pkgPath, 'utf8')) as { version?: unknown }).version ?? '')
        } catch {
          return ''
        }
      }
      const pkgVersion = readPkgVersion()
      if (pkgVersion !== SDK_VERSION) {
        out.push(
          makeVerdict({
            gateId: 'G30',
            ruleId: 'G30/PUB-VERSION-DRIFT',
            status: 'block',
            objectKind: 'env',
            objectId: 'package.json',
            field: 'package.json#/version',
            current: pkgVersion || '<missing>',
            limit: SDK_VERSION + ' (SDK_VERSION)',
            remediation: 'set package.json version to SDK_VERSION, or bump SDK_VERSION and update the release notes',
            evidence: 'package.json#/version',
            stage: 'PUB',
            inputTrust: ['B'],
            semantic: 'F1'
          })
        )
      }
    }

    // ④ schema ↔ 文档字段集合（与 spec:sync 同一实现）
    const sync = compareDocsToSchema(ctx.root)
    if (!sync.available) {
      out.push(
        makeVerdict({
          gateId: 'G30',
          ruleId: 'G30/PUB-SCHEMA-DRIFT',
          status: 'needs-evidence',
          objectKind: 'contract',
          objectId: 'docs',
          field: 'doc/reference/contracts.md',
          current: sync.reason ?? 'docs unavailable',
          limit: 'schema field set === doc field set',
          remediation: 'run the gate from the repository root so the design docs are readable',
          evidence: 'doc/reference/contracts.md',
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      )
    } else if (!sync.ok) {
      const detail = sync.reason
        ? sync.reason
        : sync.reports
            .filter((r) => r.onlyDoc.length || r.onlySchema.length)
            .map((r) => r.label + ' onlyDoc=' + r.onlyDoc.join(',') + ' onlySchema=' + r.onlySchema.join(','))
            .join(' | ')
      out.push(
        makeVerdict({
          gateId: 'G30',
          ruleId: 'G30/PUB-SCHEMA-DRIFT',
          status: 'block',
          objectKind: 'contract',
          objectId: 'docs',
          field: 'doc/reference/contracts.md',
          current: detail,
          limit: 'schema field set === doc field set',
          remediation: 'update the doc field table and the schema together (npm run spec:sync shows the diff)',
          evidence: 'doc/reference/contracts.md',
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F1'
        })
      )
    }

    if (out.length === 0) {
      out.push(
        makeVerdict({
          gateId: 'G30',
          ruleId: 'G30/PUB-OK',
          status: 'pass',
          objectKind: 'contract',
          objectId: 'plan/manifest/project',
          field: 'planVersion/schemaVersion/manifestVersion',
          current:
            PLAN_VERSION +
            '/' +
            CONTRACT_VERSIONS.project +
            '/' +
            CONTRACT_VERSIONS.manifest +
            ' consistent with snapshots, docs and package.json',
          limit: 'current snapshots and matching schema fields',
          evidence: 'packages/engine/schema/contracts',
          stage: 'PUB',
          inputTrust: ['B']
        })
      )
    }
    return out
  }
}
