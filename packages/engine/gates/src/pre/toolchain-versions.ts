import { existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { makeVerdict } from '../index.ts'
import { LOCKED_VERSIONS, CAPTURE_BROWSER, detectChromeVersion, findCaptureBrowser } from '@framegantry/runtime'
import type { Gate, GateContext } from '../index.ts'

/** 读宿主包版本（B 类：落盘可重读），不是读我们自己写的常量。 */
function installedHostVersion(root: string): string | null {
  const p = join(root, 'node_modules/hyperframes/package.json')
  if (!existsSync(p)) return null
  try {
    return (JSON.parse(readFileSync(p, 'utf8')) as { version?: string }).version ?? null
  } catch {
    return null
  }
}

/**
 * 运行环境（B 段）：只判「在这一段真的能观测到」的东西，不做任何依赖 M 段数据的空判据。
 *  (1) 出片浏览器（磁盘上的 capture browser）版本 == CAPTURE_BROWSER.version —— B 类实测
 *  (2) 宿主包实测版本 == LOCKED_VERSIONS.hyperframes —— B 类实测
 *  (3) argv 里 workers>1 必须带 envDrift —— B 类
 *  (4) renderMode=no-3d 不得引用 three 组件 ———— F3
 * 任何一条都取不到证据时，报 needs-evidence，绝不落 pass。
 */
export const toolchainVersionsGate: Gate = {
  id: 'G11',
  stage: 'B',
  title: '环境（a 锁定版本与模式）',
  run(ctx: GateContext) {
    const out = []

    // (1) 出片浏览器版本
    const capturePath = findCaptureBrowser(
      process.env as Record<string, string | undefined>,
      process.env.HOME ?? '/root'
    )
    if (!capturePath) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-CAPTURE-BROWSER-MISSING',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'chrome',
          field: 'captureBrowser',
          current: 'not found on disk',
          limit: 'a chrome-headless-shell matching ' + CAPTURE_BROWSER.version,
          remediation:
            'let hyperframes provision its capture browser (HYPERFRAMES_BROWSER_PATH unset) or point it at the locked build',
          evidence: CAPTURE_BROWSER.glob,
          stage: 'B',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      )
    } else {
      const actual = detectChromeVersion(capturePath)
      if (actual !== CAPTURE_BROWSER.version) {
        out.push(
          makeVerdict({
            gateId: 'G11',
            ruleId: 'G11/ENV-CHROME-VERSION',
            status: 'block',
            objectKind: 'env',
            objectId: 'chrome@' + CAPTURE_BROWSER.version,
            field: 'captureBrowser.version',
            current: actual,
            limit: CAPTURE_BROWSER.version,
            remediation:
              'install the locked capture browser build or run the G28 candidate flow before changing CAPTURE_BROWSER',
            evidence: capturePath,
            measuredBy: 'chrome-headless-shell@' + actual,
            stage: 'B',
            inputTrust: ['B']
          })
        )
      }
    }

    // (2) 宿主包实测版本
    const host = installedHostVersion(ctx.toolchainRoot ?? ctx.root)
    if (!host) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-HOST-UNREADABLE',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'hyperframes',
          field: 'node_modules/hyperframes/package.json',
          current: 'unreadable',
          limit: LOCKED_VERSIONS.hyperframes,
          remediation: 'install hyperframes@' + LOCKED_VERSIONS.hyperframes + ' as a devDependency',
          evidence: 'node_modules/hyperframes',
          stage: 'B',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      )
    } else if (host !== LOCKED_VERSIONS.hyperframes) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-HOST-VERSION',
          status: 'block',
          objectKind: 'env',
          objectId: 'hyperframes@' + host,
          field: 'hostFramesVersion',
          current: host,
          limit: LOCKED_VERSIONS.hyperframes,
          remediation: 'pin hyperframes to ' + LOCKED_VERSIONS.hyperframes + ' in package.json and reinstall',
          evidence: 'package-lock.json',
          measuredBy: 'hyperframes@' + host,
          stage: 'B',
          inputTrust: ['B']
        })
      )
    }

    // (3) 多 worker 必须显式接受漂移
    const argv = ctx.argv ?? []
    const workersArg = argv.find((a) => a.startsWith('--workers='))
    const workers = workersArg ? Number(workersArg.split('=')[1]) : 1
    if (workers > 1 && !ctx.overrides.envDrift) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-WORKERS-DRIFT',
          status: 'block',
          objectKind: 'env',
          objectId: 'argv',
          field: 'argv',
          current: '--workers=' + workers,
          limit: '1 unless --env-drift',
          remediation: 'set --workers 1 or add --env-drift (output becomes C3/unverified)',
          evidence: 'packages/engine/runtime/src/argv.ts',
          stage: 'B',
          inputTrust: ['B'],
          semantic: 'F3'
        })
      )
    }

    // (4) 模式与模态一致性
    if (ctx.plan.renderMode === 'no-3d' && ctx.plan.components.some((c) => c.modality === 'three')) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-MODE-CONFLICT',
          status: 'block',
          objectKind: 'project',
          objectId: ctx.plan.compositionId,
          field: 'renderMode',
          current: 'no-3d with three components',
          limit: 'standard for three components',
          remediation: 'set renderMode to standard or remove the three component',
          evidence: 'plan.json#/renderMode',
          stage: 'B',
          inputTrust: ['B'],
          semantic: 'F3'
        })
      )
    }

    if (out.length === 0) {
      out.push(
        makeVerdict({
          gateId: 'G11',
          ruleId: 'G11/ENV-LOCK-OK',
          status: 'pass',
          objectKind: 'env',
          objectId: 'chrome@' + CAPTURE_BROWSER.version,
          field: 'captureBrowser.version',
          current: 'capture browser ' + CAPTURE_BROWSER.version + ', host ' + String(host),
          limit: 'both locked',
          measuredBy: 'chrome-headless-shell@' + CAPTURE_BROWSER.version,
          stage: 'B',
          inputTrust: ['B']
        })
      )
    }
    return out
  }
}
