function mark(c, x, y, w, h, color) {
  c.save()
  c.translate(x, y)
  c.scale(w / 504, h / 84)
  c.lineWidth = 10
  c.lineCap = 'butt'
  c.lineJoin = 'miter'
  c.strokeStyle = color
  const path = (...xy) => {
    c.beginPath()
    for (let i = 0; i < xy.length; i += 2) c.lineTo(xy[i], xy[i + 1])
    c.stroke()
  }
  path(4, 5, 40, 79, 44, 79, 80, 5)
  path(189, 7, 121, 7, 121, 77, 189, 77)
  path(121, 42, 175, 42)
  path(219, 4, 257, 45, 295, 4)
  path(257, 44, 257, 82)
  c.beginPath()
  c.moveTo(331, 82)
  c.lineTo(331, 7)
  c.lineTo(377, 7)
  c.bezierCurveTo(408, 7, 408, 48, 377, 48)
  c.lineTo(331, 48)
  c.stroke()
  path(369, 48, 403, 81)
  path(431, 81, 465, 6, 469, 6, 502, 81)
  path(443, 57, 491, 57)
  c.restore()
}
export function branding(T) {
  const f = new OffscreenCanvas(1536, 288),
    c = f.getContext('2d')
  mark(c, 165, 48, 1206, 194, 'white')
  const tex = new T.CanvasTexture(f)
  tex.anisotropy = 4
  return tex
}
import { gate, scene, cl } from './score.mjs'
export function lettering(T, s) {
  const w = 3200,
    h = 1800
  const board = new OffscreenCanvas(w, h)
  const c = board.getContext('2d')
  c.scale(w / 1920, h / 1080)
  const tex = new T.CanvasTexture(board)
  tex.generateMipmaps = false
  tex.minFilter = T.LinearFilter
  const alpha = { value: 0 }
  const mesh = new T.Mesh(
    new T.PlaneGeometry(2, 2),
    new T.ShaderMaterial({
      transparent: true,
      depthTest: false,
      depthWrite: false,
      uniforms: { title: { value: tex }, opacity: alpha },
      vertexShader: `varying vec2 st;void main(){gl_Position=vec4(position.xy,0.,1.);st=uv;}`,
      fragmentShader: `varying vec2 st;uniform sampler2D title;uniform float opacity;
   void main(){
    vec4 c=texture2D(title,st);
    if(c.a<.001)discard;
    vec3 rgb=pow(c.rgb,vec3(2.15));
    gl_FragColor=vec4(rgb/max(.08,1.-dot(rgb,vec3(.21,.72,.07))),c.a*opacity);
   }`
    })
  )
  mesh.renderOrder = 1000
  mesh.frustumCulled = false
  s.add(mesh)
  const china = '"Noto Sans CJK SC",sans-serif',
    latin = '"Liberation Sans",sans-serif'
  const chalk = '#FCFAF7',
    ink = '#151619',
    heat = '#FF591C'
  function text(str, x, y, size, weight, col, space, pr, center = false, fam = china) {
    c.save()
    c.font = weight + ' ' + size + 'px ' + fam
    c.fillStyle = col
    if (center) x -= ([...str].reduce((s, v) => s + c.measureText(v).width, 0) + (str.length - 1) * space) / 2
    c.beginPath()
    c.rect(0, y - size * 1.5, 1920, size * 1.74)
    c.clip()
    let j = 0
    for (const ch of str) {
      const p = 1 - (1 - cl((pr - j * 0.048) * 1.55)) ** 4
      c.globalAlpha = p
      c.fillText(ch, x, y + size * 1.22 * (1 - p))
      x += c.measureText(ch).width + space
      j++
    }
    c.restore()
    return x
  }
  function word(x, y, width, col, value) {
    const g = 1 - (1 - cl(value)) ** 3
    c.save()
    c.globalAlpha = g
    mark(c, x, y + 16 * (1 - g), width, width * 0.164, col)
    c.restore()
  }
  let cache = ''
  return (t) => {
    const { i, u } = scene(t)
    mesh.visible = [2, 3, 6, 8, 9].includes(i)
    if (!mesh.visible) return
    const local = t - [0, 3, 6, 9, 12, 14.5, 17, 20.5, 23.5, 26.5][i]
    const p = local - (i === 2 ? 0.63 : i === 3 ? 0.73 : i === 8 ? 0.37 : 0.26)
    alpha.value = i === 9 ? 1 : 1 - gate(u, 0.84, 0.988)
    const key = i + '-' + Math.min(1.8, p)
    if (key === cache) return
    cache = key
    c.clearRect(0, 0, 1920, 1080)
    if (i === 2 || i === 9) {
      const col = i === 2 ? chalk : ink
      const left = i === 2 ? 146 : 184
      word(left + 5, 383, 204, col, p * 2.9)
      const edge = text('PULSE', left - 4, 564, 145, 500, col, -5, p * 1.58, false, latin)
      text('01', edge + 19, 507, 63, 500, heat, -3, (p - 0.22) * 1.8, false, latin)
      text(
        i === 2 ? '便携式蓝牙音箱' : '把声场带走。',
        left + 5,
        664,
        i === 2 ? 39 : 46,
        400,
        col,
        i === 2 ? 10 : 5,
        p - 0.19
      )
    }
    if (i === 3) {
      text('全频驱动单元', 1284, 544, 46, 500, chalk, 5, p * 1.38)
      text('FULL RANGE DRIVER', 1286, 607, 22, 500, '#C2C8CE', 5, p * 1.27 - 0.16, false, latin)
      c.fillStyle = heat
      c.fillRect(1286, 437, 73 * gate(p, 0.03, 0.43), 6)
    }
    if (i === 6) {
      text('低音如潮', 960, 562, 90, 500, chalk, 18, p * 1.22, true)
    }
    if (i === 8) {
      text('曜石黑', 562, 896, 34, 500, ink, 8, p * 1.45, true)
      text('月岩银', 1360, 896, 34, 500, ink, 8, p * 1.45 - 0.21, true)
    }
    tex.needsUpdate = true
  }
}
