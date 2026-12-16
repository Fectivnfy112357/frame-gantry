const CANDIDATE_OFFSETS = [0, -1, 1] as const

/** Address a half-open L2 table on the same seconds lattice used to sample it. */
export function bakedFrameWindow(from: number, to: number, fps: number) {
  // The host sends f / FPS, and frame-aligned producers declare startFrame / FPS.
  // Reconstruct that exact global expression; an off-grid origin retains its local grid.
  const nearestProject = Math.round(from * fps)
  const projectStart = Number.isSafeInteger(nearestProject) && nearestProject / fps === from ? nearestProject : null
  const at = (index: number): number => {
    if (!Number.isSafeInteger(index) || index < 0) return Number.NaN
    if (projectStart === null) return from + index / fps
    const projectFrame = projectStart + index
    return Number.isSafeInteger(projectFrame) ? projectFrame / fps : Number.NaN
  }

  // The span estimates a row fence. Check represented instants to distinguish
  // an exact end (exclusive) from a real time just beyond a frame.
  let frames = Math.max(1, Math.ceil((to - from) * fps))
  if (at(frames - 1) >= to) frames--
  else if (at(frames) < to) frames++
  if (!(frames > 0 && at(frames - 1) < to && to <= at(frames) && at(1) > from)) return undefined

  function indexAt(seconds: number): number | undefined {
    const estimate = Math.round((seconds - from) * fps)
    if (!Number.isSafeInteger(estimate) || estimate < 0 || estimate > frames) return undefined
    for (const shift of CANDIDATE_OFFSETS) {
      const i = estimate + shift
      if (i < 0 || i >= frames || at(i) !== seconds) continue
      // If seconds cannot distinguish consecutive frame identities, do not guess.
      if ((i > 0 && at(i - 1) === seconds) || (i + 1 < frames && at(i + 1) === seconds)) return undefined
      return i
    }
    return undefined
  }

  return { frames, indexAt }
}
