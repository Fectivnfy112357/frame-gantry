/**
 * 浏览器侧的 three 渲染器（由 esbuild 打成一个 IIFE 注入页面，不落盘到仓库）。
 *
 * 只做一件事：收到 webgl-scene.ts 给出的场景包 → three.Scene/WebGLRenderer →
 * readPixels 拿回**帧缓冲原像素**（不经截图、不经合成器）。
 *
 * 确定性约定：antialias 关、pixelRatio 1、无贴图、无动画、每帧一次 render，
 * 读回的是 WebGL 默认帧缓冲，故同一浏览器/同一后端下逐字节可复现。
 */
import * as THREE from 'three'

const state = {
  renderer: null,
  scene: null,
  camera: null,
  gl: null,
  width: 0,
  height: 0,
  exposure: 1,
  probe: null,
  b64bytes: null
}

function decodeF32(b64) {
  const bin = atob(b64)
  const u8 = new Uint8Array(bin.length)
  for (let i = 0; i < bin.length; i++) u8[i] = bin.charCodeAt(i)
  return new Float32Array(u8.buffer, 0, u8.byteLength / 4)
}

function encodeB64(u8) {
  let s = ''
  const CH = 0x8000
  for (let i = 0; i < u8.length; i += CH) {
    s += String.fromCharCode.apply(null, u8.subarray(i, Math.min(i + CH, u8.length)))
  }
  return btoa(s)
}

function vec3(v) {
  return new THREE.Vector3(v[0], v[1], v[2])
}

function color(c) {
  // 场景包里的颜色已经是线性值，直接进 working color space，不再做 sRGB 解码
  return new THREE.Color().setRGB(c[0], c[1], c[2], THREE.LinearSRGBColorSpace)
}

function readRGBA(w, h) {
  const buf = new Uint8Array(w * h * 4)
  state.gl.readPixels(0, 0, w, h, state.gl.RGBA, state.gl.UNSIGNED_BYTE, buf)
  return buf
}

/** WebGL 原点在左下，PNG/软件光栅在上左：这里翻一次。 */
function flipY(src, w, h) {
  const out = new Uint8Array(src.length)
  const row = w * 4
  for (let y = 0; y < h; y++) {
    out.set(src.subarray((h - 1 - y) * row, (h - y) * row), y * row)
  }
  return out
}

function medianLuma(buf) {
  const n = buf.length / 4
  const vals = new Float32Array(n)
  for (let i = 0; i < n; i++) {
    const r = buf[i * 4] / 255
    const g = buf[i * 4 + 1] / 255
    const b = buf[i * 4 + 2] / 255
    vals[i] = 0.2126 * r + 0.7152 * g + 0.0722 * b
  }
  const arr = Array.from(vals).sort((a, b) => a - b)
  return arr[Math.floor(arr.length / 2)]
}

function buildSky(doc) {
  const radius = Math.min(doc.camera.far * 0.45, 180)
  const geo = new THREE.SphereGeometry(radius, 32, 16)
  const pos = geo.getAttribute('position')
  const col = new Float32Array(pos.count * 3)
  const zen = color(doc.sky.zenith)
  const hor = color(doc.sky.horizon)
  const c = new THREE.Color()
  for (let i = 0; i < pos.count; i++) {
    const t = Math.min(1, Math.max(0, pos.getY(i) / radius))
    c.copy(hor).lerp(zen, t)
    col[i * 3] = c.r
    col[i * 3 + 1] = c.g
    col[i * 3 + 2] = c.b
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3))
  const mat = new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.BackSide, depthWrite: false, fog: false })
  return new THREE.Mesh(geo, mat)
}

function buildMaterial(m) {
  const mat = new THREE.MeshStandardMaterial({
    color: color(m.albedo),
    roughness: m.rough,
    metalness: m.metal,
    emissive: color(m.emissive),
    dithering: false
  })
  if (m.transmission > 0.05) {
    // 软件光栅是「菲涅尔薄片混合」；three 这边退一步用透明混合，不做折射/厚度吸收
    mat.transparent = true
    mat.opacity = Math.min(0.9, Math.max(0.15, 1 - m.transmission * 4))
    mat.depthWrite = false
  }
  return mat
}

function init(doc) {
  const canvas = document.createElement('canvas')
  canvas.width = doc.width
  canvas.height = doc.height
  const renderer = new THREE.WebGLRenderer({
    canvas,
    antialias: false,
    alpha: false,
    preserveDrawingBuffer: true,
    powerPreference: 'high-performance',
    stencil: false,
    depth: true
  })
  renderer.setPixelRatio(1)
  renderer.setSize(doc.width, doc.height, false)
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.toneMappingExposure = 1
  renderer.shadowMap.enabled = doc.key.shadow
  renderer.shadowMap.type = THREE.PCFShadowMap
  renderer.setClearColor(0x000000, 1)

  const scene = new THREE.Scene()
  scene.fog = new THREE.FogExp2(color(doc.fog.color), doc.fog.density)
  scene.add(buildSky(doc))

  const mats = doc.materials.map(buildMaterial)
  for (const g of doc.groups) {
    const geo = new THREE.BufferGeometry()
    geo.setAttribute('position', new THREE.BufferAttribute(decodeF32(g.positions), 3))
    geo.setAttribute('normal', new THREE.BufferAttribute(decodeF32(g.normals), 3))
    geo.setAttribute('uv', new THREE.BufferAttribute(decodeF32(g.uvs), 2))
    const mesh = new THREE.Mesh(geo, mats[g.material])
    mesh.castShadow = true
    mesh.receiveShadow = true
    if (g.doubleSided) mesh.material.side = THREE.DoubleSide
    scene.add(mesh)
  }

  // 主光：dir 是「表面 → 光源」，所以灯位 = 场景中心 + dir * 2R
  const center = new THREE.Vector3(
    (doc.bounds.min[0] + doc.bounds.max[0]) / 2,
    (doc.bounds.min[1] + doc.bounds.max[1]) / 2,
    (doc.bounds.min[2] + doc.bounds.max[2]) / 2
  )
  const size = new THREE.Vector3(
    doc.bounds.max[0] - doc.bounds.min[0],
    doc.bounds.max[1] - doc.bounds.min[1],
    doc.bounds.max[2] - doc.bounds.min[2]
  )
  const radius = Math.max(1, size.length() / 2)

  scene.add(new THREE.HemisphereLight(color(doc.ambient.sky), color(doc.ambient.ground), doc.ambient.intensity))

  const key = new THREE.DirectionalLight(color(doc.key.color), doc.key.intensity)
  key.position.copy(center).addScaledVector(vec3(doc.key.dir), radius * 2)
  key.target.position.copy(center)
  scene.add(key.target)
  if (doc.key.shadow) {
    key.castShadow = true
    key.shadow.mapSize.set(doc.key.shadowRes, doc.key.shadowRes)
    const cam = key.shadow.camera
    const r = radius * 1.15
    cam.left = -r
    cam.right = r
    cam.top = r
    cam.bottom = -r
    cam.near = 0.05
    cam.far = radius * 4.5
    cam.updateProjectionMatrix()
    key.shadow.bias = -0.0004
    key.shadow.normalBias = 0.03
  }
  scene.add(key)

  const fill = new THREE.DirectionalLight(color(doc.fill.color), doc.fill.intensity)
  fill.position.copy(center).addScaledVector(vec3(doc.fill.dir), radius * 2)
  fill.target.position.copy(center)
  scene.add(fill.target)
  scene.add(fill)

  for (const p of doc.points) {
    const pl = new THREE.PointLight(color(p.color), p.intensity, p.radius, 2)
    pl.position.copy(vec3(p.p))
    scene.add(pl)
  }

  const camera = new THREE.PerspectiveCamera(doc.camera.verticalFov, doc.width / doc.height, doc.camera.near, doc.camera.far)
  camera.position.copy(vec3(doc.camera.eye))
  camera.lookAt(vec3(doc.camera.target))

  state.renderer = renderer
  state.scene = scene
  state.camera = camera
  state.gl = renderer.getContext()
  state.width = doc.width
  state.height = doc.height

  // ---- 曝光解算：与 engine.ts 同口径（按中位亮度把这张图推到 exposure.target）
  // 探针 = 1/8 分辨率、无 tonemap、线性输出，直接量线性中位亮度
  const pw = Math.max(16, Math.floor(doc.width / 8))
  const ph = Math.max(16, Math.floor(doc.height / 8))
  const tProbe = performance.now()
  renderer.toneMapping = THREE.NoToneMapping
  renderer.outputColorSpace = THREE.LinearSRGBColorSpace
  renderer.setSize(pw, ph, false)
  renderer.render(scene, camera)
  const probeBuf = readRGBA(pw, ph)
  const med = medianLuma(probeBuf)
  const probeMs = performance.now() - tProbe
  const raw = med > 1e-6 ? doc.exposure.target / med : 1
  const exposure = Math.min(doc.exposure.max, Math.max(doc.exposure.min, raw))
  renderer.toneMapping = THREE.ACESFilmicToneMapping
  renderer.outputColorSpace = THREE.SRGBColorSpace
  renderer.toneMappingExposure = exposure
  renderer.setSize(doc.width, doc.height, false)
  state.exposure = exposure
  state.probe = { medianLinear: med, raw, exposure, probeMs }

  const dbg = state.gl.getExtension('WEBGL_debug_renderer_info')
  return {
    width: doc.width,
    height: doc.height,
    threeRevision: THREE.REVISION,
    glVersion: state.gl.getParameter(state.gl.VERSION),
    glRenderer: dbg ? state.gl.getParameter(dbg.UNMASKED_RENDERER_WEBGL) : null,
    probe: state.probe,
    triangles: doc.triangles,
    groups: doc.groups.length,
    materials: doc.materials.length,
    lights: 1 + 2 + doc.points.length
  }
}

function render(req) {
  const camera = state.camera
  if (req && req.eye) camera.position.set(req.eye[0], req.eye[1], req.eye[2])
  if (req && req.target) camera.lookAt(req.target[0], req.target[1], req.target[2])
  camera.updateMatrixWorld(true)

  const t0 = performance.now()
  state.renderer.render(state.scene, state.camera)
  state.gl.finish()
  const msRender = performance.now() - t0

  const t1 = performance.now()
  const buf = readRGBA(state.width, state.height)
  const msRead = performance.now() - t1
  const info = state.renderer.info.render
  return {
    rgba: encodeB64(flipY(buf, state.width, state.height)),
    msRender,
    msRead,
    exposure: state.exposure,
    trianglesDrawn: info.triangles,
    drawCalls: info.calls
  }
}

globalThis.__fgWebGL = { init, render }
