/**
 * 镜响应 → 逐帧响应值（材质/尾迹段）。
 *
 * 声明在装配镜上（`response.curve` + `binds` + 可选 `source`），取值来自主体实例的
 * **已声明数值输入**：`source` 缺省等于 `binds`。这里只把「声明」翻成逐帧可注入的值：
 *  - 曲线、gain、cap 全部来自声明，组件不再自带封顶常量；
 *  - 绑定量是实例声明的一个常量，所以同一镜内的响应值在窗口内恒定；窗口外该帧没有键（不是 0）；
 *  - 主体没有这个数值输入时具名拒绝（`E_ASM_R4_RESPONSE_SLOT_MISSING`），不拿别的槽位顶替。
 *
 * 与 `shot-camera.ts` 同一做法：解算在引擎，应用在宿主（逐帧注入 `ctx.response`）；
 * 区别只是位姿由宿主直接写到相机，而响应作用在组件自己的网格/材质上。
 */
import { resolveResponse } from '@framegantry/authoring/internal'
import type { ResponseValue } from '@framegantry/authoring/internal'
import { frameAt } from '@framegantry/det'
import { canonicalPaths } from '@framegantry/schema'
import type { AssemblyDoc, AssemblyFault, AssemblyNode } from '@framegantry/schema'

export interface ResponseFrameValue extends Omit<ResponseValue, 'localSeconds' | 'cutResetSeconds'> {
  frame: number
  cutResetFrame: number | null
  shot: number
  binds: 'speed' | 'height'
  source: string
  /** 该帧的绑定量（实例声明的数值输入）。 */
  value: number
}

export interface ResponseTrack {
  /** 实例规范路径 → 绝对帧 → 该帧响应值；窗口外的帧没有键。 */
  byInstance: Record<string, Record<number, ResponseFrameValue>>
  /** 每条声明过的响应（供证据按字段名查；不替代宿主注入）。 */
  shots: Array<{
    shot: number
    instancePath: string
    binds: 'speed' | 'height'
    source: string
    value: number
    from: number
    to: number
    curve: { kind: 'linear' | 'ease' | 'expo'; gain: number; cap: number }
  }>
}

export interface ResponseBindings {
  declared: ResponseTrack['shots']
  faults: AssemblyFault[]
}

function nodesByPath(doc: AssemblyDoc): Map<string, AssemblyNode> {
  const out = new Map<string, AssemblyNode>()
  const walk = (list: AssemblyNode[]) => {
    for (const node of list) {
      out.set(node.path, node)
      if (node.children) walk(node.children)
    }
  }
  walk(doc.components)
  return out
}

export function bindResponses(doc: AssemblyDoc): ResponseBindings {
  const faults: AssemblyFault[] = []
  const shots = doc.camera?.shots ?? []
  if (shots.length === 0) return { declared: [], faults }
  const nodes = nodesByPath(doc)
  const canonical = canonicalPaths(doc)
  const declared: ResponseTrack['shots'] = []
  const duration = doc.composition.durationFrames

  shots.forEach((shot, i) => {
    const response = shot.response
    if (!response?.curve) return
    const pointer = '/camera/shots/' + i + '/response'
    const node = nodes.get(shot.subject)
    // 主体不存在由 E_ASM_R3_SUBJECT_UNKNOWN 报；这里不重复造码。
    if (!node) return
    const binds = response.binds ?? 'speed'
    const source = response.source ?? binds
    const raw = node.slots ? node.slots[source] : undefined
    if (typeof raw !== 'number' || !Number.isFinite(raw) || raw < 0) {
      faults.push({
        code: 'E_ASM_R4_RESPONSE_SLOT_MISSING',
        pointer: pointer + (response.source === undefined ? '/binds' : '/source'),
        stage: 'structure',
        componentId: node.component.id,
        componentVersion: node.component.version,
        what: '响应绑定取不到值：主体 ' + shot.subject + ' 没有数值输入 ' + source + '（binds=' + binds + '）',
        why: '绑定量必须落在主体自己声明的数值输入上；找不到就说明这条响应没有可作用的量，写成通过等于「声明了但没有人读」',
        alternatives: [
          '把 source 改成 ' + (node.component.id + ' 清单 inputs 里的一个 number 输入'),
          '或在清单里声明该数值输入并给出值',
          '不要用别的槽位或默认值顶替'
        ]
      })
      return
    }
    const instancePath = canonical.get(shot.subject) ?? shot.subject
    const from = Math.max(0, response.from)
    const to = Math.min(response.to, duration - 1)
    if (to < from) return
    declared.push({
      shot: i,
      instancePath,
      binds,
      source,
      value: raw,
      from,
      to,
      curve: { ...response.curve }
    })
  })

  return { declared, faults }
}

export function sampleResponses(
  declared: ResponseTrack['shots'],
  fps: number,
  sampleFrame?: number
): ResponseTrack | null {
  if (!declared.length) return null
  if (sampleFrame !== undefined && (!Number.isFinite(sampleFrame) || sampleFrame < 0))
    throw new Error('E_EXPOSURE_FRAME')
  const byInstance: ResponseTrack['byInstance'] = {}
  for (const { shot, instancePath, from, to, binds, curve, source, value: raw } of declared) {
    if (sampleFrame !== undefined && (sampleFrame < from || sampleFrame > to)) continue
    const frames = byInstance[instancePath] ?? (byInstance[instancePath] = {})
    for (let frame = sampleFrame ?? from, end = sampleFrame ?? to; frame <= end; frame++) {
      const { cutResetSeconds, x, trailLength, trailOpacity, roughnessDelta, materialEmissive } = resolveResponse({
        curve,
        binds,
        localSeconds: (frame - from) / fps,
        speed: binds === 'speed' ? raw : 0,
        height: binds === 'height' ? raw : 0
      })
      frames[frame] = {
        frame,
        binds,
        x,
        trailLength,
        trailOpacity,
        roughnessDelta,
        materialEmissive,
        cutResetFrame: cutResetSeconds === null ? null : from + frameAt(cutResetSeconds, fps),
        shot,
        source,
        value: raw
      }
    }
  }
  return { byInstance, shots: declared }
}
