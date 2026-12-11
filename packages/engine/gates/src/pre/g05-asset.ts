import { readFileSync, existsSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { manifestKey, sha256Hex } from '@framegantry/schema'
import { makeVerdict } from '../index.ts'
import type { Gate, GateContext } from '../index.ts'

/**
 * §10.1 新增判据：资产类型与扩展名自洽。
 * 类型决定加载器（.glb 走 GLTFLoader、.hdr 走 HDRLoader、贴图走 TextureLoader），
 * 类型写错时加载器选错、画面静默缺件，所以扩展名与类型必须对得上。
 * kind 只有'revealed' by 扩展名这一条，不做「哪个工具产的」判断（产物来源不进门禁）。
 */
const KIND_EXTENSIONS: Record<string, RegExp | null> = {
  model: /\.(glb|gltf)$/i,
  scene: /\.json$/i,
  'model-doc': /\.json$/i,
  texture: /\.(png|jpe?g|webp|avif|ktx2?|basis|bmp|tga)$/i,
  environment: /\.(hdr|exr)$/i,
  font: /\.(woff2?|ttf|otf)$/i,
  animation: /\.json$/i,
  audio: /\.(mp3|wav|ogg|m4a|aac|flac)$/i,
  // 1.2.0 新增的四类文档资产：都是纯数据 JSON（见 design-3d §2.8.2 的文档族）。
  // 不加这四行，schema 收得下、G5 却一律判 block——那是「旧判据误伤新类型」，
  // 不是判据严；扩展名自洽这一条的判法没变，只是把新取值纳入同一张表。
  character: /\.json$/i,
  timeline: /\.json$/i,
  'camera-plan': /\.json$/i,
  palette: /\.json$/i,
  other: null
}

export const g05: Gate = {
  id: 'G5',
  stage: 'A',
  title: '资产',
  run(ctx: GateContext) {
    const out = []
    for (const c of ctx.plan.components) {
      const m = ctx.manifestSet.get(manifestKey(c.id, c.version))
      if (!m) continue
      // §10.1：G5/ASSET-LICENSE 整条删除。资产不需要许可信息（既有裁决）；
      // license 语义收窄为「来源溯源」，缺省（null / 不写）不再阻断。
      for (const a of m.assets) {
        const pattern = KIND_EXTENSIONS[a.kind as string]
        if (pattern === undefined || (pattern !== null && !pattern.test(a.path))) {
          out.push(
            makeVerdict({
              gateId: 'G5',
              ruleId: 'G5/ASSET-KIND',
              status: 'block',
              objectKind: 'asset',
              objectId: a.path,
              field: 'manifest.assets[].kind',
              current: String(a.kind),
              limit: 'kind must match the file extension (the compiler picks the loader by kind)',
              remediation: 'set assets[].kind to the type that matches ' + a.path,
              evidence: 'manifest.json#/assets',
              stage: 'A',
              inputTrust: ['B']
            })
          )
        }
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
          current:
            'assets consistent (sha256 + bytes recomputed); assetCount=' +
            ctx.plan.components.reduce((count, component) => {
              const manifest = ctx.manifestSet.get(manifestKey(component.id, component.version))
              return count + (manifest?.assets.length ?? 0)
            }, 0),
          limit: 'no mismatch',
          stage: 'A',
          inputTrust: ['B']
        })
      )
    return out
  }
}
