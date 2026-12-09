import { compareFingerprints } from '@framegantry/schema'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

/**
 * G22 复渲一致（§4.3 四条判据 + A16 留痕）：
 *  ① 两份指纹必须 compareFingerprints === 'C1'；条件不同（C3）**禁止下结论**，只标注差异
 *  ② frameFileSha256 逐帧全等（文件字节，H2 承诺无损 PNG 逐位）
 *  ③ 像素全等而文件字节不等 → REP-FILE-NONDETERMINISM 单列阻断（H2 被破坏的独立故障）
 *  ④ baseline：指纹必须过同一 C1 检查，否则 REP-BASELINE-INVALID；没有 baseline 能力时如实降级为 needs-evidence
 */
export const g22: Gate = {
  id: 'G22',
  stage: 'P',
  title: '复渲一致',
  run(ctx: GateContext) {
    const first = ctx.frameStage?.frames.frameFileSha256
    if (!first)
      return [
        makeVerdict({
          gateId: 'G22',
          ruleId: 'G22/REP-NO-FRAMES',
          status: 'needs-evidence',
          objectKind: 'media',
          objectId: 'frames',
          field: 'frameFileSha256',
          current: 'absent',
          limit: 'per-frame file hashes',
          remediation: 'run the render entry so output can be compared',
          evidence: 'out/frames',
          stage: 'P',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]

    // baseline 路径：条件不符直接阻断；没有 baseline 数据时不得假装通过
    const baseline = ctx.baseline
    if (baseline) {
      const currentFp = ctx.firstFingerprint ?? ctx.reproFingerprints?.first
      const pmode = currentFp
        ? compareFingerprints(currentFp, baseline.fingerprint)
        : { mode: 'C3' as const, reasons: ['no first-run fingerprint to compare with the baseline'] }
      if (pmode.mode !== 'C1') {
        return [
          makeVerdict({
            gateId: 'G22',
            ruleId: 'G22/REP-BASELINE-INVALID',
            status: 'block',
            objectKind: 'frame-range',
            objectId: 'baseline:' + baseline.id,
            field: 'baseline.fingerprint',
            current: 'C3: ' + pmode.reasons.join(','),
            limit: 'C1 (identical inputs/tools/environment)',
            remediation:
              're-register the baseline on this machine/Chrome/backend, or accept that this run is only a C3 comparison',
            evidence: 'baseline/' + baseline.id + '/fingerprint.json',
            stage: 'P',
            inputTrust: ['S']
          })
        ]
      }
      const diffs = first.map((h, i) => (h === baseline.frameFileSha256[i] ? -1 : i)).filter((i) => i >= 0)
      if (diffs.length > 0) {
        const k = diffs[0] as number
        return [
          makeVerdict({
            gateId: 'G22',
            ruleId: 'G22/REP-BASELINE-DIFF',
            status: 'block',
            objectKind: 'frame-range',
            objectId: 'frame ' + k,
            field: 'frames[' + k + '].sha256',
            current: String(first[k]).slice(0, 12),
            limit: String(baseline.frameFileSha256[k]).slice(0, 12) + ' (baseline ' + baseline.id + ')',
            remediation: 'remove cross-frame mutable state from drawAt or seed it from frameIndex',
            evidence: 'baseline/frame-file-hashes.ndjson',
            stage: 'P',
            inputTrust: ['B']
          })
        ]
      }
      return [
        makeVerdict({
          gateId: 'G22',
          ruleId: 'G22/REP-OK',
          status: 'pass',
          objectKind: 'frame-range',
          objectId: 'frames 0-' + String(first.length - 1),
          field: 'frames[].sha256',
          current: 'all ' + first.length + ' frames match baseline ' + baseline.id + ' byte for byte',
          limit: 'C1 + identical file hashes',
          stage: 'P',
          inputTrust: ['B']
        })
      ]
    }

    if (ctx.plan.reproStrategy === 'registered-baseline') {
      return [
        makeVerdict({
          gateId: 'G22',
          ruleId: 'G22/REP-BASELINE-MISSING',
          status: 'needs-evidence',
          objectKind: 'frame-range',
          objectId: 'baseline',
          field: 'plan.reproStrategy',
          current: 'registered-baseline without a baseline record',
          limit: 'a registered baseline that passes C1',
          remediation: 'register one with --register-baseline <id> (after a C1 self-compare), or enable self-compare',
          evidence: 'baseline/<id>/fingerprint.json',
          stage: 'P',
          inputTrust: ['S'],
          semantic: 'F2'
        })
      ]
    }

    const second = ctx.reproSecondRunHashes
    if (!second || second.length === 0) {
      return [
        makeVerdict({
          gateId: 'G22',
          ruleId: 'G22/REP-SELF-COMPARE-DISABLED',
          status: 'needs-evidence',
          objectKind: 'media',
          objectId: 'frames',
          field: 'plan.reproStrategy',
          current: ctx.plan.reproStrategy,
          limit: 'self-compare (D8 建议默认) or a registered baseline',
          remediation: 'enable self-compare (default) or provide a baseline; the first output stays unverified',
          evidence: 'plan.json#/reproStrategy',
          stage: 'P',
          inputTrust: ['B'],
          semantic: 'F2'
        })
      ]
    }

    const out = []
    // ① 条件同一性：不是 C1 就不许下「可复现/不可复现」的结论
    const fp = ctx.reproFingerprints
    if (!fp) {
      out.push(
        makeVerdict({
          gateId: 'G22',
          ruleId: 'G22/REP-NO-FINGERPRINT',
          status: 'needs-evidence',
          objectKind: 'env',
          objectId: 'fingerprint',
          field: 'reproFingerprints',
          current: 'absent',
          limit: 'two fingerprints to compare',
          remediation: 'keep both run fingerprints so C1/C3 can be decided',
          evidence: 'fingerprint.json',
          stage: 'P',
          inputTrust: ['S'],
          semantic: 'F2'
        })
      )
    } else {
      const mode = compareFingerprints(fp.first, fp.second)
      if (mode.mode !== 'C1') {
        out.push(
          makeVerdict({
            gateId: 'G22',
            ruleId: 'G22/REP-C3-CONDITIONS',
            status: 'needs-evidence',
            objectKind: 'env',
            objectId: 'fingerprint',
            field: 'compareFingerprints',
            current: 'C3: ' + mode.reasons.join(','),
            limit: 'C1 for a reproducibility verdict',
            remediation:
              'render twice under identical conditions (same machine, capture browser, backend, single worker) to claim C1',
            evidence: 'fingerprint.json',
            stage: 'P',
            inputTrust: ['S', 'B'],
            semantic: 'F2'
          })
        )
      }
    }

    if (first.length !== second.length) {
      out.push(
        makeVerdict({
          gateId: 'G22',
          ruleId: 'G22/REP-COUNT',
          status: 'block',
          objectKind: 'frame-range',
          objectId: 'frames',
          field: 'frames.length',
          current: String(first.length),
          limit: String(second.length),
          remediation: 're-render both runs with the same duration; frame counts must match',
          evidence: 'out/run-b/frames',
          stage: 'P',
          inputTrust: ['B']
        })
      )
    } else {
      const diffs = first.map((h, i) => (h === second[i] ? -1 : i)).filter((i) => i >= 0)
      if (diffs.length > 0) {
        const k = diffs[0] as number
        // ③ 像素相同但文件字节不同 → H2 被破坏的独立故障
        const fpix = ctx.reproFirstPixels?.[k]
        const spix = ctx.reproSecondPixels?.[k]
        const pixelsSame = fpix !== undefined && spix !== undefined && fpix === spix
        out.push(
          makeVerdict({
            gateId: 'G22',
            ruleId: pixelsSame ? 'G22/REP-FILE-NONDETERMINISM' : 'G22/REP-FRAME-DIFF',
            status: 'block',
            objectKind: 'frame-range',
            objectId: 'frame ' + k,
            field: 'frames[' + k + '].sha256',
            current: String(first[k]).slice(0, 12) + (pixelsSame ? ' (pixels identical, bytes differ)' : ''),
            limit: String(second[k]).slice(0, 12) + ' (second run)',
            remediation: pixelsSame
              ? 'make PNG encoding deterministic (fixed zlib settings, no timestamps) so identical pixels produce identical bytes'
              : 'remove cross-frame mutable state from drawAt or seed it from frameIndex',
            evidence: 'out/frames/frame_' + String(k + 1).padStart(6, '0') + '.png',
            stage: 'P',
            inputTrust: ['B']
          })
        )
      }
    }

    if (out.length === 0)
      out.push(
        makeVerdict({
          gateId: 'G22',
          ruleId: 'G22/REP-OK',
          status: 'pass',
          objectKind: 'frame-range',
          objectId: 'frames 0-' + String(first.length - 1),
          field: 'frames[].sha256',
          current: 'all ' + first.length + ' frames byte-identical (C1)',
          limit: 'C1 + identical file hashes',
          stage: 'P',
          inputTrust: ['B']
        })
      )
    return out
  }
}
