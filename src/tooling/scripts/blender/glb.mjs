// GLB 结构解析（设计 §7.6「产物结构」断言的最小实现）。
//
// 只读二进制头与 JSON chunk：magic / version / 总长度 / 节点·网格·动画计数。
// 不解析 accessor 数据（那是 GLTFLoader 的事，渲染路径才是它的消费者）。
// 与 Blender 无关：任何工具产的 .glb 都能被它读，所以它是「可移植自检」的一部分。

export const GLB_MAGIC = 0x46546c67
export const CHUNK_JSON = 0x4e4f534a

/** 解析失败一律抛错，不返回「看起来空」的结果——空结果会被调用方当成 pass。 */
export function parseGlb(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 20) throw new Error('E_GLB_TOO_SHORT')
  const magic = buffer.readUInt32LE(0)
  if (magic !== GLB_MAGIC) throw new Error('E_GLB_MAGIC: expected glTF magic, got 0x' + magic.toString(16))
  const version = buffer.readUInt32LE(4)
  if (version !== 2) throw new Error('E_GLB_VERSION: expected 2, got ' + version)
  const declaredLength = buffer.readUInt32LE(8)
  if (declaredLength !== buffer.length) {
    throw new Error('E_GLB_LENGTH: header says ' + declaredLength + ' bytes, file is ' + buffer.length)
  }
  let offset = 12
  let json = null
  let binBytes = 0
  while (offset + 8 <= buffer.length) {
    const chunkLength = buffer.readUInt32LE(offset)
    const chunkType = buffer.readUInt32LE(offset + 4)
    const start = offset + 8
    const end = start + chunkLength
    if (end > buffer.length) throw new Error('E_GLB_CHUNK_OVERFLOW: chunk at ' + offset)
    if (chunkType === CHUNK_JSON) {
      // 尾部 NUL 填充：用 split/join 而不是正则（no-control-regex 对二进制解析同样生效）
      const text = buffer.toString('utf8', start, end).split(String.fromCharCode(0)).join('').trim()
      json = JSON.parse(text)
    } else {
      binBytes += chunkLength
    }
    offset = end
  }
  if (!json) throw new Error('E_GLB_NO_JSON_CHUNK')
  if (!json.asset || typeof json.asset.version !== 'string') throw new Error('E_GLB_NO_ASSET')
  return {
    version,
    bytes: buffer.length,
    generator: typeof json.asset.generator === 'string' ? json.asset.generator : null,
    binBytes,
    counts: {
      nodes: Array.isArray(json.nodes) ? json.nodes.length : 0,
      meshes: Array.isArray(json.meshes) ? json.meshes.length : 0,
      materials: Array.isArray(json.materials) ? json.materials.length : 0,
      animations: Array.isArray(json.animations) ? json.animations.length : 0
    }
  }
}

/** 计数断言：expect 里写到的键必须严格相等（缺键不判，多出来的键不判）。 */
export function assertStructure(parsed, expect, label) {
  const problems = []
  for (const [key, want] of Object.entries(expect || {})) {
    const got = parsed.counts[key]
    if (got === undefined) problems.push(label + ': unknown expected count key ' + key)
    else if (got !== want) problems.push(label + ': expected ' + key + '=' + want + ', got ' + got)
  }
  return problems
}
