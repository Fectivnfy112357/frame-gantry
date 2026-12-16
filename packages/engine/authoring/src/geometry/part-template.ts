import { ribbonStations, roundRibbonEnd, smoothProfile, partSpine } from './part-cross-sections.ts'
import { solveRibbons, type RibbonScene } from './ribbon.ts'

interface SectionInput {
  profile: [number, number][]
  profileBias: number
  widthScale: number
  smooth: boolean
  shoulder: number
  bend: number
  spinePoints?: readonly number[] | undefined
  stripe: number
  capExtent: number
}

function build(input: SectionInput) {
  const { profile, profileBias, widthScale, smooth, shoulder, bend, spinePoints, stripe, capExtent } = input
  const spine = partSpine(spinePoints, (_field, reason) => {
    throw new Error(reason)
  })
  const pieces: RibbonScene['pieces'][number][] = [
    {
      id: 'profile',
      through: ['root', 'mid', 'tip'],
      widths: (!smooth ? profile : smoothProfile(profile)).map(([left, right], i, all) => {
        const bias = profileBias * Math.sin((Math.PI * i) / (all.length - 1)) ** 2
        return [left * widthScale * (1 + bias), right * widthScale * (1 - bias)]
      }),
      bend: 0.5
    }
  ]
  if (stripe > 0)
    pieces.push({ id: 'highlight', ribbon: 'profile', along: [0.1, 0.9], across: [0.5 - stripe / 2, 0.5 + stripe / 2] })
  const outline = solveRibbons({
    anchors: {
      root: { x: 0, y: 0 },
      mid: { x: shoulder * 0.49, y: shoulder * bend * 0.18 },
      tip: { x: shoulder, y: shoulder * bend * 0.48 }
    },
    pieces
  })
  // 横移整个截面，维持纵向单调性。轮廓、裁剪带、附着与材质共用同一变形。
  if (spine)
    for (const piece of outline)
      piece.contour = piece.contour.map(({ x, y }) => ({ x, y: y + shoulder * spine(x / shoulder) }))
  const profileContour = outline[0]!.contour
  let sections = ribbonStations(profileContour)
  if (capExtent) {
    const rounded = roundRibbonEnd(profileContour, sections, capExtent)
    sections = rounded.stations
    outline[0]!.contour = rounded.outline
  }
  return { outline, sections }
}

// The cached value is local to the cross-section, with no author/scene identity,
// placement, surface projection, seed, theme or material attached. Consumers
// transform it into new world contours; cache entries never reach callers.
const templates = new Map<string, ReturnType<typeof build>>()
const maxSectionTemplates = 32

export function sectionTemplate(input: SectionInput) {
  const { profile, profileBias, widthScale, smooth, shoulder, bend, spinePoints, stripe, capExtent } = input
  const key = JSON.stringify(
    [profile, profileBias, widthScale, smooth, shoulder, bend, spinePoints, stripe, capExtent],
    (_key, value: unknown) => (Object.is(value, -0) ? '-0' : value)
  )
  const found = templates.get(key)
  if (found) {
    templates.delete(key)
    templates.set(key, found)
    return found
  }
  const value = build(input)
  // Freeze shared internals so a future consumer can't mutate another solve.
  for (const ribbon of value.outline) {
    ribbon.contour.forEach(Object.freeze)
    Object.freeze(ribbon.contour)
    Object.freeze(ribbon)
  }
  value.sections.forEach(Object.freeze)
  Object.freeze(value.sections)
  Object.freeze(value.outline)
  Object.freeze(value)
  if (templates.size >= maxSectionTemplates) templates.delete(templates.keys().next().value!)
  templates.set(key, value)
  return value
}
