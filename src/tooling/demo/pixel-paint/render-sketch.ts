import { artDirection } from './art-direction.ts'
import { drawPixelScene } from './drawing.ts'
import { compileSketch, type Calibration, type Sketch } from './layout.ts'

export function compilePixelSketch(sketch: Sketch, profile?: 'portrait-study') {
  if (profile !== undefined && profile !== 'portrait-study') throw new Error('Unknown pixel sketch profile: ' + profile)
  return compileSketch(sketch, profile === 'portrait-study' ? artDirection as Calibration : undefined)
}

export function renderPixelSketch(sketch: Sketch, profile?: 'portrait-study') {
  return drawPixelScene(compilePixelSketch(sketch, profile))
}
