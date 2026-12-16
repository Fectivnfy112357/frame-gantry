const CANDIDATE_OFFSETS = [0, -1, 1] as const

/** Largest spacing on the binary64 binade containing a magnitude. */
function spacing(magnitude: number): number {
  let exponent = Math.floor(Math.log2(magnitude))
  // log2 may round upward just below a power of two.
  if (2 ** exponent > magnitude) exponent--
  return 2 ** Math.max(-1074, exponent - 52)
}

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
  const last = at(frames - 1)
  const fence = at(frames)
  if (!(frames > 0 && last < to && to <= fence && Number.isFinite(fence))) return undefined

  if (frames === 2 && !(from < last)) return undefined
  if (frames > 2) {
    // Safe integer project frames scaled by a power of two are exact for any
    // finite result (the smallest possible reciprocal here still exceeds the
    // subnormal ulp). Otherwise prove distinct rows from the rounding spacing,
    // not by inspecting only the first step. Off-grid addition can round once
    // in the offset and again at the final absolute time.
    const exactProject = projectStart !== null && 2 ** Math.floor(Math.log2(fps)) === fps
    const widestTime = spacing(Math.max(Math.abs(from), Math.abs(last)))
    const uncertainty = projectStart === null ? 2 * Math.max(widestTime, spacing((frames - 1) / fps)) : widestTime
    if (!exactProject && !(fps * uncertainty < 1)) return undefined
  }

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
