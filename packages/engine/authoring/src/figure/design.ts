import { fail } from '../errors.ts'

const choices = {
  subject: ['bust', 'figure', 'floating', 'eye'],
  mood: ['quiet', 'joy', 'thoughtful', 'rest', 'wink'],
  palette: ['copper', 'lagoon', 'plum', 'rose'],
  tone: ['peach', 'honey', 'umber'],
  finish: ['cel', 'print', 'comic'],
  quality: ['standard', 'adaptive', 'fine'],
  iris: ['classic', 'crystal'],
  framing: ['full', 'face', 'eye'],
  hair: ['bob', 'tail', 'waves', 'knot', 'flowing'],
  pose: ['rest', 'sing', 'dash', 'balance', 'stroll', 'pray'],
  clothes: ['coat', 'silk', 'track', 'apron', 'gown'],
  setting: ['paper', 'sunset', 'rain', 'garden', 'arcade', 'avenue', 'pool', 'transparent'],
  prop: ['none', 'umbrella'],
  armLayer: ['behindTorso', 'inFrontOfTorso'],
  alignment: ['center', 'left', 'right']
} as const
const limits = {
  width: [64, 2048],
  height: [64, 2048],
  seed: [0, 4294967295],
  yaw: [-90, 90],
  pitch: [-25, 25],
  tilt: [-20, 20],
  gaze: [-1, 1],
  wind: [-1, 1],
  volume: [0, 1],
  build: [0, 1],
  stature: [0, 1],
  energy: [0, 1],
  detail: [0, 1],
  pupil: [0.5, 1.4]
} as const
type Options = { [K in keyof typeof choices]: (typeof choices)[K][number] } & Record<keyof typeof limits, number>
type Shared = Partial<
  Omit<
    Options,
    'subject' | 'pose' | 'clothes' | 'setting' | 'energy' | 'stature' | 'build' | 'alignment' | 'prop' | 'armLayer'
  >
>
export type IllustrationDesign = Shared &
  (
    | { subject: 'bust' }
    | { subject: 'eye'; framing?: 'eye' }
    | ({ subject: 'figure' } & Partial<
        Pick<Options, 'pose' | 'clothes' | 'energy' | 'stature' | 'build' | 'alignment' | 'prop' | 'armLayer'>
      >)
    | ({ subject: 'floating' } & Partial<Pick<Options, 'clothes' | 'energy' | 'stature' | 'build'>>)
  ) & { setting?: Options['setting']; ripple?: RippleDesign }

export interface RippleDesign {
  mask: readonly (readonly [number, number])[]
  direction: readonly [number, number]
  strength: number
}

export type Design = Readonly<Options & { ripple?: RippleDesign }>
function reject(key: string, message: string): never {
  fail('E_AUTHORING_ILLUSTRATION', '/' + key.replaceAll('~', '~0').replaceAll('/', '~1'), message)
}
function finitePair(value: unknown): value is [number, number] {
  return Array.isArray(value) && value.length === 2 && value.every(Number.isFinite)
}

function validRipple(value: unknown): value is RippleDesign {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const { mask, direction, strength } = value as RippleDesign
  return (
    Object.keys(value).every((k) => ['mask', 'direction', 'strength'].includes(k)) &&
    Array.isArray(mask) &&
    mask.length >= 3 &&
    mask.length <= 64 &&
    mask.every((p) => finitePair(p) && p.every((n) => n >= 0 && n <= 1)) &&
    finitePair(direction) &&
    Math.hypot(...direction) > 0 &&
    Number.isFinite(Math.hypot(...direction)) &&
    Number.isFinite(strength) &&
    strength >= 0 &&
    strength <= 1
  )
}

export function resolveDesign(input: IllustrationDesign): Design {
  if (
    !input ||
    typeof input !== 'object' ||
    Array.isArray(input) ||
    ![Object.prototype, null].includes(Object.getPrototypeOf(input))
  )
    reject('', 'expected a design object')
  if (!Object.hasOwn(input, 'subject')) reject('subject', 'required')
  const subject = input.subject
  const maxSize = input.quality === 'fine' || input.quality === 'adaptive' ? 4096 : 2048
  const figure = subject === 'figure',
    floating = subject === 'floating',
    macro = subject === 'eye'
  for (const [key, value] of Object.entries(input)) {
    if (
      (!figure && ['pose', 'alignment', 'armLayer', 'prop'].includes(key)) ||
      (key === 'alignment' && input.framing !== undefined && input.framing !== 'full') ||
      (!figure && !floating && ['clothes', 'build', 'stature', 'energy'].includes(key)) ||
      (macro && key === 'framing' && value !== 'eye')
    )
      reject(key, 'unsupported for this subject')
    if (key === 'ripple') {
      if (!validRipple(value)) reject(key, 'expected a normalized polygon, nonzero direction and strength from 0 to 1')
    } else if (Object.hasOwn(choices, key)) {
      const set: readonly string[] = choices[key as keyof typeof choices]
      if (typeof value !== 'string' || !set.includes(value)) reject(key, 'expected ' + set.join(' | '))
    } else if (Object.hasOwn(limits, key)) {
      const [lo, bound] = limits[key as keyof typeof limits]
      const size = key === 'width' || key === 'height'
      const hi = size ? maxSize : bound
      if (
        typeof value !== 'number' ||
        !Number.isFinite(value) ||
        value < lo ||
        value > hi ||
        ((size || key === 'seed') && !Number.isInteger(value))
      )
        reject(key, 'outside ' + lo + '…' + hi)
    } else reject(key, 'unknown illustration option')
  }
  const pose = figure ? (input.pose ?? 'rest') : 'rest'
  const frame = macro ? 'eye' : (input.framing ?? 'full')
  const aspect = frame === 'eye' ? 2 : frame === 'face' ? 1 : figure && pose === 'dash' ? 1.22 : figure ? 0.71 : 0.8
  const width = input.width ?? (aspect > 1 ? 800 : 480)
  const height = input.height ?? Math.max(64, Math.min(maxSize, Math.round(width / aspect)))
  return {
    mood: pose === 'pray' ? 'rest' : 'quiet',
    iris: 'classic',
    seed: 0,
    quality: 'standard',
    alignment: 'center',
    prop: 'none',
    armLayer: 'behindTorso',
    palette: macro ? 'rose' : 'copper',
    tone: 'peach',
    finish: macro ? 'comic' : 'cel',
    hair: pose === 'dash' ? 'tail' : 'bob',
    clothes: pose === 'dash' ? 'track' : pose === 'balance' ? 'silk' : 'coat',
    setting: 'paper',
    yaw: pose === 'dash' ? -46 : 0,
    pitch: pose === 'pray' ? -12 : 0,
    tilt: 0,
    gaze: 0,
    wind: 0.25,
    volume: 0.5,
    build: 0.5,
    stature: 0.5,
    energy: 0.7,
    detail: 0.6,
    pupil: 1,
    ...input,
    pose,
    framing: frame,
    width,
    height
  }
}

const palettes: Record<Design['palette'], [string, string, string, string, string, string, string, string]> = {
  copper: ['#441f36', '#953337', '#d46032', '#ffb164', '#15333e', '#377472', '#b83d29', '#ffad39'],
  lagoon: ['#151833', '#30376a', '#486bab', '#afdbff', '#18254b', '#3b5186', '#64ccd7', '#72b9ff'],
  plum: ['#221831', '#4a335b', '#875180', '#f2a7a3', '#412649', '#91475a', '#eaa457', '#9dd4af'],
  rose: ['#24132c', '#92235d', '#fa4991', '#ffbad2', '#28203d', '#684864', '#f06084', '#ff278d']
}
export function pigments(d: Design) {
  const [ink, shadow, hair, shine, dark, cloth, accent, iris] = palettes[d.palette]
  const skin = {
    peach: ['#c77669', '#ffdcc0', '#fff1dc'],
    honey: ['#984938', '#e9a168', '#ffd495'],
    umber: ['#542438', '#a4543a', '#ce8152']
  }[d.tone]
  return {
    ink,
    shadow,
    hair,
    shine,
    dark,
    cloth,
    accent,
    iris,
    skin,
    metal: ['#995233', '#ffcf66', '#fff9cd', '#edac43'],
    linen: ['#8786a8', '#e3e6f4', '#fffdf1']
  }
}
export type Colors = ReturnType<typeof pigments>
