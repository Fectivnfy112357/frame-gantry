const portrait = {
  composition: 'drift',
  roll: 34,
  tilt: -16,
  reach: 0.93,
  flare: 1,
  current: 0.45,
  detail: 1,
  immersion: 1
}
export const portraits = {
  drift: portrait,
  sparse: { ...portrait, detail: 0.35 },
  intricate: { ...portrait, detail: 2 },
  limit: { ...portrait, detail: 3 },
  folded: { ...portrait, reach: 0 },
  surface: { ...portrait, immersion: 0 },
  quiet: { ...portrait, roll: 12, reach: 0.16, tilt: 8, flare: 0.84, current: -1 },
  open: { ...portrait, reach: 0.25 }
}
