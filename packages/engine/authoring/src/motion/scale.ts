/**
 * R4 尺度参照（A03）：从「主体已知高度 + 参照物已知高度 + 取景比例 + 画幅」解出机位距离与像素比例。
 *
 * 这里只有一件事：把已知长度换成距离与像素/单位。它不解位姿方向（那是 `shot-camera.ts`），
 * 也不读像素——像素比例是**声明值**，要与实测对照时由调用方另做（安装态证据里做了这件事）。
 */
export interface ScaleDeclaration {
  subjectHeight: number
  referenceHeight: number
  unit: 'meter' | 'scene-unit'
  framing?: number
}

export interface ScaleSolution {
  unit: 'meter' | 'scene-unit'
  framing: number
  fov: number
  distance: number
  pxPerUnit: number
  subjectPx: number
  referencePx: number
}

const DEFAULT_FRAMING = 0.6

function positive(value: unknown, path: string, code: string): number {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) {
    throw new Error(code + ': ' + path + ' must be a finite positive number')
  }
  return value
}

/**
 * 距离来自「主体占画幅 framing」：d = h / (2 · framing · tan(fov/2))。
 * 画幅高度在距离 d 处覆盖 2·d·tan(fov/2) 个场景单位，因此一单位折合 frameHeightPx / (2·d·tan) 像素。
 */
export function resolveScale(decl: ScaleDeclaration, view: { fov: number; frameHeightPx: number }): ScaleSolution {
  if (!decl || typeof decl !== 'object') throw new Error('E_SCALE_DECL: /scale must be an object')
  const subjectHeight = positive(decl.subjectHeight, '/subjectHeight', 'E_SCALE_SUBJECT')
  const referenceHeight = positive(decl.referenceHeight, '/referenceHeight', 'E_SCALE_REFERENCE')
  if (decl.unit !== 'meter' && decl.unit !== 'scene-unit') {
    throw new Error('E_SCALE_UNIT: /unit must be meter or scene-unit')
  }
  const framing = decl.framing === undefined ? DEFAULT_FRAMING : decl.framing
  if (typeof framing !== 'number' || !Number.isFinite(framing) || framing <= 0 || framing > 1) {
    throw new Error('E_SCALE_FRAMING: /framing must be in (0,1]')
  }
  const fov = view && view.fov
  if (typeof fov !== 'number' || !Number.isFinite(fov) || fov <= 0 || fov >= 180) {
    throw new Error('E_SCALE_FOV: fov must be within (0,180)')
  }
  const frameHeightPx = positive(view.frameHeightPx, 'frameHeightPx', 'E_SCALE_FRAME')
  const tanHalf = Math.tan((fov * Math.PI) / 180 / 2)
  const distance = subjectHeight / (2 * framing * tanHalf)
  const pxPerUnit = frameHeightPx / (2 * distance * tanHalf)
  return {
    unit: decl.unit,
    framing,
    fov,
    distance,
    pxPerUnit,
    subjectPx: subjectHeight * pxPerUnit,
    referencePx: referenceHeight * pxPerUnit
  }
}
