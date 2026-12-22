export const fps = 60,
  seconds = 22
const smooth = (x) => ((x = Math.max(0, Math.min(1, x))), x * x * (3 - 2 * x))
export function flight(t) {
  const ramp = (a, b) => smooth((t - a) / (b - a))
  // 高空以 230 m/s 进城，接近街面时减到 72 m/s，出隧道后再推进。
  const integral = (a, b) => (t < a ? 0 : t > b ? t - (a + b) / 2 : (t - a) ** 2 / (2 * (b - a)))
  const z = 2780 - 230 * t + 158 * integral(4, 7) - 135 * integral(14.5, 18.5)
  const floor = 2.65 + 1.2 * Math.sin(t * 1.23) ** 2
  const x =
    117 * (1 - ramp(0, 3.64)) +
    4 * Math.sin(t * 1.35) * (1 - ramp(7, 9)) +
    1.68 * Math.sin(t * 1.95) +
    110 * ramp(18.7, 22.9)
  const y =
    floor + 360 * (1 - ramp(-1.0, 6.6)) + 56 * (1 - ramp(4, 7.65)) + 131 * ramp(14.35, 18.48) + 257 * ramp(18.7, 23)
  const yaw =
    13 * (1 - ramp(0.9, 3.2)) -
    8 * (1 - ramp(3.7, 5.1)) -
    2.4 * Math.cos(t * 1.95) * ramp(5, 8) * (1 - ramp(14, 16)) -
    16 * ramp(18.5, 20.5) +
    25 * ramp(20, 22.6)
  const pitch =
    13 +
    12 * ramp(0, 3) -
    19 * ramp(4.4, 6.75) -
    8 * ramp(6.2, 7.9) +
    2 * Math.sin(t * 1.75) * ramp(7.5, 9) -
    20 * ramp(13.7, 15.8) +
    20 * ramp(16, 18.5) -
    8 * ramp(18, 19) +
    21 * ramp(19.7, 22)
  const roll =
    -11 * Math.sin(t * 1.37) * (1 - ramp(4.8, 7)) +
    4 * Math.sin(t * 1.95) * ramp(5, 7) -
    12 * Math.sin((t - 14) * 1.25) * ramp(14, 16)
  const fov = 55 + 12 * ramp(2, 6) - 8 * ramp(17, 22)
  const a = (yaw * Math.PI) / 180,
    b = (pitch * Math.PI) / 180
  return {
    x,
    y,
    z,
    yaw,
    pitch,
    roll,
    fov,
    aim: [x - 80 * Math.sin(a) * Math.cos(b), y - 80 * Math.sin(b), z - 80 * Math.cos(a) * Math.cos(b)]
  }
}
