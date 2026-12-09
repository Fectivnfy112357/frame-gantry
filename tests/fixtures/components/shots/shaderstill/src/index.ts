// 受控自定义着色通道的真实出片夹具（P1 的「自定义着色」验收件）。
//
// 三条约束都由这个组件现身说法：
//  1. 片段/顶点着色器源码由组件提供，数值只出现在源码里（源码不是外观参数）；
//  2. uniform 只接受主题 token 名或帧号派生值（{ token } / { frame }），组件不传裸数字；
//  3. 换主题时 uTint 跟着变 —— 着色结果由主题决定，不是组件写死的配色。
const FRAG = [
  'precision highp float;',
  'uniform vec3 uTint;',
  'uniform float uPhase;',
  'varying vec3 vNormal;',
  'varying vec3 vViewDir;',
  'void main(){',
  '  float fres = pow(1.0 - clamp(dot(normalize(vNormal), normalize(vViewDir)), 0.0, 1.0), 2.0);',
  '  float band = 0.5 + 0.5 * sin(vNormal.y * 6.0 + uPhase);',
  '  vec3 col = uTint * (0.35 + 0.65 * band) + vec3(fres) * 0.6;',
  '  gl_FragColor = vec4(col, 1.0);',
  '}'
].join('\n')

const VERT = [
  'varying vec3 vNormal;',
  'varying vec3 vViewDir;',
  'void main(){',
  '  vNormal = normalize(normalMatrix * normal);',
  '  vec4 mv = modelViewMatrix * vec4(position, 1.0);',
  '  vViewDir = -mv.xyz;',
  '  gl_Position = projectionMatrix * mv;',
  '}'
].join('\n')

export default {
  mount(el, opts) {
    const three = opts && opts.three
    const scene = opts && opts.scene
    const camera = opts && opts.camera
    if (!three || !scene || !camera) throw new Error('shot.shaderstill requires the three channel')
    if (typeof opts.shader !== 'function') throw new Error('shot.shaderstill requires ctx.shader (custom shading)')

    opts.light('key')
    opts.light('ambient')

    const backdrop = new three.Mesh(new three.PlaneGeometry(9, 9), opts.material('color.surface'))
    backdrop.position.z = -2.5
    scene.add(backdrop)

    // 受控着色：uniform 只声明来源，值由引擎绑定/刷新
    const shader = opts.shader({
      fragment: FRAG,
      vertex: VERT,
      uniforms: { uTint: { token: 'color.accent' }, uPhase: { frame: 0.2 } }
    })
    // 入口拒绝时显式失败：不接受「静默退回标准材质」这种降级
    if (!shader) throw new Error('E_SHADER_REJECTED: custom shading entry rejected token/frame uniform sources')

    const orb = new three.Mesh(new three.SphereGeometry(1.15, 32, 24), shader)
    orb.castShadow = true
    scene.add(orb)
    el.__shaderstill = { orb, camera }
  },

  // 运动只由 frameIndex 算出：不保留跨帧状态，独立 seek 与顺序渲染同帧同画面。
  drawAt(ctx) {
    const st = ctx.el && ctx.el.__shaderstill
    if (!st) return
    const t = ctx.frameIndex * 0.2
    st.orb.rotation.y = t
    st.camera.position.set(0, 0.3, 4.4)
    st.camera.lookAt(0, 0, 0)
  }
}
