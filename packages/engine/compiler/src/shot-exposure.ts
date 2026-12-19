import type { AssemblyCameraShot, RenderPlan } from '@framegantry/schema'

type LocalExposure = NonNullable<AssemblyCameraShot['layerExposure']>

/** A single scene-linear gain owned by an adopted Three output, not the camera or time sample. */
export type ShotExposureIntent = Readonly<{
  from: number
  end: number
  gain: number
  instance?: string
  region?: Readonly<NonNullable<LocalExposure['region']>>
}>

export function shotExposureIntents(
  shots: readonly AssemblyCameraShot[],
  plan: Pick<RenderPlan, 'components' | 'compositionWidth' | 'compositionHeight'>
): ShotExposureIntent[] {
  return shots.flatMap(({ from, to, exposureGain, layerExposure }, index) => {
    const span = { from, end: to + 1 }
    if (!layerExposure) return exposureGain === undefined ? [] : [{ ...span, gain: exposureGain }]
    const { instance, gain, region } = layerExposure
    const pointer = '/camera/shots/' + index + '/layerExposure'
    const target = plan.components.find(({ instancePath }) => instancePath === instance)
    if (exposureGain !== undefined) throw new Error('E_SHOT_EXPOSURE_OVERLAP: ' + pointer + ' ' + instance)
    if (!target || !(target.capabilities.requiresThree || target.modality === 'three'))
      throw new Error('E_SHOT_EXPOSURE_TARGET: ' + pointer + ' does not name an adopted Three output: ' + instance)
    if (target.startFrame > from || target.endFrame <= to)
      throw new Error('E_SHOT_EXPOSURE_TARGET: ' + pointer + ' is outside the Three output window: ' + instance)
    if (region && (region.w > plan.compositionWidth - region.x || region.h > plan.compositionHeight - region.y))
      throw new Error('E_SHOT_EXPOSURE_REGION: ' + pointer + ' exceeds the local Three canvas of ' + instance)
    return [{ ...span, gain, instance, ...(region ? { region: { ...region } } : {}) }]
  })
}

/** Assembly author bounds are inclusive integer frames; a subframe belongs to its frame cell. */
export function shotExposureAt(shots: readonly ShotExposureIntent[], frame: number) {
  // The assembly validator guarantees sorted, nonoverlapping shot bounds.
  let lo = 0,
    hi = shots.length
  while (lo < hi) {
    const i = lo + Math.floor((hi - lo) / 2)
    if (shots[i]!.end <= frame) lo = i + 1
    else hi = i
  }
  const shot = shots[lo]
  return shot && frame >= shot.from && frame < shot.end ? shot : undefined
}
