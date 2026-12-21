import { OUTPUT_SAMPLE_RATE } from '@framegantry/schema'

type Rate = { numerator: bigint; denominator: bigint }
type Stream = {
  codec_type: string
  index: number
  start_pts: number
  duration_ts: number
  time_base: string
  sample_rate?: string
  channels?: number
}
type Packet = {
  stream_index: number
  pts: number
  dts?: number
  duration: number
  side_data_list?: { side_data_type: string; skip_samples: number; discard_padding: number }[]
}
function rational(value: string) {
  if (!/^[1-9]\d*\/[1-9]\d*$/.test(value)) throw Error('invalid time base ' + value)
  const [n, d] = value.split('/').map(BigInt)
  return { n: n!, d: d! }
}

/** 按实测容器时基逐包检查展示时间。压缩视频按 PTS 排列，解码顺序可以不同。 */
export function checkPresentation(
  clock: { streams: Stream[]; packets: Packet[] },
  rate: Rate,
  count: number,
  audioSamples: number | null
) {
  const video = clock.streams.find((s) => s.codec_type === 'video')
  const audio = clock.streams.find((s) => s.codec_type === 'audio')
  if (
    !video ||
    video.start_pts !== 0 ||
    clock.streams.length !== (audioSamples === null ? 1 : 2) ||
    !!audio !== (audioSamples !== null)
  )
    throw Error('invalid streams or nonzero video origin')
  const { n, d } = rational(video.time_base)
  const ticks = (t: number) => BigInt(t) * n * rate.numerator
  const step = d * rate.denominator
  const packets = clock.packets.filter((p) => p.stream_index === video.index).sort((a, b) => a.pts - b.pts)
  if (!count || packets.length !== count || ticks(video.duration_ts) !== step * BigInt(count))
    throw Error('video duration or packet count')
  packets.forEach(({ pts, duration }, i) => {
    if (ticks(pts) !== step * BigInt(i) || ticks(duration) !== step) throw Error('video packet time at frame ' + i)
  })
  let decodedSamples = 0
  if (audio && audioSamples !== null) {
    const { n, d } = rational(audio.time_base)
    if (
      audio.start_pts !== 0 ||
      Number(audio.sample_rate) !== OUTPUT_SAMPLE_RATE ||
      BigInt(audio.duration_ts) * n * BigInt(OUTPUT_SAMPLE_RATE) !== BigInt(audioSamples) * d
    )
      throw Error('audio origin, sample rate or endpoint')
    // 当前封装固定为 AAC-LC。预滚只允许出现在开头，最后一个包的裁切只影响展示长度。
    const chunks = clock.packets.filter((p) => p.stream_index === audio.index)
    const size = 1024
    let cursor = -size
    if (n !== 1n || d !== BigInt(OUTPUT_SAMPLE_RATE) || chunks.length !== 1 + Math.ceil(audioSamples / size))
      throw Error('invalid AAC packet coverage')
    for (const [index, packet] of chunks.entries()) {
      const skips = packet.side_data_list?.filter((s) => s.side_data_type === 'Skip Samples') ?? []
      if (
        skips.length !== (index === 0 ? 1 : 0) ||
        (index === 0 && (skips[0]!.skip_samples !== size || skips[0]!.discard_padding !== 0))
      )
        throw Error('AAC priming at packet ' + index)
      if (packet.pts !== cursor || packet.dts !== cursor || packet.duration !== Math.min(size, audioSamples - cursor))
        throw Error('AAC packet time at packet ' + index)
      cursor += packet.duration
    }
    if (cursor !== audioSamples) throw Error('AAC endpoint')
    decodedSamples = (chunks.length - 1) * size
  }
  return { count, video, audio, decodedSamples }
}

/** 定位首个解码差异，不以相邻帧内容变化作判据。 */
export function checkDecodedFrames(expected: string, actual: string, count: number) {
  const rows = (text: string) => text.split('\n').filter((line) => line && !line.startsWith('#'))
  const ref = rows(expected),
    current = rows(actual)
  if (!count || ref.length !== count || current.length !== count) throw Error('missing decoded frame')
  current.forEach((line, i) => {
    const parts = line.split(',').map((s) => s.trim())
    if (
      line !== ref[i] ||
      parts.length !== 6 ||
      Number(parts[2]) !== i ||
      Number(parts[3]) !== 1 ||
      !/^[a-f0-9]{64}$/.test(parts[5]!)
    )
      throw Error('decoded frame mismatch ' + i)
  })
  return { count }
}

export type PulseExpectation = { sample: number; radius: number; minPeak: number }
export function checkPulses(
  values: Float32Array,
  channels: number,
  samples: number,
  expected: readonly PulseExpectation[]
) {
  if (
    !Number.isSafeInteger(channels) ||
    channels < 1 ||
    !Number.isSafeInteger(samples) ||
    samples < 1 ||
    values.length < channels * samples ||
    values.length % channels ||
    !values.every(Number.isFinite)
  )
    throw Error('invalid decoded samples')
  const occupied = new Set<number>()
  return expected.map(({ sample, radius, minPeak }) => {
    if (
      !Number.isSafeInteger(sample) ||
      !Number.isSafeInteger(radius) ||
      radius < 0 ||
      sample < 0 ||
      sample >= samples ||
      !(minPeak > 0) ||
      !Number.isFinite(minPeak)
    )
      throw Error('missing pulse threshold or invalid sample')
    let peak = 0,
      at = -1
    for (let i = Math.max(0, sample - radius); i <= Math.min(samples - 1, sample + radius); i++)
      for (let c = 0; c < channels; c++) {
        const v = Math.abs(values[i * channels + c]!)
        if (v > peak) {
          peak = v
          at = i
        }
      }
    if (peak < minPeak) throw Error('missing pulse at sample ' + sample + ' peak ' + peak + ' below ' + minPeak)
    if (occupied.has(at)) throw Error('ambiguous pulse at sample ' + at)
    occupied.add(at)
    return { sample, radius, minPeak, peak, at }
  })
}
