#!/usr/bin/env node
// 内存探针：单遍扫描指定帧目录，报告帧数与进程峰值 RSS（process.resourceUsage().maxRSS）。
// 仅用于 UT-VAL-02：验证「240 帧 1080p 扫描峰值 < 300MB」这条硬约束。
import { openFrameSource } from '../../../packages/engine/validator/src/frame-source.ts'
import { scanSequence } from '../../../packages/engine/validator/src/scan.ts'

const dir = process.argv[2]
if (!dir) {
  console.error('usage: scan-memory-probe.mjs <frames-dir>')
  process.exit(2)
}
const src = openFrameSource(dir)
const s = scanSequence(src.consume())
const peakRssKb = process.resourceUsage().maxRSS
console.log(JSON.stringify({ frames: s.frames.length, peakRssKb }))
