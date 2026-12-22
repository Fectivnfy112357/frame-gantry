export const split = [0, 3, 6, 9, 12, 14.5, 17, 20.5, 23.5, 26.5, 30]
export const cl = (x) => Math.max(0, Math.min(1, x))
export const mix = (a, b, x) => a + (b - a) * x
export function sm(x) {
  x = cl(x)
  return x * x * (3 - 2 * x)
}
export function gate(t, a, b) {
  return sm((t - a) / (b - a))
}
export function scene(t) {
  const i = split.findLastIndex((a) => a <= Math.min(t, 29.999))
  const u = (t - split[i]) / (split[i + 1] - split[i])
  const x = 0.5 * u + 0.5 * sm(u)
  const e = 0.25 * u + 0.75 * (1 - (1 - u) ** 3)
  return { i, u, x, e }
}
export function lift(t) {
  return 1.87 * gate(t, 9, 10.7) * (1 - gate(t, 14.5, 15.38))
}
export function beat(t) {
  const age = (t + 0.001) % 0.5
  return Math.exp(-age * 11) * Math.sin(age * 39)
}
export function camera(t) {
  const { i, x, e, u } = scene(t)
  switch (i) {
    case 0:
      return [3.45 - 0.63 * x, -25 + 39 * x, 6 + 3 * x, 24 - 3 * x, -14 + 9 * x, 0.44 - 0.59 * x, 0.117, 1.41]
    case 1:
      return [2.25 + 1.69 * x, 53 - 75 * x, 21 + 23 * x, 17 + 6 * x, 10 - 18 * x, 0.23 - 0.4 * x, 0.58, 0.29 - 0.42 * x]
    case 2:
      return [6.5 + 1.0 * e, 33 - 45 * e, 23 - 9 * x, 32, -13 + 15 * e, -1.42 * e, 0.0, 0]
    case 3:
      return [7.1 + 3.5 * e, -29 + 60 * x, 18 - 9 * x, 30, 12 - 16 * x, 0.56 * e, 0.05 + 0.48 * e, 0]
    case 4:
      return [3.93 + 0.23 * x, 31 - 67 * x, 15 + 7 * x, 26, -20 + 13 * x, 0, 1.02, 0.42]
    case 5:
      return [9.6 - 2.81 * x, 26 - 58 * x, 15 + 22 * x, 32, -6 + 13 * x, 0, 0.55 * (1 - gate(u, 0, 0.35)), 0]
    case 6:
      return [7, 0, 10, 38, 0, 0, 0, 0]
    case 7:
      return [3.1 + 0.65 * x, -26 + 39 * x, 9 + 11 * x, 22 + 4 * x, -16 + 9 * x, 0.56 - 1.11 * x, 0.1, 1.45]
    case 8:
      return [10.42 + 0.92 * x, 9 - 18 * x, 29 - 10 * x, 30, 1 - 3 * x, 0, 0.03, 0]
    default:
      return [7.4 + 0.64 * e, -18 + 24 * e, 29 - 8 * x, 31, -2 + 2 * x, -1.65, 0.03, 0]
  }
}
