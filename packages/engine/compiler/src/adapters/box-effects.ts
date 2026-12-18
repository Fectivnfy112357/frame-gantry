export type Vec3 = readonly [number, number, number]
export type Box = Readonly<{ min: Vec3; max: Vec3; color: string }>
/**
 * 组件能声明的那部分：**显式世界盒**——体积 / 遮挡 / 线网。
 * 投影（view / eyeZ / far）由运行时按声明相机算，不让组件自己编一个视锥。
 */
export interface BoxEffectSpec {
  /**
   * 体积层：唯一**消费切片投影**的一面（沿 −Z 的正交切片 + 屏幕矩形）。
   * 缺省时只剩原生三维线网/遮挡盒——它们由 three 正常绘制与裁剪，不依赖切片前提。
   */
  volume?: Box & { density: number }
  occluder?: Box
  wire?: Box
}
interface BoxEffects extends BoxEffectSpec {
  view: readonly [number, number, number, number]
  eyeZ: number
  far: number
}
type New = new (...args: any[]) => any
interface ThreeBoxRuntime {
  Group: New
  BoxGeometry: New
  EdgesGeometry: New
  LineBasicMaterial: New
  LineSegments: New
  MeshBasicMaterial: New
  Mesh: New
  PlaneGeometry: New
  ShaderMaterial: New
  Vector3: New
  Color: New
}

const fragment = [
  'varying vec2 worldXY; uniform vec3 low, high, hideLow, hideHigh, ink; uniform float density, hasOccluder;',
  'bool inside(vec2 p, vec2 lo, vec2 hi) { return all(greaterThanEqual(p,lo)) && all(lessThan(p,hi)); }',
  'void main() {',
  '  if (!inside(worldXY,low.xy,high.xy)) discard;',
  '  float tail = low.z;',
  '  if (hasOccluder > 0.5 && inside(worldXY,hideLow.xy,hideHigh.xy)) tail = max(tail,hideHigh.z);',
  '  float alpha = 1.0 - exp(-density * max(high.z-tail,0.0));',
  '  gl_FragColor = vec4(ink,alpha);',
  '  #include <colorspace_fragment>',
  '}'
].join('\n')

/** 沿 -Z 的正交切片；显式世界盒是唯一介质/遮挡模型，不解读未声明物体。 */
export function attachBoxEffects(three: ThreeBoxRuntime, spec: BoxEffects) {
  const {
    volume,
    occluder,
    wire,
    eyeZ,
    far,
    view: [left, bottom, right, top]
  } = spec
  // 至少要声明一个世界盒：空规格既没有切片也没有原生几何，属于写错而不是「什么都不画」。
  if (!volume && !occluder && !wire) throw new Error('E_BOX_EFFECTS: no world box declared')
  if (!Number.isFinite(eyeZ) || !Number.isFinite(far) || far <= 0)
    throw new Error('E_BOX_EFFECTS: invalid projection or density')
  // 屏幕矩形只属于体积层：没有 volume 时 view 不参与任何绘制，不做投影合法性校验。
  if (
    volume &&
    (![left, bottom, right, top, volume.density].every(Number.isFinite) ||
      right <= left ||
      top <= bottom ||
      volume.density < 0)
  )
    throw new Error('E_BOX_EFFECTS: invalid projection or density')
  for (const box of [volume, occluder, wire]) {
    if (!box) continue
    if (
      !box.min.every((n, i) => Number.isFinite(n) && Number.isFinite(box.max[i]) && box.max[i]! > n) ||
      box.max[2] >= eyeZ ||
      box.min[2] <= eyeZ - far ||
      !/^#[0-9a-f]{6}$/i.test(box.color)
    )
      throw new Error('E_BOX_EFFECTS: invalid world box')
  }
  const group = new three.Group()
  const release: Array<() => void> = []
  function addBox(box: Box, edges: boolean) {
    const size = box.max.map((n, i) => n - box.min[i]!)
    const geom = new three.BoxGeometry(...size)
    const geometry = edges ? new three.EdgesGeometry(geom) : geom
    if (edges) geom.dispose()
    const material = edges
      ? new three.LineBasicMaterial({ color: box.color })
      : new three.MeshBasicMaterial({ color: box.color })
    const mesh = edges ? new three.LineSegments(geometry, material) : new three.Mesh(geometry, material)
    mesh.position.set(...box.min.map((n, i) => n + size[i]! / 2))
    group.add(mesh)
    release.push(() => {
      geometry.dispose()
      material.dispose()
    })
  }
  if (occluder) addBox(occluder, false)
  if (wire) addBox(wire, true)
  // 切片面只属于体积层：没有 volume 时只剩原生三维盒（线网/遮挡），不建切片、不算屏幕矩形。
  if (volume) {
    const surface = new three.PlaneGeometry(right - left, top - bottom)
    const vec = (v: Vec3) => new three.Vector3(...v)
    const shader = new three.ShaderMaterial({
      uniforms: {
        low: { value: vec(volume.min) },
        high: { value: vec(volume.max) },
        hideLow: { value: vec(occluder?.min ?? volume.min) },
        hideHigh: { value: vec(occluder?.max ?? volume.max) },
        ink: { value: new three.Color(volume.color) },
        density: { value: volume.density },
        hasOccluder: { value: occluder ? 1 : 0 }
      },
      vertexShader:
        'varying vec2 worldXY;void main(){worldXY=(modelMatrix*vec4(position,1.0)).xy;gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);}',
      fragmentShader: fragment,
      transparent: true,
      depthWrite: false,
      depthTest: false,
      toneMapped: false
    })
    const sheet = new three.Mesh(surface, shader)
    sheet.position.set(left + (right - left) / 2, bottom + (top - bottom) / 2, volume.max[2])
    sheet.renderOrder = 1
    group.add(sheet)
    release.push(() => {
      surface.dispose()
      shader.dispose()
    })
  }
  return {
    object: group,
    dispose() {
      for (const f of release) f()
    }
  }
}

/** 宿主声明相机的一位姿（与宿主 CAMERA_TRACK 同形：位置、目标、视场角）。 */
export interface CameraPose {
  position: readonly number[]
  target: readonly number[]
  fov: number
  roll?: number
  depthOfField?: { near: number; far: number; cocScale: number }
  /** 绝对帧号：宿主按实例活动窗口切片时带上，便于定位拒绝原因；没有窗口信息时缺省。 */
  frame?: number
}

/**
 * 切片投影的真实前提。
 *
 * 盒体体积/遮挡是**沿 −Z 的正交切片**：切片面固定在盒体的 z 面上，屏幕矩形由
 * 「视场角 + 相机到切片面的距离」推出一次，之后**不再跟随相机轨**（已声明边界）。
 * 于是这套模型只对满足下面三条前提的相机成立：
 *
 *  1 **对齐**：相机必须落在世界轴上（x/y ≈ 0），且**真实视线方向**是 −Z（target − position）。
 *    目标是 −Z 一侧同轴上的任意一点都成立，不要求它是原点；同轴朝 +Z 或目标与相机重合
 *    （零方向）不成立。带方位/俯仰时「世界盒切片 → 屏幕矩形」的对应关系失效
 *    （实测 12727 → 22505 像素）。
 *  2 **深度**：切片面到相机的距离必须落在 (near, far) 内。相机推进切片面之后、切片面落进
 *    近裁面、或越过远裁面时，切片求值为空、整帧 0 像素——这是**静默失败**，
 *    不属于已声明边界（「不跟随」并不承诺「可能整帧没有」）。
 *  3 **静止**：投影矩形只算一次，所以参与渲染的相机必须与算投影的那台是同一台；
 *    相机轨一旦改变距离或视场角，矩形就对不上当前相机。
 *
 * 前提不成立时用既有错误码 **E_BOX_EFFECTS 显式拒绝**（与「非法世界盒」同一路径、同一退出码口径），
 * 不让静默失败进成片。拒绝范围只针对「声明了体积层 + 该相机组合确实不满足前提」：
 *  - 没声明体积层（只有原生线网/遮挡或完全没有盒体效果）的实例不受影响；
 *  - 只有主题默认相机、没有相机轨的工程也不受影响（沿用既有挂载期校验）；
 *  - 调用方只传**该实例活动帧窗口内**的位姿：窗口外的相机运动与这一帧无关，不构成拒绝理由；
 *  - 前提按**真实几何方向**判，不按「目标是不是原点」判：同轴任一点与原点等价。
 */
export function assertBoxEffectsCameraPoses(
  spec: BoxEffectSpec,
  poses: readonly CameraPose[],
  far: number,
  /** 投影矩形是按哪台相机算出来的（挂载期快照）；轨上位姿与它不一致即前提不成立。 */
  projection: { eyeZ: number; fov: number; near: number }
): void {
  // 原生线网/遮挡是**真实三维几何**：任意相机位姿都由 three 正常绘制与裁剪，
  // 没有「切片 → 屏幕矩形」这一步，也就没有下面三条前提。只有体积层的切片面消费投影。
  if (!spec.volume) return
  const volume = spec.volume
  const near = Number(projection.near)
  // 近裁面缺值时不静默跳过深度下界：那等于把「看不见」当成「没检查」。
  if (!Number.isFinite(near) || near < 0) throw new Error('E_BOX_EFFECTS: camera near plane is not finite')
  for (const pose of poses) {
    if (pose.roll !== undefined && (!Number.isFinite(pose.roll) || Math.abs(pose.roll) > 1e-6))
      throw new Error('E_BOX_EFFECTS: rolled camera is not aligned with the screen-space slice model')
    const p = pose.position
    const t = pose.target
    // 位姿没给 fov 时按「视场角不变」处理（宿主只在拿到数值时才改 fov）。
    const fov = typeof pose.fov === 'number' ? pose.fov : projection.fov
    if (![p?.[0], p?.[1], p?.[2], t?.[0], t?.[1], t?.[2], fov].every((n) => Number.isFinite(n)))
      throw new Error('E_BOX_EFFECTS: camera pose is not finite')
    const eyeX = p[0] as number
    const eyeY = p[1] as number
    const eyeZ = p[2] as number
    // 前提 1：对齐 −Z 切片模型——按**真实视线方向**判，不按目标坐标判。
    // 切片面在世界 x/y 上居中，所以相机横向位置必须落在轴上；方向取 target − position：
    // 目标是相机 −Z 一侧同轴上的任意一点都成立（看不看原点无关），
    // 同轴朝 +Z 或零向量（目标与相机重合）不成立。
    if (Math.abs(eyeX) > 1e-6 || Math.abs(eyeY) > 1e-6)
      throw new Error('E_BOX_EFFECTS: camera pose is not aligned with the -Z slice model')
    const dx = (t[0] as number) - eyeX
    const dy = (t[1] as number) - eyeY
    const dz = (t[2] as number) - eyeZ
    const len = Math.hypot(dx, dy, dz)
    if (len <= 1e-6) throw new Error('E_BOX_EFFECTS: camera pose has a zero view direction')
    const tol = 1e-6 * len
    if (Math.abs(dx) > tol || Math.abs(dy) > tol || dz >= 0)
      throw new Error('E_BOX_EFFECTS: camera pose is not aligned with the -Z slice model')
    // 前提 2：深度——只按**切片面的消费范围**判定：切片面在 volume.max[2]，到相机的距离
    // 必须落在 (near, far) 内。落在近裁面内或远裁面外都会让切片求值为空、整帧 0 像素；
    // 线网/遮挡是原生三维盒，落在相机前后只是正常裁剪，不是静默空画面，因此不拿它们拒绝
    //（挂载期的世界盒静态校验仍然覆盖它们）。
    const depth = eyeZ - volume.max[2]
    if (depth <= near) throw new Error('E_BOX_EFFECTS: camera pose puts the slice plane inside the near plane')
    if (depth >= far) throw new Error('E_BOX_EFFECTS: camera pose puts the slice plane beyond the far plane')
    // 前提 3：静止——投影只算一次，轨上位姿必须与算投影的那台相机一致。
    if (Math.abs(eyeZ - projection.eyeZ) > 1e-6)
      throw new Error('E_BOX_EFFECTS: camera track changes the camera distance after the slice projection was computed')
    if (Math.abs(fov - projection.fov) > 1e-6)
      throw new Error('E_BOX_EFFECTS: camera track changes fov after the slice projection was computed')
  }
}
