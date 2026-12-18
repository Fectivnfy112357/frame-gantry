import { publicationIssue } from './matrix.ts'
import { readFileSync, existsSync, readdirSync, statSync } from 'node:fs'
import { basename, join } from 'node:path'
import { manifestSchema, HOST_PACKAGES, touchesPackages } from '@framegantry/schema'
import {
  checkAcceptance,
  checkFieldConsumers,
  checkIndexSync,
  checkManifestFields,
  readRegistryIndex
} from '@framegantry/registry'
import {
  assertNoBarrel,
  parseSceneInputBinding,
  readSceneProducerDeclaration,
  scanAssetReferenceCalls,
  SCENE_INPUT_BINDING
} from '@framegantry/compiler'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

/** 静态层禁止 barrel（整包导入）：组件只允许引用自身相对文件。 */
export function extractImportSpecifiers(source: string): string[] {
  const out: string[] = []
  for (const m of Array.from(source.matchAll(/(?:from|import)\s*\(?\s*['"]([^'"]+)['"]/g))) out.push(m[1] as string)
  return out
}

function readComponentSources(dir: string, rel = ''): Array<{ rel: string; text: string }> {
  const base = join(dir, 'src', rel)
  if (!existsSync(base) || !statSync(base).isDirectory()) return []
  const out: Array<{ rel: string; text: string }> = []
  for (const name of readdirSync(base)) {
    const childRel = rel ? rel + '/' + name : name
    const abs = join(dir, 'src', childRel)
    if (statSync(abs).isDirectory()) {
      out.push(...readComponentSources(dir, childRel))
      continue
    }
    if (!/\.(ts|js|mjs|css)$/.test(name)) continue
    out.push({ rel: childRel, text: readFileSync(abs, 'utf8') })
  }
  return out
}

/**
 *验收类型扩到 纯色 / 效果 / 不判。
 * effect 复用既有黑场亮度默认值判「区域里有没有内容」，不新增数值；
 * notJudged 要求非空理由。渐变/色板要色差阈值，仍属未裁决 → 仍 needs-threshold。
 */
const SUPPORTED_ACCEPTANCE = ['solid', 'effect', 'notJudged']

/**
 * 组件入库：组件入库（判据 ①–⑥ + v0.2 的 ⑦ 宿主类内联）。
 * ① manifest 全字段合法 ② 每字段有消费方 ③ acceptance 可被同一 Validator 消费
 * ④ 跨 ≥2 主题 × ≥2 题材 contract test ⑤ 索引项 == manifest 摘要 ⑥ 改框架源码数 === 0
 * ⑦ 组件包内联了宿主类依赖（three/pixi.js/gsap/hyperframes）
 */
export const componentPublicationGate: Gate = {
  id: 'G25',
  stage: 'PUB',
  title: '组件入库',
  run(ctx: GateContext) {
    const out = []
    const entries = [...(ctx.manifestSet ?? new Map())]
    if (entries.length === 0) {
      return [
        makeVerdict({
          gateId: 'G25',
          ruleId: 'G25/PUB-NO-COMPONENTS',
          status: 'needs-evidence',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'manifestSet',
          current: 'no component manifest in scope',
          limit: 'at least one manifest to audit',
          remediation: 'run the publish audit on a project that references components',
          evidence: 'plan.json#/components',
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    }

    for (const [key, m] of entries) {
      const id = key.split('@')[0] as string
      // ② 每字段有消费方（先跑：新增字段既可能是 schema 未知键，也可能是表里没登记）
      for (const v of checkFieldConsumers(m as unknown as Record<string, unknown>)) {
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: 'G25/PUB-CONSUMER',
            status: 'block',
            objectKind: 'component',
            objectId: key,
            field: v.field,
            current: 'no consumer',
            limit: 'each field consumed by a gate, the validator, or the fingerprint',
            remediation: 'remove ' + v.field + ' from ' + key + ' or add it to a gate criterion with a test id',
            evidence: 'components/*/*/manifest.json#/' + v.field,
            stage: 'PUB',
            inputTrust: ['B']
          })
        )
      }
      const parsed = manifestSchema.safeParse(m)
      if (!parsed.success) {
        const issues = parsed.error.issues
        // 纯未知键已经由 PUB-CONSUMER 精确定位（哪一字段、哪个组件），不再重复报通用 schema 错误。
        const onlyUnknownKeys = issues.length > 0 && issues.every((i) => i.code === 'unrecognized_keys')
        if (!onlyUnknownKeys) {
          const issue = issues[0]
          out.push(
            makeVerdict({
              gateId: 'G25',
              ruleId: 'G25/PUB-MANIFEST',
              status: 'block',
              objectKind: 'component',
              objectId: key,
              field: (issue?.path ?? []).join('.'),
              current: (issue?.message ?? 'schema error').slice(0, 64),
              limit: 'manifest.json must satisfy manifestSchema (strict)',
              remediation: 'fix ' + key + ' manifest.json: ' + (issue?.message ?? 'schema error'),
              evidence: 'components/*/*/manifest.json',
              stage: 'PUB',
              inputTrust: ['B']
            })
          )
          // schema 不合法时后续字段级判据没有意义（字段可能整块缺失），跳过以免门自己崩溃。
          continue
        }
        continue
      }
      for (const v of checkManifestFields(m as unknown as Record<string, unknown>)) {
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: 'G25/PUB-MANIFEST',
            status: 'block',
            objectKind: 'component',
            objectId: key,
            field: v.field,
            current: v.message,
            limit: 'all 16 manifest fields present',
            remediation: 'add ' + v.field + ' to ' + key + ' manifest.json',
            evidence: 'components/*/*/manifest.json',
            stage: 'PUB',
            inputTrust: ['B']
          })
        )
      }
      for (const v of checkAcceptance(m)) {
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: 'G25/PUB-ACCEPTANCE',
            status: 'block',
            objectKind: 'component',
            objectId: key,
            field: v.field,
            current: v.message,
            limit: 'every sampleRegion declares expect (notJudged needs reason)',
            remediation: 'declare expect.kind for ' + v.field + ' in ' + key,
            evidence: 'components/*/*/manifest.json#/acceptance',
            stage: 'PUB',
            inputTrust: ['B']
          })
        )
      }
      // ③ acceptance 可被同一 Validator 消费（未裁的 kind 走 needs-threshold）
      for (const region of m.acceptance.colorDeviation?.sampleRegions ?? []) {
        if (SUPPORTED_ACCEPTANCE.includes(region.expect.kind)) continue
        const config = ctx.quality?.colors?.[key + '#' + region.id]
        if (config && (region.expect.kind === 'palette' || (region.expect.kind === 'ramp' && config.axis))) continue
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: 'G25/PUB-ACCEPTANCE',
            status: 'needs-threshold',
            objectKind: 'component',
            objectId: key,
            field: 'acceptance.colorDeviation.sampleRegions[' + region.id + '].expect.kind',
            current: region.expect.kind,
            limit: SUPPORTED_ACCEPTANCE.join('|') + ' (ramp/palette require project tolerance)',
            remediation: 'configure the project tolerance, or declare a solid region instead of ' + region.expect.kind,
            evidence: 'components/*/*/manifest.json#/acceptance',
            stage: 'PUB',
            inputTrust: ['B'],
            semantic: 'F2'
          })
        )
      }
      // ⑧ 目录名必须等于 id 的末段，且源码不得整包导入。
      // 拿不到组件目录就不能证明「没有 barrel」，按证据不足处理，绝不静默跳过判 pass。
      const dir = ctx.componentDirs?.[id]
      if (!dir) {
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: 'G25/PUB-SOURCE-UNAVAILABLE',
            status: 'needs-evidence',
            objectKind: 'component',
            objectId: key,
            field: 'componentDirs[' + id + ']',
            current: 'no component directory in this context',
            limit: 'the on-disk component directory (for barrel + dirname checks)',
            remediation: 'pass componentDirs (id -> directory) into the PUB context so the static checks can run',
            evidence: 'components/*/*/src',
            stage: 'PUB',
            inputTrust: ['B'],
            semantic: 'F2'
          })
        )
        continue
      }
      if (dir && basename(dir) !== id.split('.').pop()) {
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: 'G25/PUB-DIR-NAME',
            status: 'block',
            objectKind: 'component',
            objectId: key,
            field: 'directory',
            current: basename(dir),
            limit: id.split('.').pop() as string,
            remediation: 'rename the directory to the last segment of manifest.id',
            evidence: dir,
            stage: 'PUB',
            inputTrust: ['B']
          })
        )
      }
      {
        const sources = readComponentSources(dir)
        if (sources.length === 0) {
          out.push(
            makeVerdict({
              gateId: 'G25',
              ruleId: 'G25/PUB-SOURCE-UNAVAILABLE',
              status: 'needs-evidence',
              objectKind: 'component',
              objectId: key,
              field: 'src/**',
              current: 'no source file under ' + dir + '/src',
              limit: 'at least one source file to prove there is no barrel import',
              remediation: 'add the component source under src/ or point componentDirs at the right directory',
              evidence: dir + '/src',
              stage: 'PUB',
              inputTrust: ['B'],
              semantic: 'F2'
            })
          )
        }
        for (const source of sources) {
          const specs = extractImportSpecifiers(source.text)
          const barrels = [
            ...new Set([
              ...assertNoBarrel(specs),
              ...specs.filter((s) => /(^|\/)\/?index(\.(ts|js|mjs))?$/.test(s) || s === '.' || s === '..')
            ])
          ]
          if (barrels.length === 0) continue
          out.push(
            makeVerdict({
              gateId: 'G25',
              ruleId: 'G25/PUB-BARREL-IMPORT',
              status: 'block',
              objectKind: 'component',
              objectId: key,
              field: 'src imports[]',
              current: barrels.join(','),
              limit: 'relative files inside the component only',
              remediation: 'import the concrete module instead of ' + barrels[0] + ' (barrel defeats closure trimming)',
              evidence: dir + '/src',
              stage: 'PUB',
              inputTrust: ['B']
            })
          )
        }
        //「资产引用的静态可枚举性」：资产取用入口的参数必须是字面量或字面量集合成员。
        // 运行期拼路径让「声明的资产」与「实际取用的资产」无法对应，required 语义与预取同时失效。
        const sourceRoot = join(dir, 'src')
        const sceneFile = join(sourceRoot, SCENE_INPUT_BINDING)
        const entry = ['index.ts', 'index.js'].map((name) => join(sourceRoot, name)).find(existsSync)
        if (entry && existsSync(sceneFile)) {
          try {
            const declared = readSceneProducerDeclaration(entry)
            if (declared !== undefined) {
              if (!parsed.data.capabilities.requiresThree) throw new Error('scene producer requires Three')
              parseSceneInputBinding(declared, parsed.data.assets ?? [])
            }
          } catch (err) {
            out.push(
              makeVerdict({
                gateId: 'G25',
                ruleId: 'G25/PUB-ASSET-REF-DYNAMIC',
                status: 'block',
                objectKind: 'component',
                objectId: key,
                field: 'src/' + SCENE_INPUT_BINDING,
                current: String(err),
                limit: 'registered scene producer must export the local, statically declared scene and model paths',
                remediation: 'export a valid component-local scene producer declaration using manifest assets',
                evidence: sceneFile,
                stage: 'PUB',
                inputTrust: ['B']
              })
            )
          }
        }
        for (const source of sources) {
          for (const hit of scanAssetReferenceCalls(source.text)) {
            out.push(
              makeVerdict({
                gateId: 'G25',
                ruleId: 'G25/PUB-ASSET-REF-DYNAMIC',
                status: 'block',
                objectKind: 'component',
                objectId: key,
                field: 'src/' + source.rel + ':' + hit.line,
                current: hit.reason + ': ' + hit.arg.slice(0, 60),
                limit: 'asset() argument must be a literal or local literal member',
                remediation:
                  'resolve the asset path at build time and pass a literal (or move the literal list into this file)',
                evidence: join(dir, 'src', source.rel) + ':' + hit.line,
                stage: 'PUB',
                inputTrust: ['B']
              })
            )
          }
        }
      }
    }

    // ④ contract test：跨 ≥2 主题 × ≥2 题材且全过
    const reports = ctx.publish?.contractTests ?? []
    const reported = new Set(reports.map((r) => r.componentId + '@' + r.version))
    for (const [key] of entries) {
      if (reported.has(key)) continue
      out.push(
        makeVerdict({
          gateId: 'G25',
          ruleId: 'G25/PUB-CONTRACT-MISSING',
          status: 'needs-evidence',
          objectKind: 'component',
          objectId: key,
          field: 'contractTests[]',
          current: 'no contract test run for this component',
          limit: '>=2 themes x >=2 subjects, all passed',
          remediation: 'run the cross-theme contract test for ' + key + ' and supply publish.contractTests',
          evidence: 'components/registry/contract-tests.json',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      )
    }
    for (const r of reports) {
      const issue =
        reports.filter((other) => other.componentId === r.componentId && other.version === r.version).length === 1
          ? publicationIssue(r.runs, false, ctx.componentDirs?.[r.componentId])
          : 'duplicate report'
      if (issue && issue !== 'failed run') {
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: 'G25/PUB-CONTRACT-COVERAGE',
            status: issue.startsWith('missing') || issue.startsWith('cannot') ? 'needs-evidence' : 'block',
            objectKind: 'component',
            objectId: r.componentId + '@' + r.version,
            field: 'contractTests[].runs[]',
            current: issue,
            limit: '>=2 themes and >=2 subjects',
            remediation: 'add the missing theme/subject runs to the contract test report',
            evidence: 'components/registry/contract-tests.json',
            stage: 'PUB',
            inputTrust: ['X']
          })
        )
      }
      const failed = r.runs.filter((x) => !x.passed)
      if (failed.length > 0) {
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: 'G25/PUB-CONTRACT-FAILED',
            status: 'block',
            objectKind: 'component',
            objectId: r.componentId + '@' + r.version,
            field: 'contractTests[].runs[]',
            current: failed.map((x) => x.theme + '/' + x.subject).join(','),
            limit: 'every run passes G3a and G20(solid)',
            remediation: 'fix the component until it passes under every theme/subject combination',
            evidence: 'components/registry/contract-tests.json',
            stage: 'PUB',
            inputTrust: ['X']
          })
        )
      }
    }

    // ⑤ 索引项 == manifest 摘要
    const index = readRegistryIndex(ctx.root)
    if (!index) {
      out.push(
        makeVerdict({
          gateId: 'G25',
          ruleId: 'G25/PUB-INDEX-MISSING',
          status: 'needs-evidence',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'components/registry/index.json',
          current: 'absent',
          limit: 'a generated index that matches every manifest',
          remediation: 'run the registry index generator and commit components/registry/index.json',
          evidence: 'components/registry/index.json',
          stage: 'PUB',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      )
    } else {
      for (const v of checkIndexSync(ctx.root, index)) {
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: v.ruleId,
            status: 'block',
            objectKind: 'component',
            objectId: v.field,
            field: 'components/registry/index.json',
            current: v.message,
            limit: 'index entry digest equals manifest digest',
            remediation: 'regenerate components/registry/index.json so every entry matches its manifest',
            evidence: 'components/registry/index.json',
            stage: 'PUB',
            inputTrust: ['B']
          })
        )
      }
    }

    // ⑥ 为适配新题材改框架源码次数 === 0（前提：本地 main 作为基线；main 不可用 → needs-evidence，GT-G25-08）
    const baseline = ctx.publish?.baseline
    if (!baseline || !baseline.available) {
      out.push(
        makeVerdict({
          gateId: 'G25',
          ruleId: 'G25/PUB-BASELINE-UNAVAILABLE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'baseline',
          field: 'publish.baseline',
          current: 'no diff base found (git rev-parse main)',
          limit: 'the local main branch, which records the last accepted state (main HEAD is the diff base)',
          remediation:
            'run the publish audit in a clone that has the local main branch (no version tag is created: the diff base is main HEAD)',
          evidence: 'git rev-parse main',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      )
    } else {
      const touched = touchesPackages(baseline.diffFiles ?? [])
      if (touched.length > 0) {
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: 'G25/PUB-FRAMEWORK-TOUCHED',
            status: 'block',
            objectKind: 'project',
            objectId: ctx.plan.compositionId,
            field: 'publish.baseline.diffFiles[]',
            current: touched.slice(0, 3).join(',') + (touched.length > 3 ? '…(' + touched.length + ')' : ''),
            limit: 'no file under the framework source (packages/**) touched by a component addition',
            remediation:
              'move the change into the component, or land it as a separate framework change with its own gate review',
            evidence: 'git diff --name-only ' + (baseline.ref ?? 'main'),
            stage: 'PUB',
            inputTrust: ['X']
          })
        )
      }
    }

    // ⑦ 组件包内联宿主类依赖
    const bundleInputs = ctx.publish?.bundleInputs
    const missingBundles = entries.filter(([key]) => {
      const paths = bundleInputs?.[key]
      return (
        !Array.isArray(paths) || paths.length === 0 || paths.some((path) => typeof path !== 'string' || !path.trim())
      )
    })
    if (missingBundles.length) {
      out.push(
        makeVerdict({
          gateId: 'G25',
          ruleId: 'G25/PUB-AUDIT-INPUT-MISSING',
          status: 'needs-evidence',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'bundleInputs',
          current: 'missing esbuild inputs for ' + missingBundles.map(([key]) => key).join(', '),
          limit: 'per-component bundle inputs',
          remediation: 'collect bundle inputs (esbuild metafile) during the publish audit',
          evidence: 'out/bundle-inputs.json',
          stage: 'PUB',
          inputTrust: ['X'],
          semantic: 'F2'
        })
      )
    }
    if (bundleInputs) {
      for (const [key, inputs] of Object.entries(bundleInputs)) {
        if (!Array.isArray(inputs)) continue
        const host = inputs.filter(
          (p) => typeof p === 'string' && HOST_PACKAGES.some((h) => p.includes('node_modules/' + h + '/'))
        )
        if (host.length === 0) continue
        out.push(
          makeVerdict({
            gateId: 'G25',
            ruleId: 'G25/PUB-HOST-INLINE',
            status: 'block',
            objectKind: 'component',
            objectId: key,
            field: 'bundle.inputs[]',
            current: host[0] as string,
            limit: 'host packages stay external (deps are local tools, not redistributed)',
            remediation:
              'mark ' + HOST_PACKAGES.join('/') + ' as external in the component bundle so it is not inlined',
            evidence: 'out/bundle-inputs.json',
            stage: 'PUB',
            inputTrust: ['X']
          })
        )
      }
    }

    if (!out.some((v) => v.status === 'block' || v.status === 'needs-evidence' || v.status === 'needs-threshold')) {
      out.push(
        makeVerdict({
          gateId: 'G25',
          ruleId: 'G25/PUB-OK',
          status: 'pass',
          objectKind: 'component',
          objectId: entries.map(([k]) => k).join(','),
          field: 'manifestSet',
          current: entries.length + ' components: manifest ok, consumers ok, index in sync, 0 framework files touched',
          limit: 'F1 publish criteria',
          evidence: 'components/registry/index.json',
          stage: 'PUB',
          inputTrust: ['B', 'X']
        })
      )
    }
    return out
  }
}
