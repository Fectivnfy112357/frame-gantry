#!/usr/bin/env node
// 表格列数一致性自检（DEBATE R5-a 的教训）：Markdown 表格某行少一列会让整行判据失效。
import { readFileSync, readdirSync, existsSync } from 'node:fs'

const gapFile = new URL('./md-lint-known-gaps.json', import.meta.url)
const knownList = existsSync(gapFile) ? (JSON.parse(readFileSync(gapFile, 'utf8')).gaps ?? []) : []
const isKnown = (file, line) => knownList.some((g) => g.file === file && g.line === line)

const files = process.argv.slice(2)
// 无参时扫文档体系的全部位置：仓根 + doc/（递归）。生成器改扫描范围要同一次改这里与 docs-check。
function defaultTargets() {
  const out = readdirSync('.').filter((f) => f.endsWith('.md'))
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = dir + '/' + e.name
      if (e.isDirectory()) walk(p)
      else if (e.name.endsWith('.md')) out.push(p)
    }
  }
  if (existsSync('doc')) walk('doc')
  return out
}
const targets = files.length ? files : defaultTargets()
let bad = 0
let known = 0
let tables = 0

for (const file of targets) {
  const lines = readFileSync(file, 'utf8').split('\n')
  let expected = null
  let inTable = false
  let inFence = false
  for (const [i, line] of lines.entries()) {
    if (line.trimStart().startsWith('```')) {
      inFence = !inFence
      inTable = false
      expected = null
      continue
    }
    if (inFence) continue
    const isRow = line.trimStart().startsWith('|')
    if (!isRow) {
      inTable = false
      expected = null
      continue
    }
    const cells = line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|\s*$/, '')
      .split('|').length
    if (!inTable) {
      expected = cells
      inTable = true
      tables++
      continue
    }
    // 分隔行 |---|---| 与表头列数一致即可
    if (/^[\s|:-]+$/.test(line) && cells === expected) continue
    if (cells !== expected) {
      if (isKnown(file, i + 1)) {
        known++
        continue
      }
      bad++
      console.error(file + ':' + (i + 1) + ' 列数 ' + cells + ' != 表头 ' + expected)
    }
  }
}
console.log('[md-table-lint] tables=' + tables + ' mismatches=' + bad + ' knownGaps=' + known)
process.exit(bad === 0 ? 0 : 1)
