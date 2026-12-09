#!/usr/bin/env node
// 表格自检，三条：
//  1) 列数一致——某行少一列会让整行判据失效；
//  2) 表头后必须有分隔行——空行截断后留下的「孤立单行表格」在渲染里是坏行，列数检查看不见；
//  3) 单元格里不得出现连续分隔符 `||`——它通常意味着该行被空格或空行截断了。
import { readFileSync, readdirSync, existsSync } from 'node:fs'

const TICK = String.fromCharCode(96)
const gapFile = new URL('./md-lint-known-gaps.json', import.meta.url)
const knownList = existsSync(gapFile) ? (JSON.parse(readFileSync(gapFile, 'utf8')).gaps ?? []) : []
const isKnown = (file, line) => knownList.some((g) => g.file === file && g.line === line)

const files = process.argv.slice(2)
// 无参时扫文档体系的全部位置：仓根 + doc/（递归）。改扫描范围要同一次改这里与 docs-check。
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

// 只按未被反斜线转义的竖线分列：\| 是单元格内的字面竖线（GFM 要求表格里的竖线转义，
// 行内代码也一样）。「a || b」这类写法由空单元格检查放过，不在这里特判。
const splitCells = (line) => line.split(/(?<!\\)\|/)
const cellCount = (line) =>
  splitCells(
    line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|\s*$/, '')
  ).length
// 连续空单元格：两侧都不是空格才算（避免误伤代码里的 a || b）
const hasEmptyCell = (line) => /(?<!\s)\|\|(?!\s)/.test(line)

const isSeparator = (line) => /^[\s|:-]+$/.test(line)

for (const file of targets) {
  const lines = readFileSync(file, 'utf8').split('\n')
  let expected = null
  let inTable = false
  let inFence = false
  let blockStart = 0
  let blockLines = 0
  let sawSeparator = false

  const closeBlock = () => {
    if (!inTable) return
    if (!sawSeparator) {
      bad++
      console.error(
        file +
          ':' +
          (blockStart + 1) +
          ' 孤立表格行：表头后没有分隔行（\n    常因空行把一行留在表外；补回表格或删掉这一行'
      )
    }
    inTable = false
    expected = null
    blockLines = 0
    sawSeparator = false
  }

  for (const [i, line] of lines.entries()) {
    if (line.trimStart().startsWith('```')) {
      closeBlock()
      inFence = !inFence
      continue
    }
    if (inFence) continue
    const isRow = line.trimStart().startsWith('|')
    if (!isRow) {
      closeBlock()
      continue
    }
    if (!inTable) {
      inTable = true
      blockStart = i
      blockLines = 0
      expected = cellCount(line)
      sawSeparator = false
      tables++
      blockLines++
      if (hasEmptyCell(line)) {
        bad++
        console.error(file + ':' + (i + 1) + ' 空单元格分隔符 ||')
      }
      continue
    }
    blockLines++
    if (hasEmptyCell(line)) {
      bad++
      console.error(file + ':' + (i + 1) + ' 空单元格分隔符 ||')
    }
    if (isSeparator(line)) {
      if (cellCount(line) === expected) sawSeparator = true
      continue
    }
    if (cellCount(line) !== expected) {
      if (isKnown(file, i + 1)) {
        known++
        continue
      }
      bad++
      console.error(file + ':' + (i + 1) + ' 列数 ' + cellCount(line) + ' != 表头 ' + expected)
    }
  }
  closeBlock()
}
console.log('[md-table-lint] tables=' + tables + ' mismatches=' + bad + ' knownGaps=' + known)
process.exit(bad === 0 ? 0 : 1)
