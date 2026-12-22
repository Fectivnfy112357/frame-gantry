import { envelopeAt } from '@framegantry/compiler'
import { createInterface } from 'node:readline'
import { once } from 'node:events'

// 保持一个求值进程，按真实采样时钟输出单声道增益控制信号。
for await (const line of createInterface({ input: process.stdin })) {
  const [start, attack, release, end, rate, count] = JSON.parse(line)
  const gains = new Float32Array(count)
  const spec = { durationSeconds: end - start, fadeInSeconds: attack - start, fadeOutSeconds: end - release, at: 0 }
  for (let i = Math.max(0, Math.floor(start * rate)); i < Math.min(count, Math.ceil(end * rate)); i++) {
    spec.at = i / rate - start
    gains[i] = envelopeAt(spec)
  }
  if (!process.stdout.write(Buffer.from(gains.buffer))) await once(process.stdout, 'drain')
}
