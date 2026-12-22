import { EASE_NAMES, SPRING_PRESETS } from '@framegantry/det'
import { CAMERA_MOVES, TRANSITION_KINDS } from './composite.ts'
import { BLEND_MODES } from './draw.ts'

type Usage = {
  params: string
  args: unknown[]
  invalid: unknown[]
  errors: string[]
  defaults: Record<string, unknown>
  units: string
  result: string[]
}
const stops = [
  { at: 0, color: '#000' },
  { at: 1, color: '#fff' }
]
const rect = { width: 160, height: 90 }
const rhythm = { bpm: 120, fps: 24 }
const timing = { offsetFrames: 0, direction: 'nearest' }
const fade = { gain: 1, fadeInSeconds: 0, fadeOutSeconds: 0 }
const envelope = 'E_AUDIO_ENVELOPE E_AUDIO_DURATION E_AUDIO_GAIN E_AUDIO_FADE E_AUDIO_FADE_OVERLAP'
const beat = 'E_AUDIO_BPM E_AUDIO_FPS E_AUDIO_OFFSET E_AUDIO_DIRECTION E_AUDIO_FRAME'
function entry(
  params: string,
  args: unknown[],
  invalid: unknown[],
  errors: string,
  result: string,
  units: string,
  defaults: Record<string, unknown> = {}
): Usage {
  return { params, args, invalid, errors: errors.split(' '), result: [result], units, defaults }
}
const calls: Record<string, Usage> = {
  'draw.shape': entry(
    '{kind:rect|ellipse|polygon,width,height,segments?,sides?}',
    [{ kind: 'ellipse', ...rect }],
    [{ kind: 'rect', width: -1, height: 2 }],
    'E_DRAW_SHAPE_SIZE E_DRAW_SEGMENTS E_DRAW_SIDES E_DRAW_SHAPE_KIND',
    '{closed,points}',
    'px',
    { segments: 64, sides: 6 }
  ),
  'draw.gradient-at': entry(
    'stops:{at,color}[],at',
    [stops, 0.5],
    [[], 0],
    'E_DRAW_GRADIENT_STOPS E_DRAW_GRADIENT_AT E_DRAW_COLOR',
    '{r,g,b,a}',
    'at ∈ [0,1]'
  ),
  'draw.gradient-css': entry(
    'angleDeg,stops:{at,color}[]',
    [90, stops],
    [90, []],
    'E_DRAW_ANGLE E_DRAW_GRADIENT_STOPS E_DRAW_GRADIENT_AT E_DRAW_COLOR',
    'CSS gradient',
    'degrees, at ∈ [0,1]'
  ),
  'draw.color': entry('color:#rgb|#rrggbb|#rrggbbaa', ['#fff'], ['red'], 'E_DRAW_COLOR', '{r,g,b,a}', 'sRGB'),
  'draw.blend': entry('name:' + BLEND_MODES.join('|'), ['multiply'], ['absent'], 'E_DRAW_BLEND', 'blend mode', 'CSS'),
  'draw.transform': entry(
    '{x?,y?,scale?,rotation?,originX?,originY?}',
    [{ x: 10 }],
    [{ scale: -1 }],
    'E_DRAW_TRANSFORM E_DRAW_SCALE',
    '{matrix,css}',
    'px, degrees',
    { x: 0, y: 0, scale: 1, rotation: 0, originX: 0, originY: 0 }
  ),
  'draw.type-lines': entry(
    '{text,maxCharsPerLine,maxLines?}',
    [{ text: '甲乙丙', maxCharsPerLine: 2 }],
    [{ text: 'x', maxCharsPerLine: 0 }],
    'E_DRAW_TEXT E_DRAW_TEXT_WIDTH E_DRAW_TEXT_OVERFLOW',
    '{lines}',
    'characters',
    { maxLines: 'unlimited' }
  ),
  'composite.camera': entry(
    '{move:' + CAMERA_MOVES.join('|') + ',progress,amount?,seed?,intensity?,frame? (required for shake)}',
    [{ move: 'push', progress: 0.5 }],
    [{ move: 'shake', progress: 0 }],
    'E_COMPOSITE_PROGRESS E_COMPOSITE_MOVE E_COMPOSITE_AMOUNT E_COMPOSITE_FRAME E_COMPOSITE_INTENSITY E_DET_SEED',
    '{x,y,scale,rotation,shakeX,shakeY}',
    'px, degrees, frame',
    { amount: { push: 0.25, pull: 0.25, pan: 80, tilt: 60, roll: 2, shake: 1 }, seed: 0, intensity: 'amount' }
  ),
  'composite.parallax': entry(
    'layers:{factor}[],scroll',
    [[{ factor: 0.5 }], 12],
    [[{ factor: null }], 12],
    'E_COMPOSITE_SCROLL E_COMPOSITE_LAYERS E_COMPOSITE_FACTOR',
    'offset[]',
    'px'
  ),
  'composite.transition': entry(
    'kind:' + TRANSITION_KINDS.join('|') + ',progress,rect?:{width,height}',
    ['wipe-left', 0.5, rect],
    ['bad', 0],
    'E_COMPOSITE_TRANSITION E_COMPOSITE_PROGRESS',
    '{fromAlpha,toAlpha,reveal}',
    'px',
    { rect: { width: 0, height: 0 } }
  ),
  'composite.reveal': entry(
    'kind:linear|radial,progress,rect:{width,height}',
    ['linear', 0.5, rect],
    ['bad', 0, rect],
    'E_COMPOSITE_REVEAL E_COMPOSITE_PROGRESS E_COMPOSITE_RECT',
    'clip rect/radius',
    'px'
  ),
  'audio.beat-grid': entry(
    '{bpm,fps,offsetFrames?,durationFrames}',
    [{ ...rhythm, durationFrames: 48 }],
    [{ ...rhythm, bpm: 0 }],
    'E_AUDIO_BPM E_AUDIO_FPS E_AUDIO_OFFSET E_AUDIO_DURATION E_AUDIO_GRID',
    '{bpm,fps,beatSeconds,beatFrames,frames}',
    'beats/min, frames/s, frames',
    { offsetFrames: 0 }
  ),
  'audio.cue-frame': entry('seconds,fps', [1, 24], [-1, 24], 'E_AUDIO_SECONDS E_AUDIO_FPS', 'frame', 's, frames/s'),
  'audio.envelope': entry(
    '{durationSeconds,gain?,fadeInSeconds?,fadeOutSeconds?,at}',
    [{ durationSeconds: 1, at: 0.5 }],
    [{ durationSeconds: 0, at: 0 }],
    envelope,
    'gain',
    's, amplitude',
    fade
  ),
  'audio.mix-level': entry(
    'tracks:{startSeconds,durationSeconds,gain?,fadeInSeconds?,fadeOutSeconds?}[],at',
    [[{ startSeconds: 0, durationSeconds: 1 }], 0.5],
    [null, 0],
    'E_AUDIO_TRACKS E_AUDIO_SECONDS E_AUDIO_TRACK ' + envelope,
    'gain',
    's, amplitude',
    fade
  ),
  'audio.beat-quantize': entry(
    '{bpm,fps,frame,offsetFrames?,direction?:nearest|floor|ceil}',
    [{ ...rhythm, frame: 11 }],
    [{ ...rhythm, frame: -1 }],
    beat,
    '{frame,exactFrame,beatIndex,deltaFrames,deltaSeconds}',
    'beats/min, frames/s, frames',
    timing
  ),
  'audio.duck': entry(
    '{triggers:number[],fps,frame,depth,attackFrames,releaseFrames}',
    [{ triggers: [2], fps: 24, frame: 1, depth: 0.75, attackFrames: 2, releaseFrames: 3 }],
    [{ triggers: null }],
    'E_AUDIO_TRACKS E_AUDIO_FPS E_AUDIO_FRAME E_AUDIO_DEPTH E_AUDIO_FADE E_AUDIO_TRACK',
    'gain',
    'frames, frames/s, depth ∈ [0,1]'
  ),
  'audio.align': entry(
    '{cueSeconds,fps,bpm,offsetFrames?,direction?:nearest|floor|ceil}',
    [{ ...rhythm, cueSeconds: 0.4 }],
    [{ ...rhythm, cueSeconds: -1 }],
    'E_AUDIO_SECONDS ' + beat,
    'frame + beat offset',
    's, frames/s, beats/min',
    timing
  ),
  'det.rng': entry(
    'seed,label',
    [42, 'spray'],
    [42, ''],
    'E_DET_LABEL E_DET_SEED E_DET_INDEX E_DET_RANGE E_DET_EMPTY',
    'RngStream',
    'seed, nonempty label'
  ),
  'det.jitter': entry(
    'seed,label,index,amplitude?',
    [42, 'spray', 0],
    [42, 'spray', -1],
    'E_DET_LABEL E_DET_SEED E_DET_INDEX E_DET_AMPLITUDE',
    'scalar',
    'amplitude',
    { amplitude: 1 }
  ),
  'det.ease': entry(
    'name:' + EASE_NAMES.join('|') + ',t',
    ['linear', 0.5],
    ['bad', 0],
    'E_EASE_UNKNOWN E_EASE_INPUT',
    'scalar',
    'normalized progress'
  ),
  'det.spring': entry(
    '{from,to,fps,frequency,damping,frame}',
    [{ from: 0, to: 1, fps: 24, frequency: 2, damping: 0.5, frame: 8 }],
    [{ from: 0, to: 1, fps: 0, frequency: 2, damping: 0.5, frame: 8 }],
    'E_SPRING_INPUT E_SPRING_FPS E_SPRING_FREQUENCY E_SPRING_DAMPING E_SPRING_FRAME',
    'scalar',
    'frames/s, Hz, ratio, frame'
  ),
  'det.spring-config': entry(
    'name:' + SPRING_PRESETS.map((p) => p.name).join('|'),
    ['soft'],
    ['bad'],
    'E_SPRING_PRESET',
    '{name,frequency,damping}',
    'Hz, ratio'
  ),
  'det.time': entry('frame,fps', [12, 24], [-1, 24], 'E_TIME_FRAME E_TIME_FPS', 'seconds', 'frame, frames/s'),
  'det.frame-at': entry('seconds,fps', [0.5, 24], [-1, 24], 'E_TIME_SECONDS E_TIME_FPS', 'frame', 's, frames/s')
}
export function primitiveUsage(name: string) {
  const info = calls[name]
  if (!info) throw Error('E_CAPABILITY_INCOMPLETE: ' + name)
  return structuredClone(info)
}
