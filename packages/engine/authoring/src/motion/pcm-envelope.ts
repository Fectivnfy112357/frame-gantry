import { sampleIndexAt } from '@framegantry/det'
import { fail } from '../errors.ts'
import { bakeCapacity } from '../levels.ts'

interface PcmEnvelope {
  channels: readonly (Float32Array | Float64Array | readonly number[])[]
  sampleRate: number
  window: number
  hop: number
  alignment: 'start' | 'center'
  mix: 'mono' | 'energy'
  normalize: 'none' | 'peak'
  maxTableBytes?: number
}

/** 以样本为单位的矩形窗。首尾截短时只对实际覆盖的时间和声道取平均。 */
export function preparePcmEnvelope(input: PcmEnvelope) {
  const { channels, sampleRate, window, hop, alignment, mix, normalize } = input
  const length = channels?.[0]?.length
  if (
    !Array.isArray(channels) ||
    !length ||
    ![sampleRate, window, hop].every((n) => Number.isSafeInteger(n) && n > 0) ||
    !['start', 'center'].includes(alignment) ||
    !['mono', 'energy'].includes(mix) ||
    !['none', 'peak'].includes(normalize)
  )
    fail(
      'E_AUTHORING_PCM_INPUT',
      '/',
      'expected channels, positive integer sample rate, window, hop and explicit sampling options'
    )
  for (const [i, channel] of channels.entries()) {
    if (
      !(Array.isArray(channel) || channel instanceof Float32Array || channel instanceof Float64Array) ||
      channel.length !== length
    )
      fail('E_AUTHORING_PCM_INPUT', '/channels/' + i, 'expected equal length numeric channels')
    for (const v of channel) if (!Number.isFinite(v)) fail('E_AUTHORING_PCM_INPUT', '/channels/' + i, 'nonfinite PCM')
  }
  const count = Math.ceil(length / hop)
  const { bytes } = bakeCapacity({ id: 'pcm', maxTableBytes: input.maxTableBytes }, count, 1)
  const levels = new Float64Array(count)
  let peak = 0
  for (let i = 0; i < count; i++) {
    const left = i * hop - (alignment === 'center' ? Math.floor(window / 2) : 0)
    const from = Math.max(0, left)
    const to = Math.min(length, left + window)
    let sum = 0
    for (let sample = from; sample < to; sample++) {
      let signal = 0
      for (const channel of channels) {
        const v = channel[sample]!
        signal += mix === 'mono' ? v : v * v
      }
      signal /= channels.length
      sum += mix === 'mono' ? signal * signal : signal
    }
    const value = Math.sqrt(sum / (to - from))
    if (!Number.isFinite(value)) fail('E_AUTHORING_PCM_INPUT', '/channels', 'unrepresentable energy')
    levels[i] = value
    peak = Math.max(peak, value)
  }
  return {
    bytes,
    peak,
    at(seconds: number) {
      if (!Number.isFinite(seconds) || seconds < 0)
        fail('E_AUTHORING_PCM_TIME', '/seconds', 'expected nonnegative source seconds')
      if (seconds >= length / sampleRate) return 0
      const i = Math.floor(sampleIndexAt(seconds, sampleRate) / hop)
      return levels[i]! / (normalize === 'peak' && peak > 0 ? peak : 1)
    }
  }
}
