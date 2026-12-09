// 生成 src/components/shots/asset3d 的三份真实资产（.glb 模型 / .png 贴图 / .hdr 环境）。
//
// 用法：node src/tooling/scripts/build-3d-assets.mjs src/components/shots/asset3d/assets
// 产物入库并登记 sha256/bytes；渲染不依赖重跑（重跑只用于改资产）。改完必须同步 manifest：
//   - assets[].sha256 / bytes 用 sha256sum 与 stat 重算
//   - npm run registry:index 重建索引
//
import { writeFileSync, mkdirSync } from 'node:fs'
import { PNG } from 'pngjs'
import { TorusKnotGeometry } from 'three'

const outDir = process.argv[2]
mkdirSync(outDir, { recursive: true })

// ---- 1. 真实 .glb：用 three 的 TorusKnotGeometry 生成几何，写成 glTF 2.0 二进制 ----
const geo = new TorusKnotGeometry(1, 0.34, 160, 24, 2, 3)
const pos = geo.getAttribute('position')
const nrm = geo.getAttribute('normal')
const uv = geo.getAttribute('uv')
const idx = geo.getIndex()
const positions = Float32Array.from(pos.array)
const normals = Float32Array.from(nrm.array)
const uvs = Float32Array.from(uv.array)
const indices = Uint32Array.from(idx.array)

const min = [Infinity, Infinity, Infinity]
const max = [-Infinity, -Infinity, -Infinity]
for (let i = 0; i < positions.length; i += 3) {
  for (let k = 0; k < 3; k++) {
    const v = positions[i + k]
    if (v < min[k]) min[k] = v
    if (v > max[k]) max[k] = v
  }
}
const pad4 = (n) => (n + 3) & ~3
const posBytes = Buffer.from(positions.buffer)
const nrmBytes = Buffer.from(normals.buffer)
const uvBytes = Buffer.from(uvs.buffer)
const idxBytes = Buffer.from(indices.buffer)
const posOff = 0
const nrmOff = pad4(posBytes.length)
const uvOff = nrmOff + pad4(nrmBytes.length)
const idxOff = uvOff + pad4(uvBytes.length)
const binLength = idxOff + pad4(idxBytes.length)
const bin = Buffer.alloc(binLength)
posBytes.copy(bin, posOff)
nrmBytes.copy(bin, nrmOff)
uvBytes.copy(bin, uvOff)
idxBytes.copy(bin, idxOff)

const gltf = {
  asset: { version: '2.0', generator: 'framegantry asset builder (procedural torus knot)' },
  scene: 0,
  scenes: [{ nodes: [0] }],
  nodes: [{ mesh: 0, name: 'knot' }],
  meshes: [
    {
      name: 'knot',
      primitives: [
        {
          attributes: { POSITION: 0, NORMAL: 1, TEXCOORD_0: 3 },
          indices: 2,
          material: 0,
          mode: 4
        }
      ]
    }
  ],
  materials: [
    {
      name: 'brushed-metal',
      pbrMetallicRoughness: { baseColorFactor: [0.85, 0.87, 0.92, 1], metallicFactor: 0.9, roughnessFactor: 0.28 },
      doubleSided: true
    }
  ],
  bufferViews: [
    { buffer: 0, byteOffset: posOff, byteLength: posBytes.length, target: 34962 },
    { buffer: 0, byteOffset: nrmOff, byteLength: nrmBytes.length, target: 34962 },
    { buffer: 0, byteOffset: idxOff, byteLength: idxBytes.length, target: 34963 },
    { buffer: 0, byteOffset: uvOff, byteLength: uvBytes.length, target: 34962 }
  ],
  accessors: [
    { bufferView: 0, componentType: 5126, count: positions.length / 3, type: 'VEC3', min, max },
    { bufferView: 1, componentType: 5126, count: normals.length / 3, type: 'VEC3' },
    { bufferView: 2, componentType: 5125, count: indices.length, type: 'SCALAR' },
    { bufferView: 3, componentType: 5126, count: uvs.length / 2, type: 'VEC2' }
  ],
  buffers: [{ byteLength: binLength }]
}

const jsonText = JSON.stringify(gltf)
const jsonBytes = Buffer.from(jsonText, 'utf8')
const jsonPadded = Buffer.alloc(pad4(jsonBytes.length), 0x20)
jsonBytes.copy(jsonPadded)
const total = 12 + 8 + jsonPadded.length + 8 + bin.length
const glb = Buffer.alloc(total)
let off = 0
glb.writeUInt32LE(0x46546c67, off)
off += 4 // magic 'glTF'
glb.writeUInt32LE(2, off)
off += 4
glb.writeUInt32LE(total, off)
off += 4
glb.writeUInt32LE(jsonPadded.length, off)
off += 4
glb.writeUInt32LE(0x4e4f534a, off)
off += 4 // 'JSON'
jsonPadded.copy(glb, off)
off += jsonPadded.length
glb.writeUInt32LE(bin.length, off)
off += 4
glb.writeUInt32LE(0x004e4942, off)
off += 4 // 'BIN\0'
bin.copy(glb, off)
writeFileSync(outDir + '/knot-metal.glb', glb)
console.log('glb bytes', glb.length, 'vertices', positions.length / 3, 'triangles', indices.length / 3)

// ---- 2. 真实贴图：PNG（棋盘 + 渐变，明显可见） ----
const W = 128
const H = 128
const png = new PNG({ width: W, height: H })
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const i = (W * y + x) << 2
    const checker = ((x >> 3) + (y >> 3)) % 2 === 0
    const grad = Math.round((x / (W - 1)) * 120)
    png.data[i] = checker ? 40 + grad : 236
    png.data[i + 1] = checker ? 200 - grad * 0.3 : 190
    png.data[i + 2] = checker ? 255 - grad : 205
    png.data[i + 3] = 255
  }
}
const pngBuf = PNG.sync.write(png)
writeFileSync(outDir + '/weave-albedo.png', pngBuf)
console.log('png bytes', pngBuf.length)

// ---- 3. 真实 HDR：Radiance RGBE（32-bit_rle_rgbe，flat scanline），天空渐变 + 太阳 ----
const HW = 64
const HH = 32
const header = '#?RADIANCE\nFORMAT=32-bit_rle_rgbe\n\n-Y ' + HH + ' +X ' + HW + '\n'
const pixels = Buffer.alloc(HW * HH * 4)
const rgbe = (r, g, b) => {
  const v = Math.max(r, g, b)
  if (v < 1e-32) return [0, 0, 0, 0]
  let e = Math.ceil(Math.log2(v))
  const scale = 256 / Math.pow(2, e)
  return [Math.round(r * scale), Math.round(g * scale), Math.round(b * scale), e + 128]
}
for (let y = 0; y < HH; y++) {
  const t = y / (HH - 1) // 0 = top
  for (let x = 0; x < HW; x++) {
    const u = x / (HW - 1)
    const skyR = 0.1 + 1.1 * Math.pow(t, 2.2)
    const skyG = 0.16 + 0.72 * Math.pow(t, 1.6)
    const skyB = 0.38 + 0.3 * Math.pow(1 - t, 1.1)
    // 太阳：偏右上的一团高亮（反射里能看到方向）
    const dx = u - 0.72
    const dy = t - 0.22
    const sun = Math.exp(-(dx * dx + dy * dy) / 0.004)
    const r = skyR + sun * 14
    const g = skyG + sun * 11
    const b = skyB + sun * 7
    const [er, eg, eb, ee] = rgbe(r, g, b)
    const i = (HW * y + x) * 4
    pixels[i] = er
    pixels[i + 1] = eg
    pixels[i + 2] = eb
    pixels[i + 3] = ee
  }
}
const hdr = Buffer.concat([Buffer.from(header, 'utf8'), pixels])
writeFileSync(outDir + '/studio-sky.hdr', hdr)
console.log('hdr bytes', hdr.length, 'rgbe range sample', pixels[0], pixels[1], pixels[2], pixels[3])
